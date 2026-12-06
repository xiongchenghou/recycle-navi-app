package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** The authenticated PC's explicit choice of a current strong or eligible no-document personal candidate.
 * Display updates and tablet profile confirmation are deliberately not this authority. */
@Service
@RequiredArgsConstructor
public class CounterDocumentCustomerChoiceService {
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final ZoneId JST=ZoneId.of("Asia/Tokyo");
    static final String VERSION="operatorDocumentChoiceVersion";
    static final String CONFIRMED_VERSION="operatorDocumentChoiceConfirmedVersion";
    private final JdbcTemplate jdbc;
    private final CounterIdentityService identities;
    private final CustomerIdDocumentIntakeService intakes;
    private final CounterSessionService sessions;
    private final CustomerIdDocumentAuditService audit;

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Context(UUID sessionId,String pcTabKey,long intakeId,String intakeSha256,Long expectedPcCustomerId) {}
    public record Choice(String pcTabKey,long intakeId,String intakeSha256,Long expectedPcCustomerId,Long chosenCustomerId) {}

    @Transactional(readOnly=true)
    public Context context(UUID sessionId,String pcTabKey,CurrentActor actor) {
        var visit=visit(sessionId,false);
        requireEditable(visit,pcTabKey,actor);
        var scan=scan(intakeId(visit),false);
        var probe=requireSource(visit,scan);
        var evidence=identities.automaticEvidence(probe,CounterVisitPlate.of(visit),test(visit));
        if(CounterDocumentChoiceEligibility.candidates(jdbc,evidence,probe,CounterVisitPlate.of(visit),test(visit)).isEmpty())
            throw changed("今回の証明書で確かめられる候補がありません");
        return context(visit,scan);
    }

    @Transactional
    public Context choose(UUID sessionId,Choice request,CurrentActor actor) {
        if(request==null || request.chosenCustomerId()==null || request.chosenCustomerId()<=0 || request.intakeId()<=0
                || request.intakeSha256()==null || !request.intakeSha256().matches("[0-9a-f]{64}"))
            throw new IllegalArgumentException("現在の受付・証明書・選択するお客様を指定してください");
        var initial=visit(sessionId,false);
        requireEditable(initial,request.pcTabKey(),actor);
        requireVersion(initial,request);
        var initialScan=scan(request.intakeId(),false);
        var initialProbe=requireSource(initial,initialScan);
        if(!Objects.equals(request.intakeSha256(),initialScan.get("sha256"))) throw changed("今回の証明書が変わりました");
        // Share the resolver's advisory reservations and customer-first order.
        // Candidate/source changes after waiting fail closed; never add a late customer lock.
        String documentNumber=CounterDocumentMatch.stableDocumentNumber(initialProbe);
        if(documentNumber!=null) jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,102021))",Object.class,
                "customer-document-number:"+test(initial)+":"+documentNumber);
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,102021))",Object.class,
                "customer-document-resolution:"+test(initial)+":"+initialProbe.birthDate());
        Set<Long> locked=customers(initial,initialScan,identities.automaticEvidence(initialProbe,CounterVisitPlate.of(initial),test(initial)));
        locked.add(request.chosenCustomerId());
        CounterSessionService.lockCustomerRows(jdbc,locked.toArray(Long[]::new));
        var current=visit(sessionId,true);
        requireEditable(current,request.pcTabKey(),actor);
        requireVersion(current,request);
        var scan=scan(request.intakeId(),true);
        var probe=requireSource(current,scan);
        if(!Objects.equals(request.intakeSha256(),scan.get("sha256")) || test(initial)!=test(current)
                || !initialProbe.equals(probe)) throw changed("今回の証明書または申告が更新されました");
        var evidence=identities.automaticEvidence(probe,CounterVisitPlate.of(current),test(current));
        if(!locked.containsAll(customers(current,scan,evidence)) || evidence.truncated()
                || !CounterDocumentChoiceEligibility.candidates(jdbc,evidence,probe,CounterVisitPlate.of(current),test(current)).contains(request.chosenCustomerId()))
            throw changed("選択したお客様を現在の証明書で確かめられません");
        requirePersonalCustomer(request.chosenCustomerId(),test(current));
        Long owner=number(scan.get("attached_customer_id"));
        if(owner!=null && !owner.equals(request.chosenCustomerId())) throw changed("この証明書は別のお客様へ紐付け済みです");
        var display=object(current.get("display_json"));
        if(owner!=null && owner.equals(request.chosenCustomerId())) {
            if(!owner.equals(CustomerDocumentResolutionService.operatorAttachedCustomer(jdbc,request.intakeId())))
                throw changed("現在の証明書の操作員による紐付け記録を確認できません");
            if(display.hasNonNull(VERSION) && owner.equals(request.expectedPcCustomerId()))
                return context(current,scan); // True same-source retry is read-only, including after Pad resolution.
        }
        long documentId=intakes.attach(request.chosenCustomerId(),null,request.intakeId(),actor);
        // An idempotent attach cannot manufacture a missing or unattributed ATTACH audit.
        if(documentId==0 || !request.chosenCustomerId().equals(CustomerDocumentResolutionService.operatorAttachedCustomer(jdbc,request.intakeId())))
            throw changed("現在の証明書の操作員による紐付け記録を確認できません");
        // attach() preserves raw OCR fields. A corrected name without a usable number may
        // still fail the unchanged resolver against that archive; roll the entire choice back.
        var attachedEvidence=identities.automaticEvidence(probe,CounterVisitPlate.of(current),test(current));
        if(attachedEvidence.truncated() || attachedEvidence.matches().stream().noneMatch(match->match.customerId()==request.chosenCustomerId()))
            throw changed("今回の証明書の読み取り結果で選択したお客様を確かめられません。証明書を読み直してください");
        var selection=object(display.path("partySelection"));
        Long previousPerson=number(selection.path("returningPerson").path("customerId"));
        if(previousPerson==null) previousPerson=number(selection.path("personalCustomerId"));
        boolean stalePerson=previousPerson!=null && !previousPerson.equals(request.chosenCustomerId());
        if(stalePerson) {
            // Preserve typed declaration but do not carry another customer's confirmation/phone forward.
            selection.remove(List.of("returningPerson","person"));
            selection.put("confirmed",false);
        }
        selection.put("pcCustomerId",request.chosenCustomerId()).put("personalCustomerId",request.chosenCustomerId());
        if(!selection.hasNonNull("kind")) selection.put("kind","INDIVIDUAL");
        display.put("pcCustomerId",request.chosenCustomerId());
        if(display.path(CounterTransactionProfileService.SEED).path("accountId").asLong(-1)!=request.chosenCustomerId())
            CounterTransactionProfileService.seed(jdbc,display,request.chosenCustomerId(),(String)current.get("plate_no"));
        display.put(VERSION,UUID.randomUUID().toString());
        display.remove(CONFIRMED_VERSION);
        display.set("partySelection",selection);
        // The unchanged Pad resolver must produce the actual proof. Until then the
        // existing binder/formal-writer guard blocks an unresolved explicit choice.
        var pending=pending(request.chosenCustomerId());
        jdbc.update("UPDATE counter_sessions SET customer_id=?,display_json=?,identity_resolution=?,"
                +"profile_confirmed_at=CASE WHEN ? THEN NULL ELSE profile_confirmed_at END,updated_at=? WHERE id=?",
                request.chosenCustomerId(),display.toString(),pending.toString(),stalePerson,LocalDateTime.now(JST),sessionId);
        sessions.wakeWaitersAfterCommit();
        return new Context(sessionId,request.pcTabKey(),request.intakeId(),request.intakeSha256(),request.chosenCustomerId());
    }


    // ───────── 「別の人」: 車号＋姓の自動認定を取り消して選択頁へ戻す（Q-20261008-01・A 審 2026-10-08） ─────────
    public record Undo(String pcTabKey,long intakeId,String intakeSha256,Long expectedCustomerId) {}
    public record UndoResult(UUID sessionId,long intakeId,String intakeSha256,List<Long> candidateIds) {}

    @Transactional
    public UndoResult undoAutoRecognition(UUID sessionId,Undo request,CurrentActor actor) {
        if(request==null || request.expectedCustomerId()==null || request.expectedCustomerId()<=0 || request.intakeId()<=0
                || request.intakeSha256()==null || !request.intakeSha256().matches("[0-9a-f]{64}"))
            throw new IllegalArgumentException("現在の受付・証明書・認定されたお客様を指定してください");
        var initial=visit(sessionId,false);
        requireEditable(initial,request.pcTabKey(),actor);
        long customerId=undoControl(initial,request).path("customerId").asLong();
        // 顧客 → 預かり → 受付の順（認定・PC の選択・統合と同じ。後から顧客ロックを足さない）
        CounterSessionService.lockCustomerRows(jdbc,customerId);
        var scan=scan(request.intakeId(),true);
        var current=visit(sessionId,true);
        requireEditable(current,request.pcTabKey(),actor);
        var undo=undoControl(current,request);
        if(!Objects.equals(request.intakeSha256(),scan.get("sha256")) || !Objects.equals(number(scan.get("attached_customer_id")),customerId))
            throw changed("今回の証明書の紐付けが変わったため取り消せません");
        var customerRows=jdbc.queryForList("SELECT name FROM customers WHERE id=? AND merged_into_customer_id IS NULL",customerId);
        if(customerRows.isEmpty()) throw changed("認定されたお客様が統合または削除されたため取り消せません");
        boolean renamed=undo.path("renamed").asBoolean();
        String nowName=(String)customerRows.getFirst().get("name");
        if(renamed && !Objects.equals(nowName,undo.path("newName").asText()))
            throw changed("お客様の主档が更新されたため自動では戻せません。客户統合で整理してください");
        // 複写した証件は「この 1 行だけ」のとき限り消す（他に写しがある客・他の受付が採用した写しは消さない）
        long documentId=undo.path("documentId").asLong();
        var documents=jdbc.queryForList("SELECT id,side,sha256,contact_id FROM customer_id_documents WHERE customer_id=?",customerId);
        if(documents.size()!=1 || !Objects.equals(number(documents.getFirst().get("id")),documentId)
                || !"FRONT".equals(documents.getFirst().get("side")) || documents.getFirst().get("contact_id")!=null
                || !request.intakeSha256().equals(documents.getFirst().get("sha256")))
            throw changed("この証明書の写し以外が登録されているため取り消せません");
        Long adopted=jdbc.queryForObject("SELECT count(*) FROM customer_id_document_intake WHERE attached_customer_id=? AND attached_by_name=? AND sha256=? AND id<>?",
                Long.class,customerId,CounterSessionService.REUSED_FRONT_MARK,request.intakeSha256(),request.intakeId());
        if(adopted!=null && adopted>0) throw changed("この写しを別の受付が採用済みのため取り消せません");

        // 1) 監査は削除より先（document_id は削除後に SET NULL）。detail は VARCHAR(300) に収まるよう名前を切る
        String detail="別の人:自動認定取消 s="+sessionId+(renamed ? " 旧="+clip(undo.path("oldName").asText(),100)+" 新="+clip(undo.path("newName").asText(),100) : "");
        audit.record(customerId,documentId,"FRONT","DELETE",actor,detail.length()>300 ? detail.substring(0,300) : detail);
        // 2) 複写を消し、預かりの紐付けを外す
        jdbc.update("DELETE FROM customer_id_documents WHERE id=? AND customer_id=?",documentId,customerId);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=NULL,attached_at=NULL,attached_by_name=NULL WHERE id=?",request.intakeId());
        // 3) 認定が書き換えた主档の列を、控えた前の値へ戻す（customers.update は通さない＝旧名の行を新しく作らない）
        var prior=undo.path("prior");
        var now=LocalDateTime.now(JST);
        jdbc.update("UPDATE customers SET id_document_copied_at=CAST(? AS timestamp),id_document_copied_by=?,id_document_type=?,updated_at=? WHERE id=?",
                textOrNull(prior.path("id_document_copied_at")),   // TIMESTAMP（時区なし）は文字列のまま ::timestamp で戻す。Java の Timestamp を経由しない
                textOrNull(prior.path("id_document_copied_by")),textOrNull(prior.path("id_document_type")),now,customerId);
        if(renamed) {
            jdbc.update("UPDATE customers SET name=?,name_kana=?,pinyin=?,pinyin_initial=?,updated_at=? WHERE id=?",
                    undo.path("oldName").asText(),textOrNull(prior.path("name_kana")),textOrNull(prior.path("pinyin")),
                    textOrNull(prior.path("pinyin_initial")),now,customerId);
            // 認定が作った旧名の 1 行だけを id で消す（名前では探さない＝早年の同名の旧名を巻き込まない）
            if(undo.hasNonNull("formerIdentityId")) {
                int removed=jdbc.update("DELETE FROM customer_former_identities WHERE id=? AND customer_id=? AND source_customer_id=?",
                        undo.path("formerIdentityId").asLong(),customerId,customerId);
                // 控えた旧名の行がもう無い（誰かが消した）なら、ここまでの書き込みごと戻して 409（静かに 0 行で通さない）
                if(removed!=1) throw changed("認定が作った旧名の記録が見つからないため取り消せません");
            }
        }
        // 大王 10-11 裁定 3 で認定が写した当日の車牌詳細を戻す。認定の後で誰かが変えていれば（今の値が写した値でない）触らない
        var plate=undo.path("plate");
        if(plate.isObject()) {
            var before=plate.path("before");var after=plate.path("after");
            jdbc.update("UPDATE customers SET plate_region=?,region=?,plate_class=?,plate_kana=?,updated_at=? WHERE id=? "
                            + "AND plate_region IS NOT DISTINCT FROM ? AND plate_class IS NOT DISTINCT FROM ? AND plate_kana IS NOT DISTINCT FROM ?",
                    textOrNull(before.path("plate_region")),textOrNull(before.path("region")),textOrNull(before.path("plate_class")),
                    textOrNull(before.path("plate_kana")),now,customerId,
                    textOrNull(after.path("plate_region")),textOrNull(after.path("plate_class")),textOrNull(after.path("plate_kana")));
        }
        jdbc.update("INSERT INTO customer_events (customer_id,event_type,event_content,operator_name,created_at) VALUES (?,?,?,?,?)",
                customerId,"AUTO_RECOGNITION_UNDONE","{\"sessionId\":\""+sessionId+"\",\"renamed\":"+renamed+"}",actor==null ? null : actor.name(),now);

        // 4) 受付を選択頁へ戻す（候補には外した客も残す＝押し間違いで戻れる。ただしこの受付では自動認定しない）
        var probe=requireSource(current,scan);
        var evidence=identities.automaticEvidence(probe,CounterVisitPlate.of(current),test(current));
        var candidates=CounterDocumentChoiceEligibility.candidates(jdbc,evidence,probe,CounterVisitPlate.of(current),test(current));
        var resolution=object(current.get("identity_resolution"));
        var rejected=JSON.createArrayNode();
        resolution.path("rejectedAutoCustomerIds").forEach(rejected::add);
        rejected.add(customerId);
        String reason="「別の人」: 車号＋姓の自動認定を取り消しました。該当する方を選ぶか、新規として進めてください";
        var next=JSON.createObjectNode().put("outcome","AMBIGUOUS").put("reason",reason);
        next.set("candidates",JSON.valueToTree(candidates));
        next.set("hints",JSON.createArrayNode());
        next.set("rejectedAutoCustomerIds",rejected);
        next.set("operatorChoiceCandidateIds",JSON.valueToTree(candidates));
        next.put("operatorChoiceRecheckRequired",true);
        var pendingDocument=next.putObject("documentResolution");
        pendingDocument.put("state","NEEDS_CHOICE").put("intakeId",request.intakeId()).put("intakeSha256",request.intakeSha256()).put("reason",reason);
        pendingDocument.set("candidateIds",JSON.valueToTree(candidates));
        var undone=next.putObject("autoUndone");
        undone.put("customerId",customerId).put("by",actor==null ? null : actor.name()).put("at",now.toString());
        var display=object(current.get("display_json"));
        var selection=object(display.path("partySelection"));
        selection.remove("personalCustomerId");
        display.set("partySelection",selection);
        jdbc.update("UPDATE counter_sessions SET customer_id=NULL,identity_resolution=?,display_json=?,updated_at=? WHERE id=?",
                next.toString(),display.toString(),now,sessionId);
        sessions.wakeWaitersAfterCommit();
        return new UndoResult(sessionId,request.intakeId(),request.intakeSha256(),candidates);
    }

    /** 取消の控え（認定と同じ取引で書いた autoUndo）が現在の受付・証件・認定された客と一致するか。無ければ・食い違えば 409 */
    private ObjectNode undoControl(Map<String,Object> visit,Undo request) {
        var resolution=object(visit.get("identity_resolution"));
        var undo=object(resolution.path("autoUndo"));
        Long customer=number(visit.get("customer_id"));
        if(undo.isEmpty() || !"ONE".equals(resolution.path("outcome").asText())
                || !DocumentResolutionPolicy.PLATE_SURNAME.equals(resolution.path("documentResolution").path("basis").asText())
                || resolution.hasNonNull("pickedCustomerId") || customer==null
                || !customer.equals(request.expectedCustomerId()) || !customer.equals(number(undo.get("customerId")))
                || intakeId(visit)!=request.intakeId() || !Objects.equals(number(undo.get("intakeId")),request.intakeId())
                || !request.intakeSha256().equals(undo.path("intakeSha256").asText()))
            throw changed("この受付は「車号＋姓」で自動認定された状態ではないため、取り消せません");
        return undo;
    }
    private static String clip(String text,int max) {return text==null ? "" : text.length()>max ? text.substring(0,max) : text;}
    private static String textOrNull(JsonNode node) {return node==null || node.isNull() || node.isMissingNode() ? null : node.asText();}

    private void requireEditable(Map<String,Object> visit,String tab,CurrentActor actor) {
        if(actor==null || actor.operatorId()==null || !List.of("ADMIN","OPERATOR").contains(actor.role())
                || !Objects.equals(actor.operatorId(),number(visit.get("operator_id")))
                || tab==null || tab.isBlank() || !tab.equals(visit.get("pc_tab_key")))
            throw new ForbiddenOperationException("この操作員と元のタブの受付ではありません");
        var display=object(visit.get("display_json"));var selection=display.path("partySelection");
        if(!"IN_PROGRESS".equals(visit.get("status")) || !"PROFILE".equals(visit.get("step")) || !"STANDARD".equals(visit.get("reception_mode"))
                || !(visit.get("expires_at") instanceof java.sql.Timestamp expiry) || !expiry.toLocalDateTime().isAfter(LocalDateTime.now(JST))
                || visit.get("signed_at")!=null || visit.get("consent_agreed_at")!=null || visit.get("submitted_at")!=null
                || visit.get("collected_at")!=null || visit.get("slip_id")!=null
                || jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,visit.get("id"),visit.get("id")))
            throw changed("終了・署名後または期限切れの受付では取引先を変更できません");
        if("SALE".equals(display.path("mode").asText()) || "SALE".equals(display.path("slipType").asText())
                || "CORPORATE".equals(display.path("partyKind").asText())
                || !List.of("INDIVIDUAL","SOLE_PROPRIETOR").contains(selection.path("kind").asText("INDIVIDUAL"))
                || display.hasNonNull("company") || display.hasNonNull("contact") || selection.hasNonNull("companyId")
                || selection.hasNonNull("matchedContactId") || selection.path("returningPerson").hasNonNull("contactId")
                || List.of("CUSTOMER_INPUT","OPERATOR_INPUT").contains(display.path("idExitRoute").asText()))
            throw changed("この入口は証明書を使う個人の通常購入受付専用です");
        Long picked=CustomerDocumentResolutionService.pickedCustomerId(visit,display);
        if(picked!=null) requirePersonalCustomer(picked,test(visit));
        Long current=number(visit.get("customer_id"));
        if(current!=null && !current.equals(picked)) requirePersonalCustomer(current,test(visit));
    }
    private CounterDocumentMatch.Probe requireSource(Map<String,Object> visit,Map<String,Object> scan) {
        var selection=object(visit.get("display_json")).path("partySelection");
        var declared=object(visit.get("submitted_json")).path("declared");
        String name=declared.path("name").asText(null);
        if(name==null && selection.path("confirmed").asBoolean()) name=selection.path("person").path("name").asText(null);
        var probe=IdDocumentOcrJson.probe(scan.get("ocr_json"),name);
        if(!"FRONT".equals(scan.get("side")) || !"DONE".equals(scan.get("ocr_status"))
                || test(visit)!=Boolean.TRUE.equals(scan.get("is_test"))
                || !object(scan.get("ocr_json")).path("isReadable").asBoolean() || !probe.hasMaterial()
                || !(scan.get("sha256") instanceof String sha) || !sha.matches("[0-9a-f]{64}"))
            throw changed("現在の証明書の読み取り情報・版・対象を確かめてください");
        return probe;
    }
    private void requireVersion(Map<String,Object> visit,Choice request) {
        if(intakeId(visit)!=request.intakeId() || !Objects.equals(request.expectedPcCustomerId(),
                CustomerDocumentResolutionService.pickedCustomerId(visit,object(visit.get("display_json")))))
            throw changed("今回の証明書またはPCの指定が変わりました");
    }
    private void requirePersonalCustomer(long id,boolean test) {
        var rows=jdbc.queryForList("SELECT name,customer_kind,invoice_registration,is_test FROM customers WHERE id=? AND merged_into_customer_id IS NULL",id);
        if(rows.isEmpty() || test!=Boolean.TRUE.equals(rows.getFirst().get("is_test"))
                || CustomerCategoryResolver.isCorporate((String)rows.getFirst().get("customer_kind"),(String)rows.getFirst().get("name"),(String)rows.getFirst().get("invoice_registration")))
            throw changed("個人のお客様の版または対象が変わりました");
    }
    private Map<String,Object> visit(UUID id,boolean lock) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?"+(lock?" FOR UPDATE":""),id);
        if(rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        return rows.getFirst();
    }
    private Map<String,Object> scan(long id,boolean lock) {
        var rows=jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=?"+(lock?" FOR UPDATE":""),id);
        if(rows.isEmpty()) throw changed("現在の証明書が見つかりません");
        return rows.getFirst();
    }
    private Context context(Map<String,Object> visit,Map<String,Object> scan) {
        return new Context((UUID)visit.get("id"),(String)visit.get("pc_tab_key"),intakeId(visit),(String)scan.get("sha256"),
                CustomerDocumentResolutionService.pickedCustomerId(visit,object(visit.get("display_json"))));
    }
    private static Set<Long> customers(Map<String,Object> visit,Map<String,Object> scan,CounterIdentityService.AutomaticEvidence evidence) {
        Set<Long> ids=new HashSet<>(evidence.possibleIds());evidence.matches().forEach(match->ids.add(match.customerId()));
        for(Object id:new Object[]{visit.get("customer_id"),scan.get("attached_customer_id")}) {
            Long customer=number(id);if(customer!=null && customer>0) ids.add(customer);
        }
        Long picked=CustomerDocumentResolutionService.pickedCustomerId(visit,object(visit.get("display_json")));if(picked!=null) ids.add(picked);
        return ids;
    }
    private static long intakeId(Map<String,Object> visit) {Long id=number(visit.get("intake_id"));if(id==null) throw changed("今回の証明書がありません");return id;}
    private static boolean test(Map<String,Object> visit) {return Boolean.TRUE.equals(visit.get("test_mode"));}
    private static Long number(Object raw) {if(raw instanceof Number n) return n.longValue();if(raw instanceof JsonNode n && n.canConvertToLong()) return n.asLong();return null;}
    private static ObjectNode object(Object raw) {
        if(raw instanceof JsonNode node) return node instanceof ObjectNode o?o.deepCopy():JSON.createObjectNode();
        try {var node=raw==null?null:JSON.readTree(raw.toString());return node instanceof ObjectNode o?o:JSON.createObjectNode();}
        catch(Exception e) {throw changed("保存した受付資料を読み取れません");}
    }
    static ObjectNode pending(long customer) {
        var pending=JSON.createObjectNode().put("outcome","AMBIGUOUS").put("pickedCustomerId",customer)
                .put("operatorChoiceRecheckRequired",true).put("reason","今回のPC指定を現在の証明書で再確認してください");
        pending.putArray("candidates").add(customer);return pending;
    }
    static void requireAgentSource(JdbcTemplate jdbc,UUID session,UUID device,String version,boolean resolved) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? FOR UPDATE",session,device);
        if(!rows.isEmpty()) requireAgentSource(jdbc,rows.getFirst(),version,resolved);
    }
    /** Caller holds the live session lock. Legacy, never-chosen receipts retain their old contract. */
    static void requireAgentSource(JdbcTemplate jdbc,Map<String,Object> row,String version,boolean resolved) {
        var display=object(row.get("display_json"));
        if(CounterSeparateVisitorService.separate(row)) {
            if(resolved) CounterSeparateVisitorService.requireCurrent(jdbc,row);
            return;
        }
        // A recorded current exception is only a negative gate, never a PC choice or identity proof.
        if(resolved && object(row.get("identity_resolution")).path("operatorChoiceRecheckRequired").asBoolean())
            throw changed("今回の指定と証明書を確認してから署名してください");
        if(!display.hasNonNull(VERSION)) return;
        if(version==null || version.isBlank() || !version.equals(display.path(VERSION).asText()))
            throw changed("PCの指定が更新されました。現在の受付を読み直してください");
        if(resolved) {
            var proof=object(row.get("identity_resolution"));
            if(proof.path("operatorChoiceRecheckRequired").asBoolean() || !"ONE".equals(proof.path("outcome").asText())
                    || !"OPERATOR_ATTACHED".equals(proof.path("documentResolution").path("basis").asText())
                    || !version.equals(display.path(CONFIRMED_VERSION).asText()))
                throw changed("現在のPC指定で資料を確認し、証明書を再確認してください");
            CounterIdentityBinder.requireCurrentOperatorChoice(jdbc,(UUID)row.get("id"));
        }
    }
    static void requireChoiceProfileEditable(JdbcTemplate jdbc,Map<String,Object> row) {
        requireChoiceProfileEditable(jdbc,row,false);
    }
    /**
     * @param resignable 客が平板で資料を直す道（形式の選択・確定・証件の引き当て）。🔴 署名後でも印刷前なら通す ——
     *                   直したら呼ぶ側が {@link CounterSignatureRevision#voidForEdit} で署名を無効にする（大王 2026-10-14）。
     *                   PC 側の道は従来どおり署名後は止める
     */
    static void requireChoiceProfileEditable(JdbcTemplate jdbc,Map<String,Object> row,boolean resignable) {
        if(!object(row.get("display_json")).hasNonNull(VERSION) && !CounterSeparateVisitorService.separate(row)) return;
        if(resignable) {
            if(CounterSignatureRevision.attached(jdbc,row)) throw changed("署名・同意後の資料は変更できません");
            return;
        }
        if(row.get("signed_at")!=null || row.get("consent_agreed_at")!=null || row.get("submitted_at")!=null
                || row.get("collected_at")!=null || row.get("slip_id")!=null
                || jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,row.get("id"),row.get("id")))
            throw changed("署名・同意後の資料は変更できません");
    }
    static void requireSignatureSource(JdbcTemplate jdbc,UUID session,UUID device,String signedDisplay) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? FOR UPDATE",session,device);
        if(rows.isEmpty()) return;
        if(CounterSeparateVisitorService.separate(rows.getFirst())) {
            var visitor=CounterSeparateVisitorService.requireCurrent(jdbc,rows.getFirst());
            if(!visitor.equals(object(signedDisplay).path(CounterSeparateVisitorService.VISITOR)))
                throw changed("署名画面の来店者資料が変わりました");
        }
        requireAgentSource(jdbc,rows.getFirst(),object(signedDisplay).path(VERSION).asText(null),true);
    }
    private static CustomerIdDocumentService.IdDocumentException changed(String reason) {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT,"COUNTER_DOCUMENT_CHOICE_CHANGED",reason);
    }
}
