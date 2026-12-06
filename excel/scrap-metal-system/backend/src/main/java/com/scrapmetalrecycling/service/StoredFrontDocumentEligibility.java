package com.scrapmetalrecycling.service;

/** 候補の予測と本当の受付で、同じ既存の再利用条件を使う（別の認人規則を作らない）。 */
final class StoredFrontDocumentEligibility {
    private StoredFrontDocumentEligibility() {}

    /**
     * d=写し、c=顧客。画像は運ばず、空 bytea を画像として扱わない。
     * ⚠️ 末尾の {@code customer_kind <> 'CORPORATE'} は<b>法人判定ではない</b>（区分が空の会社も通る）。
     * 法人かどうかは呼び出し側が {@code CustomerCategoryResolver.isCorporate} で先に決める。これは複写の直前の最後の網（明示的に法人と登録された客を落とすだけ）。
     */
    static final String BASE_SQL = "d.side = 'FRONT' AND d.contact_id IS NULL "
            + "AND d.ocr_status = 'DONE' AND d.ocr_json IS NOT NULL AND COALESCE(OCTET_LENGTH(d.image_bytes), 0) > 0 "
            + "AND c.merged_into_customer_id IS NULL AND COALESCE(c.customer_kind, '') <> 'CORPORATE' ";

    static String forMode(boolean testMode) {
        return BASE_SQL + "AND (d.is_test = FALSE OR " + (testMode ? "TRUE" : "FALSE") + ") ";
    }

    static String forModeParameter() {
        return BASE_SQL + "AND (d.is_test = FALSE OR ?) ";
    }
}
