package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 自社価格と競合価格の突き合わせ。
 *
 * <p>同じ自社品目を<b>県内の複数社が指す</b>ことが多い（既存の対照では
 * 24 品目のうち 13＝54% が 2 社以上から指されている）。そのとき<b>最高値を基準にする</b>。
 * お客様は一番高く買う店へ行くので、平均を取ると競争圧力を過小評価する。
 * 実測 2026-08-29: 1号銅 は サンビーム ¥1,881（税込換算）と 新栄 ¥2,050 で ¥169 違う。</p>
 */
@DisplayName("競合価格: 自社との突き合わせ")
class CompetitorPriceComparisonTest {

    @Test
    @DisplayName("県内 2 社が指すときは高いほうを基準にする")
    void benchmark_is_the_highest_in_prefecture() {
        var gaps = CompetitorPriceComparison.gapsOf(Map.of(
                7L, new CompetitorPriceComparison.ProductRows(
                        new BigDecimal("1810"),
                        List.of(new CompetitorPriceComparison.ComparableRow("SUNBEAM", new BigDecimal("1881")),
                                new CompetitorPriceComparison.ComparableRow("SHINEI",  new BigDecimal("2050"))))));

        assertThat(gaps).hasSize(1);
        assertThat(gaps.get(0).benchmarkPrice()).isEqualByComparingTo(new BigDecimal("2050"));
        assertThat(gaps.get(0).benchmarkCompetitorCode()).isEqualTo("SHINEI");
    }

    @Test
    @DisplayName("自社 ¥1,810 対 基準 ¥2,050 は 13.3% 安い＝貨物が流れる向き")
    void we_are_lower() {
        var gaps = CompetitorPriceComparison.gapsOf(Map.of(
                7L, new CompetitorPriceComparison.ProductRows(
                        new BigDecimal("1810"),
                        List.of(new CompetitorPriceComparison.ComparableRow("SHINEI", new BigDecimal("2050"))))));

        assertThat(gaps.get(0).direction()).isEqualTo("WE_ARE_LOWER");
        assertThat(gaps.get(0).diffPercent()).isEqualByComparingTo(new BigDecimal("13.26"));
    }

    @Test
    @DisplayName("自社のほうが高ければ利益が削れている向きとして報せる")
    void we_are_higher() {
        var gaps = CompetitorPriceComparison.gapsOf(Map.of(
                9L, new CompetitorPriceComparison.ProductRows(
                        new BigDecimal("1000"),
                        List.of(new CompetitorPriceComparison.ComparableRow("SHINEI", new BigDecimal("900"))))));

        assertThat(gaps.get(0).direction()).isEqualTo("WE_ARE_HIGHER");
    }

    @Test
    @DisplayName("しきい値は ±8%。ちょうど 8% は鳴らす側に入れる")
    void threshold_boundary() {
        assertThat(CompetitorPriceComparison.exceedsThreshold(new BigDecimal("8.00"))).isTrue();
        assertThat(CompetitorPriceComparison.exceedsThreshold(new BigDecimal("-8.00"))).isTrue();
        assertThat(CompetitorPriceComparison.exceedsThreshold(new BigDecimal("7.99"))).isFalse();
    }

    @Test
    @DisplayName("比較できる行が 1 つも無い品目は結果に出さない（0 円扱いにしない）")
    void product_without_comparable_rows_is_skipped() {
        var gaps = CompetitorPriceComparison.gapsOf(Map.of(
                11L, new CompetitorPriceComparison.ProductRows(new BigDecimal("500"), List.of())));

        assertThat(gaps).isEmpty();
    }

    @Test
    @DisplayName("自社価格が未設定の品目は割り算しない（0 除算で落ちない）")
    void product_without_our_price_is_skipped() {
        var gaps = CompetitorPriceComparison.gapsOf(Map.of(
                12L, new CompetitorPriceComparison.ProductRows(
                        BigDecimal.ZERO,
                        List.of(new CompetitorPriceComparison.ComparableRow("SHINEI", new BigDecimal("900"))))));

        assertThat(gaps).isEmpty();
    }
}
