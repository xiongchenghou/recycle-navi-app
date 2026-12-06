package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.CatalogJsonRules;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 非 200 応答の厳格検証（{@code error-v2.schema.json} と契約 §5 の矩陣。Codex 復審 P1-09）。
 *
 * <h2>なぜ「HTTP 状態だけ見る」では足りないのか</h2>
 * <p>これまで dispatcher は HTTP 状態だけで分岐し、本文は捨てていた。すると:</p>
 * <ul>
 *   <li><b>何を拒まれたのか残らない</b> —— 対帳は「相手が何をどう拒んだか」を
 *       後から読めないと始まらないのに、errorCode も currentState も消えていた</li>
 *   <li><b>409 の後に active-state を引き直していなかった</b> —— 契約 §5 は
 *       「409 は自動推進を止めて active state を問い合わせる」と決めている</li>
 *   <li><b>400 {@code invalid_json} が「想定外」に落ちて指数退避で再送され続けた</b> ——
 *       矩陣では {@code retryable=false}。直らないものを再送し続けるのは、
 *       相手にも自分にも害しかない</li>
 * </ul>
 *
 * <h2>相手の申告を鵜呑みにしない</h2>
 * <p>{@code retryable} / {@code reconciliationRequired} は本文に書いてあるが、
 * <b>契約の矩陣と突き合わせて一致しなければ弾く</b>。相手の実装ミス（あるいは細工）で
 * 「401 なのに retryable=true」と言われたら、こちらは無限に再送してしまう。
 * 矩陣は固定なので、こちらが持つべき事実。</p>
 */
@Service
@Slf4j
public class CatalogErrorValidator {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Pattern REQUEST_ID = Pattern.compile("^[A-Za-z0-9._:-]{1,128}$");

    /** schema の required かつ properties の全鍵。 */
    public static final List<String> REQUIRED_FIELDS = List.of(
            "schemaVersion", "receiptType", "accepted", "errorId", "requestId", "eventId",
            "candidateId", "errorCode", "httpStatus", "retryable", "reconciliationRequired",
            "currentState", "respondedAt");

    public static final List<String> CURRENT_STATE_KEYS = List.of(
            "sourceMode", "publisherEpoch", "publicationReady", "currentActiveRevision",
            "currentActiveChecksum", "shadowAccepted", "currentShadowEpoch",
            "lastAcceptedSourceVersion");

    /** 契約 §5 の矩陣。errorCode → (httpStatus, retryable, reconciliationRequired) */
    public record MatrixRow(int httpStatus, boolean retryable, boolean reconciliationRequired) {
    }

    public static final Map<String, MatrixRow> MATRIX = Map.ofEntries(
            Map.entry("invalid_json", new MatrixRow(400, false, false)),
            Map.entry("invalid_catalog_signature", new MatrixRow(401, false, false)),
            Map.entry("forbidden", new MatrixRow(403, false, false)),
            Map.entry("event_replay_conflict", new MatrixRow(409, false, true)),
            Map.entry("source_mode_not_active", new MatrixRow(409, false, true)),
            Map.entry("publisher_epoch_mismatch", new MatrixRow(409, false, true)),
            Map.entry("catalog_bootstrap_required", new MatrixRow(409, false, true)),
            Map.entry("base_revision_mismatch", new MatrixRow(409, false, true)),
            Map.entry("base_checksum_mismatch", new MatrixRow(409, false, true)),
            Map.entry("shadow_epoch_stale", new MatrixRow(409, false, true)),
            Map.entry("source_version_stale", new MatrixRow(409, false, true)),
            Map.entry("unsupported_wire_version", new MatrixRow(422, false, true)),
            Map.entry("catalog_invalid_payload", new MatrixRow(422, false, true)),
            Map.entry("catalog_incomplete", new MatrixRow(422, false, true)),
            Map.entry("catalog_item_identity_mismatch", new MatrixRow(422, false, true)),
            Map.entry("catalog_price_rule_invalid", new MatrixRow(422, false, true)),
            Map.entry("catalog_date_invalid", new MatrixRow(422, false, true)),
            Map.entry("catalog_future_effective_at", new MatrixRow(422, false, true)),
            Map.entry("catalog_event_id_mismatch", new MatrixRow(422, false, true)),
            Map.entry("catalog_checksum_mismatch", new MatrixRow(422, false, true)),
            Map.entry("revision_not_greater_than_base", new MatrixRow(422, false, true)),
            Map.entry("rollback_target_invalid", new MatrixRow(422, false, true)),
            Map.entry("rate_limited", new MatrixRow(429, true, false)),
            Map.entry("catalog_integration_not_configured", new MatrixRow(503, true, false)),
            Map.entry("catalog_publication_failed", new MatrixRow(503, true, false)),
            Map.entry("projection_enqueue_failed", new MatrixRow(503, true, false)));

    /** 検証済みの error-v2。 */
    public record CatalogError(
            String errorId,
            String requestId,
            String eventId,
            String candidateId,
            String errorCode,
            int httpStatus,
            boolean retryable,
            boolean reconciliationRequired,
            String currentStateJson,
            OffsetDateTime respondedAt) {

        /** 契約上、次に何をすべきか。相手の申告ではなく<b>矩陣</b>から決める。 */
        public boolean shouldQueryActiveState() {
            return httpStatus == 409;
        }

        public boolean shouldStopAutomaticRetry() {
            return !retryable;
        }
    }

    /**
     * @param actualHttpStatus 実際に受け取った HTTP 状態（本文の申告と一致すべき）
     * @param expectedRequestId こちらが送った requestId
     * @param expectedEventId   こちらが送った eventId
     */
    public CatalogError parseAndValidate(byte[] rawBody, int actualHttpStatus,
                                         String expectedRequestId, String expectedEventId) {
        return parseAndValidate(rawBody, actualHttpStatus, expectedRequestId, expectedEventId, null);
    }

    /**
     * @param expectedCandidateId 凍結 Outbox の candidateId。
     *        非 null の応答は<b>これと一致しなければならない</b>（復審 002 P1-03）。
     *        以前は UUID の形しか見ておらず、「event は合っているが candidate は別物」という
     *        応答を {@code contract_valid=true} で保存し、この事象の対帳を駆動していた。
     *        STATE query は candidate を持たない要求なので、呼び出し側が null を渡す。
     */
    public CatalogError parseAndValidate(byte[] rawBody, int actualHttpStatus,
                                         String expectedRequestId, String expectedEventId,
                                         String expectedCandidateId) {
        JsonNode root;
        try {
            root = MAPPER.readTree(rawBody);
        } catch (IOException e) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(
                    "エラー応答が JSON として読めない: " + e.getMessage());
        }
        if (root == null || !root.isObject()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException("エラー応答がオブジェクトではない");
        }

        List<String> problems = new ArrayList<>();
        CatalogJsonRules.exactKeys(problems, root, "エラー応答", REQUIRED_FIELDS);
        for (String field : REQUIRED_FIELDS) {
            if (!root.has(field)) problems.add("必須項目が無い: " + field);
        }
        if (!problems.isEmpty()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(String.join(" / ", problems));
        }

        CatalogJsonRules.constInt(problems, root, "schemaVersion", 2);
        CatalogJsonRules.constText(problems, root, "receiptType", "catalog_error");
        CatalogJsonRules.constBoolean(problems, root, "accepted", false);

        String errorId = CatalogJsonRules.uuid(problems, root, "errorId");
        String requestId = CatalogJsonRules.strictText(problems, root, "requestId");
        if (requestId != null && !REQUEST_ID.matcher(requestId).matches()) {
            problems.add("requestId の形式が不正: " + requestId);
        }
        // requestId は<b>官网側の識別子</b>で、契約はこちらの内部 requestId と一致させることを
        // 求めていない（error-v2 の pattern は任意の識別子を許し、fixture も官网側の値）。
        // 「一致しなければ拒否」は自分で作った要件で、正当な応答を落としうるので採らない。
        // 形式だけ検証し、食い違いは記録に残す（対帳で追えるようにする）。
        if (requestId != null && expectedRequestId != null && !requestId.equals(expectedRequestId)) {
            log.debug("エラー応答の requestId がこちらの内部 id と違う（契約上は正常）: 送 {} / 受 {}",
                    expectedRequestId, requestId);
        }

        // eventId / candidateId は null 可（署名前に落ちた場合など）。非 null なら UUID かつ送った値と一致
        String eventId = null;
        if (CatalogJsonRules.isPresentAndNotNull(root, "eventId")) {
            eventId = CatalogJsonRules.uuid(problems, root, "eventId");
            if (eventId != null && expectedEventId != null && !eventId.equalsIgnoreCase(expectedEventId)) {
                problems.add("eventId が送った値と違う（送 " + expectedEventId + " / 受 " + eventId + "）");
            }
        }
        String candidateId = null;
        if (CatalogJsonRules.isPresentAndNotNull(root, "candidateId")) {
            candidateId = CatalogJsonRules.uuid(problems, root, "candidateId");
            if (candidateId != null && expectedCandidateId != null
                    && !candidateId.equalsIgnoreCase(expectedCandidateId)) {
                problems.add("candidateId が凍結 request と違う（送 " + expectedCandidateId
                        + " / 受 " + candidateId + "）");
            }
            if (candidateId != null && expectedCandidateId == null) {
                // STATE query など candidate を伴わない要求への応答が candidate を名乗るのは筋が通らない
                problems.add("この要求は candidate を持たないのに candidateId が入っている: " + candidateId);
            }
        }

        String errorCode = CatalogJsonRules.strictText(problems, root, "errorCode");
        Long httpStatus = CatalogJsonRules.safeInteger(problems, root, "httpStatus", 400, 503);
        Boolean retryable = CatalogJsonRules.strictBoolean(problems, root, "retryable");
        Boolean reconciliation = CatalogJsonRules.strictBoolean(problems, root, "reconciliationRequired");

        // ---- 矩陣との突き合わせ（相手の申告を鵜呑みにしない） ----
        MatrixRow expected = errorCode == null ? null : MATRIX.get(errorCode);
        if (expected == null) {
            problems.add("errorCode が契約の列挙外: " + errorCode);
        } else {
            if (httpStatus != null && httpStatus != expected.httpStatus()) {
                problems.add("errorCode=" + errorCode + " の HTTP は " + expected.httpStatus()
                        + " のはずが " + httpStatus);
            }
            if (actualHttpStatus != expected.httpStatus()) {
                problems.add("実際の HTTP(" + actualHttpStatus + ") が errorCode=" + errorCode
                        + " の矩陣(" + expected.httpStatus() + ")と違う");
            }
            if (retryable != null && retryable != expected.retryable()) {
                problems.add("retryable は矩陣では " + expected.retryable() + "（申告 " + retryable + "）");
            }
            if (reconciliation != null && reconciliation != expected.reconciliationRequired()) {
                problems.add("reconciliationRequired は矩陣では " + expected.reconciliationRequired()
                        + "（申告 " + reconciliation + "）");
            }
        }

        // ---- currentState: 対帳が要るエラーでは非 null が必須 ----
        JsonNode currentState = root.get("currentState");
        String currentStateJson = null;
        boolean hasState = currentState != null && !currentState.isNull();
        if (expected != null && expected.reconciliationRequired() && !hasState) {
            problems.add("対帳が必要なエラー(" + errorCode + ")なのに currentState が null "
                    + "（何と食い違ったのかが分からないと対帳できない）");
        }
        if (hasState) {
            validateCurrentState(problems, currentState);
            currentStateJson = currentState.toString();
        }

        OffsetDateTime respondedAt = null;
        String respondedAtText = CatalogJsonRules.strictText(problems, root, "respondedAt");
        if (respondedAtText != null) {
            try {
                respondedAt = OffsetDateTime.parse(respondedAtText);
            } catch (DateTimeParseException e) {
                problems.add("respondedAt が date-time でない: " + respondedAtText);
            }
        }

        if (!problems.isEmpty()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(String.join(" / ", problems));
        }

        return new CatalogError(errorId, requestId, eventId, candidateId, errorCode,
                httpStatus.intValue(), retryable, reconciliation, currentStateJson, respondedAt);
    }

    /** currentState は active-state 応答と同じ対の規則・条件付きの規則を持つ。 */
    private void validateCurrentState(List<String> problems, JsonNode state) {
        CatalogJsonRules.exactKeys(problems, state, "currentState", CURRENT_STATE_KEYS);
        for (String key : CURRENT_STATE_KEYS) {
            if (!state.has(key)) problems.add("currentState に " + key + " が無い");
        }
        String sourceMode = CatalogJsonRules.strictText(problems, state, "sourceMode");
        if (sourceMode != null && !CatalogStateResponseValidator.SOURCE_MODES.contains(sourceMode)) {
            problems.add("currentState.sourceMode が列挙外: " + sourceMode);
        }
        CatalogJsonRules.safePositive(problems, state, "publisherEpoch");

        Boolean ready = CatalogJsonRules.strictBoolean(problems, state, "publicationReady");
        if (Boolean.TRUE.equals(ready)) {
            CatalogJsonRules.safePositive(problems, state, "currentActiveRevision");
            CatalogJsonRules.checksum(problems, state, "currentActiveChecksum");
        } else if (Boolean.FALSE.equals(ready)) {
            CatalogJsonRules.mustBeNull(problems, state, "currentActiveRevision", "publicationReady=false");
            CatalogJsonRules.mustBeNull(problems, state, "currentActiveChecksum", "publicationReady=false");
        }

        Boolean shadowAccepted = CatalogJsonRules.strictBoolean(problems, state, "shadowAccepted");
        boolean shadowMode = sourceMode != null
                && CatalogStateResponseValidator.SHADOW_MODES.contains(sourceMode);
        if (shadowAccepted != null && sourceMode != null && shadowAccepted != shadowMode) {
            problems.add("currentState の sourceMode=" + sourceMode
                    + " と shadowAccepted=" + shadowAccepted + " の組み合わせが契約に無い");
        }
        if (Boolean.TRUE.equals(shadowAccepted) && shadowMode) {
            CatalogJsonRules.uuid(problems, state, "currentShadowEpoch");
            CatalogJsonRules.safeNonNegative(problems, state, "lastAcceptedSourceVersion");
        } else if (Boolean.FALSE.equals(shadowAccepted) && !shadowMode) {
            CatalogJsonRules.mustBeNull(problems, state, "currentShadowEpoch", "shadowAccepted=false");
            CatalogJsonRules.mustBeNull(problems, state, "lastAcceptedSourceVersion", "shadowAccepted=false");
        }
    }
}
