package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CatalogShadowReceipt;
import com.scrapmetalrecycling.util.CatalogCanonicalJson;
import com.scrapmetalrecycling.util.CatalogContractBundle;
import com.scrapmetalrecycling.util.CatalogJsonRules;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * shadow 回執の厳格検証（{@code shadow-receipt-v2.schema.json}。Codex 審査 #4 / #9）。
 *
 * <p>{@link CatalogReceiptValidator} と同じ流儀: 形（必須・型・列挙・パターン・
 * <b>safe-integer</b>）と、回執の中だけで判る意味論（差異件数の整合・時刻の順序）を
 * ここで落とす。「送った request との関連づけ」は {@link PriceReceiptService} が見る。</p>
 */
@Service
@Slf4j
public class CatalogShadowReceiptValidator {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Pattern CHECKSUM = Pattern.compile("^sha256:[a-f0-9]{64}$");
    private static final Pattern UUID_RE =
            Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
    /** JS の Number.MAX_SAFE_INTEGER。官网は JS なので、これを超える整数は静かに丸まる */
    static final long MAX_SAFE_INTEGER = 9007199254740991L;

    /** schema の required の写し。テストが schema と一致を強制する */
    public static final List<String> REQUIRED_FIELDS = List.of(
            "schemaVersion", "receiptType", "accepted", "receiptId", "eventId", "candidateId",
            "shadowEpoch", "sourceId", "sourceVersion", "receivedChecksum",
            "currentActiveRevision", "currentActiveChecksum", "currentShadowEpoch",
            "lastAcceptedSourceVersion", "differences", "differenceCount", "unexplainedCount",
            "differenceDigest", "idempotentReplay", "firstReceivedAt", "respondedAt");

    public static final List<String> EXPLANATION_VALUES = List.of("explained", "unexplained");

    /** 差異が指せる field は契約の列挙だけ（schema $defs.difference.field）。 */
    public static final List<String> DIFFERENCE_FIELDS = List.of(
            "displayMode", "priceLow", "priceHigh", "unit", "taxIncluded", "effectiveDate", "validUntil");

    /** 差異 1 件の鍵集合ちょうど（additionalProperties: false）。 */
    public static final List<String> DIFFERENCE_KEYS = List.of(
            "publicItemId", "slug", "field", "activeValue", "candidateValue", "explanationStatus");

    /** schema の maxItems。18 項 × 7 field = 126 なので、これを超える差異は構造的にあり得ない。 */
    public static final int MAX_DIFFERENCES = 256;

    /** 契約が固定した publicItemId → slug（18 件）。組み替えられていないかを見る。 */
    private static final Map<String, String> FIXED_ITEM_SLUGS = loadFixedItems();

    private static Map<String, String> loadFixedItems() {
        Map<String, String> map = new LinkedHashMap<>();
        try {
            JsonNode items = new ObjectMapper()
                    .readTree(CatalogContractBundle.load().file("catalog-items.json"))
                    .path("items");
            for (JsonNode item : items) {
                map.put(item.path("publicItemId").asText(), item.path("slug").asText());
            }
        } catch (Exception e) {
            throw new IllegalStateException("契約の catalog-items.json を読めない", e);
        }
        return Map.copyOf(map);
    }

    public CatalogShadowReceipt parseAndValidate(byte[] rawResponseBody) {
        JsonNode root;
        try {
            root = MAPPER.readTree(rawResponseBody);
        } catch (IOException e) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(
                    "shadow 回執が JSON として読めない: " + e.getMessage());
        }
        if (!root.isObject()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException("shadow 回執がオブジェクトではない");
        }

        List<String> problems = new ArrayList<>();
        // 契約外の鍵を黙って捨てない（schema の additionalProperties: false。復審 P1-10）
        CatalogJsonRules.exactKeys(problems, root, "shadow 回執", REQUIRED_FIELDS);
        for (String field : REQUIRED_FIELDS) {
            // currentActiveRevision / currentActiveChecksum は null を許す（官网が bootstrap 前）
            boolean nullable = field.equals("currentActiveRevision")
                    || field.equals("currentActiveChecksum");
            if (!root.has(field) || (!nullable && root.get(field).isNull())) {
                problems.add("必須項目が無い: " + field);
            }
        }
        if (!problems.isEmpty()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(String.join(" / ", problems));
        }

        CatalogJsonRules.constInt(problems, root, "schemaVersion", 2);
        if (!"catalog_shadow".equals(root.path("receiptType").asText())) {
            problems.add("receiptType が catalog_shadow でない: " + root.path("receiptType").asText());
        }
        CatalogJsonRules.constBoolean(problems, root, "accepted", true);
        if (!"web_order_system".equals(root.path("sourceId").asText())) {
            problems.add("sourceId が web_order_system でない");
        }
        uuid(problems, root, "receiptId");
        uuid(problems, root, "eventId");
        uuid(problems, root, "candidateId");
        uuid(problems, root, "shadowEpoch");
        uuid(problems, root, "currentShadowEpoch");
        Long sourceVersion = CatalogJsonRules.safePositive(problems, root, "sourceVersion");
        Long lastAcceptedSourceVersion =
                CatalogJsonRules.safeNonNegative(problems, root, "lastAcceptedSourceVersion");
        checksum(problems, root, "receivedChecksum");
        checksum(problems, root, "differenceDigest");

        // active の revision と checksum は<b>対</b>（両方 null か、両方在るか）。
        // 片方だけを受理すると「基線が分かっているのか」が曖昧なまま保存される（復審 002 P1-02）。
        Long currentActiveRevision = null;
        boolean hasRev = CatalogJsonRules.isPresentAndNotNull(root, "currentActiveRevision");
        boolean hasChk = CatalogJsonRules.isPresentAndNotNull(root, "currentActiveChecksum");
        if (hasRev != hasChk) {
            problems.add("currentActiveRevision と currentActiveChecksum は対でなければならない"
                    + "（片方だけ在る）");
        }
        if (hasRev) {
            currentActiveRevision = CatalogJsonRules.safePositive(problems, root, "currentActiveRevision");
        }
        String currentActiveChecksum = null;
        JsonNode cac = root.get("currentActiveChecksum");
        if (cac != null && !cac.isNull()) {
            if (!CHECKSUM.matcher(cac.asText("")).matches()) {
                problems.add("currentActiveChecksum の形式が不正");
            } else {
                currentActiveChecksum = cac.asText();
            }
        }

        Boolean idempotentReplay = CatalogJsonRules.strictBoolean(problems, root, "idempotentReplay");

        // ---- 差異の逐項・件数・digest（復審 P1-10）----
        //
        // 以前はここが「UUID か / 空でないか / 列挙か」しか見ておらず、
        // <b>field が契約外でも、値がどんな型でも、slug が別項目のものでも通った</b>。
        // shadow は 14 日の証拠になるので、緩い検証で通した差異は
        // 「差が無かった」証拠として積み上がってしまう。
        JsonNode differences = root.path("differences");
        int unexplained = 0;
        if (!differences.isArray()) {
            problems.add("differences が配列でない");
        } else {
            if (differences.size() > MAX_DIFFERENCES) {
                problems.add("differences が " + MAX_DIFFERENCES + " 件を超えている: " + differences.size());
            }
            int i = 0;
            for (JsonNode d : differences) {
                String at = "differences[" + i + "]";
                if (!d.isObject()) {
                    problems.add(at + " がオブジェクトでない");
                    i++;
                    continue;
                }
                CatalogJsonRules.exactKeys(problems, d, at, DIFFERENCE_KEYS);
                for (String key : DIFFERENCE_KEYS) {
                    if (!d.has(key)) problems.add(at + " に " + key + " が無い");
                }

                String publicItemId = CatalogJsonRules.uuid(problems, d, "publicItemId");
                String slug = CatalogJsonRules.strictText(problems, d, "slug");
                if (slug != null && (slug.isEmpty() || slug.length() > 120)) {
                    problems.add(at + ".slug の長さが 1..120 でない");
                }
                // 固定 18 項の身元。ID と slug の組は契約が決めていて、動かない
                if (publicItemId != null) {
                    String expectedSlug = FIXED_ITEM_SLUGS.get(publicItemId);
                    if (expectedSlug == null) {
                        problems.add(at + ".publicItemId が固定 18 項に無い: " + publicItemId);
                    } else if (slug != null && !expectedSlug.equals(slug)) {
                        problems.add(at + " の ID と slug の組が契約と違う（" + publicItemId
                                + " は " + expectedSlug + " のはずが " + slug + "）");
                    }
                }

                String field = CatalogJsonRules.strictText(problems, d, "field");
                if (field != null && !DIFFERENCE_FIELDS.contains(field)) {
                    problems.add(at + ".field が契約の列挙外: " + field);
                }

                differenceValue(problems, d, at, "activeValue");
                differenceValue(problems, d, at, "candidateValue");
                // 「差異」を名乗る以上、両方 null で同じ、はあり得ない
                if (d.path("activeValue").isNull() && d.path("candidateValue").isNull()) {
                    problems.add(at + " は activeValue も candidateValue も null（差異になっていない）");
                }

                String status = CatalogJsonRules.strictText(problems, d, "explanationStatus");
                if (status != null && !EXPLANATION_VALUES.contains(status)) {
                    problems.add(at + ".explanationStatus が列挙外: " + status);
                }
                if ("unexplained".equals(status)) {
                    unexplained++;
                }
                i++;
            }

            Long declaredCount = CatalogJsonRules.safeInteger(problems, root, "differenceCount", 0, MAX_DIFFERENCES);
            if (declaredCount != null && declaredCount != differences.size()) {
                problems.add("differenceCount(" + declaredCount
                        + ") が differences の実数(" + differences.size() + ")と違う");
            }
            Long declaredUnexplained =
                    CatalogJsonRules.safeInteger(problems, root, "unexplainedCount", 0, MAX_DIFFERENCES);
            if (declaredUnexplained != null && declaredUnexplained != unexplained) {
                problems.add("unexplainedCount(" + declaredUnexplained
                        + ") が unexplained の実数(" + unexplained + ")と違う");
            }

            // digest を<b>自分で計算し直す</b>。形だけ見ていたので、
            // 中身と無関係な 64 桁 hex でも通っていた（復審 P1-10）
            String declaredDigest = root.path("differenceDigest").asText("");
            if (CHECKSUM.matcher(declaredDigest).matches()) {
                try {
                    String recomputed = CatalogCanonicalJson.differenceDigestOf(differences.toString());
                    if (!recomputed.equals(declaredDigest)) {
                        problems.add("differenceDigest が differences から計算した値と違う"
                                + "（申告 " + declaredDigest + " / 実測 " + recomputed + "）");
                    }
                } catch (RuntimeException e) {
                    problems.add("differenceDigest を再計算できない: " + e.getMessage());
                }
            }
        }

        OffsetDateTime firstReceivedAt = dateTime(problems, root, "firstReceivedAt");
        OffsetDateTime respondedAt = dateTime(problems, root, "respondedAt");
        if (firstReceivedAt != null && respondedAt != null && firstReceivedAt.isAfter(respondedAt)) {
            problems.add("firstReceivedAt が respondedAt より後");
        }

        if (!problems.isEmpty()) {
            throw new CatalogReceiptValidator.ReceiptInvalidException(String.join(" / ", problems));
        }

        return new CatalogShadowReceipt(
                root.path("receiptId").asText(),
                root.path("eventId").asText(),
                root.path("candidateId").asText(),
                root.path("shadowEpoch").asText(),
                sourceVersion,
                root.path("receivedChecksum").asText(),
                currentActiveRevision,
                currentActiveChecksum,
                root.path("currentShadowEpoch").asText(),
                lastAcceptedSourceVersion,
                differences.size(),
                unexplained,
                root.path("differenceDigest").asText(),
                Boolean.TRUE.equals(idempotentReplay),
                firstReceivedAt, respondedAt);
    }

    /**
     * {@code differenceValue} は null / 文字列(≤120) / int32 / 真偽 のいずれか（schema の oneOf）。
     * 型を寄せずに見る —— 文字列 "1200" と数値 1200 は別物として扱う。
     */
    private void differenceValue(List<String> problems, JsonNode parent, String at, String field) {
        JsonNode v = parent.get(field);
        if (v == null) {
            problems.add(at + " に " + field + " が無い");
            return;
        }
        if (v.isNull() || v.isBoolean()) {
            return;
        }
        if (v.isTextual()) {
            if (v.textValue().length() > 120) {
                problems.add(at + "." + field + " の文字列が 120 文字を超えている");
            }
            return;
        }
        if (v.isIntegralNumber()) {
            if (!v.canConvertToInt()) {
                problems.add(at + "." + field + " の整数が int32 の範囲外");
            }
            return;
        }
        problems.add(at + "." + field + " が null/文字列/整数/真偽のいずれでもない: " + v.getNodeType());
    }

    // ========== helpers ==========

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
}
