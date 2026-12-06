package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * 競合価格を<b>自社と同じ税基（税込）へ揃える唯一の計算元</b>。
 *
 * <p>自社の {@code Product.unitPrice} は税込（2026-08-29 オーナー確認。
 * 伝票の仕入が内税逆算であることと整合する）。
 * 新栄・大畑は税込だが<b>サンビームは税抜</b>で、換算せずに並べると
 * 10% の嘘がそのまま「価格差」になり、自社が高く買っているように見える。</p>
 *
 * <p>換算をここ 1 箇所に閉じるのは {@code SlipTaxCalculator} と同じ考え方。
 * 各所に 1.1 を書き写すと、片方だけ直したときに画面とアラートで数字が食い違う。</p>
 */
public final class CompetitorPriceNormalizer {

    private static final BigDecimal TAX_MULTIPLIER = new BigDecimal("1.1");

    private CompetitorPriceNormalizer() {}

    public static BigDecimal toTaxInclusive(BigDecimal price, String taxBasis) {
        if (price == null) return null;
        if (!"EXCLUSIVE".equals(taxBasis)) return price;
        return price.multiply(TAX_MULTIPLIER).setScale(2, RoundingMode.HALF_UP);
    }
}
