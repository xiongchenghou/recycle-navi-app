package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/**
 * 🔴 P0 A「客人先签字，打印前在电脑上认人」（大王 2026-10-10 08:19・handoff/P0-COUNTER-ONE-PAGER-20261010.md 末節）。
 *
 * <p>証件の認人が決まらず PC も誰も選んでいない受付を「待認」（{@link #OUTCOME}）として記録し、客は署名へ進める。
 * 証件はまだ誰にも挂けない（customer_id も空）。誰かは PC が印刷前に決める —— 決まるまで正式保存・印刷は
 * 409 {@code COUNTER_IDENTITY_PENDING}（出口は三択で必ず在る）。取消（私ではありません・強制終了を含む）の受付は
 * 「無かった」扱いで門を掛けない。期限切れ・完了は待認を残す（A 審 P1-②）。</p>
 */
@Service
@RequiredArgsConstructor
public class CounterPendingIdentityService {
    public static final String OUTCOME = "PENDING_PC_IDENTITY";
    static final String PENDING = "pending";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final CustomerService customers;
    private final CustomerIdDocumentIntakeService intakes;
    private final CounterIdentityExclusionService exclusions;

    public record Decision(String pcTabKey, String version, String choice, Long customerId) {}

    /** PC の受付条・印刷の門が三択を出すための材料。元の操作員・元のタブだけ */
    @Transactional(readOnly = true)
    public ObjectNode context(UUID session, String tab, CurrentActor actor) {
        var row = row(session, false);
        requireOwner(row, tab, actor);
        if (!pending(row)) throw notPending();
        var identity = object(row.get("identity_resolution"));
        var pending = identity.path(PENDING);
        var out = JSON.createObjectNode().put("sessionId", session.toString()).put("version", pending.path("version").asText())
                .put("status", Objects.toString(row.get("status"), "")).put("reason", identity.path("reason").asText())
                .put("intakeId", pending.path("intakeId").asLong());   // 「今回の証件」の小図（受付の預かり）
        out.set("person", pending.path("person").deepCopy());
        var list = out.putArray("candidates");
        Set<Long> ids = new LinkedHashSet<>();
        identity.path("candidates").forEach(n -> { if (n.canConvertToLong()) ids.add(n.asLong()); });
        identity.path("operatorChoiceCandidateIds").forEach(n -> { if (n.canConvertToLong()) ids.add(n.asLong()); });
        for (Long id : ids) {
            var rows = jdbc.queryForList("SELECT c.id,c.name,c.plate_no,c.customer_kind,c.invoice_registration,"
                    + "(SELECT max(s.transaction_date)::date::text FROM slips s WHERE s.customer_id=c.id AND s.status<>'VOID') AS last_visit,"
                    + "EXISTS(SELECT 1 FROM customer_id_documents d WHERE d.customer_id=c.id AND d.contact_id IS NULL AND d.side='FRONT') AS has_front "
                    + "FROM customers c WHERE c.id=? AND c.merged_into_customer_id IS NULL", id);
            if (rows.isEmpty()) continue;
            var c = rows.getFirst();
            // 法人は「この方」で選べない（decide が COUNTER_IDENTITY_SAME_CONFLICT で断る）。直す前に保存された受付の候補に会社が残っていても並べない（大王 2026-10-18）
            if (CustomerCategoryResolver.isCorporate((String) c.get("customer_kind"), (String) c.get("name"), (String) c.get("invoice_registration"))) continue;
            list.addObject().put("customerId", id).put("name", Objects.toString(c.get("name"), ""))
                    .put("plateNo", Objects.toString(c.get("plate_no"), "")).put("lastVisit", Objects.toString(c.get("last_visit"), null))
                    .put("hasStoredFront", Boolean.TRUE.equals(c.get("has_front")))
                    .put("conflict", conflict(row, id));
        }
        return out;
    }

    /**
     * PC が誰かを決める。SAME＝この方（証件をこの客へ挂ける・主档は書き換えない）／NEW＝新しいお客様（確認済みの申告と証件で作る）。
     * 錠は「顧客 → 受付」（attach・collect と同じ順・A 審 P2-3）。
     */
    @Transactional
    public ObjectNode decide(UUID session, Decision request, CurrentActor actor) {
        if (request == null || request.choice() == null || !List.of("SAME", "NEW").contains(request.choice())
                || ("SAME".equals(request.choice()) && request.customerId() == null))
            throw new IllegalArgumentException("「この方」か「新しいお客様」を選んでください");
        var initial = row(session, false);
        requireOwner(initial, request.pcTabKey(), actor);
        Set<Long> lock = new TreeSet<>();
        object(initial.get("identity_resolution")).path("candidates").forEach(n -> { if (n.canConvertToLong()) lock.add(n.asLong()); });
        if (request.customerId() != null) lock.add(request.customerId());
        CounterSessionService.lockCustomerRows(jdbc, lock.toArray(Long[]::new));
        var row = row(session, true);
        requireOwner(row, request.pcTabKey(), actor);
        if (!pending(row)) throw notPending();
        var identity = object(row.get("identity_resolution"));
        var pending = identity.path(PENDING);
        if (!pending.path("version").asText().equals(request.version()))
            throw new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_IDENTITY_CHANGED", "受付が更新されました。読み直してください");
        long intakeId = pending.path("intakeId").asLong();
        var scans = jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=? FOR UPDATE", intakeId);
        if (scans.isEmpty() || !Objects.equals(number(row.get("intake_id")), intakeId)
                || !pending.path("sha256").asText().equals(scans.getFirst().get("sha256"))
                || scans.getFirst().get("attached_customer_id") != null)
            throw new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_IDENTITY_CHANGED", "今回の証明書が変わりました。読み直してください");
        var scan = scans.getFirst();
        boolean test = Boolean.TRUE.equals(row.get("test_mode"));
        var person = pending.path("person");
        long customerId;
        boolean created = "NEW".equals(request.choice());
        if (created) {
            var probe = IdDocumentOcrJson.probe(scan.get("ocr_json"), person.path("name").asText());
            var display = object(row.get("display_json"));
            String name = person.path("name").asText();
            String plateNo = CustomerDocumentResolutionService.newCustomerPlateNo(row, display);
            String region = display.path("plateRegion").asText(null), plateClass = display.path("plateClass").asText(null), kana = display.path("plateKana").asText(null);
            /* 🔴「新しいお客様」は必ず通す（宁可错了，也不能挡营业）。同じ車号・同じ氏名の別人こそ NEW を選ぶ典型で、
               そのまま作ると一意索引 uk_customer_plate_full に当たって 409 になる（PostgreSQL は失敗した INSERT で取引ごと壊れるので、先に確かめる）。
               当たるときは新しい客の主档に車号を持たせない —— 車号は伝票に残り、次回は証件で当たる（B）。 */
            if (CustomerDocumentResolutionService.plateKeyTaken(jdbc, plateNo, region, plateClass, kana, name)) {
                plateNo = null; region = null; plateClass = null; kana = null;
            }
            var dto = CustomerDTO.builder().name(name).address(person.path("address").asText(null))
                    .phone(person.path("phone").asText(null)).birthDate(probe.birthDate())
                    .plateNo(plateNo).plateRegion(region).plateClass(plateClass).plateKana(kana)
                    .customerKind("SOLE_PROPRIETOR".equals(pending.path("kind").asText()) ? "SOLE_PROPRIETOR" : "INDIVIDUAL").build();
            customerId = customers.create(dto).getId();
            jdbc.update("UPDATE customers SET is_test=? WHERE id=?", test, customerId);
        } else {
            customerId = request.customerId();
            var current = jdbc.queryForList("SELECT name,customer_kind,invoice_registration,is_test FROM customers WHERE id=? AND merged_into_customer_id IS NULL", customerId);
            if (current.isEmpty() || test != Boolean.TRUE.equals(current.getFirst().get("is_test"))
                    || CustomerCategoryResolver.isCorporate((String) current.getFirst().get("customer_kind"),
                        (String) current.getFirst().get("name"), (String) current.getFirst().get("invoice_registration")))
                throw new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_IDENTITY_SAME_CONFLICT",
                        "このお客様には今回の証明書を紐付けられません（法人・統合済み・テストの区分が違います）");
            if (conflict(row, customerId))
                throw new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_IDENTITY_SAME_CONFLICT",
                        "このお客様の登録証明書と今回の証明書が別人を示しています。新しいお客様として登録してください");
        }
        long documentId = intakes.attach(customerId, null, intakeId, actor);
        if (documentId == 0) throw new IllegalStateException("紐付け先の証明書が見つかりません");
        /* P0 B: NEW ＝ 不確かだった候補は「この証件の人ではない」と記録（次の来店で聞かない）。SAME ＝ その客を外す記録を取り消す */
        var keys = exclusions.keys(IdDocumentOcrJson.probe(scan.get("ocr_json"), person.path("name").asText(null)), person.path("name").asText(null));
        if (created) {
            Set<Long> others = new TreeSet<>();
            identity.path("candidates").forEach(n -> { if (n.canConvertToLong()) others.add(n.asLong()); });
            identity.path("operatorChoiceCandidateIds").forEach(n -> { if (n.canConvertToLong()) others.add(n.asLong()); });
            exclusions.record(keys, others, customerId, session, actor.operatorId());
        } else {
            exclusions.revoke(keys, customerId, "受付 " + session + " で同じ方と確認");
        }
        LocalDateTime now = LocalDateTime.now(JST);
        var resolution = JSON.createObjectNode().put("outcome", "ONE").put("customerId", customerId)
                .put("reason", created ? "署名の後、係員が新しいお客様として登録しました" : "署名の後、係員がこのお客様と確認しました")
                .put("decidedAfterSignature", true).put("decidedByOperatorId", actor.operatorId()).put("decidedAt", now.toString())
                .put("pendingVersion", pending.path("version").asText());
        resolution.set("candidates", identity.path("candidates").deepCopy());
        resolution.putObject("documentResolution").put("state", created ? "CREATED" : "EXISTING").put("customerId", customerId)
                .put("documentId", documentId).put("intakeId", intakeId).put("basis", created ? "PC_NEW_AFTER_SIGNATURE" : "PC_SAME_AFTER_SIGNATURE");
        var display = object(row.get("display_json"));
        var selection = display.path("partySelection").isObject() ? (ObjectNode) display.path("partySelection") : display.putObject("partySelection");
        selection.put("personalCustomerId", customerId);
        jdbc.update("UPDATE counter_sessions SET customer_id=?,identity_resolution=?,display_json=?,updated_at=? WHERE id=?",
                customerId, resolution.toString(), display.toString(), now, session);
        return JSON.createObjectNode().put("customerId", customerId).put("created", created).put("documentId", documentId);
    }

    /** 本次の証件と、その客の個人の控え（表）が硬く食い違うか */
    private boolean conflict(Map<String,Object> row, long customerId) {
        var scans = jdbc.queryForList("SELECT ocr_json FROM customer_id_document_intake WHERE id=?", row.get("intake_id"));
        if (scans.isEmpty()) return false;
        var person = object(row.get("identity_resolution")).path(PENDING).path("person");
        var probe = IdDocumentOcrJson.probe(scans.getFirst().get("ocr_json"), person.path("name").asText(null));
        for (var stored : jdbc.queryForList("SELECT id_birth_date,doc_no,doc_type FROM customer_id_documents "
                + "WHERE customer_id=? AND contact_id IS NULL AND side='FRONT'", customerId)) {
            LocalDate birth = stored.get("id_birth_date") instanceof java.sql.Date d ? d.toLocalDate() : null;
            if (CounterDocumentMatch.hardConflict(probe, birth, (String) stored.get("doc_no"), (String) stored.get("doc_type"))) return true;
        }
        return false;
    }

    private Map<String,Object> row(UUID session, boolean lock) {
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?" + (lock ? " FOR UPDATE" : ""), session);
        if (rows.isEmpty()) throw new ResourceNotFoundException("この受付はありません");
        return rows.getFirst();
    }
    /**
     * 誰が決めてよいか（A 審 Q2・最高指示「宁可错也不能挡营业」）: <b>元の開単タブ</b>なら操作員を問わない
     * （交代・ログインし直しで止めない。期限切れで元の操作員が居なくても止めない）。<b>管理者</b>はどのタブからでも決められる。
     * 誰が決めたかは監査（証件の ATTACH・identity_resolution.decidedBy）に残る。
     */
    private static void requireOwner(Map<String,Object> row, String tab, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !List.of("ADMIN", "OPERATOR").contains(actor.role()))
            throw new ForbiddenOperationException("操作員としてログインしてください");
        boolean sameTab = tab != null && !tab.isBlank() && tab.equals(row.get("pc_tab_key"));
        if (!sameTab && !"ADMIN".equals(actor.role()))
            throw new ForbiddenOperationException("この受付を出した開単タブで選んでください（管理者はどのタブからでも選べます）");
    }
    /**
     * 🔴 PC が署名の後に「この方です」で<b>既存の客を明示</b>した受付か（大王 10-04 問答卡 Q-20261004-MASTER-BOUNDARY・A）。
     * このときは証件の自動転記（{@link CounterIdAutoTranscribeService}）で主档を書き換えない —— 補うのは客户资料の明示保存だけ。
     * 新しいお客様（PC_NEW_AFTER_SIGNATURE）は確認済みの申告で作った客なので対象外。
     */
    public static boolean pcChoseExistingAfterSignature(String identityResolution) {
        if (identityResolution == null || identityResolution.isBlank()) return false;
        try {
            var node = JSON.readTree(identityResolution);
            return node.path("decidedAfterSignature").asBoolean(false)
                    && "PC_SAME_AFTER_SIGNATURE".equals(node.path("documentResolution").path("basis").asText());
        } catch (Exception e) {
            return false;
        }
    }
    private static CustomerIdDocumentService.IdDocumentException notPending() {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_IDENTITY_NOT_PENDING",
                "この受付はお客様の確認待ちではありません（取消・確認済み）");
    }
    private static Long number(Object raw) { return raw instanceof Number n ? n.longValue() : null; }

    /** 呼び手（resolve）が受付・証件・候補の錠を持ち、申告の確認・完全性を確かめた後でだけ呼ぶ */
    static void record(JdbcTemplate jdbc, Map<String,Object> visit, Map<String,Object> scan, ObjectNode person, String kind,
                       String reason, List<Long> candidates, List<Long> pickable) {
        var resolution = JSON.createObjectNode().put("outcome", OUTCOME).put("reason", reason);
        resolution.set("candidates", JSON.valueToTree(candidates));
        resolution.set("operatorChoiceCandidateIds", JSON.valueToTree(pickable == null ? List.of() : pickable));
        var pending = resolution.putObject(PENDING).put("version", UUID.randomUUID().toString())
                .put("sessionId", visit.get("id").toString()).put("intakeId", ((Number) scan.get("id")).longValue())
                .put("sha256", (String) scan.get("sha256")).put("kind", kind)
                .put("recordedAt", LocalDateTime.now(JST).toString());
        pending.set("person", person.deepCopy());
        jdbc.update("UPDATE counter_sessions SET identity_resolution=?,updated_at=? WHERE id=? AND intake_id=?",
                resolution.toString(), LocalDateTime.now(JST), visit.get("id"), scan.get("id"));
    }

    /** 待認か（取消の受付は待認ではない＝無かった扱い） */
    static boolean pending(Map<String,Object> row) {
        return row != null && !"CANCELLED".equals(row.get("status"))
                && OUTCOME.equals(object(row.get("identity_resolution")).path("outcome").asText());
    }

    /** 正式保存・印刷・伝票の結び付けの門。待認なら 409（画面は三択の出口を出す） */
    static void requireDecided(JdbcTemplate jdbc, UUID session) {
        if (session == null) return;
        var rows = jdbc.queryForList("SELECT status,identity_resolution FROM counter_sessions WHERE id=?", session);
        if (!rows.isEmpty() && pending(rows.getFirst())) throw pendingError();
    }

    static CustomerIdDocumentService.IdDocumentException pendingError() {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_IDENTITY_PENDING",
                "署名は済んでいます。印刷の前に、このお客様が誰かを選んでください");
    }

    static ObjectNode object(Object raw) {
        if (raw instanceof JsonNode n) return n instanceof ObjectNode o ? o.deepCopy() : JSON.createObjectNode();
        try { var n = raw == null ? null : JSON.readTree(raw.toString()); return n instanceof ObjectNode o ? o : JSON.createObjectNode(); }
        catch (Exception e) { return JSON.createObjectNode(); }
    }
}
