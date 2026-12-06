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

/**
 * active-state 応答の厳格検証（{@code active-state-response-v2.schema.json}）。
 *
 * <h2>schema の 3 つの規則を、そのままの強さで実装する（Codex 復審 P1-11）</h2>
 * <ol>
 *   <li><b>{@code additionalProperties: false}</b> —— 契約外の鍵が来たら落とす。
 *       黙って捨てると、相手の実装差にも差し込みにも気づけない</li>
 *   <li><b>対の規則</b> —— {@code publicationReady=true} ⇔ revision/checksum が両方在る</li>
 *   <li><b>条件付きの規則</b> —— {@code shadowAccepted=true} <b>⇔ sourceMode が
 *       web_order_shadow / web_order_active</b>。以前はこれを見ておらず、
 *       {@code maintenance + shadowAccepted=true} という契約上あり得ない応答で
 *       shadow を開始できてしまった</li>
 * </ol>
 *
 * <p>型も寄せない。{@code asInt()} / {@code asBoolean(false)} は文字列 {@code "2"} や
 * {@code "true"} を値に化かすので、{@link CatalogJsonRules} の厳格版だけを使う。
 * 整数は {@code asLong()} を直に呼ばない —— 切り詰めの経路は
 * {@link CatalogJsonRules#safeInteger} に一本化した。</p>
 */
@Service
@Slf4j
public class CatalogStateResponseValidator {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** schema の required かつ properties の全鍵（additionalProperties: false の許可集合）。 */
    public static final List<String> REQUIRED_FIELDS = List.of(
            "schemaVersion", "responseType", "eventId", "sourceMode", "publisherEpoch",
            "publicationReady", "currentActiveRevision", "currentActiveChecksum",
            "supportedWireVersions", "shadowAccepted", "currentShadowEpoch",
            "lastAcceptedSourceVersion", "observedAt");

    public static final List<String> SOURCE_MODES = List.of(
            "legacy_excel_transition", "web_order_shadow", "web_order_active", "maintenance");

    /** shadow が受理されている<b>べき</b> sourceMode（schema の if/then）。 */
    public static final List<String> SHADOW_MODES = List.of("web_order_shadow", "web_order_active");

    /** 検証済みの観測。DB へそのまま入れられる形 */
    public record StateObservation(
            String eventId,
            String sourceMode,
            long publisherEpoch,
            boolean publicationReady,
            Long currentActiveRevision,
            String currentActiveChecksum,
            boolean shadowAccepted,
            String currentShadowEpoch,
            Long lastAcceptedSourceVersion,
            OffsetDateTime observedAt) {
    }

    /**
     * @param expectedEventId こちらが query に載せた eventId。応答は同じ値を返す約束
     */
    public StateObservation parseAndValidate(byte[] rawResponseBody, String expectedEventId) {
        JsonNode root;
        try {
            root = MAPPER.readTree(rawResponseBody);
        } catch (IOException e) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(
                    "active-state 応答が JSON として読めない: " + e.getMessage());
        }
        if (root == null || !root.isObject()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException("active-state 応答がオブジェクトではない");
        }

        List<String> problems = new ArrayList<>();

        // ① 鍵集合ちょうど（additionalProperties: false + required）
        CatalogJsonRules.exactKeys(problems, root, "応答", REQUIRED_FIELDS);
        for (String field : REQUIRED_FIELDS) {
            if (!root.has(field)) {
                problems.add("必須項目が無い: " + field);
            }
        }
        if (!problems.isEmpty()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(String.join(" / ", problems));
        }

        CatalogJsonRules.constInt(problems, root, "schemaVersion", 2);
        CatalogJsonRules.constText(problems, root, "responseType", "catalog_state");

        String eventId = CatalogJsonRules.uuid(problems, root, "eventId");
        if (eventId != null && expectedEventId != null && !eventId.equalsIgnoreCase(expectedEventId)) {
            problems.add("eventId が query と違う（送 " + expectedEventId + " / 受 " + eventId + "）");
        }

        String sourceMode = CatalogJsonRules.strictText(problems, root, "sourceMode");
        if (sourceMode != null && !SOURCE_MODES.contains(sourceMode)) {
            problems.add("sourceMode が列挙外: " + sourceMode);
        }

        Long publisherEpoch = CatalogJsonRules.safePositive(problems, root, "publisherEpoch");

        // supportedWireVersions は「ちょうど [2]」（minItems=1 / maxItems=1 / prefixItems=[const 2] / items=false）
        JsonNode versions = root.get("supportedWireVersions");
        // 要素も切り詰めずに見る —— intValue() は long に収まらない値を黙って丸める
        // （2^32+2 が 2 に見えるので「[2] だ」と誤認しうる。復審 002 P1-01）
        if (versions == null || !versions.isArray() || versions.size() != 1) {
            problems.add("supportedWireVersions が 1 要素の配列でない: " + versions);
        } else {
            JsonNode only = versions.get(0);
            if (!only.isIntegralNumber() || !only.canConvertToInt() || only.intValue() != 2) {
                problems.add("supportedWireVersions の要素が 2 でない: " + only);
            }
        }

        // ② 対の規則（publicationReady ⇔ revision/checksum）
        Boolean ready = CatalogJsonRules.strictBoolean(problems, root, "publicationReady");
        Long revision = null;
        String checksum = null;
        if (Boolean.TRUE.equals(ready)) {
            revision = CatalogJsonRules.safePositive(problems, root, "currentActiveRevision");
            checksum = CatalogJsonRules.checksum(problems, root, "currentActiveChecksum");
        } else if (Boolean.FALSE.equals(ready)) {
            CatalogJsonRules.mustBeNull(problems, root, "currentActiveRevision",
                    "publicationReady=false のとき");
            CatalogJsonRules.mustBeNull(problems, root, "currentActiveChecksum",
                    "publicationReady=false のとき");
        }

        // ③ 条件付きの規則（sourceMode ⇔ shadowAccepted）
        Boolean shadowAccepted = CatalogJsonRules.strictBoolean(problems, root, "shadowAccepted");
        String shadowEpoch = null;
        Long lastAccepted = null;
        boolean shadowMode = sourceMode != null && SHADOW_MODES.contains(sourceMode);
        if (shadowAccepted != null && sourceMode != null && shadowAccepted != shadowMode) {
            problems.add("sourceMode=" + sourceMode + " と shadowAccepted=" + shadowAccepted
                    + " の組み合わせが契約に無い（shadow は web_order_shadow / web_order_active の"
                    + "ときだけ受理されている。片方だけを信じて shadow を始めない）");
        }
        if (Boolean.TRUE.equals(shadowAccepted) && shadowMode) {
            shadowEpoch = CatalogJsonRules.uuid(problems, root, "currentShadowEpoch");
            lastAccepted = CatalogJsonRules.safeNonNegative(problems, root, "lastAcceptedSourceVersion");
        } else if (Boolean.FALSE.equals(shadowAccepted) && !shadowMode) {
            CatalogJsonRules.mustBeNull(problems, root, "currentShadowEpoch",
                    "shadowAccepted=false のとき");
            CatalogJsonRules.mustBeNull(problems, root, "lastAcceptedSourceVersion",
                    "shadowAccepted=false のとき");
        }

        OffsetDateTime observedAt = null;
        String observedAtText = CatalogJsonRules.strictText(problems, root, "observedAt");
        if (observedAtText != null) {
            try {
                observedAt = OffsetDateTime.parse(observedAtText);
            } catch (DateTimeParseException e) {
                problems.add("observedAt が date-time でない: " + observedAtText);
            }
        }

        if (!problems.isEmpty()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(String.join(" / ", problems));
        }

        return new StateObservation(eventId, sourceMode, publisherEpoch,
                ready, revision, checksum, shadowAccepted, shadowEpoch, lastAccepted, observedAt);
    }
}
