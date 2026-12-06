package com.scrapmetalrecycling.dto;

/**
 * 公開 18 項の 1 フィールドぶんの差異。
 *
 * <p>並び順は「公開項目順 → field 列挙順」で固定する（契約 §2 の差異 digest と同じ規則）。
 * 順序が揺れると diff hash が揺れ、preview の束縛が意味を失う。</p>
 *
 * @param field 官网 shadow receipt と同じ列挙に揃える
 */
public record PublicPriceDiffRow(
        String publicItemId,
        String slug,
        String field,
        String activeValue,
        String candidateValue) {

    /** 契約 shadow-receipt-v2.schema.json の field 列挙と同じ順序 */
    public static final java.util.List<String> FIELD_ORDER = java.util.List.of(
            "displayMode", "priceLow", "priceHigh", "unit", "taxIncluded", "effectiveDate", "validUntil");

    public boolean changed() {
        return !java.util.Objects.equals(activeValue, candidateValue);
    }
}
