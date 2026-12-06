package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CompetitorPrice;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「その価格を自社の値付けの根拠にしてよいか」の判定。
 *
 * <p>ここが緩むと、大阪の相場で神奈川の値段を決めることになる。
 * 2026-08-29 実測で大畑（大阪）のピカ線は新栄（藤沢）より ¥170〜220/kg 高い。
 * これは同業が強気なのではなく<b>電炉メーカーとの距離という地域差</b>であり、
 * それを根拠に「自社が安すぎる」と判断すると値段を逆方向へ動かす。</p>
 */
@DisplayName("競合価格: 比較してよいかの判定")
class CompetitorComparabilityGateTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 8, 29);

    private CompetitorPrice base() {
        return CompetitorPrice.builder()
                .competitorCode("SHINEI")
                .productName("1号銅")
                .price(new BigDecimal("2050"))
                .prefecture("神奈川県")
                .taxBasis("INCLUSIVE")
                .priceForm("EXACT")
                .sourceUpdatedAt(TODAY)
                .unit("kg")
                .build();
    }

    // ---- 税基の換算（金額なのでゴールデンサンプル） ----

    @Test
    @DisplayName("税抜 ¥1,740 は税込 ¥1,914")
    void exclusive_becomes_inclusive() {
        assertThat(CompetitorPriceNormalizer.toTaxInclusive(new BigDecimal("1740"), "EXCLUSIVE"))
                .isEqualByComparingTo(new BigDecimal("1914"));
    }

    @Test
    @DisplayName("税込はそのまま。二重に掛けない")
    void inclusive_is_untouched() {
        assertThat(CompetitorPriceNormalizer.toTaxInclusive(new BigDecimal("2050"), "INCLUSIVE"))
                .isEqualByComparingTo(new BigDecimal("2050"));
    }

    @Test
    @DisplayName("サンビームの 1号銅 ¥1,710(税抜) は ¥1,881 — 新栄 ¥2,050 とは同県でも ¥169 違う")
    void sunbeam_first_grade_copper() {
        assertThat(CompetitorPriceNormalizer.toTaxInclusive(new BigDecimal("1710"), "EXCLUSIVE"))
                .isEqualByComparingTo(new BigDecimal("1881"));
    }

    // ---- 5 つのゲート ----

    @Test
    @DisplayName("全部通れば比較してよい")
    void all_gates_pass() {
        assertThat(CompetitorComparabilityGate.evaluate(base(), "CONFIRMED", "kg", TODAY).comparable())
                .isTrue();
    }

    @Test
    @DisplayName("大阪の価格は比較対象にしない（地域差は実在する）")
    void osaka_is_not_comparable() {
        CompetitorPrice osaka = base();
        osaka.setPrefecture("大阪府");

        var v = CompetitorComparabilityGate.evaluate(osaka, "CONFIRMED", "kg", TODAY);
        assertThat(v.comparable()).isFalse();
        assertThat(v.failedGates()).contains("REGION");
    }

    @Test
    @DisplayName("オーナー未確認の対照は比較しない（銅A/B/C は業界に存在しない分類）")
    void unconfirmed_mapping_is_not_comparable() {
        var v = CompetitorComparabilityGate.evaluate(base(), "UNCONFIRMED", "kg", TODAY);
        assertThat(v.comparable()).isFalse();
        assertThat(v.failedGates()).contains("MAPPING");
    }

    @Test
    @DisplayName("相手が 11 日前から更新していなければ比較しない")
    void stale_source_is_not_comparable() {
        CompetitorPrice stale = base();
        stale.setSourceUpdatedAt(TODAY.minusDays(11));

        var v = CompetitorComparabilityGate.evaluate(stale, "CONFIRMED", "kg", TODAY);
        assertThat(v.comparable()).isFalse();
        assertThat(v.failedGates()).contains("FRESHNESS");
    }

    @Test
    @DisplayName("ちょうど 10 日前は通す（サンビームは週 1 回更新なので 10 日は正常の範囲）")
    void ten_days_is_still_fresh() {
        CompetitorPrice tenDays = base();
        tenDays.setSourceUpdatedAt(TODAY.minusDays(10));

        assertThat(CompetitorComparabilityGate.evaluate(tenDays, "CONFIRMED", "kg", TODAY).comparable())
                .isTrue();
    }

    @Test
    @DisplayName("更新日が読めなかった行は比較しない（不明を新鮮とみなさない）")
    void unknown_update_date_is_not_comparable() {
        CompetitorPrice unknown = base();
        unknown.setSourceUpdatedAt(null);

        var v = CompetitorComparabilityGate.evaluate(unknown, "CONFIRMED", "kg", TODAY);
        assertThat(v.comparable()).isFalse();
        assertThat(v.failedGates()).contains("FRESHNESS");
    }

    @Test
    @DisplayName("「45〜」の下限表示は確定値ではない")
    void lower_bound_is_not_comparable() {
        CompetitorPrice bound = base();
        bound.setPriceForm("LOWER_BOUND");

        var v = CompetitorComparabilityGate.evaluate(bound, "CONFIRMED", "kg", TODAY);
        assertThat(v.comparable()).isFalse();
        assertThat(v.failedGates()).contains("PRICE_FORM");
    }

    @Test
    @DisplayName("円/本 の品目に 円/kg の価格を当てない")
    void unit_mismatch_is_not_comparable() {
        // 自社のタイヤは「本」建て（¥1,800/本）。相手の kg 建て価格と
        // 百分率を取ると、無意味な差が意味ありげに出る。
        var v = CompetitorComparabilityGate.evaluate(base(), "CONFIRMED", "本", TODAY);

        assertThat(v.comparable()).isFalse();
        assertThat(v.failedGates()).contains("UNIT");
    }

    @Test
    @DisplayName("両方とも「本」建てなら比較してよい")
    void same_unit_passes() {
        CompetitorPrice perPiece = base();
        perPiece.setUnit("本");

        assertThat(CompetitorComparabilityGate.evaluate(perPiece, "CONFIRMED", "本", TODAY).comparable())
                .isTrue();
    }

    @Test
    @DisplayName("落ちたゲートは全部返す（画面に「なぜ比較できないか」を出すため）")
    void reports_every_failed_gate() {
        CompetitorPrice bad = base();
        bad.setPrefecture("大阪府");
        bad.setPriceForm("LOWER_BOUND");
        bad.setSourceUpdatedAt(null);

        var v = CompetitorComparabilityGate.evaluate(bad, "UNCONFIRMED", "kg", TODAY);
        assertThat(v.failedGates())
                .containsExactlyInAnyOrder("REGION", "MAPPING", "FRESHNESS", "PRICE_FORM");
    }
}
