package com.scrapmetalrecycling.util;

import java.util.Set;

/** 税額を決めず、取引明細の材質根拠だけを表す閉じた分類。 */
public final class TaxMaterialClassification {

    public static final String UNCLASSIFIED = "UNCLASSIFIED";
    public static final String COPPER_BASED = "COPPER_BASED";
    public static final String OTHER_METAL = "OTHER_METAL";
    public static final String NOT_APPLICABLE = "NOT_APPLICABLE";
    public static final String PRODUCT_DEFAULT = "PRODUCT_DEFAULT";
    public static final String LEGACY_UNCLASSIFIED = "LEGACY_UNCLASSIFIED";
    public static final String MANUAL_OVERRIDE = "MANUAL_OVERRIDE";

    private static final Set<String> VALUES = Set.of(
            UNCLASSIFIED, COPPER_BASED, OTHER_METAL, NOT_APPLICABLE);

    private TaxMaterialClassification() {
    }

    public static String normalize(String value) {
        String normalized = value == null || value.isBlank()
                ? UNCLASSIFIED : value.trim().toUpperCase(java.util.Locale.ROOT);
        if (!VALUES.contains(normalized)) {
            throw new IllegalArgumentException("不正な税務材質分類です: " + value);
        }
        return normalized;
    }
}
