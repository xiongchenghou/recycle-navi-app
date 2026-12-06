package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * 🔴 署名後・印刷前に客が資料を直したら、前の署名を無効にして控えへ移し、もう一度署名してもらう
 * （大王 2026-10-14 23:20 平板試験「署名後の取引先は変更できません」で再試行が回り続けた件・A 審査 6 点）。
 *
 * <ul>
 *   <li>印刷済み（受付・署名のどちらかが伝票へ結ばれた／{@code counter_session_slips} がある）は従来どおり変えさせない（#58）。</li>
 *   <li>前の署名行は<b>消す</b> —— 残すと PC が新しい申告に古い署名を付けて刷れる。消す前に申告・同意の時刻と文案版・
 *       署名そのもの・法人の担当者 id を {@code counter_signature_revisions} へ写す（#55）。</li>
 *   <li>内容が同じなら呼ばない（呼ぶ側が比べる）。氏名・生年月日が変わったときだけ認人の結果を捨てる。</li>
 * </ul>
 *
 * <p>呼ぶ側は受付行を {@code FOR UPDATE} で押さえていること（署名の保存 {@code refuseUnlessWritable} と同じ行の錠）。</p>
 */
@Slf4j
final class CounterSignatureRevision {
    static final String EDITED_AFTER_SIGN = "EDITED_AFTER_SIGN";
    static final String PRINTED_MESSAGE = "印刷済みのため変更できません";
    /**
     * display_json の印: 最後に無効にした署名で客が名乗った氏名（{@code previousName}）と時刻（{@code voidedAt}）。
     * PC は署名し直しを収下するとき、伝票の名前がこの旧い氏名のままなら新しい氏名へ換える（A 審査 条件⑤）。
     * サーバだけが書く（PC の明細送信で消えない・偽れない）。
     */
    static final String DISPLAY_KEY = "signatureRevision";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private CounterSignatureRevision() {}

    /** 署名・同意・PC の収下・最終送信のどれかが済んでいる（＝直すなら署名し直し）。 */
    static boolean touched(JdbcTemplate jdbc, Map<String, Object> row) {
        return row.get("signed_at") != null || row.get("consent_agreed_at") != null
                || row.get("collected_at") != null || row.get("submitted_at") != null
                || Boolean.TRUE.equals(jdbc.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?)", Boolean.class, row.get("id")));
    }

    /** 伝票へ結ばれた（＝印刷済み）。署名の保存と同じ口径に {@code counter_session_slips} を足したもの。 */
    static boolean attached(JdbcTemplate jdbc, Map<String, Object> row) {
        return row.get("slip_id") != null || Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=? AND slip_id IS NOT NULL) "
                        + "OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",
                Boolean.class, row.get("id"), row.get("id")));
    }

    static void requireNotAttached(JdbcTemplate jdbc, Map<String, Object> row) {
        if (attached(jdbc, row)) throw new IllegalStateException(PRINTED_MESSAGE);
    }

    /**
     * 認人に効く項目（氏名・生年月日）が本当に変わったか。氏名は認人と同じ口径（{@link CounterDocumentMatch#nameKey}:
     * 空白・全半角・異体字は同じ）で比べる。
     */
    static boolean identityChanged(JsonNode before, JsonNode after) {
        if (before == null || after == null) return true;
        return !CounterDocumentMatch.nameKey(name(before)).equals(CounterDocumentMatch.nameKey(name(after)))
                || !birthDate(before).equals(birthDate(after));
    }
    private static String name(JsonNode declared) {
        String own = declared.path("name").asText("");
        return own.isBlank() ? declared.path("contact").path("name").asText("") : own;
    }
    private static String birthDate(JsonNode declared) {
        String own = declared.path("birthDate").asText("").trim();
        return own.isEmpty() ? declared.path("contact").path("birthDate").asText("").trim() : own;
    }

    /**
     * 申告の中身が同じか。時刻の付いた印（「とばした」時刻・{@code ...At}）とサーバが足す印は比べない
     * （同じ内容をもう一度送っただけで署名を無効にしない・A 審査 ②）。
     */
    static boolean sameContent(JsonNode a, JsonNode b) {
        return content(a).equals(content(b));
    }
    private static JsonNode content(JsonNode raw) {
        JsonNode copy = raw == null || raw.isMissingNode() || raw.isNull() ? JSON.createObjectNode() : raw.deepCopy();
        strip(copy);
        return copy;
    }
    private static void strip(JsonNode node) {
        if (node instanceof ObjectNode object) {
            object.remove("skipped");
            object.remove("contactPending");
            object.remove(CounterPartyRegistrationService.SERVER_DECLARATION_KEYS);
            List<String> timed = new java.util.ArrayList<>();
            object.fieldNames().forEachRemaining(field -> { if (field.endsWith("At")) timed.add(field); });
            object.remove(timed);
            object.forEach(CounterSignatureRevision::strip);
        } else if (node != null && node.isArray()) node.forEach(CounterSignatureRevision::strip);
    }

    /** 受付に今ある（＝客が署名した）申告。markStep の包み・confirm の包みとも {@code declared} の下にある。 */
    static JsonNode signedDeclared(Map<String, Object> row) {
        return CounterSignedSource.object(row.get("submitted_json")).path("declared");
    }

    /**
     * {@link #voidForEdit} より前に読んだ display（呼ぶ側の手元の写し）へ、無効化で変えた印を移す。
     * 移さないと呼ぶ側の後の UPDATE が、外した PC の選択・署名源の控えを戻し、旧い氏名の印を消す。
     */
    static void carryVoidMarks(ObjectNode stale, Map<String, Object> row) {
        ObjectNode fresh = CounterSignedSource.object(row.get("display_json"));
        stale.remove(CounterTransactionProfileService.CHOICE);
        if (stale.path(CounterTransactionProfileService.SEED) instanceof ObjectNode seed) seed.remove("signedSource");
        if (fresh.has(DISPLAY_KEY)) stale.set(DISPLAY_KEY, fresh.get(DISPLAY_KEY));
    }

    /**
     * 前の署名を無効にする。印刷済みなら 409 相当（{@link IllegalStateException}）。何も済んでいなければ何もしない。
     *
     * @param row             {@code FOR UPDATE} 済みの受付行。書き換えた列はこの Map にも反映する
     * @param clearIdentity   氏名・生年月日が変わった（認人の結果を捨てる）
     * @return 無効にしたか
     */
    static boolean voidForEdit(JdbcTemplate jdbc, Map<String, Object> row, boolean clearIdentity, String reason) {
        requireNotAttached(jdbc, row);
        if (!touched(jdbc, row)) return false;
        UUID sessionId = (UUID) row.get("id");
        var signatures = jdbc.queryForList("SELECT * FROM counter_signatures WHERE session_id=? FOR UPDATE", sessionId);
        Map<String, Object> signature = signatures.isEmpty() ? null : signatures.getFirst();
        if (signature != null && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM slip_legal_ledger WHERE signature_id=?)", Boolean.class, signature.get("id"))))
            throw new IllegalStateException(PRINTED_MESSAGE);
        ObjectNode display = CounterSignedSource.object(row.get("display_json"));
        JsonNode contact = display.path("partySelection").path("contactId");
        // 受付の途中でこの司機が合併されていたら、控えは残した方へ付ける（裁定 168・大王 11-01）。行が無い id はそのまま
        Long contactId = contact.canConvertToLong() ? jdbc.query(
                "SELECT COALESCE(merged_into_contact_id,id) FROM customer_contacts WHERE id=?",
                rs -> rs.next() ? rs.getLong(1) : contact.asLong(), contact.asLong()) : null;
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("INSERT INTO counter_signature_revisions (id,session_id,signature_id,declared_json,consent_agreed_at,"
                        + "consent_agreed_version,signed_at,collected_at,contact_id,signature_display_json,stroke_json,image_png,"
                        + "captured_at,device_id,reason,voided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                UUID.randomUUID(), sessionId, signature == null ? null : signature.get("id"), row.get("submitted_json"),
                row.get("consent_agreed_at"), row.get("consent_agreed_version"), row.get("signed_at"), row.get("collected_at"),
                contactId,
                signature == null ? null : signature.get("display_json"), signature == null ? null : signature.get("stroke_json"),
                signature == null ? null : signature.get("image_png"), signature == null ? null : signature.get("captured_at"),
                signature == null ? row.get("device_id") : signature.get("device_id"), reason, now);
        if (signature != null) jdbc.update("DELETE FROM counter_signatures WHERE id=?", signature.get("id"));
        // PC の「今回の表示資料」の選択は前の申告に対するもの。署名源の控えも署名し直しで取り直す
        display.remove(CounterTransactionProfileService.CHOICE);
        display.putObject(DISPLAY_KEY).put("previousName", name(signedDeclared(row))).put("voidedAt", now.toString());
        if (display.path(CounterTransactionProfileService.SEED) instanceof ObjectNode seed) seed.remove("signedSource");
        jdbc.update("UPDATE counter_sessions SET signed_at=NULL,consent_agreed_at=NULL,consent_agreed_version=NULL,"
                        + "collected_at=NULL,submitted_at=NULL,step='PROFILE',display_json=?,"
                        + "identity_resolution=CASE WHEN ? THEN NULL ELSE identity_resolution END,updated_at=? WHERE id=?",
                display.toString(), clearIdentity, now, sessionId);
        for (String column : List.of("signed_at", "consent_agreed_at", "consent_agreed_version", "collected_at", "submitted_at"))
            row.put(column, null);
        row.put("step", "PROFILE");
        row.put("display_json", display.toString());
        if (clearIdentity) row.put("identity_resolution", null);
        log.info("counter signature voided for edit session={} hadSignature={} identityCleared={} reason={}",
                sessionId, signature != null, clearIdentity, Objects.toString(reason, ""));
        return true;
    }
}
