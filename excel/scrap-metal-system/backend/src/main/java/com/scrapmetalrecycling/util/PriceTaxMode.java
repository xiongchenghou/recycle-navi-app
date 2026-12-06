package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** 保存した原単価の意味。商品名や現在のマスタから推測しない。 */
public final class PriceTaxMode {
    private PriceTaxMode() {}
    public static String normalize(String mode) {
        if (mode == null || mode.isBlank()) return "EXCL";
        if (!"EXCL".equals(mode) && !"INCL".equals(mode))
            throw new IllegalArgumentException("単価の税区分は EXCL / INCL です");
        return mode;
    }
    public static boolean inclusive(String mode) { return "INCL".equals(normalize(mode)); }
    public static BigDecimal excluding(BigDecimal raw, String mode, BigDecimal rate) {
        if (raw == null || !inclusive(mode)) return raw;
        return raw.multiply(BigDecimal.valueOf(100)).divide(
                BigDecimal.valueOf(100).add(SlipTaxCalculator.normalizeRate(rate)), 8, RoundingMode.HALF_UP);
    }
    public static BigDecimal including(BigDecimal raw, String mode, BigDecimal rate) {
        if (raw == null) return BigDecimal.ZERO;
        if (inclusive(mode)) return raw;
        return raw.multiply(BigDecimal.valueOf(100).add(SlipTaxCalculator.normalizeRate(rate)))
                .divide(BigDecimal.valueOf(100), 8, RoundingMode.HALF_UP);
    }
}
