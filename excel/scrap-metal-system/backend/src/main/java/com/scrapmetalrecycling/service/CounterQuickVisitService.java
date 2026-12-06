package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.util.CopperGate;
import com.scrapmetalrecycling.util.CounterIdentityCheck;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.LedgerLawJudgment;
import com.scrapmetalrecycling.util.ProductCategoryName;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/** 法人快署名の本日核验。申告や過去画像だけで確認済みを作らない。 */
public final class CounterQuickVisitService {
    public static final String QUICK = "CORPORATE_QUICK";
    public static final String STANDARD = "STANDARD";
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules().disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    public CounterQuickVisitService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** 前端は翻訳文ではなく安定codeで、以前の証拠を替える明示確認を求める。 */
    public static final class VisitVerificationReplacementRequiredException extends IllegalStateException {
        public static final String CODE="COUNTER_VISIT_VERIFICATION_REPLACEMENT_REQUIRED";
        private final long slipId;
        private final UUID previousSessionId;
        private final UUID nextSessionId;
        public VisitVerificationReplacementRequiredException(long slipId,UUID previousSessionId,UUID nextSessionId) {
            super("以前の受付証拠を差し替えるには明示確認が必要です");
            this.slipId=slipId;this.previousSessionId=previousSessionId;this.nextSessionId=nextSessionId;
        }
        public long getSlipId(){return slipId;}
        public UUID getPreviousSessionId(){return previousSessionId;}
        public UUID getNextSessionId(){return nextSessionId;}
    }

    public record AssessmentLine(Long productId, Long amount) {}
    public record Evidence(String type, Long documentId, Long contactId, String paperLocation,
                           String paperRecordNo, boolean copyComplete) {}
    public record Fact(String subjectName, String subjectAddress, String method, String outcome,
                       LocalDateTime verifiedAt, String verifiedBy, LocalDate documentExpiresOn,
                       boolean presentedToday, Evidence evidence) {}
    public record VerificationRequest(Long customerId, String pcTabKey, String plateNo,
                                      Fact company, Fact recipient) {}
    public record Assessment(boolean known, boolean theft, boolean antique) {
        public boolean required() { return theft || antique; }
    }

    public static String mode(String requested) {
        if (requested == null || requested.isBlank()) return STANDARD;
        if (!Set.of(STANDARD, QUICK).contains(requested)) throw new IllegalArgumentException("受付形式が不正です");
        return requested;
    }
    public String modeOf(UUID id) {
        List<String> rows = jdbc.queryForList("SELECT reception_mode FROM counter_sessions WHERE id = ?", String.class, id);
        return rows.isEmpty() ? STANDARD : mode(rows.getFirst());
    }
    public void refusePersonal(UUID session, UUID device) {
        List<String> rows=jdbc.queryForList("SELECT reception_mode FROM counter_sessions WHERE id=? AND device_id=?", String.class,session,device);
        if (!rows.isEmpty() && QUICK.equals(rows.getFirst())) throw new IllegalStateException("法人の快速署名では個人情報を入力しません");
    }
    public Map<String,Object> company(Long id) {
        if (id == null) throw new IllegalArgumentException("PCで既存の会社を選んでください");
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT id,name,customer_kind,invoice_registration FROM customers WHERE id=? AND merged_into_customer_id IS NULL",id);
        if (rows.isEmpty() || !CustomerCategoryResolver.isCorporate(string(rows.getFirst().get("customer_kind")),string(rows.getFirst().get("name")),string(rows.getFirst().get("invoice_registration"))))
            throw new IllegalArgumentException("法人の快速署名には既存の法人を選んでください");
        return rows.getFirst();
    }
    public Assessment assess(List<AssessmentLine> items) {
        if (items == null || items.isEmpty()) return new Assessment(false,false,false);
        List<CopperGate.Line> lines=new ArrayList<>(); List<String> names=new ArrayList<>(); long total=0;
        for (AssessmentLine item: items) {
            if (item==null || item.productId()==null || item.amount()==null) return new Assessment(false,false,false);
            List<Map<String,Object>> rows=jdbc.queryForList("SELECT p.name,CASE WHEN p.category LIKE '"+ProductCategoryName.PINNED_PREFIX+"%' THEN (SELECT c.name FROM product_categories c WHERE c.id=p.category_id) ELSE p.category END AS category,p.tax_material_classification FROM products p WHERE p.id=?",item.productId());
            if (rows.isEmpty()) return new Assessment(false,false,false);
            Map<String,Object> row=rows.getFirst(); names.add(string(row.get("name")));
            lines.add(new CopperGate.Line(string(row.get("category")),string(row.get("tax_material_classification"))));
            total=Math.addExact(total,item.amount());
        }
        var a=LedgerLawJudgment.applicability(true,total,String.join("・",names),lines);
        return new Assessment(a.known(),a.theft(),a.antique());
    }
    /**
     * 🔴 OCR 平板の本人資料の求め方（{@link CounterIdentityCheck#KEY}）。金額 0 の行＝品目だけ選んで重量をまだ打っていない
     * （受付を先に出して後で量る現場の順）は明細未確定 —— 厳しい側。0 を「合計 0 円・1 万円未満」と読むと NAME_SIGN になった（2026-10-12 本番）。
     * 共用の {@link #assess} は変えない: 法人快速署名が {@code requireEligible} で断られて送れなくなる（A 審 #763 P1・保存時は {@link #assessSaved} で再判定）
     */
    public String identityCheck(List<AssessmentLine> items) {
        // 🔴 大王 2026-10-12／10-14: 「不管多少钱的客户，不管什么货…都要扫描…没电话的补电话」。金額・銅で緩めない ——
        //    10-14 本番で 5,850 円の便が NAME_SIGN になり、証件を読まずに確認頁へ飛び、電話が任意（黄）の頁になった。
        //    鍵の書き場所・偽装の捨て方は今までどおり（ここが常に FULL を返すだけ）
        return CounterIdentityCheck.FULL;
    }
    public Assessment assessSaved(List<SlipItem> items, long total) {
        if (items==null || items.isEmpty()) return new Assessment(false,false,false);
        var a=LedgerLawJudgment.applicability(true,total,
                String.join("・",items.stream().map(SlipItem::getProductName).filter(Objects::nonNull).toList()),
                items.stream().map(i->new CopperGate.Line(i.getCategory(),i.getTaxMaterialClassification())).toList());
        return new Assessment(a.known(),a.theft(),a.antique());
    }
    public UUID record(VerificationRequest body, CurrentActor actor) {
        if (body==null || actor==null || actor.operatorId()==null) throw new IllegalArgumentException("確認した操作員が特定できません");
        Map<String,Object> c=company(body.customerId());
        requireText(body.pcTabKey(),80,"開単タブ"); requireText(body.plateNo(),8,"本次の車号");
        validateFact(body.company(),body.customerId(),true);
        validateFact(body.recipient(),body.customerId(),false);
        if (!Objects.equals(body.company().subjectName().trim(),string(c.get("name")))) throw new IllegalArgumentException("会社の確認対象が選択会社と違います");
        UUID id=UUID.randomUUID(); LocalDateTime now=LocalDateTime.now(JST);
        ObjectNode facts=JSON.createObjectNode().set("company",JSON.valueToTree(body.company()));
        facts.set("recipient",JSON.valueToTree(body.recipient()));
        jdbc.update("INSERT INTO counter_visit_verifications (id,customer_id,pc_tab_key,plate_no,facts_json,recorded_at,recorded_by,recorded_by_name) VALUES (?,?,?,?,?::jsonb,?,?,?)",
                id,body.customerId(),body.pcTabKey(),body.plateNo(),facts.toString(),now,actor.operatorId(),actor.name());
        return id;
    }
    private void validateFact(Fact fact,Long company,boolean corporate) {
        if (fact==null) throw new IllegalArgumentException(corporate?"会社の確認事実を記録してください":"本日来店・受領する方の確認事実を記録してください");
        requireText(fact.subjectName(),100,"確認対象の氏名・名称"); requireText(fact.subjectAddress(),200,"確認対象の住所");
        requireText(fact.verifiedBy(),100,"実際に確認した人");
        if (fact.verifiedAt()==null || !fact.verifiedAt().toLocalDate().equals(LocalDate.now(JST)) || fact.verifiedAt().isAfter(LocalDateTime.now(JST).plusMinutes(1)))
            throw new IllegalArgumentException("本日の実際の確認時刻を記録してください");
        if (!"CONFIRMED".equals(fact.outcome())) throw new IllegalArgumentException("確認が完了していません");
        if (fact.method()==null || !Set.of("DOCUMENT_PRESENTED","PAPER_RECORD").contains(fact.method())) throw new IllegalArgumentException("実際の確認方法を記録してください");
        Evidence e=fact.evidence(); if (e==null || !e.copyComplete()) throw new IllegalArgumentException("確認資料の写し・保存先が未完了です");
        if ("PAPER_RECORD_REF".equals(e.type())) {
            requireText(e.paperLocation(),200,"紙の保存場所"); requireText(e.paperRecordNo(),100,"紙の記録番号");
        } else if ("STORED_DOCUMENT_REF".equals(e.type())) {
            if(e.documentId()==null) throw new IllegalArgumentException("資料参照を選んでください");
            Integer n=jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE id=? AND customer_id=? AND "
                    +(corporate?"contact_id IS NULL":"contact_id=?"),Integer.class,corporate?new Object[]{e.documentId(),company}:new Object[]{e.documentId(),company,e.contactId()});
            if(n==null || n!=1 || (!corporate && e.contactId()==null)) throw new IllegalArgumentException("資料の帰属を確認できません");
        } else throw new IllegalArgumentException("管理された資料か紙の保存場所を指定してください");
    }
    public void requireEligible(Long customer,String tab,String plate,UUID verification,Assessment assessment) {
        requireEligible(customer,tab,plate,verification,assessment,LocalDate.now(JST),null);
    }
    public void requireForSession(Long customer,String tab,String plate,UUID verification,Assessment assessment,UUID session) {
        requireEligible(customer,tab,plate,verification,assessment,LocalDate.now(JST),session);
    }
    private void requireEligible(Long customer,String tab,String plate,UUID verification,Assessment assessment,LocalDate visitDate,UUID expectedSession) {
        company(customer);
        if(!assessment.known()) throw new IllegalStateException("明細が未確定です。品目と金額を入力してから快速署名を送ってください");
        if(!assessment.required() && verification==null) return;
        if(verification==null) throw new IllegalStateException("この明細は本人確認の対象です。PCで会社と本日の受領者を確認してください");
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT facts_json::text AS facts,recorded_at,claimed_session_id FROM counter_visit_verifications WHERE id=? AND customer_id=? AND pc_tab_key=? AND plate_no=?",verification,customer,tab,plate);
        if(rows.isEmpty() || !dateTime(rows.getFirst().get("recorded_at")).toLocalDate().equals(visitDate))
            throw new IllegalStateException("本次の会社・車号・タブに対応する確認記録がありません");
        UUID claimed=uuid(rows.getFirst().get("claimed_session_id"));
        if(!Objects.equals(claimed,expectedSession)) throw new IllegalStateException("確認記録は別の受付に使用済みです。本次の受領者を改めて確認してください");
        JsonNode facts=parse(string(rows.getFirst().get("facts")));
        for(String subject:List.of("company","recipient")) {
            JsonNode f=facts.path(subject);
            if(!"CONFIRMED".equals(f.path("outcome").asText()) || !f.path("evidence").path("copyComplete").asBoolean())
                throw new IllegalStateException("確認記録の資料が未完了です");
        }
        if(assessment.theft()) {
            JsonNode recipient=facts.path("recipient");
            if(!recipient.path("presentedToday").asBoolean() || !"DOCUMENT_PRESENTED".equals(recipient.path("method").asText())
                    || recipient.path("documentExpiresOn").asText("").isBlank()
                    || LocalDate.parse(recipient.path("documentExpiresOn").asText("")).isBefore(visitDate))
                throw new IllegalStateException("銅類は本日の有効な証明書提示が必要です。既往写しや署名だけでは確認済みになりません");
        }
    }
    /** UPDATEの行ロックと同じ取引で1受付へ一度だけ消費する。短期受付を消しても再利用しない。 */
    public void claim(UUID verification,UUID session) {
        if(verification==null) return;
        int changed=jdbc.update("UPDATE counter_visit_verifications SET claimed_session_id=? WHERE id=? AND (claimed_session_id IS NULL OR claimed_session_id=?)",session,verification,session);
        if(changed!=1) throw new IllegalStateException("確認記録は別の受付に使用済みです。本次の受領者を改めて確認してください");
    }
    public void requireClaim(UUID verification,UUID session) {
        if(verification==null) return;
        List<UUID> rows=jdbc.queryForList("SELECT claimed_session_id FROM counter_visit_verifications WHERE id=?",UUID.class,verification);
        if(rows.isEmpty() || !session.equals(rows.getFirst())) throw new IllegalStateException("この受付に対応する本次核验がありません");
    }
    public void requireSessionClaim(UUID session) {
        var rows=jdbc.queryForList("SELECT reception_mode,verification_id FROM counter_sessions WHERE id=?",session);
        if(!rows.isEmpty() && QUICK.equals(rows.getFirst().get("reception_mode"))) requireClaim(uuid(rows.getFirst().get("verification_id")),session);
    }
    public void requireSaved(UUID session,Long customer,String plate,String slipType,List<SlipItem> items,long total) {
        if(session==null) return;
        List<Map<String,Object>> rows=jdbc.queryForList("SELECT customer_id,pc_tab_key,plate_no,verification_id,status,created_at,reception_mode FROM counter_sessions WHERE id=?",session);
        if(rows.isEmpty()) {
            List<String> frozen=jdbc.queryForList("SELECT snapshot_json::text FROM slip_visit_verifications WHERE session_id=? ORDER BY slip_id LIMIT 1",String.class,session);
            if(frozen.isEmpty()) return;
            JsonNode snapshot=parse(frozen.getFirst()); if(!QUICK.equals(snapshot.path("receptionMode").asText())) return;
            if(!Objects.equals(snapshot.path("customerId").asLong(),customer) || !Objects.equals(snapshot.path("plateNo").asText(),plate) || "SALE".equals(slipType))
                throw new IllegalStateException("快速署名の凍結記録と会社・車号が違います");
            requireEligible(customer,snapshot.path("pcTabKey").asText(),plate,snapshot.hasNonNull("verificationId")?UUID.fromString(snapshot.path("verificationId").asText()):null,
                    assessSaved(items,total),LocalDateTime.parse(snapshot.path("createdAt").asText()).toLocalDate(),session);
            return;
        }
        var row=rows.getFirst(); if(!QUICK.equals(row.get("reception_mode"))) return;
        if(!Objects.equals(number(row.get("customer_id")),customer) || !Objects.equals(string(row.get("plate_no")),plate) || "SALE".equals(slipType) || "CANCELLED".equals(row.get("status")))
            throw new IllegalStateException("快速署名の会社・車号と伝票が違います");
        requireEligible(customer,string(row.get("pc_tab_key")),plate,uuid(row.get("verification_id")),assessSaved(items,total),dateTime(row.get("created_at")).toLocalDate(),session);
    }
    /** 客へは本次車と社名・明細だけ。核验資料・連絡先は配らない。 */
    public static ObjectNode sanitizeDisplay(String raw,String name) {
        JsonNode in=parse(raw); ObjectNode out=JSON.createObjectNode();
        for(String key:List.of("plateNo","plateRegion","plateClass","plateKana","plate","plateSync","region","items","remarks","total","detailsRev","detailsTotalYen","detailsSync","stampDuty","actualPayment","offSlipTotal","offSlipDetail","offSlipPay","offSlipCollectNet","offSlipInCash"))
            if(in.has(key)) out.set(key,in.get(key));
        if(in.path("items").isArray()) {
            var safe=out.putArray("items");
            for(JsonNode line:in.path("items")) {
                var item=safe.addObject();
                for(String key:List.of("productName","netWeight","unitPrice","amount","unit")) if(line.has(key)) item.set(key,line.get(key));
            }
        }
        out.put("receptionMode",QUICK).put("partyKind","CORPORATE");
        out.putObject("company").put("name",name); return out;
    }
    public void snapshot(UUID session,long slip,boolean explicitReplacement) {
        snapshot(session,slip,explicitReplacement,null);
    }
    public void snapshot(UUID session,long slip,boolean explicitReplacement,CurrentActor replacementActor) {
        List<Map<String,Object>> sessions=jdbc.queryForList("SELECT customer_id,verification_id,created_at,reception_mode,pc_tab_key,plate_no FROM counter_sessions WHERE id=?",session);
        if(sessions.isEmpty()) return;
        var s=sessions.getFirst(); UUID verification=uuid(s.get("verification_id"));
        if(QUICK.equals(s.get("reception_mode"))) requireClaim(verification,session);
        ObjectNode evidence=JSON.createObjectNode().put("receptionMode",mode(string(s.get("reception_mode"))))
                .put("customerId",number(s.get("customer_id"))).put("plateNo",string(s.get("plate_no")))
                .put("pcTabKey",string(s.get("pc_tab_key"))).put("createdAt",dateTime(s.get("created_at")).toString());
        if(verification!=null) {
            List<String> facts=jdbc.queryForList("SELECT facts_json::text FROM counter_visit_verifications WHERE id=?",String.class,verification);
            if(facts.isEmpty()) throw new IllegalStateException("確認記録を読み取れません。以前の証拠は保存されています");
            evidence.set("facts",parse(facts.getFirst())); evidence.put("verificationId",verification.toString());
        } else if(QUICK.equals(s.get("reception_mode"))) evidence.put("applicability","NOT_APPLICABLE");
        // 同じ伝票へ別受付が同時に結ばれても、初回INSERTの競合で証拠を無言で替えない。
        jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE",slip);
        var old=jdbc.queryForList("SELECT session_id,snapshot_json::text AS snapshot FROM slip_visit_verifications WHERE slip_id=? FOR UPDATE",slip);
        if(!old.isEmpty() && !session.equals(uuid(old.getFirst().get("session_id")))) {
            if(!explicitReplacement) throw new VisitVerificationReplacementRequiredException(slip,uuid(old.getFirst().get("session_id")),session);
            jdbc.update("INSERT INTO slip_visit_verification_audit (slip_id,previous_session_id,next_session_id,previous_snapshot_json,recorded_at,recorded_by,recorded_by_name) VALUES (?,?,?,?::jsonb,?,?,?)",slip,old.getFirst().get("session_id"),session,old.getFirst().get("snapshot"),LocalDateTime.now(JST),replacementActor==null?null:replacementActor.operatorId(),replacementActor==null?null:replacementActor.name());
        } else if(!old.isEmpty()) return;
        if(explicitReplacement) jdbc.update("UPDATE slip_legal_ledger SET id_front_intake_id=NULL,frozen_birth_date=NULL,frozen_id_doc_no=NULL,counterparty_occupation=NULL,counterparty_age=NULL WHERE slip_id=?",slip);
        jdbc.update("INSERT INTO slip_visit_verifications (slip_id,session_id,verification_id,snapshot_json,recorded_at) VALUES (?,?,?,?::jsonb,?) ON CONFLICT(slip_id) DO UPDATE SET session_id=EXCLUDED.session_id,verification_id=EXCLUDED.verification_id,snapshot_json=EXCLUDED.snapshot_json,recorded_at=EXCLUDED.recorded_at",
                slip,session,verification,evidence.toString(),LocalDateTime.now(JST));
    }
    public static JsonNode parse(String raw) { try{return raw==null?JSON.createObjectNode():JSON.readTree(raw);}catch(Exception e){throw new IllegalArgumentException("受付資料を読み取れません");} }
    private static String string(Object value){return value==null?null:value.toString();}
    private static Long number(Object value){return value instanceof Number n?n.longValue():null;}
    private static UUID uuid(Object value){return value==null?null:value instanceof UUID id?id:UUID.fromString(value.toString());}
    private static LocalDateTime dateTime(Object value){return value instanceof LocalDateTime time?time:((java.sql.Timestamp)value).toLocalDateTime();}
    private static void requireText(String value,int max,String label){if(value==null || value.isBlank() || value.length()>max)throw new IllegalArgumentException(label+"を入力してください");}
}
