package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/** A transaction account is not proof of the visiting person's identity or permission to write a master. */
@Service
@RequiredArgsConstructor
@Slf4j
public class CounterSeparateVisitorService {
    static final String VISITOR="currentTransactionVisitor", NAME_CHOICE="transactionDisplayNameChoice", SAVED_SLIPS="transactionVisitorSavedSlips";
    /** 裁定 96: 証件の人へ替えた受付の控え（元の A）／A へ戻した受付に残す、替えた時の認定 */
    static final String SWAPPED_FROM="swappedFrom", DOCUMENT_RESOLUTION="documentCustomerResolution", RETURNED="returnedFromDocumentCustomer";
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final ZoneId JST=ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    public record NameChoice(String pcTabKey,String visitorVersion,String expectedChoiceVersion,String choice) {}
    /** target: ORIGINAL＝「A に戻す」／ DOCUMENT＝「B に替える」 */
    public record AccountSwap(String pcTabKey,String expectedVersion,String target) {}

    static boolean separate(Map<String,Object> row) {
        return object(row.get("display_json")).has(VISITOR)
                || "SEPARATE_VISITOR".equals(object(row.get("identity_resolution")).path("outcome").asText());
    }
    static boolean separate(JdbcTemplate jdbc,UUID id) {
        return id!=null && jdbc.queryForList("SELECT display_json,identity_resolution FROM counter_sessions WHERE id=?",id)
                .stream().anyMatch(CounterSeparateVisitorService::separate);
    }
    /** Called only after the resolver locked and checked the device, current FRONT, complete confirmed declaration and scope. */
    static void record(JdbcTemplate jdbc,Map<String,Object> row,Map<String,Object> scan,ObjectNode display,long account,JsonNode person) {
        record(jdbc,row,scan,display,account,person,false);
    }
    private static void record(JdbcTemplate jdbc,Map<String,Object> row,Map<String,Object> scan,ObjectNode display,long account,JsonNode person,boolean returned) {
        if(display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION))
            throw changed("先に現在のPC指定と証明書を再確認してください");
        var customer=personal(jdbc,account,Boolean.TRUE.equals(row.get("test_mode")));
        if(separate(row)) { requireCurrent(jdbc,row); return; }
        var visitor=JSON.createObjectNode().put("version",UUID.randomUUID().toString())
                .put("sessionId",row.get("id").toString()).put("deviceId",row.get("device_id").toString())
                .put("operatorId",((Number)row.get("operator_id")).longValue()).put("pcTabKey",(String)row.get("pc_tab_key"))
                .put("accountId",account).put("accountName",(String)customer.get("name"))
                .put("orderName",display.path("name").asText((String)customer.get("name")))
                .put("plateNo",(String)row.get("plate_no")).put("testMode",Boolean.TRUE.equals(row.get("test_mode")))
                .put("kind",display.path("partySelection").path("kind").asText())
                .put("intakeId",((Number)scan.get("id")).longValue()).put("sha256",(String)scan.get("sha256"));
        visitor.set("person",person.deepCopy());visitor.set("source",source(scan));
        if(returned) visitor.put(RETURNED,true);
        display.set(VISITOR,visitor);display.remove(NAME_CHOICE);
        var identity=JSON.createObjectNode().put("outcome","SEPARATE_VISITOR").put("pickedCustomerId",account)
                .put("reason","本次の来店者資料と署名はこの受付に保管します");
        identity.set("visitor",visitor.deepCopy());
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=?,identity_resolution=?,updated_at=? WHERE id=?",
                account,display.toString(),identity.toString(),LocalDateTime.now(JST),row.get("id"));
    }
    /** 裁定 96 の「本当に別の人」。住所は見ない（Q1）。姓→全名は別人ではない。伝票の表示名が証件と同じなら、PC はその人のつもりなので別人にしない */
    static boolean nameDiffers(JdbcTemplate jdbc,ObjectNode display,long account,JsonNode person) {
        String name=jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,account);
        String scanned=person.path("name").asText();
        return !sameOrExpands(name,scanned) && !sameOrExpands(display.path("name").asText(name),scanned);
    }
    /**
     * 裁定 96 は「PC で選んだ個人」の話。法人・個人事業主・登録番号のある客は替えない（法人の運転手が iPad を個人のまま進める便は普通に起きる・#1362 A 審）。
     * 判定は受付の kind ではなく A の主档で見る。種別の列が空なら {@link com.scrapmetalrecycling.util.CustomerCategoryResolver} の推定に従う。
     */
    static boolean accountIsPlainPerson(JdbcTemplate jdbc,long account) {
        var row=jdbc.queryForMap("SELECT name,customer_kind,invoice_registration FROM customers WHERE id=?",account);
        String kind=(String)row.get("customer_kind"),registration=(String)row.get("invoice_registration");
        if(registration!=null && !registration.isBlank()) return false;
        if(kind!=null && !kind.isBlank()) return "INDIVIDUAL".equalsIgnoreCase(kind);
        return com.scrapmetalrecycling.util.CustomerCategoryResolver.resolve((String)row.get("name"),registration).category()
                ==com.scrapmetalrecycling.util.CustomerCategoryResolver.Category.INDIVIDUAL;
    }
    /** orderName は替える前の伝票の表示名（PC が手で打った名前を含む）。A に戻すときはこれへ戻す（裁定 13） */
    static ObjectNode swappedFrom(long account,boolean created,String orderName) {
        var out=JSON.createObjectNode().put("customerId",account).put("created",created).put("version",UUID.randomUUID().toString());
        if(orderName!=null) out.put("orderName",orderName);
        return out;
    }
    /** 伝票を保存した後の受付は名義を替えない（A のままの伝票と受付が別の人になる） */
    static boolean slipLinked(JdbcTemplate jdbc,Map<String,Object> row) {
        return row.get("slip_id")!=null
                || jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,row.get("id"));
    }
    /** 伝票の名義を替えたときの表示名と今回の表示資料。B の名前を出し、控えは B で作り直す（署名の出所は同じ紙なので引き継ぐ） */
    static void nameOrderAfter(JdbcTemplate jdbc,ObjectNode display,long customerId,String plateNo) {
        display.put("name",jdbc.queryForObject("SELECT name FROM customers WHERE id=?",String.class,customerId));
        reseed(jdbc,display,customerId,plateNo);
    }
    private static void reseed(JdbcTemplate jdbc,ObjectNode display,long customerId,String plateNo) {
        var signed=display.path(CounterTransactionProfileService.SEED).path("signedSource").deepCopy();
        CounterTransactionProfileService.seed(jdbc,display,customerId,plateNo);
        if(!signed.isMissingNode() && display.path(CounterTransactionProfileService.SEED) instanceof ObjectNode seed) seed.set("signedSource",signed);
    }
    /**
     * 裁定 96 の「A に戻す」「B に替える」（大王 2026-11-06 問答卡）。同じ格の釦の 2 方向。
     * 🔴 署名はやり直さず、{@code counter_signatures} も書き換えない（紙は名義 A・署名は来店した B）。証件と B の档案はそのまま残す。
     */
    @Transactional
    public ObjectNode swapAccount(UUID session,AccountSwap request,CurrentActor actor) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?",session);
        if(rows.isEmpty()) throw changed("今回の受付がありません");
        var identityBefore=object(rows.getFirst().get("identity_resolution"));
        Long other=identityBefore.path(SWAPPED_FROM).path("customerId").canConvertToLong() ? Long.valueOf(identityBefore.path(SWAPPED_FROM).path("customerId").asLong())
                : identityBefore.path(DOCUMENT_RESOLUTION).path("customerId").canConvertToLong() ? Long.valueOf(identityBefore.path(DOCUMENT_RESOLUTION).path("customerId").asLong()) : null;
        CounterSessionService.lockCustomerRows(jdbc,number(rows.getFirst().get("customer_id")),other);
        var row=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",session).getFirst();
        if(request==null || actor==null || !List.of("ADMIN","OPERATOR").contains(actor.role())
                || !Objects.equals(actor.operatorId(),row.get("operator_id")) || !Objects.equals(request.pcTabKey(),row.get("pc_tab_key")))
            throw new ForbiddenOperationException("元の操作員とタブで操作してください");
        if(slipLinked(jdbc,row)) throw changed("伝票を保存した後は名義を替えられません");
        var identity=object(row.get("identity_resolution"));var display=object(row.get("display_json"));
        if("ORIGINAL".equals(request.target())) return returnToOriginal(row,identity,display,request);
        if("DOCUMENT".equals(request.target())) return backToDocument(row,identity,display,request);
        throw changed("名義の指定が正しくありません");
    }
    private ObjectNode returnToOriginal(Map<String,Object> row,ObjectNode identity,ObjectNode display,AccountSwap request) {
        var from=identity.path(SWAPPED_FROM);
        if(!"ONE".equals(identity.path("outcome").asText()) || !from.path("customerId").canConvertToLong()
                || !Objects.equals(request.expectedVersion(),from.path("version").asText(null)))
            throw changed("名義が更新されました。再読込してください");
        long account=from.path("customerId").asLong();
        var scans=jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=? FOR UPDATE",row.get("intake_id"));
        if(scans.isEmpty()) throw changed("今回の証明書がありません");
        var selection=(ObjectNode)display.path("partySelection");
        selection.put("pcCustomerId",account);selection.remove("personalCustomerId");
        if(display.has("pcCustomerId")) display.put("pcCustomerId",account);
        if(from.hasNonNull("orderName")) display.put("name",from.path("orderName").asText());
        else display.put("name",(String)personal(jdbc,account,Boolean.TRUE.equals(row.get("test_mode"))).get("name"));
        reseed(jdbc,display,account,(String)row.get("plate_no"));
        record(jdbc,row,scans.getFirst(),display,account,selection.path("person"),true);
        var fresh=object(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,row.get("id")));
        var visitor=(ObjectNode)display.path(VISITOR);
        // 表示名は A。両方の名前を訊く窓を出さない（PC が A と決めた直後なので）
        var choice=JSON.createObjectNode().put("version",UUID.randomUUID().toString()).put("choice","ORDER_NAME")
                .put("visitorVersion",visitor.path("version").asText()).put("name",visitor.path("orderName").asText());
        display.set(NAME_CHOICE,choice);fresh.set("nameChoice",choice.deepCopy());fresh.set(DOCUMENT_RESOLUTION,identity);
        jdbc.update("UPDATE counter_sessions SET display_json=?,identity_resolution=?,updated_at=? WHERE id=?",
                display.toString(),fresh.toString(),LocalDateTime.now(JST),row.get("id"));
        CounterTransactionProfileService.defaultAfterCollect(jdbc,(UUID)row.get("id"));
        return JSON.createObjectNode().put("customerId",account).put("version",visitor.path("version").asText());
    }
    private ObjectNode backToDocument(Map<String,Object> row,ObjectNode identity,ObjectNode display,AccountSwap request) {
        var visitor=requireCurrent(jdbc,row);var prior=identity.path(DOCUMENT_RESOLUTION);
        if(!visitor.path(RETURNED).asBoolean() || !prior.path("customerId").canConvertToLong()
                || !Objects.equals(request.expectedVersion(),visitor.path("version").asText(null)))
            throw changed("名義が更新されました。再読込してください");
        long account=prior.path("customerId").asLong();
        personal(jdbc,account,Boolean.TRUE.equals(row.get("test_mode")));
        var restored=(ObjectNode)prior.deepCopy();
        String version=UUID.randomUUID().toString();
        ((ObjectNode)restored.path(SWAPPED_FROM)).put("version",version);
        display.remove(List.of(VISITOR,NAME_CHOICE));
        var selection=(ObjectNode)display.path("partySelection");
        selection.put("pcCustomerId",account);selection.put("personalCustomerId",account);
        if(display.has("pcCustomerId")) display.put("pcCustomerId",account);
        nameOrderAfter(jdbc,display,account,(String)row.get("plate_no"));
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=?,identity_resolution=?,updated_at=? WHERE id=?",
                account,display.toString(),restored.toString(),LocalDateTime.now(JST),row.get("id"));
        CounterTransactionProfileService.defaultAfterCollect(jdbc,(UUID)row.get("id"));
        return JSON.createObjectNode().put("customerId",account).put("version",version);
    }
    static boolean differentProfile(JdbcTemplate jdbc,ObjectNode display,long account,JsonNode person) {
        var master=jdbc.queryForMap("SELECT name,address FROM customers WHERE id=?",account);
        String name=(String)master.get("name");
        String order=display.path("name").asText(name);
        String scanned=person.path("name").asText();
        return !sameOrExpands(name,scanned) || !sameOrExpands(order,scanned)
                // 客が住所を「とばした」（空）だけでは別人の材料にしない（v3.2 T2b）。書かれて違うときだけ数える。
                // 🔴 主档の住所が空も同じ（大王 2026-10-12「电话号码应该也能记住」）: 空は「違う」ではない。本番では氏名が完全一致の
                //    老客が住所の無い主档のせいで別の来店者になり、証件が挂からず次回も電話を打たされていた（82 件中 46 件）
                || (!person.path("address").asText().isBlank()
                    && !comparable((String)master.get("address")).isEmpty()
                    && !comparable((String)master.get("address")).equals(comparable(person.path("address").asText())));
    }
    /**
     * 🔴 主档が<b>姓だけ</b>（Excel 時代の老客「山田」）で証件が全名（「山田 太郎」）なのは別人ではない（大王 2026-10-12 問答卡
     * 「当同一人，名字补成全名」）。別人にすると証件が挂からず、毎回スキャンさせられていた（本番 9 人）。
     * 広げてよい形は改名側（{@link CustomerDocumentResolutionService} の legacyNameCompatible）と同じ 1 つの判定に揃える
     * —— ここだけ緩い／厳しいと「別人にはしないのに改名もしない」「別人にしたのに改名する」が起きる。
     */
    private static boolean sameOrExpands(String stored,String scanned) {
        return comparable(stored).equals(comparable(scanned))
                || com.scrapmetalrecycling.util.CounterDocumentMatch.legacyNameCompatible(stored,scanned);
    }
    private static String comparable(String name) {
        String normalized=JapaneseNameNormalizer.normalize(name);
        return normalized==null?"":normalized.replaceAll("[\\s\\u3000]+","");
    }

    /** Caller holds the receipt lock. Nothing here asserts ONE or an archived customer-document link. */
    static ObjectNode requireCurrent(JdbcTemplate jdbc,Map<String,Object> row) {
        var display=object(row.get("display_json"));var visitor=object(display.path(VISITOR));
        var identity=object(row.get("identity_resolution"));var selection=display.path("partySelection");
        if(!"SEPARATE_VISITOR".equals(identity.path("outcome").asText()) || !visitor.equals(identity.path("visitor"))
                || visitor.path("version").asText().isBlank()
                || !Objects.equals(visitor.path("sessionId").asText(),Objects.toString(row.get("id"),""))
                || !Objects.equals(visitor.path("deviceId").asText(),Objects.toString(row.get("device_id"),""))
                || visitor.path("operatorId").asLong(-1)!=number(row.get("operator_id"))
                || !Objects.equals(visitor.path("pcTabKey").asText(),row.get("pc_tab_key"))
                || !com.scrapmetalrecycling.util.NullableJsonText.same(visitor.path("plateNo"),(String)row.get("plate_no"))
                || visitor.path("accountId").asLong(-1)!=number(row.get("customer_id"))
                || visitor.path("accountId").asLong(-1)!=number(CustomerDocumentResolutionService.pickedCustomerId(row,display))
                || visitor.path("testMode").asBoolean()!=Boolean.TRUE.equals(row.get("test_mode"))
                || !"STANDARD".equals(row.get("reception_mode")) || "SALE".equals(display.path("mode").asText())
                || !List.of("IN_PROGRESS","COMPLETED").contains(row.get("status"))
                // COMPLETED uses the signed source; the idle deadline only authorizes active work.
                || ("IN_PROGRESS".equals(row.get("status"))
                    && (!(row.get("expires_at") instanceof java.sql.Timestamp expiry)
                        || !expiry.toLocalDateTime().isAfter(LocalDateTime.now(JST))))
                || !List.of("INDIVIDUAL","SOLE_PROPRIETOR").contains(selection.path("kind").asText())
                || !visitor.path("kind").asText().equals(selection.path("kind").asText())
                || !selection.path("confirmed").asBoolean() || !visitor.path("person").equals(selection.path("person"))
                || !visitor.path("person").equals(CounterPartyRegistrationService.confirmedPerson(
                    object(row.get("submitted_json")).path("declared"),selection.path("kind").asText()))
                || display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)) throw changed("今回の来店者資料または受付が変わりました");
        personal(jdbc,visitor.path("accountId").asLong(),Boolean.TRUE.equals(row.get("test_mode")));
        var scans=jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=? FOR UPDATE",row.get("intake_id"));
        if(scans.isEmpty()) throw changed("今回の証明書がありません");
        var scan=scans.getFirst();
        if(visitor.path("intakeId").asLong()!=number(row.get("intake_id"))
                || !visitor.path("sha256").asText().equals(scan.get("sha256")) || !source(scan).equals(visitor.path("source"))
                || !"FRONT".equals(scan.get("side")) || !"DONE".equals(scan.get("ocr_status"))
                || Boolean.TRUE.equals(scan.get("is_test"))!=Boolean.TRUE.equals(row.get("test_mode"))
                || !object(scan.get("ocr_json")).path("isReadable").asBoolean()
                || !IdDocumentOcrJson.probe(scan.get("ocr_json"),visitor.path("person").path("name").asText()).hasMaterial())
            throw changed("今回の証明書の版または読み取り資料が変わりました");
        return visitor;
    }
    static ObjectNode requireCurrent(JdbcTemplate jdbc,UUID session) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",session);
        if(rows.isEmpty()) throw changed("今回の受付がありません");
        return requireCurrent(jdbc,rows.getFirst());
    }
    static void refuseMasterWrite(JdbcTemplate jdbc,UUID session) {
        if(separate(jdbc,session)) throw changed("本次の来店者資料は受付に保存します。顧客マスタには書き込めません");
    }
    /** Legal records use the real signed snapshot, independently of a later expiry/merge of the account. */
    static ObjectNode signedVisitor(JdbcTemplate jdbc,Map<String,Object> row) {
        var visitor=object(row.get("display_json")).path(VISITOR);
        var identity=object(row.get("identity_resolution"));
        if(!visitor.isObject() || !visitor.equals(identity.path("visitor"))
                || !visitor.path("sessionId").asText().equals(Objects.toString(row.get("id"),""))
                || !visitor.path("person").equals(CounterPartyRegistrationService.confirmedPerson(
                    object(row.get("submitted_json")).path("declared"),visitor.path("kind").asText())))
            throw changed("署名した来店者資料を確認できません");
        requireInk(jdbc,row,(ObjectNode)visitor);
        return (ObjectNode)visitor;
    }
    /** 「A に戻す」の前に署名した便は、署名の控えに来店者の写しが無い。署名を書き換えないので、署名した本人の資料で突き合わせる（裁定 96） */
    static boolean signedSameVisitor(ObjectNode signed,ObjectNode visitor) {
        if(visitor.equals(signed.path(VISITOR))) return true;
        if(!visitor.path(RETURNED).asBoolean()) return false;
        var signedVisitor=signed.path(VISITOR);
        // 署名は B として、または先に A へ戻した便として受けた紙。人が同じなら紙はそのまま使う（裁定 96 Q4）
        if(signedVisitor.isObject()) return signedVisitor.path(RETURNED).asBoolean() && visitor.path("person").equals(signedVisitor.path("person"));
        return visitor.path("person").equals(signed.path("partySelection").path("person"));
    }
    static void requireSignedSource(JdbcTemplate jdbc,UUID session) {
        requireSignatureSource(jdbc,session,true);
    }
    /** Entering DETAILS stamps signed_at; validate the captured ink before that transition. */
    static void requireCapturedSource(JdbcTemplate jdbc,UUID session) {
        requireSignatureSource(jdbc,session,false);
    }
    private static void requireSignatureSource(JdbcTemplate jdbc,UUID session,boolean requireSignedTime) {
        if(!separate(jdbc,session)) return;
        var row=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",session).getFirst();
        requireInk(jdbc,row,requireCurrent(jdbc,row),requireSignedTime);
    }
    private static void requireInk(JdbcTemplate jdbc,Map<String,Object> row,ObjectNode visitor) {
        requireInk(jdbc,row,visitor,true);
    }
    private static void requireInk(JdbcTemplate jdbc,Map<String,Object> row,ObjectNode visitor,boolean requireSignedTime) {
        var signatures=jdbc.queryForList("SELECT display_json,image_png,stroke_json,point_count,stroke_count,image_width,image_height FROM counter_signatures WHERE session_id=?",row.get("id"));
        if((requireSignedTime && row.get("signed_at")==null) || row.get("consent_agreed_at")==null || signatures.size()!=1)
            throw changed("本次の実際の署名と同意が必要です");
        var ink=signatures.getFirst();
        if(!(ink.get("image_png") instanceof byte[] png) || png.length==0 || number(ink.get("point_count"))<1
                || number(ink.get("stroke_count"))<1 || number(ink.get("image_width"))<1 || number(ink.get("image_height"))<1
                || !signedSameVisitor(object(ink.get("display_json")),visitor))
            throw changed("本次の実際の署名資料を確認できません");
    }
    static void requireHttpWriter(JdbcTemplate jdbc,UUID session,String tab) {
        if(!separate(jdbc,session) && !CounterTransactionProfileService.applies(jdbc,session)) return;
        var attributes=org.springframework.web.context.request.RequestContextHolder.getRequestAttributes();
        if(!(attributes instanceof org.springframework.web.context.request.ServletRequestAttributes servlet))
            return; // Internal domain calls use the same source/CAS gates; HTTP writes must carry the authenticated actor.
        Object subject=servlet.getRequest().getAttribute("operatorId");
        var rows=jdbc.queryForList("SELECT operator_id,pc_tab_key FROM counter_sessions WHERE id=? FOR UPDATE",session);
        if(rows.isEmpty() || !(subject instanceof Long id) || !id.equals(rows.getFirst().get("operator_id"))
                || !Objects.equals(tab,rows.getFirst().get("pc_tab_key"))
                || !Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM operators WHERE id=? AND active AND role IN ('ADMIN','OPERATOR'))",Boolean.class,id)))
            throw new ForbiddenOperationException("元の操作員とタブで本次の伝票を保存してください");
    }
    @Transactional
    public ObjectNode chooseName(UUID session,NameChoice request,CurrentActor actor) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?",session);
        if(rows.isEmpty()) throw changed("今回の受付がありません");
        CounterSessionService.lockCustomerRows(jdbc,number(rows.getFirst().get("customer_id")));
        var row=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",session).getFirst();
        if(request==null || actor==null || !List.of("ADMIN","OPERATOR").contains(actor.role())
                || !Objects.equals(actor.operatorId(),row.get("operator_id")) || !Objects.equals(request.pcTabKey(),row.get("pc_tab_key")))
            throw new ForbiddenOperationException("元の操作員とタブで表示名を選んでください");
        var visitor=requireCurrent(jdbc,row);var display=object(row.get("display_json"));var previous=display.path(NAME_CHOICE);
        requireInk(jdbc,row,visitor);
        if(row.get("signed_at")==null || row.get("collected_at")==null || row.get("slip_id")!=null
                || jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,session)
                || !visitor.path("version").asText().equals(request.visitorVersion())
                || !List.of("ORDER_NAME","DOCUMENT_NAME").contains(Objects.toString(request.choice(),"")))
            throw changed("署名済みの現在の受付を受け取ってから表示名を選んでください");
        if(!Objects.equals(request.expectedChoiceVersion(),previous.path("version").asText(null)))
            throw changed("表示名の選択が更新されました。再読込してください");
        var choice=JSON.createObjectNode().put("version",UUID.randomUUID().toString()).put("choice",request.choice())
                .put("visitorVersion",request.visitorVersion()).put("name", "ORDER_NAME".equals(request.choice())
                    ? visitor.path("orderName").asText() : visitor.path("person").path("name").asText());
        display.set(NAME_CHOICE,choice);var identity=object(row.get("identity_resolution"));identity.set("nameChoice",choice.deepCopy());
        jdbc.update("UPDATE counter_sessions SET display_json=?,identity_resolution=?,updated_at=? WHERE id=?",
                display.toString(),identity.toString(),LocalDateTime.now(JST),session);
        return choice;
    }
    static void requireSlip(JdbcTemplate jdbc,UUID session,CreateSlipRequest request) {
        if(CounterTransactionProfileService.snapshotForSave(jdbc,session,request)!=null) return;
        if(!separate(jdbc,session)) return;
        requireHttpWriter(jdbc,session,request.getCounterPcTabKey());
        var visitor=requireCurrent(jdbc,session);
        var row=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?",session).getFirst();
        requireInk(jdbc,row,visitor);
        var choice=object(row.get("display_json")).path(NAME_CHOICE);
        if(row.get("signed_at")==null || row.get("collected_at")==null
                || !Objects.equals(request.getCustomerId(),visitor.path("accountId").asLong())
                || !com.scrapmetalrecycling.util.NullableJsonText.same(visitor.path("plateNo"),request.getPlateNo())
                || !"PURCHASE".equals(Objects.toString(request.getSlipType(),"").trim().toUpperCase(Locale.ROOT))
                || !choice.equals(object(row.get("identity_resolution")).path("nameChoice"))
                || !visitor.path("version").asText().equals(choice.path("visitorVersion").asText())
                || !Objects.equals(request.getCounterNameChoiceVersion(),choice.path("version").asText(null))
                || !Objects.equals(JapaneseNameNormalizer.normalize(request.getCustomerName()),JapaneseNameNormalizer.normalize(choice.path("name").asText())))
            throw changed("現在の署名と表示名の選択を確認してから保存してください");
    }
    static void recordSavedSlip(JdbcTemplate jdbc,UUID session,long slipId) {
        if(!separate(jdbc,session)) return;
        var row=jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=? FOR UPDATE",session).getFirst();
        var display=object(row.get("display_json"));var ids=display.withArray(SAVED_SLIPS);
        if(!java.util.stream.StreamSupport.stream(ids.spliterator(),false).anyMatch(id->id.asLong()==slipId)) ids.add(slipId);
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",display.toString(),session);
    }
    /**
     * 🔴 渡す前に保存した伝票は「本次の署名から保存」の一覧に入らず、本次の来店者になると結び付けが毎回断られた。
     * サーバーの事実で確かめた、同じ客の未印刷の買取で、まだどの受付にも結ばれていない伝票だけを控える。
     * 古い伝票を今回の署名へ結ばせない門（{@link #requireSavedSlip}）はそのまま。
     */
    static void recordHandoffSlips(JdbcTemplate jdbc,UUID session,List<Long> slipIds) {
        if(session==null || slipIds==null || slipIds.isEmpty()) return;
        var rows=jdbc.queryForList("SELECT display_json,customer_id FROM counter_sessions WHERE id=? FOR UPDATE",session);
        if(rows.isEmpty() || rows.getFirst().get("customer_id")==null) return;
        var display=object(rows.getFirst().get("display_json"));var ids=display.withArray(SAVED_SLIPS);
        for(Long slipId:slipIds) {
            if(slipId==null || !Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM slips s WHERE s.id=? AND s.customer_id=? "
                    + "AND COALESCE(s.status,'SAVED')='SAVED' AND COALESCE(s.slip_type,'PURCHASE')='PURCHASE' "
                    + "AND NOT EXISTS(SELECT 1 FROM counter_session_slips c WHERE c.slip_id=s.id))",Boolean.class,slipId,rows.getFirst().get("customer_id")))) continue;
            ids.add(slipId);
        }
        if(!ids.isEmpty()) jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",display.toString(),session);
    }
    static void requireSavedSlip(JdbcTemplate jdbc,UUID session,long slipId) {
        if(!separate(jdbc,session)) return;
        var row=jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=? FOR UPDATE",session).getFirst();
        var ids=object(row.get("display_json")).path(SAVED_SLIPS);
        if(!ids.isArray() || !java.util.stream.StreamSupport.stream(ids.spliterator(),false).anyMatch(id->id.asLong()==slipId)) {
            // 断った記録が無く、本番 No.102801 の原因を辿れなかった
            log.warn("counter: slip={} is not in the saved list of separate-visitor session={}",slipId,session);
            throw changed("この伝票は本次の署名と表示名選択から保存されたものではありません");
        }
    }
    /** Idempotent retries return an order only through its original receipt's writer and source gates. */
    static void requireSavedSlipRetry(JdbcTemplate jdbc,long slipId,CreateSlipRequest request) {
        var rows=jdbc.queryForList("SELECT s.* FROM counter_sessions s WHERE s.slip_id=? "
                + "OR EXISTS(SELECT 1 FROM counter_session_slips cs WHERE cs.session_id=s.id AND cs.slip_id=?) "
                + "OR s.display_json::jsonb -> '"+SAVED_SLIPS+"' @> jsonb_build_array(CAST(? AS BIGINT))",slipId,slipId,slipId);
        for(var row:rows) {
            if(!separate(row)) continue;
            UUID session=(UUID)row.get("id");
            if(!session.equals(request.getCounterSessionId())) throw changed("元の受付から保存を再試行してください");
            CounterSessionService.lockCustomerRows(jdbc,number(row.get("customer_id")));
            if(!CounterTransactionProfileService.requireSavedProfile(jdbc,session,slipId,request)) requireSlip(jdbc,session,request);
            requireSavedSlip(jdbc,session,slipId);
        }
        // A new visit may not adopt an unrelated order merely by replaying its client key.
        if(separate(jdbc,request.getCounterSessionId())) {
            CounterSessionService.lockCustomerRows(jdbc,request.getCustomerId());
            if(!CounterTransactionProfileService.requireSavedProfile(jdbc,request.getCounterSessionId(),slipId,request)) requireSlip(jdbc,request.getCounterSessionId(),request);
            requireSavedSlip(jdbc,request.getCounterSessionId(),slipId);
        }
    }
    static void requireAttachedSlip(JdbcTemplate jdbc,UUID session,long slipId) {
        if(!separate(jdbc,session)) return;
        requireSavedSlip(jdbc,session,slipId);
        var slips=jdbc.queryForList("SELECT customer_id,customer_name,plate_no,slip_type,transaction_profile_choice FROM slips WHERE id=?",slipId);
        if(slips.isEmpty()) throw changed("伝票がありません");var slip=slips.getFirst();
        if(slip.get("transaction_profile_choice")!=null) {
            requireSignedSource(jdbc,session);
            var row=jdbc.queryForMap("SELECT customer_id FROM counter_sessions WHERE id=?",session);
            if(!Objects.equals(row.get("customer_id"),slip.get("customer_id"))) throw changed("元の取引先が変わりました");
            return;
        }
        var row=jdbc.queryForList("SELECT display_json,pc_tab_key FROM counter_sessions WHERE id=?",session).getFirst();
        var request=CreateSlipRequest.builder().customerId(slip.get("customer_id") instanceof Number id?id.longValue():null)
                .customerName((String)slip.get("customer_name")).plateNo((String)slip.get("plate_no")).slipType((String)slip.get("slip_type"))
                .counterPcTabKey((String)row.get("pc_tab_key"))
                .counterNameChoiceVersion(object(row.get("display_json")).path(NAME_CHOICE).path("version").asText(null)).build();
        requireSlip(jdbc,session,request);
    }
    static Map<String,Object> personal(JdbcTemplate jdbc,long id,boolean test) {
        var rows=jdbc.queryForList("SELECT name,customer_kind,invoice_registration,is_test FROM customers WHERE id=? AND merged_into_customer_id IS NULL",id);
        if(rows.isEmpty()) throw changed("PCで選んだ個人のお客様が変わりました");
        // 断る理由をそのまま言う（2026-11-01 本番: テスト受付で本番の客を選ぶと「変わりました」と出て、再試行しか出口が無かった）
        boolean testCustomer=Boolean.TRUE.equals(rows.getFirst().get("is_test"));
        if(test && !testCustomer) throw changed("テストの受付では本番のお客様を使えません。PCでテスト用のお客様を選ぶか、営業の受付で開き直してください");
        if(!test && testCustomer) throw changed("営業の受付ではテスト用のお客様を使えません。PCで本番のお客様を選び直してください");
        if(CustomerCategoryResolver.isCorporate((String)rows.getFirst().get("customer_kind"),(String)rows.getFirst().get("name"),(String)rows.getFirst().get("invoice_registration")))
            throw changed("PCで選んだお客様は法人です。PCで個人のお客様を選び直してください");
        return rows.getFirst();
    }
    private static ObjectNode source(Map<String,Object> scan) {
        var out=JSON.createObjectNode();out.set("ocr",object(scan.get("ocr_json")));
        for(String field:List.of("source","side","ocr_status","doc_no","doc_type","attached_customer_id","attached_contact_id","attached_by_name","is_test"))
            out.set(field,JSON.valueToTree(scan.get(field)));
        out.put("documentExpiresOn",Objects.toString(scan.get("expires_on"),null));
        try {out.put("imageDigest",HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest((byte[])scan.get("image_bytes"))));}
        catch(Exception ex) {throw changed("今回の証明書画像がありません");}
        // Compare the same JSON representation restored from the persisted visitor snapshot.
        return object(out.toString());
    }
    static ObjectNode object(Object raw) {
        if(raw instanceof JsonNode n) return n instanceof ObjectNode o?o.deepCopy():JSON.createObjectNode();
        try {var node=raw==null?null:JSON.readTree(raw.toString());return node instanceof ObjectNode o?o:JSON.createObjectNode();}
        catch(Exception ex) {throw changed("受付資料を読み取れません");}
    }
    private static long number(Object value) {return value instanceof Number n?n.longValue():-1;}
    private static CustomerIdDocumentService.IdDocumentException changed(String message) {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT,"COUNTER_VISITOR_CHANGED",message);
    }
}
