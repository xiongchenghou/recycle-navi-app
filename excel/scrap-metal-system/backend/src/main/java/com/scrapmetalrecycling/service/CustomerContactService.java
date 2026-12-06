package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactDTO;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.util.ContactDuplicates;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class CustomerContactService {
    private static final int NAME_MAX = 120;
    private static final int PHONE_MAX = 50;
    /** 更新で「空にした」と名指しできる項目（司機管理の保存）。氏名・電話は送られた値そのものを書くので要らない */
    private static final java.util.Set<String> CLEARABLE = java.util.Set.of("furigana", "birthDate");
    /** 生年月日の下限。これより古い＝打ち間違い（人の年齢としてあり得ない） */
    private static final int BIRTH_MAX_AGE = 130;

    /** 名刺由来の ocr_document_id は本人の証件保管状態ではない。画像本体は取得しない。 */
    private static final String CONTACT_COLUMNS = "SELECT c.id, c.customer_id, c.name, c.phone, c.furigana, "
            + "c.birth_date, c.is_primary, c.ocr_document_id, c.confirmed_by_name, c.confirmed_at, "
            + "c.created_at, c.updated_at, EXISTS (SELECT 1 FROM customer_id_documents d "
            + "WHERE d.customer_id = c.customer_id AND d.contact_id = c.id) AS has_id_document ";
    private static final String CONTACT_SELECT = CONTACT_COLUMNS + "FROM customer_contacts c ";
    /** 一度の問い合わせで会社・担当者ごとに集約する。画像のバイトは運ばない。 */
    private static final String CONTACT_EVIDENCE_SELECT = CONTACT_COLUMNS
            + ", owner.merged_into_customer_id IS NULL AS evidence_available, "
            + "NULLIF(BTRIM(c.phone), '') IS NOT NULL AS phone_present, "
            + "COALESCE(e.has_front, FALSE) AS has_front, COALESCE(e.has_back, FALSE) AS has_back, "
            + "e.front_ocr_status, e.front_json_present, e.front_is_test, "
            + "COALESCE(e.front_material, FALSE) AS front_material, "
            // 運転手の存档の表面の写しの氏名（確認済みの id_name、無ければ OCR）。法人の候補で「証明書：○○」に使う（大王 2026-10-13）
            + "(SELECT COALESCE(NULLIF(BTRIM(x.id_name), ''), NULLIF(BTRIM(x.ocr_json::json->>'name'), '')) FROM customer_id_documents x "
            + "WHERE x.customer_id = c.customer_id AND x.contact_id = c.id AND x.side = 'FRONT' AND NOT COALESCE(x.is_test, FALSE) "
            + "AND owner.merged_into_customer_id IS NULL ORDER BY x.created_at DESC, x.id DESC LIMIT 1) AS id_document_name, "
            // 同じ写しの生年月日（無ければ OCR の birthDate）と運転手の生年月日が両方あって食い違う（直す釦を出さない・10-10 の護栏と同じ）
            + "COALESCE((SELECT " + CustomerService.ID_BIRTH_TEXT_SQL.formatted("x") + " IS NOT NULL AND c.birth_date IS NOT NULL "
            + "AND " + CustomerService.ID_BIRTH_TEXT_SQL.formatted("x") + " <> c.birth_date::text "
            + "FROM customer_id_documents x WHERE x.customer_id = c.customer_id AND x.contact_id = c.id AND x.side = 'FRONT' "
            + "AND NOT COALESCE(x.is_test, FALSE) ORDER BY x.created_at DESC, x.id DESC LIMIT 1), FALSE) AS id_birth_conflict "
            + "FROM customer_contacts c JOIN customers owner ON owner.id = c.customer_id "
            + "LEFT JOIN LATERAL (SELECT "
            + "BOOL_OR(d.side = 'FRONT' AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0) AS has_front, "
            + "BOOL_OR(d.side = 'BACK' AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0) AS has_back, "
            + "MAX(d.ocr_status) FILTER (WHERE d.side = 'FRONT') AS front_ocr_status, "
            + "BOOL_OR(d.ocr_json IS NOT NULL) FILTER (WHERE d.side = 'FRONT') AS front_json_present, "
            + "BOOL_OR(d.is_test) FILTER (WHERE d.side = 'FRONT') AS front_is_test, "
            + "BOOL_OR(d.side = 'FRONT' AND d.ocr_status = 'DONE' AND d.ocr_json IS NOT NULL "
            + "AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0) AS front_material "
            + "FROM customer_id_documents d WHERE d.customer_id = c.customer_id AND d.contact_id = c.id "
            + "AND owner.merged_into_customer_id IS NULL) e ON TRUE ";
    /** 削除を止める参照の数（伝票は作廃も・写しはテストも数える）。1 つでもあれば「不再来了，收起」だけ */
    private static final String USAGE_SQL = "((SELECT count(*) FROM slips s WHERE s.visitor_contact_id = %1$s) "
            + "+ (SELECT count(*) FROM customer_id_documents x WHERE x.contact_id = %1$s) "
            + "+ (SELECT count(*) FROM counter_signature_revisions r WHERE r.contact_id = %1$s) "
            + "+ (SELECT count(*) FROM customer_contacts m WHERE m.merged_into_contact_id = %1$s))";
    /** 名簿の管理用の数（2026-10-31 司機管理 V12）。合併で吸収した行の写しは残った方の枚数に数える */
    private static final String MANAGE_COLUMNS = ", c.hidden_at, c.hidden_by_name, "
            + "(SELECT count(*) FROM slips s WHERE s.visitor_contact_id = c.id AND s.status <> 'VOID') AS slip_count, "
            + "(SELECT max(s.transaction_date)::date FROM slips s WHERE s.visitor_contact_id = c.id AND s.status <> 'VOID') AS last_visit, "
            + "(SELECT count(*) FROM customer_id_documents x JOIN customer_contacts m ON m.id = x.contact_id "
            + "WHERE x.customer_id = c.customer_id AND (m.id = c.id OR m.merged_into_contact_id = c.id) "
            + "AND NOT COALESCE(x.is_test, FALSE)) AS id_document_count, "
            + USAGE_SQL.formatted("c.id") + " AS usage_count ";

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    @Transactional(readOnly = true)
    public List<CustomerContactDTO> list(long customerId) {
        requireCustomer(customerId, false);
        // 🔴 合併で吸収された行は名簿に出さない（V189）。収起した行は出す（画面の「已收起」で見せ・戻せる）
        String sql = CONTACT_EVIDENCE_SELECT.replace("FROM customer_contacts c JOIN customers owner",
                MANAGE_COLUMNS + "FROM customer_contacts c JOIN customers owner");
        List<Row> rows = jdbc.query(sql + "WHERE c.customer_id = ? AND c.merged_into_contact_id IS NULL ORDER BY c.is_primary DESC, c.id",
                (rs, row) -> new Row(new CustomerContactDTO(
                        rs.getLong("id"), rs.getLong("customer_id"), rs.getString("name"),
                        rs.getString("phone"), rs.getString("furigana"), localDate(rs.getDate("birth_date")),
                        rs.getBoolean("is_primary"),
                        nullableLong(rs.getObject("ocr_document_id")), rs.getBoolean("has_id_document"), rs.getString("confirmed_by_name"),
                        rs.getTimestamp("confirmed_at") != null ? rs.getTimestamp("confirmed_at").toLocalDateTime() : null,
                        rs.getTimestamp("created_at").toLocalDateTime(), rs.getTimestamp("updated_at").toLocalDateTime(),
                        counterEvidence(rs), rs.getString("id_document_name"),
                        CustomerService.idNameRelation(rs.getString("name"), rs.getString("id_document_name"), rs.getBoolean("id_birth_conflict")),
                        null),
                        rs.getTimestamp("hidden_at") != null ? rs.getTimestamp("hidden_at").toLocalDateTime() : null,
                        rs.getString("hidden_by_name"), rs.getInt("slip_count"), localDate(rs.getDate("last_visit")),
                        rs.getInt("id_document_count"), rs.getLong("usage_count") == 0),
                customerId);
        Map<Long, Set<String>> docNos = new HashMap<>();
        jdbc.query("SELECT COALESCE(m.merged_into_contact_id, m.id) AS contact_id, BTRIM(x.doc_no) AS doc_no "
                        + "FROM customer_id_documents x JOIN customer_contacts m ON m.id = x.contact_id "
                        + "WHERE x.customer_id = ? AND x.side = 'FRONT' AND NULLIF(BTRIM(x.doc_no), '') IS NOT NULL "
                        + "AND NOT COALESCE(x.is_test, FALSE)",
                rs -> { docNos.computeIfAbsent(rs.getLong("contact_id"), k -> new HashSet<>()).add(rs.getString("doc_no")); },
                customerId);
        var duplicates = ContactDuplicates.find(rows.stream().map(r -> new ContactDuplicates.Person(r.dto().id(),
                r.dto().name(), r.dto().birthDate(), docNos.getOrDefault(r.dto().id(), Set.of()))).toList());
        return rows.stream().map(r -> {
            var dup = duplicates.get(r.dto().id());
            var manage = new CustomerContactDTO.Manage(r.hiddenAt(), r.hiddenByName(), r.slipCount(), r.lastVisit(),
                    r.idDocumentCount(), r.deletable(), dup == null ? List.of() : dup.others(),
                    dup == null ? null : dup.reason().name());
            var d = r.dto();
            return new CustomerContactDTO(d.id(), d.customerId(), d.name(), d.phone(), d.furigana(), d.birthDate(),
                    d.primary(), d.ocrDocumentId(), d.hasIdDocument(), d.confirmedByName(), d.confirmedAt(),
                    d.createdAt(), d.updatedAt(), d.counterEvidence(), d.idDocumentName(), d.idNameRelation(), manage);
        }).toList();
    }

    private record Row(CustomerContactDTO dto, LocalDateTime hiddenAt, String hiddenByName, int slipCount,
                       LocalDate lastVisit, int idDocumentCount, boolean deletable) {}

    private CustomerContactDTO.CounterEvidence counterEvidence(ResultSet rs) throws SQLException {
        // 統合済みの旧会社は既存の一覧互換を保つが、現在の材料として返さない。
        if (!rs.getBoolean("evidence_available")) return null;
        boolean material = rs.getBoolean("front_material");
        Boolean test = (Boolean) rs.getObject("front_is_test");
        return new CustomerContactDTO.CounterEvidence(rs.getBoolean("has_front"), rs.getBoolean("has_back"),
                rs.getString("front_ocr_status"), (Boolean) rs.getObject("front_json_present"), test,
                rs.getBoolean("phone_present"), material && Boolean.FALSE.equals(test), material);
    }

    @Transactional
    public CustomerContactDTO create(long customerId, CustomerContactUpsertRequest request, CurrentActor actor) {
        requireCustomer(customerId, true);
        ContactValue value = normalize(request);
        if (value.primary()) demotePrimary(customerId, null);
        LocalDateTime now = LocalDateTime.now();
        Long id = jdbc.queryForObject("INSERT INTO customer_contacts "
                        + "(customer_id, name, phone, furigana, birth_date, is_primary, created_at, updated_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, customerId, value.name(), value.phone(), value.furigana(), value.birthDate(),
                value.primary(), now, now);
        CustomerContactDTO created = get(customerId, id);
        audit(customerId, id, "CREATE", actor, null, created);
        return created;
    }

    @Transactional
    public CustomerContactDTO confirmBusinessCard(long customerId, String rawSide,
                                                   CustomerContactUpsertRequest request, CurrentActor actor) {
        requireCustomer(customerId, true);
        String side = rawSide == null ? "" : rawSide.trim().toUpperCase();
        if (!side.equals("FRONT") && !side.equals("BACK")) throw new IllegalArgumentException("名刺の面が正しくありません");
        BusinessCardDocument document = jdbc.query("SELECT id, ocr_status, ocr_json FROM customer_id_documents "
                                + "WHERE customer_id = ? AND side = ?",
                        (rs, row) -> new BusinessCardDocument(rs.getLong("id"), rs.getString("ocr_status"), rs.getString("ocr_json")),
                        customerId, side).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("名刺画像が見つかりません"));
        if (!"DONE".equals(document.status()) || document.ocrJson() == null) {
            throw new IllegalArgumentException("名刺の読取がまだ完了していません");
        }
        IdDocumentOcrClient.OcrFields fields;
        try { fields = json.readValue(document.ocrJson(), IdDocumentOcrClient.OcrFields.class); }
        catch (JsonProcessingException e) { throw new IllegalStateException("名刺の読取結果を読み込めません", e); }
        if (!"名刺".equals(fields.docType())) throw new IllegalArgumentException("この画像は名刺として認識されていません");

        String requestedName = request != null ? request.name() : null;
        String requestedPhone = request != null ? request.phone() : null;
        ContactValue value = normalize(new CustomerContactUpsertRequest(
                blankToNull(requestedName) != null ? requestedName : fields.contactName(),
                requestedPhone != null ? requestedPhone : fields.phone(),
                // ⚠️ 名刺にフリガナ・生年月日は無い。画面から一緒に来たものだけ通す
                request != null ? request.furigana() : null,
                request != null ? request.birthDate() : null,
                request != null ? request.primary() : Boolean.FALSE));
        if (value.primary()) demotePrimary(customerId, null);
        LocalDateTime now = LocalDateTime.now();
        Long id = jdbc.queryForObject("INSERT INTO customer_contacts "
                        + "(customer_id, name, phone, furigana, birth_date, is_primary, ocr_document_id, ocr_source_text, "
                        + "confirmed_by_operator_id, confirmed_by_name, confirmed_at, created_at, updated_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, customerId, value.name(), value.phone(), value.furigana(), value.birthDate(),
                value.primary(), document.id(),
                document.ocrJson(), actor != null ? actor.operatorId() : null,
                actor != null ? actor.name() : null, now, now, now);
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at = COALESCE(ocr_reviewed_at, ?), "
                        + "ocr_reviewed_by = COALESCE(ocr_reviewed_by, ?) WHERE id = ?",
                now, actor != null ? actor.name() : null, document.id());
        CustomerContactDTO created = get(customerId, id);
        audit(customerId, id, "OCR_CONFIRM", actor, null, created);
        return created;
    }

    @Transactional
    public CustomerContactDTO update(long customerId, long contactId,
                                     CustomerContactUpsertRequest request, CurrentActor actor) {
        return update(customerId, contactId, request, java.util.Set.of(), actor);
    }

    @Transactional
    public CustomerContactDTO update(long customerId, long contactId, CustomerContactUpsertRequest request,
                                     java.util.Set<String> clear, CurrentActor actor) {
        requireCustomer(customerId, true);
        java.util.Set<String> toClear = clear == null ? java.util.Set.of() : clear;
        if (!CLEARABLE.containsAll(toClear)) {
            throw new IllegalArgumentException("消せる項目はフリガナと生年月日だけです");
        }
        CustomerContactDTO before = get(customerId, contactId);
        ContactValue value = normalize(request);
        if (value.primary()) demotePrimary(customerId, contactId);
        // 🔴 フリガナ・生年月日は<b>送られたときだけ</b>書く（送られない＝今の値を保つ）。連絡先の画面は氏名・電話・主担当しか
        //    送らないので、行ごと書くと電話を直しただけで生年月日が消え、司機の直接署名が止まった（Q-20261009-05 C）。
        //    消すのは clear で名指しされ、値が来なかったときだけ（司機管理で欄を空にして保存した・Codex 指摘）
        int changed = jdbc.update("UPDATE customer_contacts SET name = ?, phone = ?, "
                        + "furigana = CASE WHEN ? THEN NULL ELSE COALESCE(?, furigana) END, "
                        + "birth_date = CASE WHEN ? THEN NULL ELSE COALESCE(?, birth_date) END, "
                        + "is_primary = ?, updated_at = ? WHERE id = ? AND customer_id = ?",
                value.name(), value.phone(),
                toClear.contains("furigana") && value.furigana() == null, value.furigana(),
                toClear.contains("birthDate") && value.birthDate() == null, value.birthDate(),
                value.primary(), LocalDateTime.now(), contactId, customerId);
        if (changed != 1) throw new ResourceNotFoundException("連絡先が見つかりません: " + contactId);
        CustomerContactDTO after = get(customerId, contactId);
        audit(customerId, contactId, "UPDATE", actor, before, after);
        return after;
    }

    /**
     * 消してよいのは<b>伝票・証件の写し・署名の控え・合併で吸収した行がどれも無い</b>人だけ（2026-10-31 司機管理 V12・大王）。
     * 以前は裸の DELETE で、V109 の ON DELETE CASCADE が写しまで消し、{@code slips.visitor_contact_id} は宙に浮いていた。
     * 参照があれば 409 —— 画面は「不再来了，收起」（重複は「合併」）へ案内する。
     */
    @Transactional
    public void delete(long customerId, long contactId, CurrentActor actor) {
        requireCustomer(customerId, true);
        CustomerContactDTO before = get(customerId, contactId);
        Long usage = jdbc.queryForObject("SELECT " + USAGE_SQL.formatted("?"), Long.class, contactId, contactId, contactId, contactId);
        if (usage != null && usage > 0) {
            throw new ContactInUseException("伝票や証明書の写しがある司機は削除できません。「もう来ない」で収起してください（重複は合併）");
        }
        if (jdbc.update("DELETE FROM customer_contacts WHERE id = ? AND customer_id = ? AND merged_into_contact_id IS NULL",
                contactId, customerId) != 1) {
            throw new ResourceNotFoundException("連絡先が見つかりません: " + contactId);
        }
        audit(customerId, contactId, "DELETE", actor, before, null);
    }

    /** 「不再来了，收起」と戻す。伝票・写し・台帳は変わらない。同じ人がまた証件で来れば受付が自動で戻す（{@code ContactRestore}） */
    @Transactional
    public CustomerContactDTO setHidden(long customerId, long contactId, boolean hidden, CurrentActor actor) {
        requireCustomer(customerId, true);
        CustomerContactDTO before = get(customerId, contactId);
        LocalDateTime now = LocalDateTime.now();
        int changed = hidden
                ? jdbc.update("UPDATE customer_contacts SET hidden_at = ?, hidden_by_name = ?, updated_at = ? "
                        + "WHERE id = ? AND customer_id = ? AND hidden_at IS NULL", now, actorName(actor), now, contactId, customerId)
                : jdbc.update("UPDATE customer_contacts SET hidden_at = NULL, hidden_by_name = NULL, updated_at = ? "
                        + "WHERE id = ? AND customer_id = ? AND hidden_at IS NOT NULL", now, contactId, customerId);
        CustomerContactDTO after = get(customerId, contactId);
        if (changed == 1) audit(customerId, contactId, hidden ? "HIDE" : "RESTORE", actor, before, after);
        return after;
    }

    /** 合併の要求。picks は値が両方あって違う欄だけ要る: name / furigana / birthDate / phone → TARGET（残す方）か SOURCE */
    public record MergeRequest(Long sourceId, Map<String, String> picks) {}

    /**
     * 同じ人の 2 行を 1 人にする（2026-10-31 司機管理 V12・大王「重複は画面で 1 組ずつ合併」）。
     *
     * <p>同じ値・片方だけの値は自動で残す。両方あって違う欄は係員が選ぶ（選ばれなければ 400）。選ばれなかった値は監査の
     * {@code discarded} に残す。伝票の来た人（{@code slips.visitor_contact_id}）は残す方へ付け替える。</p>
     *
     * <p>🔴 吸収された行は消さない（{@code merged_into_contact_id} を立てて名簿から外す）。写しは担当者ごとに表・裏 1 枚
     * （V109 の一意索引）なので、残す方に無い面だけ移し、重なる面は吸収された行に残す ——
     * 消すと ON DELETE CASCADE で法定保存の写しが消える。照合は吸収された行の写しも残す方として引く。</p>
     */
    @Transactional
    public CustomerContactDTO merge(long customerId, long targetId, MergeRequest request, CurrentActor actor) {
        requireCustomer(customerId, true);
        if (request == null || request.sourceId() == null) throw new IllegalArgumentException("合併する司機を選んでください");
        long sourceId = request.sourceId();
        if (sourceId == targetId) throw new IllegalArgumentException("同じ司機どうしは合併できません");
        // 2 人を id の順に押さえる（同じ組を逆向きに同時に合併すると、互いを指し合って 2 人とも名簿から消える）
        jdbc.queryForList("SELECT id FROM customer_contacts WHERE id IN (?, ?) ORDER BY id FOR UPDATE", Long.class,
                Math.min(targetId, sourceId), Math.max(targetId, sourceId));
        CustomerContactDTO target = get(customerId, targetId);
        CustomerContactDTO source = get(customerId, sourceId);
        Map<String, String> picks = request.picks() == null ? Map.of() : request.picks();
        Map<String, Object> discarded = new LinkedHashMap<>();
        String name = (String) choose("name", "氏名", target.name(), source.name(), picks, discarded);
        String furigana = (String) choose("furigana", "フリガナ", target.furigana(), source.furigana(), picks, discarded);
        LocalDate birth = (LocalDate) choose("birthDate", "生年月日", target.birthDate(), source.birthDate(), picks, discarded);
        String phone = (String) choose("phone", "電話", target.phone(), source.phone(), picks, discarded);
        ContactValue value = normalize(new CustomerContactUpsertRequest(name, phone, furigana, birth, target.primary() || source.primary()));
        LocalDateTime now = LocalDateTime.now();

        // 先に吸収側を外す（主担当の一意索引・「合併された行は主担当にならない」CHECK）
        jdbc.update("UPDATE customer_contacts SET merged_into_contact_id = ?, merged_at = ?, is_primary = FALSE, "
                        + "hidden_at = COALESCE(hidden_at, ?), hidden_by_name = COALESCE(hidden_by_name, ?), updated_at = ? WHERE id = ?",
                targetId, now, now, actorName(actor), now, sourceId);
        // 吸収の連鎖は平らにする（照合は 1 段だけ読み替える）
        jdbc.update("UPDATE customer_contacts SET merged_into_contact_id = ?, updated_at = ? WHERE merged_into_contact_id = ?",
                targetId, now, sourceId);
        jdbc.update("UPDATE customer_contacts SET name = ?, phone = ?, furigana = ?, birth_date = ?, is_primary = ?, updated_at = ? "
                        + "WHERE id = ? AND customer_id = ?",
                value.name(), value.phone(), value.furigana(), value.birthDate(), value.primary(), now, targetId, customerId);
        int movedDocuments = jdbc.update("UPDATE customer_id_documents d SET contact_id = ? WHERE d.contact_id = ? AND d.customer_id = ? "
                        + "AND NOT EXISTS (SELECT 1 FROM customer_id_documents t WHERE t.customer_id = d.customer_id "
                        + "AND t.contact_id = ? AND t.side = d.side)",
                targetId, sourceId, customerId, targetId);
        int repointedSlips = jdbc.update("UPDATE slips SET visitor_contact_id = ? WHERE visitor_contact_id = ?", targetId, sourceId);
        // 署名し直しの控え（V155）も残す方へ。連鎖は上で平らにしたので「残す方へ吸収された行」を全部見れば、
        // この修正の前の合併で吸収された人を指したままの控えも一緒に付け替わる（裁定 168・大王 11-01）
        int repointedRevisions = jdbc.update("UPDATE counter_signature_revisions SET contact_id = ? WHERE contact_id IN "
                + "(SELECT id FROM customer_contacts WHERE merged_into_contact_id = ? AND customer_id = ?)", targetId, targetId, customerId);
        // OCR の熟練モード（V186）の人ごとの設定・見た頁は、残す方に無いものだけ移す
        jdbc.update("UPDATE counter_voice_familiar_overrides o SET person_id = ? WHERE o.person_kind = 'CONTACT' AND o.person_id = ? "
                + "AND NOT EXISTS (SELECT 1 FROM counter_voice_familiar_overrides t WHERE t.person_kind = 'CONTACT' AND t.person_id = ?)",
                targetId, sourceId, targetId);
        jdbc.update("UPDATE counter_voice_page_seen p SET person_id = ? WHERE p.person_kind = 'CONTACT' AND p.person_id = ? "
                + "AND NOT EXISTS (SELECT 1 FROM counter_voice_page_seen t WHERE t.person_kind = 'CONTACT' AND t.person_id = ? "
                + "AND t.page = p.page)", targetId, sourceId, targetId);

        CustomerContactDTO after = get(customerId, targetId);
        Map<String, Object> beforeJson = new LinkedHashMap<>();
        beforeJson.put("target", target);
        beforeJson.put("source", source);
        Map<String, Object> afterJson = new LinkedHashMap<>();
        afterJson.put("target", after);
        afterJson.put("mergedContactId", sourceId);
        afterJson.put("discarded", discarded);
        afterJson.put("movedDocuments", movedDocuments);
        afterJson.put("repointedSlips", repointedSlips);
        afterJson.put("repointedRevisions", repointedRevisions);
        audit(customerId, targetId, "MERGE", actor, beforeJson, afterJson);
        return after;
    }

    /** 同じ値・片方だけの値は自動。両方あって違えば picks（TARGET / SOURCE）。選ばれなかった値は discarded へ */
    private static Object choose(String field, String label, Object target, Object source,
                                 Map<String, String> picks, Map<String, Object> discarded) {
        if (blank(source) || same(target, source)) return target;
        if (blank(target)) return source;
        String pick = picks.get(field);
        if ("SOURCE".equals(pick)) { discarded.put(field, target); return source; }
        if ("TARGET".equals(pick)) { discarded.put(field, source); return target; }
        throw new IllegalArgumentException("「" + label + "」が 2 人で違います。残す方を選んでください");
    }

    private static boolean blank(Object value) {
        return value == null || (value instanceof String text && text.trim().isEmpty());
    }

    /** 空白・全角半角の違いだけなら同じ値（画面の utils/driverManage.ts の sameValue と同じ口径） */
    private static boolean same(Object a, Object b) {
        if (a instanceof String x && b instanceof String y) return squash(x).equals(squash(y));
        return java.util.Objects.equals(a, b);
    }

    private static String squash(String value) {
        return java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKC).replaceAll("\\s+", "");
    }

    private static String actorName(CurrentActor actor) {
        return actor == null ? null : actor.name();
    }

    /** 参照のある司機を消そうとした（409）。画面は収起・合併へ案内する */
    public static class ContactInUseException extends RuntimeException {
        public ContactInUseException(String message) { super(message); }
    }

    private CustomerContactDTO get(long customerId, Long id) {
        return jdbc.query(CONTACT_SELECT + "WHERE c.id = ? AND c.customer_id = ? AND c.merged_into_contact_id IS NULL",
                        (rs, row) -> new CustomerContactDTO(
                                rs.getLong("id"), rs.getLong("customer_id"), rs.getString("name"),
                                rs.getString("phone"), rs.getString("furigana"), localDate(rs.getDate("birth_date")),
                                rs.getBoolean("is_primary"),
                                nullableLong(rs.getObject("ocr_document_id")), rs.getBoolean("has_id_document"), rs.getString("confirmed_by_name"),
                                rs.getTimestamp("confirmed_at") != null ? rs.getTimestamp("confirmed_at").toLocalDateTime() : null,
                                rs.getTimestamp("created_at").toLocalDateTime(), rs.getTimestamp("updated_at").toLocalDateTime()),
                        id, customerId).stream().findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("連絡先が見つかりません: " + id));
    }

    private void requireCustomer(long customerId, boolean lock) {
        String suffix = lock ? " FOR UPDATE" : "";
        if (jdbc.query("SELECT id FROM customers WHERE id = ?" + suffix, (rs, row) -> rs.getLong(1), customerId).isEmpty()) {
            throw new ResourceNotFoundException("顧客が見つかりません: " + customerId);
        }
    }

    private void demotePrimary(long customerId, Long exceptId) {
        if (exceptId == null) {
            jdbc.update("UPDATE customer_contacts SET is_primary = FALSE, updated_at = ? WHERE customer_id = ? AND is_primary",
                    LocalDateTime.now(), customerId);
        } else {
            jdbc.update("UPDATE customer_contacts SET is_primary = FALSE, updated_at = ? "
                            + "WHERE customer_id = ? AND is_primary AND id <> ?",
                    LocalDateTime.now(), customerId, exceptId);
        }
    }

    private ContactValue normalize(CustomerContactUpsertRequest request) {
        if (request == null || request.name() == null || request.name().trim().isEmpty()) {
            throw new IllegalArgumentException("連絡先の氏名を入力してください");
        }
        String name = request.name().trim();
        String phone = request.phone() == null || request.phone().trim().isEmpty() ? null : request.phone().trim();
        String furigana = blankToNull(request.furigana());
        if (name.length() > NAME_MAX) throw new IllegalArgumentException("連絡先の氏名は120文字以内で入力してください");
        if (phone != null && phone.length() > PHONE_MAX) throw new IllegalArgumentException("電話番号は50文字以内で入力してください");
        if (furigana != null && furigana.length() > NAME_MAX) {
            throw new IllegalArgumentException("フリガナは120文字以内で入力してください");
        }
        // ⚠️ 生年月日は任意。未来日と、人としてあり得ない古さだけ弾く
        //    （客が年を打ち間違えたまま台帳へ載るのを止める）
        LocalDate birthDate = request.birthDate();
        if (birthDate != null && (birthDate.isAfter(LocalDate.now())
                || birthDate.isBefore(LocalDate.now().minusYears(BIRTH_MAX_AGE)))) {
            throw new IllegalArgumentException("生年月日が正しくありません");
        }
        return new ContactValue(name, phone, furigana, birthDate, Boolean.TRUE.equals(request.primary()));
    }

    private static String blankToNull(String value) {
        return value == null || value.trim().isEmpty() ? null : value.trim();
    }

    private void audit(long customerId, Long contactId, String action, CurrentActor actor,
                       Object before, Object after) {
        jdbc.update("INSERT INTO customer_contact_audit "
                        + "(customer_id, contact_id, action, actor_operator_id, actor_login_code, actor_name, actor_role, "
                        + "before_json, after_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), CAST(? AS jsonb), ?)",
                customerId, contactId, action,
                actor != null ? actor.operatorId() : null, actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null, actor != null ? actor.role() : null,
                toJson(before), toJson(after), LocalDateTime.now());
    }

    private String toJson(Object value) {
        if (value == null) return null;
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException e) { throw new IllegalStateException("連絡先の監査記録を作成できません", e); }
    }

    private static Long nullableLong(Object value) { return value == null ? null : ((Number) value).longValue(); }
    private static LocalDate localDate(java.sql.Date value) { return value == null ? null : value.toLocalDate(); }
    private record ContactValue(String name, String phone, String furigana,
                                LocalDate birthDate, boolean primary) {}
    private record BusinessCardDocument(long id, String status, String ocrJson) {}
}
