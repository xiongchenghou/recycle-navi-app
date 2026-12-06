package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.dto.PublicPriceItemWire;

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * wire v2 の<b>生バイト</b>を組み立てる唯一の場所。
 *
 * <h2>なぜ ObjectMapper で書かないのか</h2>
 * <p>送るバイトがそのまま HMAC の対象なので、キーの順序も空白も改行も
 * <b>決まっていなければならない</b>。Jackson の出力はアノテーションや設定で変わり得るし、
 * 「同じ値なら同じバイト」を約束してくれない。ここでは金様と同じ順序で手で並べる。</p>
 *
 * <p>キー順は共有 schema の宣言順（＝金様 fixture の順）に合わせる。checksum の計算では
 * どのみち canonical 化されるので<b>順序は checksum には影響しない</b>が、
 * 金様と逐字节で比べられるようにしておくと「壊れていない」ことを機械で言える。</p>
 *
 * <p>末尾に LF を 1 つ付ける。{@code canonicalization.md} §8 が
 * 「署名対象 fixture の末尾 LF は raw body の一部」と定めており、
 * 金様を組み直して逐字节で一致させるにはこれが要る。</p>
 */
public final class CatalogWireBuilder {

    public static final int SCHEMA_VERSION = 2;
    public static final String SOURCE_ID = "web_order_system";

    public static final String ORIGIN_ORDER_UI = "order_ui";
    public static final String ORIGIN_ROLLBACK = "rollback";

    private CatalogWireBuilder() {
    }

    /**
     * 正式 publication の生バイト。
     *
     * <p>checksum は<b>本文を組んでから</b>計算して差し込む（checksum 自身は対象外）。
     * 差し込み後にもう一度計算して一致することを確かめている —— 手順を間違えると
     * 「自分の checksum と合わない載荷」を送ってしまい、官网に 422 で弾かれる。</p>
     */
    public static byte[] publication(String eventId,
                                     String candidateId,
                                     long publisherEpoch,
                                     long revision,
                                     long baseRevision,
                                     String baseChecksum,
                                     String origin,
                                     Long rollbackOfRevision,
                                     String mappingVersion,
                                     OffsetDateTime effectiveAt,
                                     OffsetDateTime publishedAt,
                                     List<PublicPriceItemWire> items) {
        requireRollbackShape(origin, rollbackOfRevision);
        requireItemDates(items, effectiveAt, false);

        StringBuilder sb = new StringBuilder(8192);
        sb.append('{');
        num(sb, "schemaVersion", SCHEMA_VERSION, true);
        str(sb, "eventId", eventId, false);
        str(sb, "candidateId", candidateId, false);
        str(sb, "sourceId", SOURCE_ID, false);
        num(sb, "publisherEpoch", publisherEpoch, false);
        num(sb, "revision", revision, false);
        num(sb, "baseRevision", baseRevision, false);
        str(sb, "baseChecksum", baseChecksum, false);
        str(sb, "origin", origin, false);
        if (rollbackOfRevision == null) {
            raw(sb, "rollbackOfRevision", "null", false);
        } else {
            num(sb, "rollbackOfRevision", rollbackOfRevision, false);
        }
        str(sb, "mappingVersion", mappingVersion, false);
        str(sb, "effectiveAt", JstBusinessDate.toWire(effectiveAt), false);
        str(sb, "publishedAt", JstBusinessDate.toWire(publishedAt), false);
        raw(sb, "items", itemsJson(items), false);
        return finishWithChecksum(sb);
    }

    /** shadow 候補の生バイト。revision / base / origin / rollback は<b>載せてはいけない</b> */
    public static byte[] shadowCandidate(String eventId,
                                         String candidateId,
                                         String shadowEpoch,
                                         long sourceVersion,
                                         String mappingVersion,
                                         OffsetDateTime generatedAt,
                                         List<PublicPriceItemWire> items) {
        requireItemDates(items, generatedAt, true);

        StringBuilder sb = new StringBuilder(8192);
        sb.append('{');
        num(sb, "schemaVersion", SCHEMA_VERSION, true);
        str(sb, "eventId", eventId, false);
        str(sb, "candidateId", candidateId, false);
        str(sb, "shadowEpoch", shadowEpoch, false);
        str(sb, "sourceId", SOURCE_ID, false);
        num(sb, "sourceVersion", sourceVersion, false);
        str(sb, "mappingVersion", mappingVersion, false);
        str(sb, "generatedAt", JstBusinessDate.toWire(generatedAt), false);
        raw(sb, "items", itemsJson(items), false);
        return finishWithChecksum(sb);
    }

    /** active-state 問い合わせ。業務 checksum は無い */
    public static byte[] stateQuery(String eventId) {
        StringBuilder sb = new StringBuilder(128);
        sb.append('{');
        num(sb, "schemaVersion", SCHEMA_VERSION, true);
        str(sb, "queryType", "catalog_state", false);
        str(sb, "eventId", eventId, false);
        sb.append("}\n");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    // ========== 内部 ==========

    /** checksum を計算して差し込み、末尾 LF を付けて生バイトにする */
    private static byte[] finishWithChecksum(StringBuilder sb) {
        String withoutChecksum = sb + "}";
        String checksum = CatalogCanonicalJson.checksumOf(withoutChecksum);
        str(sb, "checksum", checksum, false);
        sb.append("}\n");
        byte[] raw = sb.toString().getBytes(StandardCharsets.UTF_8);

        // 組み立て手順を間違えると「自分の checksum と合わない載荷」を送ってしまう。
        // 官网は 422 で弾くが、そこまで行かずにここで落とす。
        String recomputed = CatalogCanonicalJson.checksumOf(raw);
        if (!recomputed.equals(checksum)) {
            throw new IllegalStateException(
                    "組み立てた本文と checksum が一致しない（実測 " + recomputed + " / 埋め込み " + checksum + "）");
        }
        return raw;
    }

    private static String itemsJson(List<PublicPriceItemWire> items) {
        if (items == null || items.size() != 18) {
            throw new IllegalArgumentException(
                    "公開項目はちょうど 18 項でなければならない（実際: "
                            + (items == null ? "null" : items.size()) + "）。"
                            + "足りない・多いは整批拒否 —— 部分公開はしない");
        }
        StringBuilder sb = new StringBuilder(6144);
        sb.append('[');
        for (int i = 0; i < items.size(); i++) {
            PublicPriceItemWire it = items.get(i);
            if (i > 0) sb.append(',');
            sb.append('{');
            str(sb, "publicItemId", it.publicItemId(), true);
            str(sb, "slug", it.slug(), false);
            str(sb, "displayMode", it.displayMode(), false);
            if (it.priceLow() == null) {
                raw(sb, "priceLow", "null", false);
            } else {
                num(sb, "priceLow", it.priceLow(), false);
            }
            if (it.priceHigh() == null) {
                raw(sb, "priceHigh", "null", false);
            } else {
                num(sb, "priceHigh", it.priceHigh(), false);
            }
            str(sb, "unit", it.unit(), false);
            raw(sb, "taxIncluded", "true", false);
            str(sb, "effectiveDate", JstBusinessDate.toWire(it.effectiveDate()), false);
            str(sb, "validUntil", JstBusinessDate.toWire(it.validUntil()), false);
            sb.append('}');
        }
        sb.append(']');
        return sb.toString();
    }

    private static void requireRollbackShape(String origin, Long rollbackOfRevision) {
        boolean isRollback = ORIGIN_ROLLBACK.equals(origin);
        if (isRollback && rollbackOfRevision == null) {
            throw new IllegalArgumentException("origin=rollback には rollbackOfRevision が必要");
        }
        if (!isRollback && rollbackOfRevision != null) {
            throw new IllegalArgumentException("rollback 以外の origin では rollbackOfRevision は null");
        }
    }

    /**
     * 18 項の生効日が「瞬間の JST 業務日」と全て等しいこと（契約が名指しする 1 日ずれの防止）。
     * ここで落としておけば、官网に 422 で弾かれてから対帳する事態にならない。
     */
    private static void requireItemDates(List<PublicPriceItemWire> items,
                                         OffsetDateTime instant,
                                         boolean shadow) {
        for (PublicPriceItemWire it : items) {
            boolean ok = shadow
                    ? JstBusinessDate.isValidShadowItemDate(instant, it.effectiveDate(), it.validUntil())
                    : JstBusinessDate.isValidPublicationItemDate(instant, it.effectiveDate(), it.validUntil());
            if (!ok) {
                throw new IllegalArgumentException(
                        (shadow ? "shadow" : "publication") + " の日付規則違反: " + it.slug()
                                + " 生効日=" + it.effectiveDate() + " 期限=" + it.validUntil()
                                + " / 基準の JST 業務日=" + JstBusinessDate.of(instant));
            }
        }
    }

    private static void str(StringBuilder sb, String key, String value, boolean first) {
        if (!first) sb.append(',');
        sb.append('"').append(key).append("\":");
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
    }

    private static void num(StringBuilder sb, String key, long value, boolean first) {
        if (!first) sb.append(',');
        sb.append('"').append(key).append("\":").append(value);
    }

    private static void raw(StringBuilder sb, String key, String literal, boolean first) {
        if (!first) sb.append(',');
        sb.append('"').append(key).append("\":").append(literal);
    }
}
