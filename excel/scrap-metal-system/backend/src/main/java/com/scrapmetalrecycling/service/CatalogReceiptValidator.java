package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CatalogReceipt;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import com.scrapmetalrecycling.util.CatalogJsonRules;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 回執の厳格検証（{@code receipt-v2.schema.json} + {@code semantic-validation.md} §3）。
 *
 * <h2>なぜ手書きなのか</h2>
 * <p>JSON Schema のライブラリを 1 本増やすより、必須項目・列挙・パターンを
 * <b>vendor した schema から読み出して突き合わせるテスト</b>を置くほうが、
 * 「schema と実装がずれていない」ことを機械で言える。依存も増えない。
 * schema が事実源であることは {@code CatalogReceiptValidatorTest} が固定する。</p>
 *
 * <h2>ここで落とすもの</h2>
 * <p>形（必須・型・列挙・パターン）と、<b>回執の中だけで判る意味論</b>:
 * {@code receivedRevision == appliedRevision}、
 * {@code currentActiveRevision >= appliedRevision}、
 * {@code firstReceivedAt <= respondedAt}、
 * {@code activation} と {@code idempotentReplay} の対応。
 * 「こちらが送った request との関連づけ」は {@link PriceReceiptService} が見る
 * （そちらは DB を要るので分けてある）。</p>
 */
@Service
@Slf4j
public class CatalogReceiptValidator {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Pattern CHECKSUM = Pattern.compile("^sha256:[a-f0-9]{64}$");
    private static final Pattern UUID_RE =
            Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");

    /** schema の required をそのまま写したもの。テストが schema と一致を強制する */
    public static final List<String> REQUIRED_FIELDS = List.of(
            "schemaVersion", "receiptType", "accepted", "eventId", "candidateId", "receiptId",
            "sourceId", "publisherEpoch", "receivedRevision", "appliedRevision", "appliedChecksum",
            "currentActiveRevision", "currentActiveChecksum", "activation", "idempotentReplay",
            "dataCommitStatus", "publicProjection", "firstReceivedAt", "respondedAt");

    public static final List<String> ACTIVATION_VALUES = List.of("activated", "idempotent_replay");
    public static final List<String> PROJECTION_VALUES = List.of("pending", "ready", "retrying", "dead_letter");

    /**
     * 生の応答本文を検証して {@link CatalogReceipt} にする。
     *
     * @throws ReceiptInvalidException 1 ヶ所でも通らなければここで止める（200 でも進めない）
     */
    public CatalogReceipt parseAndValidate(byte[] rawResponseBody) {
        JsonNode root;
        try {
            root = MAPPER.readTree(rawResponseBody);
        } catch (IOException e) {
            throw new ReceiptInvalidException("回執が JSON として読めない: " + e.getMessage());
        }
        if (!root.isObject()) {
            throw new ReceiptInvalidException("回執がオブジェクトではない");
        }

        List<String> problems = new ArrayList<>();

        // ---- 形 ----
        // schema は root も publicProjection も additionalProperties: false（復審 003 P1-03）。
        // 必須・型・列挙は見ていたが、<b>余分な鍵</b>は黙って通していた —— 官网の実装差や
        // 差し込みに気づけない経路が残っていた。
        com.scrapmetalrecycling.util.CatalogJsonRules.exactKeys(problems, root, "回執", REQUIRED_FIELDS);
        for (String field : REQUIRED_FIELDS) {
            if (!root.has(field) || root.get(field).isNull()) {
                problems.add("必須項目が無い: " + field);
            }
        }
        if (!problems.isEmpty()) {
            throw new ReceiptInvalidException(String.join(" / ", problems));
        }

        constEquals(problems, root, "schemaVersion", 2);
        constEquals(problems, root, "receiptType", "catalog_publication");
        constEquals(problems, root, "accepted", true);
        constEquals(problems, root, "sourceId", "web_order_system");
        constEquals(problems, root, "dataCommitStatus", "committed");

        uuid(problems, root, "eventId");
        uuid(problems, root, "candidateId");
        uuid(problems, root, "receiptId");

        // 整数は<b>ここで一度だけ</b>安全に取り出し、以後は取り出した値を使う。
        // 「検証してから asLong() で読み直す」形が、切り詰めの穴を残していた（復審 002 P1-01）。
        Long publisherEpoch = CatalogJsonRules.safePositive(problems, root, "publisherEpoch");
        Long receivedRevision = CatalogJsonRules.safePositive(problems, root, "receivedRevision");
        Long appliedRevision = CatalogJsonRules.safePositive(problems, root, "appliedRevision");
        Long currentActiveRevision = CatalogJsonRules.safePositive(problems, root, "currentActiveRevision");

        checksum(problems, root, "appliedChecksum");
        checksum(problems, root, "currentActiveChecksum");

        String activation = root.path("activation").asText();
        if (!ACTIVATION_VALUES.contains(activation)) {
            problems.add("activation が列挙外: " + activation);
        }
        if (!root.path("idempotentReplay").isBoolean()) {
            problems.add("idempotentReplay が真偽値でない");
        }

        JsonNode projection = root.path("publicProjection");
        if (!projection.isObject()) {
            problems.add("publicProjection がオブジェクトでない");
        } else {
            com.scrapmetalrecycling.util.CatalogJsonRules.exactKeys(
                    problems, projection, "publicProjection", List.of("status", "jobId"));
            String status = projection.path("status").asText();
            if (!PROJECTION_VALUES.contains(status)) {
                problems.add("publicProjection.status が列挙外: " + status);
            }
            if (!UUID_RE.matcher(projection.path("jobId").asText("")).matches()) {
                problems.add("publicProjection.jobId が UUID でない");
            }
        }

        OffsetDateTime firstReceivedAt = dateTime(problems, root, "firstReceivedAt");
        OffsetDateTime respondedAt = dateTime(problems, root, "respondedAt");

        if (!problems.isEmpty()) {
            throw new ReceiptInvalidException(String.join(" / ", problems));
        }

        // ---- 回執の中だけで判る意味論（semantic-validation.md §3）----
        boolean replay = root.path("idempotentReplay").booleanValue();
        if (CatalogReceipt.ACTIVATION_ACTIVATED.equals(activation) && replay) {
            problems.add("activation=activated なのに idempotentReplay=true");
        }
        if (CatalogReceipt.ACTIVATION_IDEMPOTENT_REPLAY.equals(activation) && !replay) {
            problems.add("activation=idempotent_replay なのに idempotentReplay=false");
        }
        long received = receivedRevision;
        long applied = appliedRevision;
        long currentActive = currentActiveRevision;
        if (received != applied) {
            problems.add("receivedRevision(" + received + ") と appliedRevision(" + applied + ") が違う");
        }
        if (currentActive < applied) {
            problems.add("currentActiveRevision(" + currentActive
                    + ") が appliedRevision(" + applied + ") より小さい");
        }
        if (firstReceivedAt != null && respondedAt != null && firstReceivedAt.isAfter(respondedAt)) {
            problems.add("firstReceivedAt が respondedAt より後");
        }
        if (!problems.isEmpty()) {
            throw new ReceiptInvalidException(String.join(" / ", problems));
        }

        return new CatalogReceipt(
                root.path("receiptId").asText(),
                root.path("eventId").asText(),
                root.path("candidateId").asText(),
                publisherEpoch,
                received, applied,
                root.path("appliedChecksum").asText(),
                currentActive,
                root.path("currentActiveChecksum").asText(),
                activation, replay,
                root.path("dataCommitStatus").asText(),
                projection.path("status").asText(),
                projection.path("jobId").asText(),
                firstReceivedAt, respondedAt);
    }

    /** vendor した schema の required と、この実装の写しが一致していることを外から確かめられるように */
    public List<String> requiredFieldsFromVendoredSchema() {
        try {
            JsonNode schema = MAPPER.readTree(
                    CatalogContractBundle.load().file("receipt-v2.schema.json"));
            List<String> out = new ArrayList<>();
            schema.path("required").forEach(n -> out.add(n.asText()));
            return out;
        } catch (IOException e) {
            throw new IllegalStateException("vendor した receipt schema が読めない", e);
        }
    }

    // ========== helpers ==========

    private void constEquals(List<String> problems, JsonNode root, String field, Object expected) {
        JsonNode v = root.get(field);
        boolean ok = switch (expected) {
            case Integer i -> v.isIntegralNumber() && v.canConvertToInt() && v.intValue() == i;
            case Boolean b -> v.isBoolean() && v.booleanValue() == b;
            case String s -> v.isTextual() && s.equals(v.asText());
            default -> false;
        };
        if (!ok) problems.add(field + " が " + expected + " でない（実際: " + v + "）");
    }

    private void uuid(List<String> problems, JsonNode root, String field) {
        if (!UUID_RE.matcher(root.path(field).asText("")).matches()) {
            problems.add(field + " が UUID でない");
        }
    }

    private void checksum(List<String> problems, JsonNode root, String field) {
        if (!CHECKSUM.matcher(root.path(field).asText("")).matches()) {
            problems.add(field + " が sha256:<64桁小文字hex> でない");
        }
    }

    private OffsetDateTime dateTime(List<String> problems, JsonNode root, String field) {
        try {
            return OffsetDateTime.parse(root.path(field).asText());
        } catch (DateTimeParseException e) {
            problems.add(field + " が date-time でない");
            return null;
        }
    }

    /** 回執が契約に合わない。<b>HTTP 200 でも状態を進めない</b> */
    public static class ReceiptInvalidException extends RuntimeException {
        public ReceiptInvalidException(String message) {
            super("回執が契約に適合しない: " + message);
        }
    }
}
