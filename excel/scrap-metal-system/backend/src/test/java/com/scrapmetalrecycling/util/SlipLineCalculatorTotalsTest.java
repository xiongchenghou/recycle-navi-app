package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link SlipLineCalculator#totalsOf} を直接呼んで、合計の編成の契約を固定する。
 *
 * <p>正式伝票の Web 経路では各行（調整行を含む）が先に 5 円へ取整されるため、合計は常に
 * 5 の倍数になり、「Web 経路の合計でも 5 円取整を掛けるか」は {@code SlipService.create}
 * の外からは観察できない（変異 K16 が生き残った理由）。一時計量票など、行を経ずに
 * 合計を求める呼び出し元のために、ここで契約として釘を刺す。期待値は手計算。</p>
 */
class SlipLineCalculatorTotalsTest {

    private static final BigDecimal RATE = BigDecimal.TEN;

    @Test
    void purchaseOnWebPathRoundsTheSumDownToFiveYenBeforeBackCalculatingTax() {
        // 1,003 → 1,000（5 円向下取整）、税 = round(1,000 × 10 / 110) = round(90.909) = 91
        SlipTaxCalculator.Totals t = SlipLineCalculator.totalsOf(
                "PURCHASE", new BigDecimal("1003"), List.of(), RATE, true);
        assertThat(t.totalAmount()).isEqualByComparingTo("1000");
        assertThat(t.taxAmount()).isEqualByComparingTo("91");
    }

    @Test
    void purchaseOnVbaPathKeepsTheSumAsIs() {
        // 1,003 のまま、税 = round(1,003 × 10 / 110) = round(91.18) = 91
        SlipTaxCalculator.Totals t = SlipLineCalculator.totalsOf(
                "PURCHASE", new BigDecimal("1003"), List.of(), RATE, false);
        assertThat(t.totalAmount()).isEqualByComparingTo("1003");
        assertThat(t.taxAmount()).isEqualByComparingTo("91");
    }

    @Test
    void saleOnVbaPathIgnoresInclusiveLines() {
        // A の指摘 Z8。VBA 経路（web=false）の販売は、行に INCL が付いていても compute と同じ外税の結果になる。
        // 外税: 税 = 1,000 × 10% = 100・合計 1,100。（INCL として組むと 税 91・合計 1,000 になってしまう）
        var lines = List.of(new SlipLineCalculator.TaxLine(new BigDecimal("1000"), "INCL"));
        SlipTaxCalculator.Totals viaTotals = SlipLineCalculator.totalsOf("SALE", new BigDecimal("1000"), lines, RATE, false);
        SlipTaxCalculator.Totals viaCompute = SlipTaxCalculator.compute("SALE", new BigDecimal("1000"), RATE, false);
        assertThat(viaTotals.totalAmount()).isEqualByComparingTo("1100");
        assertThat(viaTotals.taxAmount()).isEqualByComparingTo("100");
        assertThat(viaTotals.totalAmount()).isEqualByComparingTo(viaCompute.totalAmount());
        assertThat(viaTotals.taxAmount()).isEqualByComparingTo(viaCompute.taxAmount());
        // 同じ入力で Web 経路なら INCL を見る: 合計 1,000・税 1,000×10/110 = 90.9 → 91
        SlipTaxCalculator.Totals web = SlipLineCalculator.totalsOf("SALE", new BigDecimal("1000"), lines, RATE, true);
        assertThat(web.totalAmount()).isEqualByComparingTo("1000");
        assertThat(web.taxAmount()).isEqualByComparingTo("91");
    }

    @Test
    void negativePurchaseSumOnWebPathRoundsTowardMinusInfinity() {
        // -1,003 → -1,005（FLOOR は -∞ 方向）、税 = round(-1,005 × 10 / 110) = round(-91.36) = -91
        SlipTaxCalculator.Totals t = SlipLineCalculator.totalsOf(
                "PURCHASE", new BigDecimal("-1003"), List.of(), RATE, true);
        assertThat(t.totalAmount()).isEqualByComparingTo("-1005");
        assertThat(t.taxAmount()).isEqualByComparingTo("-91");
    }
}
