package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CustomerDocumentResolution;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.List;
import java.util.UUID;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.HashSet;
import java.time.LocalDateTime;
import java.time.ZoneId;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Service
@RequiredArgsConstructor
public class CustomerDocumentResolutionService {
    /** 署名済み・印刷前で内容が同じ（平板は署名し直さずに明細へ戻る） */
    public static final String SIGNED_UNCHANGED="COUNTER_SIGNED_UNCHANGED";
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final ZoneId JST=ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final CounterIdentityService identities;
    private final CustomerService customers;
    private final CustomerIdDocumentIntakeService intakes;
    private final CounterIdentityExclusionService exclusions;

    @Transactional
    public CustomerDocumentResolution resolve(UUID deviceId, CustomerDocumentResolution.Request request) {
        if (request==null || request.sessionId()==null || deviceId==null || request.intakeSha256()==null)
            throw new IllegalArgumentException("現在の受付と証明書を指定してください");
        if (!TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("証明書の引き当てにはトランザクションが必要です");
        // Match the customer-first order used by merge/collect. Read without row locks,
        // reserve possible customers in ascending order, then revalidate the live source.
        var initialVisits=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=?",request.sessionId(),deviceId);
        if (initialVisits.isEmpty()) throw new IllegalArgumentException("この受付端末の受付ではありません");
        var initial=initialVisits.getFirst();
        if (!(initial.get("intake_id") instanceof Number initialIntake) || initialIntake.longValue()!=request.intakeId())
            throw new IllegalStateException("今回の証明書が変わりました");
        var initialScans=jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=?",request.intakeId());
        if (initialScans.isEmpty()) throw new IllegalStateException("今回の証明書が見つかりません");
        var initialScan=initialScans.getFirst();
        var initialProbe=IdDocumentOcrJson.probe(initialScan.get("ocr_json"),request.declared()==null ? null : text(request.declared(),"name",120));
        boolean initialTest=Boolean.TRUE.equals(initial.get("test_mode"));
        String documentNumber=CounterDocumentMatch.stableDocumentNumber(initialProbe);
        if (documentNumber!=null)
            jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 102021))",Object.class,
                    "customer-document-number:"+initialTest+":"+documentNumber);
        if (initialProbe.hasMaterial())
            jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 102021))",Object.class,
                    "customer-document-resolution:"+initialTest+":"+initialProbe.birthDate());
        var initialEvidence=identities.automaticEvidence(initialProbe,CounterVisitPlate.of(initial),initialTest);
        Set<Long> lockedCustomers=candidateIds(initialEvidence);
        addCustomer(lockedCustomers,initial.get("customer_id"));
        addCustomer(lockedCustomers,initialScan.get("attached_customer_id"));
        Long initialPicked=pickedCustomerId(initial,object(initial.get("display_json")));
        if (initialPicked!=null) lockedCustomers.add(initialPicked);
        CounterSessionService.lockCustomerRows(jdbc,lockedCustomers.toArray(Long[]::new));
        var visits=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? FOR UPDATE",request.sessionId(),deviceId);
        if (visits.isEmpty()) throw new IllegalArgumentException("この受付端末の受付ではありません");
        var visit=visits.getFirst();
        CounterDocumentCustomerChoiceService.requireAgentSource(jdbc,visit,request.operatorDocumentChoiceVersion(),false);
        CounterDocumentCustomerChoiceService.requireChoiceProfileEditable(jdbc,visit,true);
        CounterSessionService.requirePurchaseMode(jdbc,request.sessionId(),deviceId);
        if (!"IN_PROGRESS".equals(visit.get("status")) || !((java.sql.Timestamp)visit.get("expires_at")).toLocalDateTime().isAfter(LocalDateTime.now(JST))
                || CounterQuickVisitService.QUICK.equals(visit.get("reception_mode")))
            throw new IllegalStateException("この受付では証明書の引き当てを変更できません");
        /* 🔴 印刷済みは変えさせない（#58）。署名済み・印刷前は、客が直していれば確定（confirm）が既に署名を無効にしている。
           ここで署名がまだ生きている ＝ 内容は同じ —— 引き当てをやり直さない（PC が決めた客を動かさない）。
           平板はこの符号を見て署名し直さずに明細へ戻る（2026-10-14） */
        CounterSignatureRevision.requireNotAttached(jdbc,visit);
        if (CounterSignatureRevision.touched(jdbc,visit))
            throw new com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.CONFLICT,
                    SIGNED_UNCHANGED,"署名済みの内容から変わっていません");
        if (!(visit.get("intake_id") instanceof Number intake) || intake.longValue()!=request.intakeId())
            throw new IllegalStateException("今回の証明書が変わりました");
        var scans=jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=? FOR UPDATE",request.intakeId());
        if (scans.isEmpty()) throw new IllegalStateException("今回の証明書が見つかりません");
        var scan=scans.getFirst();
        boolean testMode=Boolean.TRUE.equals(visit.get("test_mode"));
        if (!Objects.equals(scan.get("sha256"),request.intakeSha256()) || !"FRONT".equals(scan.get("side"))
                || testMode!=Boolean.TRUE.equals(scan.get("is_test")))
            throw new IllegalStateException("今回の証明書の版または対象が変わりました");
        var display=object(visit.get("display_json"));
        var selection=display.path("partySelection");
        JsonNode declared=request.declared();
        if (declared instanceof ObjectNode raw) {
            // 効かない「とばした」印を落としてから比べる・凍結する（OCR 平板 v3.2 T2a）。
            // 🔴 本人確認が要る受付では confirm と同じく客の「とばす」は効かず、係員の放行・主档の住所だけが空を許す（2026-10-11）
            ObjectNode honoured=raw.deepCopy();
            CounterPartyRegistrationService.applyContactRules(honoured,display,
                    CounterPartyRegistrationService.addressOnFile(jdbc,selection,request.sessionId()),false);
            declared=honoured;
        }
        if(display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)
                && (!request.operatorDocumentChoiceVersion().equals(display.path(CounterDocumentCustomerChoiceService.CONFIRMED_VERSION).asText())
                || !selection.path("confirmed").asBoolean() || declared==null
                || !CounterPartyRegistrationService.confirmedPerson(declared,selection.path("kind").asText()).equals(selection.path("person"))))
            throw new com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.CONFLICT,
                    "COUNTER_DOCUMENT_CHOICE_CHANGED","現在のPC指定で本人資料を確認してから証明書を再確認してください");
        if (selection.path("confirmed").asBoolean() && declared!=null) {
            for (String field:List.of("name","address","phone"))
                if (!Objects.equals(selection.path("person").path(field).asText(),declared.path(field).asText()))
                    throw new IllegalStateException("今回確認した資料が変わりました");
        }
        // 裁定 96: 同じ証件で既に替えた受付の再送（応答が失われた等）。判定し直すと B が「PC の選んだ人」になり「A に戻す」が消える
        var settled=settledSwap(request,visit);
        if (settled!=null) return settled;
        if ("CORPORATE".equals(selection.path("kind").asText()) || "CORPORATE".equals(display.path("partyKind").asText()))
            return result(request,CustomerDocumentResolution.State.NEEDS_CHOICE,null,null,null,"会社の担当者は会社の受付で確かめてください",List.of());
        var ocr=object(scan.get("ocr_json"));
        String declaredName=declared==null ? null : text(declared,"name",120);
        var probe=IdDocumentOcrJson.probe(scan.get("ocr_json"),declaredName);
        boolean material="DONE".equals(scan.get("ocr_status")) && ocr.path("isReadable").asBoolean() && probe.hasMaterial();
        if (!material) return result(request,CustomerDocumentResolution.State.INCOMPLETE,null,null,null,"証明書の読み取り情報が不足しています",List.of());
        String ocrName=ocr.path("name").asText(null);
        boolean confirmedCorrection=selection.path("confirmed").asBoolean() && declared!=null;
        if (confirmedCorrection)
            CounterPartyRegistrationService.confirmedPerson(declared,selection.path("kind").asText("INDIVIDUAL"));
        // The canonical person was confirmed by the current registration service and
        // checked against this request above. Do not let a raw OCR error veto that correction.
        if (!confirmedCorrection && declaredName!=null && ocrName!=null && !ocrName.isBlank()
                && !CounterDocumentMatch.legacyNameCompatible(ocrName,declaredName)
                && !CounterDocumentMatch.legacyNameCompatible(declaredName,ocrName))
            return recordNeedsChoice(visit,deviceId,result(request,CustomerDocumentResolution.State.NEEDS_CHOICE,null,null,null,"今回の申告氏名と証明書の氏名が一致しません",List.of()),List.of());
        Long picked=pickedCustomerId(visit,display);
        var rawEvidence=identities.automaticEvidence(probe,CounterVisitPlate.of(visit),testMode);
        /* 🔴 P0 B（大王 2026-10-10「「別の方」要跨来店记住」）: 以前この証件で「別の方」と決めた客は、<b>不確かな候補からだけ</b>外す。
           証件で確かに当たる客（matches）は外さない（A 審 P2-4）。車号＋姓の自動認定（規則 R）にも使わせない（下の rejectedAuto） */
        var excluded=exclusions.excludedFor(exclusions.keys(probe,declaredName));
        var evidence=excluded.isEmpty() ? rawEvidence : new CounterIdentityService.AutomaticEvidence(rawEvidence.matches(),
                rawEvidence.possibleIds().stream().filter(id->!excluded.contains(id)).toList(),rawEvidence.truncated(),
                rawEvidence.legacyPossibleIds().stream().filter(id->!excluded.contains(id)).toList());
        var currentCustomers=candidateIds(rawEvidence);
        addCustomer(currentCustomers,visit.get("customer_id"));
        addCustomer(currentCustomers,scan.get("attached_customer_id"));
        if (picked!=null) currentCustomers.add(picked);
        if (!lockedCustomers.containsAll(currentCustomers) || initialTest!=testMode
                || !Objects.equals(initialProbe.birthDate(),probe.birthDate())
                || !Objects.equals(documentNumber,CounterDocumentMatch.stableDocumentNumber(probe)))
            return recordNeedsChoice(visit,deviceId,result(request,CustomerDocumentResolution.State.NEEDS_CHOICE,null,null,null,
                    "取引先または証明書が更新されました。今回の資料を再確認してください",currentCustomers.stream().sorted().toList()),List.of());
        // Matching is not profile confirmation. Only the same required fields as confirm()
        // may freeze the canonical declaration or permit creation of a new master.
        ObjectNode confirmedPerson=null;
        if (declared!=null) {
            for (var field:List.of("name","address","phone","occupation"))
                text(declared,field,"address".equals(field) ? 500 : "name".equals(field) ? 120 : "phone".equals(field) ? 50 : 40);
            if (CounterPartyRegistrationService.personComplete(declared))
                confirmedPerson=CounterPartyRegistrationService.confirmedPerson(declared,selection.path("kind").asText("INDIVIDUAL"));
        }
        boolean complete=confirmedPerson!=null && declaredName.codePoints().anyMatch(Character::isLetter)
                && ocrName!=null && ocrName.codePoints().anyMatch(Character::isLetter)
                // 住所を「とばした」便は住所を見ない。証件（OCR）の住所で埋めることもしない（A 事前審査 10-10 ②・主档／申告へ書かない）
                && (CounterPartyRegistrationService.skipped(declared,"address") || (text(declared,"address",500)!=null && probe.address()!=null))
                && probe.docType()!=null;
        // 「別の人」で外した客はこの受付では自動認定しない（次回来店では除外しない・A 審 (f)）。手選びの候補には残る
        var rejectedAuto=new HashSet<Long>();
        object(visit.get("identity_resolution")).path("rejectedAutoCustomerIds").forEach(n->{if(n.canConvertToLong()) rejectedAuto.add(n.asLong());});
        rejectedAuto.addAll(excluded);
        var plateSurname=CounterDocumentChoiceEligibility.plateSurnameAuto(jdbc,evidence,probe,CounterVisitPlate.of(visit),testMode)
                .stream().filter(id->!rejectedAuto.contains(id)).toList();
        // PC がこの受付で実際に選べる候補。0 人なら「選べない選択頁」の死路を作らない（Q-20261008-07）
        var pickable=CounterDocumentChoiceEligibility.candidates(jdbc,evidence,probe,CounterVisitPlate.of(visit),testMode);
        var judged=DocumentResolutionPolicy.decide(material,complete,evidence,picked,operatorAttachedCustomer(jdbc,request.intakeId()),plateSurname,pickable,
                CounterDocumentChoiceEligibility.plateSurnameExactFull(jdbc,plateSurname,probe));
        // 裁定 96: 個人の買取で氏名が本当に違うときだけ、A のまま止めず証件の人へ替える。PC は「A に戻す」で戻せる
        var swap=request.currentVisitOnly() && picked!=null && confirmedCorrection && complete
                && "STANDARD".equals(visit.get("reception_mode")) && !"SALE".equals(display.path("mode").asText())
                && !display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION) && !CounterSeparateVisitorService.separate(visit)
                && CounterSeparateVisitorService.accountIsPlainPerson(jdbc,picked)
                && CounterSeparateVisitorService.nameDiffers(jdbc,display,picked,confirmedPerson)
                && !(scan.get("attached_customer_id") instanceof Number)
                ? DocumentResolutionPolicy.pickedIsSomeoneElse(judged,evidence,picked,plateSurname) : null;
        var decision=swap!=null ? swap : judged;
        // A confirmed current visit may be signed even when the selected account has
        // no unique archived proof. Keep that source receipt-only; never claim ONE,
        // attach a customer document, or bypass the later PC transaction-profile choice.
        if(swap==null && request.currentVisitOnly() && picked!=null && confirmedCorrection && complete
                && (decision.action()==DocumentResolutionPolicy.Action.NEEDS_CHOICE
                    || CounterSeparateVisitorService.differentProfile(jdbc,display,picked,confirmedPerson))
                && !display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)) {
            CounterSeparateVisitorService.record(jdbc,visit,scan,display,picked,confirmedPerson);
            return result(request,CustomerDocumentResolution.State.VISIT_ONLY,picked,null,"CURRENT_VISIT",
                    "本次の来店者資料はこの受付に保管します。伝票の表示名は操作員が選択します",List.of());
        }
        /* 🔴 P0 A（大王 2026-10-10 08:19「客人先签字，打印前在电脑上认人，没认的单不让打印」・09-19 段序の裁定済み例外）:
           認人が決まらず、PC も誰も選んでいない受付は、客が資料を確認し終えていれば署名へ進める。証件はまだ誰にも挂けず、
           誰かは PC が印刷前に決める（CounterPendingIdentityService）。PC が選んでいる受付は従来の本次来店者（上）。法人は対象外（上で返している） */
        if (decision.action()==DocumentResolutionPolicy.Action.NEEDS_CHOICE && request.currentVisitOnly() && picked==null
                && confirmedCorrection && complete && !display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)
                && operatorAttachedCustomer(jdbc,request.intakeId())==null && scan.get("attached_customer_id")==null) {
            CounterPendingIdentityService.record(jdbc,visit,scan,confirmedPerson,selection.path("kind").asText("INDIVIDUAL"),
                    decision.reason(),decision.candidateIds(),pickable);
            return result(request,CustomerDocumentResolution.State.VISIT_PENDING,null,null,CounterPendingIdentityService.OUTCOME,
                    "署名の後、お客様の確認は係員が行います",decision.candidateIds());
        }
        if (decision.action()==DocumentResolutionPolicy.Action.NEEDS_CHOICE)
            return recordNeedsChoice(visit,deviceId,result(request,CustomerDocumentResolution.State.NEEDS_CHOICE,
                    null,null,null,decision.reason(),decision.candidateIds()),
                    pickable);
        if (decision.action()==DocumentResolutionPolicy.Action.INCOMPLETE)
            return result(request,CustomerDocumentResolution.State.INCOMPLETE,null,null,null,decision.reason(),decision.candidateIds());
        Long customerId=decision.customerId();
        boolean created=decision.action()==DocumentResolutionPolicy.Action.NEW_READY;
        String undoOldName=null; boolean undoRenamed=false; Long undoFormerId=null; ObjectNode undoPlate=null;
        Map<String,Object> priorMaster=created ? Map.of() : jdbc.queryForMap("SELECT name_kana,pinyin,pinyin_initial,id_document_copied_at::text AS id_document_copied_at,id_document_copied_by,id_document_type FROM customers WHERE id=?",customerId);
        if (created) {
            String plateNo=newCustomerPlateNo(visit,display),region=display.path("plateRegion").asText(null),
                    plateClass=display.path("plateClass").asText(null),kana=display.path("plateKana").asText(null);
            /* 🔴 2026-10-22 から無図の主档は候補に数えないので、同じ車号・同じ氏名の無図の主档がいても（規則 R を取り消した後など）ここへ来る。
               そのまま作ると一意索引に当たって登録が止まる —— PC の「新しいお客様」と同じく主档に車号を持たせない（宁可错了，也不能挡营业） */
            if (plateKeyTaken(jdbc,plateNo,region,plateClass,kana,declaredName)) { plateNo=null; region=null; plateClass=null; kana=null; }
            var dto=CustomerDTO.builder().name(declaredName).address(text(declared,"address",500))
                    .phone(text(declared,"phone",50)).birthDate(probe.birthDate()).plateNo(plateNo)
                    .plateRegion(region).plateClass(plateClass)
                    .plateKana(kana).customerKind("SOLE_PROPRIETOR".equals(selection.path("kind").asText()) ? "SOLE_PROPRIETOR" : "INDIVIDUAL").build();
            customerId=customers.create(dto).getId();
            jdbc.update("UPDATE customers SET is_test=? WHERE id=?",testMode,customerId);
        } else {
            var current=jdbc.queryForList("SELECT name,customer_kind,invoice_registration,is_test FROM customers WHERE id=? AND merged_into_customer_id IS NULL",customerId);
            if (current.isEmpty() || testMode!=Boolean.TRUE.equals(current.getFirst().get("is_test"))
                    || CustomerCategoryResolver.isCorporate((String)current.getFirst().get("customer_kind"),(String)current.getFirst().get("name"),(String)current.getFirst().get("invoice_registration")))
                throw new IllegalStateException("一致した取引先が変わりました");
            String old=(String)current.getFirst().get("name");
            // Full current confirmation may expand a legacy surname; never shorten or replace an unrelated name.
            // 車号＋姓の機械認定（PLATE_SURNAME）では<b>語の境界が成り立つときだけ</b>広げる（林→林田 太郎 にしない・A 審 4)）
            boolean expand=DocumentResolutionPolicy.PLATE_SURNAME.equals(decision.basis())
                    ? com.scrapmetalrecycling.util.CounterSurname.expandsAtWordBoundary(old,declaredName)
                    : CounterDocumentMatch.legacyNameCompatible(old,declaredName);
            if (confirmedPerson!=null && !declaredName.equals(old) && expand) {
                long formerBefore=jdbc.queryForObject("SELECT COALESCE(MAX(id),0) FROM customer_former_identities WHERE customer_id=?",Long.class,customerId);
                customers.update(customerId,CustomerDTO.builder().name(declaredName).build(),(String)visit.get("operator_name"));
                undoOldName=old; undoRenamed=true;
                // 取消（「別の人」）が<b>この 1 行だけ</b>を id で消せるように、認定が作った旧名の行を控える（名前では探さない）
                var formerRows=jdbc.queryForList("SELECT id FROM customer_former_identities WHERE customer_id=? AND id>? ORDER BY id",Long.class,customerId,formerBefore);
                if (formerRows.size()==1) undoFormerId=formerRows.getFirst();
            }
            undoPlate=takeTodaysPlate(customerId,display,visit.get("plate_no"),(String)visit.get("operator_name"));
        }
        if (scan.get("attached_customer_id") instanceof Number attached && attached.longValue()!=customerId)
            throw new IllegalStateException("この証明書は別のお客様へ紐付け済みです");
        var actor=new CurrentActor(visit.get("operator_id") instanceof Number operator ? operator.longValue() : null,
                null,(String)visit.get("operator_name"),null,Set.of());
        long documentId=intakes.attach(customerId,null,request.intakeId(),actor);
        if (documentId==0) throw new IllegalStateException("紐付け先の証明書が見つかりません");
        var out=result(request,created ? CustomerDocumentResolution.State.CREATED : CustomerDocumentResolution.State.EXISTING,
                customerId,documentId,decision.basis(),decision.reason(),decision.candidateIds());
        var resolution=JSON.createObjectNode().put("outcome","ONE").put("customerId",customerId).put("reason",decision.reason());
        if (swap!=null) resolution.set(CounterSeparateVisitorService.SWAPPED_FROM,CounterSeparateVisitorService.swappedFrom(picked,created,display.path("name").asText(null)));
        else if (picked!=null) resolution.put("pickedCustomerId",picked);
        resolution.set("documentResolution",JSON.valueToTree(out));
        if (DocumentResolutionPolicy.PLATE_SURNAME.equals(decision.basis())) {
            // 「別の人」（A 審 2026-10-08 (c)）: 認定と<b>同じ取引</b>で取消の控えを残す。無ければ取消は 409
            var undo=resolution.putObject("autoUndo");
            // 取消が元へ戻せるように、認定が書き換える列の「前の値」を控える（名前の読み・証件の標記）
            var prior=undo.putObject("prior");
            for (String column : List.of("name_kana","pinyin","pinyin_initial","id_document_copied_by","id_document_type")) {
                Object value=priorMaster.get(column); if (value==null) prior.putNull(column); else prior.put(column,value.toString());
            }
            Object copiedAt=priorMaster.get("id_document_copied_at"); if (copiedAt==null) prior.putNull("id_document_copied_at"); else prior.put("id_document_copied_at",copiedAt.toString());
            undo.put("customerId",customerId).put("documentId",documentId).put("intakeId",request.intakeId())
                .put("intakeSha256",request.intakeSha256()).put("renamed",undoRenamed);
            if (undoRenamed) {undo.put("oldName",undoOldName).put("newName",declaredName);}
            if (undoFormerId!=null) undo.put("formerIdentityId",undoFormerId);
            if (undoPlate!=null) undo.set("plate",undoPlate);
        }
        ObjectNode selected=selection.isObject() ? (ObjectNode)selection.deepCopy() : JSON.createObjectNode();
        if (!selected.hasNonNull("kind")) selected.put("kind","INDIVIDUAL");
        selected.put("personalCustomerId",customerId);
        if (swap!=null) {
            selected.put("pcCustomerId",customerId);
            if (display.has("pcCustomerId")) display.put("pcCustomerId",customerId);
            CounterSeparateVisitorService.nameOrderAfter(jdbc,display,customerId,(String)visit.get("plate_no"));
        } else if (!selected.has("pcCustomerId")) {if (picked==null) selected.putNull("pcCustomerId"); else selected.put("pcCustomerId",picked);}
        ObjectNode submitted=object(visit.get("submitted_json"));
        if (confirmedPerson!=null && !selection.path("confirmed").asBoolean()) {
            selected.put("confirmed",true);selected.set("person",confirmedPerson);
            ObjectNode normalized=object(declared);
            normalized.put("registrationKind",selected.path("kind").asText());
            normalized.remove(List.of("party","company","contact"));
            submitted.set("declared",normalized);
        }
        display.set("partySelection",selected);
        jdbc.update("UPDATE counter_sessions SET customer_id=?,identity_resolution=?,display_json=?,submitted_json=?,updated_at=? WHERE id=?",
                customerId,resolution.toString(),display.toString(),confirmedPerson!=null && !selection.path("confirmed").asBoolean()
                        ? submitted.toString() : visit.get("submitted_json"),LocalDateTime.now(JST),request.sessionId());
        return out;
    }

    /** Persist the current failure for PC recovery; no archive, master or positive identity proof is written. */
    private CustomerDocumentResolution recordNeedsChoice(Map<String,Object> visit,UUID device,CustomerDocumentResolution result,List<Long> allowed) {
        var resolution=object(visit.get("identity_resolution"));
        resolution.put("outcome","AMBIGUOUS");resolution.remove(List.of("customerId","hints"));
        Long picked=pickedCustomerId(visit,object(visit.get("display_json")));
        if(picked==null) resolution.remove("pickedCustomerId"); else resolution.put("pickedCustomerId",picked);
        resolution.put("reason",result.reason());
        resolution.set("candidates",JSON.valueToTree(result.candidateIds()));
        resolution.set("documentResolution",JSON.valueToTree(result));
        resolution.set("operatorChoiceCandidateIds",JSON.valueToTree(allowed));
        // Existing binder/formal-writer guards preserve this negative state until an audited choice is resolved.
        resolution.put("operatorChoiceRecheckRequired",true);
        jdbc.update("UPDATE counter_sessions SET identity_resolution=?,updated_at=? WHERE id=? AND device_id=? AND intake_id=?",
                resolution.toString(),LocalDateTime.now(JST),visit.get("id"),device,result.intakeId());
        return result;
    }

    private static Set<Long> candidateIds(CounterIdentityService.AutomaticEvidence evidence) {
        Set<Long> ids=new HashSet<>(evidence.possibleIds());
        evidence.matches().forEach(match->ids.add(match.customerId()));
        return ids;
    }
    private static void addCustomer(Set<Long> ids,Object value) {
        if (value instanceof Number number) ids.add(number.longValue());
    }

    /** Existing authenticated PC attach is an explicit choice, not an automatic uniqueness claim.
     * An automatic attach has no actor role; an ownership column alone is never sufficient. */
    static Long operatorAttachedCustomer(JdbcTemplate jdbc,long intakeId) {
        return jdbc.queryForList("SELECT i.attached_customer_id FROM customer_id_document_intake i "
                + "JOIN customer_id_documents d ON d.customer_id=i.attached_customer_id AND d.side='FRONT' "
                + "AND d.contact_id IS NULL AND d.sha256=i.sha256 AND d.ocr_status='DONE' "
                + "WHERE i.id=? AND i.side='FRONT' AND i.ocr_status='DONE' AND EXISTS "
                + "(SELECT 1 FROM customer_id_document_audit a WHERE a.intake_id=i.id "
                + "AND a.customer_id=d.customer_id AND a.document_id=d.id AND a.action='ATTACH' "
                + "AND a.actor_operator_id IS NOT NULL AND a.actor_role IN ('ADMIN','OPERATOR'))",
                Long.class,intakeId).stream().findFirst().orElse(null);
    }

    static Long pickedCustomerId(Map<String,Object> visit,ObjectNode display) {
        JsonNode selection=display.path("partySelection");
        if (display.has("pcCustomerId")) return number(display.path("pcCustomerId"));
        if (selection.has("pcCustomerId")) return number(selection.path("pcCustomerId"));
        var resolution=object(visit.get("identity_resolution"));
        if (resolution.hasNonNull("pickedCustomerId")) return number(resolution.path("pickedCustomerId"));
        if ("ONE".equals(resolution.path("outcome").asText())) return null;
        return visit.get("customer_id") instanceof Number id ? id.longValue() : null;
    }
    private static Long number(JsonNode n) {return n.canConvertToLong() ? n.asLong() : null;}
    private static String text(JsonNode node,String key,int max) {
        String value=node==null ? "" : node.path(key).asText("").trim();
        if (value.length()>max) throw new IllegalArgumentException("入力が長すぎます");
        return value.isBlank() ? null : value;
    }
    private static ObjectNode object(Object raw) {
        if (raw instanceof ObjectNode o) return o.deepCopy();
        try {var n=raw==null ? null : JSON.readTree(raw.toString());return n instanceof ObjectNode o ? o : JSON.createObjectNode();}
        catch(Exception e) {throw new IllegalArgumentException("受付の保存データを読み取れません",e);}
    }
    /** この証件で替え終えた受付なら前回の結果を返す（何も書かない）。替えていない受付は null */
    private static CustomerDocumentResolution settledSwap(CustomerDocumentResolution.Request request,Map<String,Object> visit) {
        var identity=object(visit.get("identity_resolution"));
        var done=identity.path("documentResolution");
        if (!identity.has(CounterSeparateVisitorService.SWAPPED_FROM) || !"ONE".equals(identity.path("outcome").asText())
                || done.path("intakeId").asLong()!=request.intakeId() || !request.intakeSha256().equals(done.path("intakeSha256").asText())) return null;
        var candidates=new java.util.ArrayList<Long>();
        done.path("candidateIds").forEach(id->candidates.add(id.asLong()));
        return result(request,CustomerDocumentResolution.State.valueOf(done.path("state").asText()),
                ((Number)visit.get("customer_id")).longValue(),done.path("documentId").asLong(),
                done.path("basis").asText(null),done.path("reason").asText(null),candidates);
    }

    private static CustomerDocumentResolution result(CustomerDocumentResolution.Request r,CustomerDocumentResolution.State state,
                                                     Long customer,Long document,String basis,String reason,List<Long> candidates) {
        return new CustomerDocumentResolution(state,customer,document,r.intakeId(),r.intakeSha256(),basis,reason,candidates);
    }

    /**
     * 🔴 Q-29（大王 2026-10-08）: 新しく作る客の車号。受付の列 plate_no が空でも（PC が車号を受付作成後に入れた・列へ写されなかった）、
     * 受付の表示 JSON に車号があればそれを使う。以前は列だけを読み、本番で 47083/47088/47089 は plate_no が空の客になり、
     * 伝票に車号があるのに車号で引けなかった。どちらも無ければ null（0・空は「車号なし」＝車号として書かない）。
     */
    static String newCustomerPlateNo(java.util.Map<String, Object> visit, com.fasterxml.jackson.databind.JsonNode display) {
        // 老客を車号で探す側と同じ 1 つの規則（修法 7・{@link CounterVisitPlate}）
        Object column = visit.get("plate_no");
        return CounterVisitPlate.of(column == null ? null : column.toString(), display);
    }

    /**
     * 新しい客を作るとき、その車牌五項＋車号＋氏名が既に誰かの主档にあるか（一意索引 uk_customer_plate_full の鍵）。
     * あれば新しい客の主档に車号を持たせない —— 車号は伝票に残り、次回は証件で当たる。PostgreSQL は失敗した INSERT で取引ごと
     * 壊れるので、作る前に確かめる。PC の「新しいお客様」（{@link CounterPendingIdentityService}）と受付の自動の新客が共用する
     */
    static boolean plateKeyTaken(org.springframework.jdbc.core.JdbcTemplate jdbc, String plateNo, String region,
                                 String plateClass, String kana, String name) {
        return plateNo != null && !plateNo.isBlank() && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM customers WHERE plate_no=? AND COALESCE(plate_region,'')=? AND COALESCE(plate_class,'')=? "
                + "AND COALESCE(plate_kana,'')=? AND name IN (?,?))", Boolean.class, plateNo, java.util.Objects.toString(region, ""),
                java.util.Objects.toString(plateClass, ""), java.util.Objects.toString(kana, ""), name,
                java.util.Objects.toString(com.scrapmetalrecycling.util.JapaneseNameNormalizer.normalize(name), name)));
    }

    /**
     * 🔴 大王 10-11 裁定 3: 老客と認めたとき、<b>当日の受付の車牌詳細</b>（地名・分類番号・かな）で主档を揃える ——
     * 空欄は補い、違えば上書きする（受付の画面で操作員が入れた値が今日の車）。項目ごとに変更履歴（COUNTER_CONTACT）を残す。
     * 値の形が合わない・唯一索引の相手が居るときは<b>写さない</b>（認人は止めない）。取消（「別の人」）で戻せるよう前の値を返す。
     *
     * @return 取消の控え {@code {before:{...}, after:{...}}}。何も写さなければ null
     */
    private ObjectNode takeTodaysPlate(long customerId, JsonNode display, Object visitPlateNo, String by) {
        String region=plateText(display.path("plateRegion"));
        String plateClass=plateText(display.path("plateClass"));
        if (plateClass!=null) plateClass=plateClass.toUpperCase(java.util.Locale.ROOT);
        String kana=plateText(display.path("plateKana"));
        if (region==null && plateClass==null && kana==null) return null;
        var current=jdbc.queryForMap("SELECT plate_no,plate_region,region,plate_class,plate_kana FROM customers WHERE id=? FOR UPDATE",customerId);
        /* 🔴 A 審 #798 P1: 主档は 1 台分（車号＋地名・分類・かな）しか持たない。今日の車号が主档の車号と<b>同じ車</b>のときだけ写す ——
           別の車で来た老客（証件で認めた・車号の違う手選び）に今日の地名などを古い車号へ貼ると、実在しない車牌になる。
           主档の車号が空なら<b>写さない</b>（車号まで書き換えるのは「主档の車号を今日の車にするか」という別の判断。ここは詳細の補いだけ） */
        String todayNo=plateText(visitPlateNo);
        if (todayNo==null) todayNo=plateText(display.path("plateNo"));
        String masterNo=plateText((String)current.get("plate_no"));
        if (todayNo==null || masterNo==null || !todayNo.equals(masterNo)) return null;
        // 裁定 223〔仮番〕: PC で押した履歴の車はこの伝票だけ。档案の主車は変えない（手直し・iPad の直しは印と値が違うのでここを通らない）
        if (com.scrapmetalrecycling.util.CounterHistoryCarMark.protects(display,customerId,todayNo)) return null;
        String curRegion=plateText((String)current.get("plate_region"));
        if (curRegion==null) curRegion=plateText((String)current.get("region"));
        String curClass=plateText((String)current.get("plate_class")), curKana=plateText((String)current.get("plate_kana"));
        String nextRegion=region!=null && !region.equals(curRegion) ? region : null;
        String nextClass=plateClass!=null && !plateClass.equals(curClass) ? plateClass : null;
        String nextKana=kana!=null && !kana.equals(curKana) ? kana : null;
        if (nextRegion==null && nextClass==null && nextKana==null) return null;
        String keyRegion=nextRegion!=null ? nextRegion : (String)current.get("plate_region");
        String keyClass=nextClass!=null ? nextClass : (String)current.get("plate_class");
        String keyKana=nextKana!=null ? nextKana : (String)current.get("plate_kana");
        if (!customers.plateDetailsWritable(customerId,nextRegion,nextClass,nextKana,keyRegion,keyClass,keyKana)) return null;
        jdbc.update("UPDATE customers SET plate_region=?,region=?,plate_class=?,plate_kana=?,updated_at=? WHERE id=?",
                keyRegion,nextRegion!=null ? nextRegion : current.get("region"),keyClass,keyKana,LocalDateTime.now(JST),customerId);
        var now=LocalDateTime.now(JST);
        if (nextRegion!=null) plateHistory(customerId,"plateRegion",curRegion,nextRegion,by,now);
        if (nextClass!=null) plateHistory(customerId,"plateClass",curClass,nextClass,by,now);
        if (nextKana!=null) plateHistory(customerId,"plateKana",curKana,nextKana,by,now);
        var undo=JSON.createObjectNode();
        var before=undo.putObject("before");
        for (String column : List.of("plate_region","region","plate_class","plate_kana")) {
            Object value=current.get(column); if (value==null) before.putNull(column); else before.put(column,value.toString());
        }
        undo.putObject("after").put("plate_region",keyRegion).put("plate_class",keyClass).put("plate_kana",keyKana);
        return undo;
    }
    private void plateHistory(long customerId,String field,String from,String to,String by,LocalDateTime at) {
        var content=JSON.createObjectNode().put("field",field).put("from",from==null ? "" : from).put("to",to).put("source",CustomerService.SOURCE_COUNTER_CONTACT);
        jdbc.update("INSERT INTO customer_events (customer_id,event_type,event_content,operator_name,created_at) VALUES (?,?,?,?,?)",
                customerId,CustomerService.CONTACT_INFO_CHANGE,content.toString(),by,at);
    }
    private static String plateText(Object value) {
        String text=value instanceof JsonNode node ? (node.isTextual() ? node.asText() : null) : (String)value;
        if (text==null) return null;
        text=text.strip();
        return text.isEmpty() ? null : text;
    }
}
