package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 消費税の金様（ゴールデンサンプル）。
 *
 * <p>仕入は VBA 由来の内税逆算、販売は税抜からの外税加算。
 * この 2 つが混ざると、毎回の請求で数千円ずれる。</p>
 */
@DisplayName("消費税: 仕入は内税逆算・販売は外税加算")
class SlipTaxCalculatorTest {

    private static BigDecimal yen(String v) {
        return new BigDecimal(v);
    }

    @Nested
    @DisplayName("販売(外税) — 税抜単価に税を乗せる")
    class SaleExternal {

        @Test
        @DisplayName("鉄 ¥49/kg × 1000kg（税抜） → 税抜49,000 / 税10%=4,900 / 税込53,900")
        void ironThousandKilos() {
            // 大王が挙げた実例そのもの。この 3 つの数字が動いたら、それは仕様変更
            SlipTaxCalculator.Totals t =
                    SlipTaxCalculator.compute("SALE", yen("49000"), yen("10.00"));

            assertThat(t.taxAmount()).isEqualByComparingTo(yen("4900"));
            assertThat(t.totalAmount()).isEqualByComparingTo(yen("53900"));
            // 税抜は totalAmount - taxAmount で取り出せること（下流の約束）
            assertThat(t.totalAmount().subtract(t.taxAmount())).isEqualByComparingTo(yen("49000"));
        }

        @Test
        @DisplayName("同じ取引を軽減税率 8% で — 税=3,920 / 税込52,920")
        void ironThousandKilosReducedRate() {
            SlipTaxCalculator.Totals t =
                    SlipTaxCalculator.compute("SALE", yen("49000"), yen("8.00"));

            assertThat(t.taxAmount()).isEqualByComparingTo(yen("3920"));
            assertThat(t.totalAmount()).isEqualByComparingTo(yen("52920"));
        }

        @Test
        @DisplayName("端数は四捨五入 — 税抜が奇数円でも .5 は切り上げる")
        void roundingHalfUp() {
            // 15 円 × 10% = 1.5 → 2（切り上げ）
            assertThat(SlipTaxCalculator.externalTax(yen("15"), yen("10.00")))
                    .isEqualByComparingTo(yen("2"));
            // 14 円 × 10% = 1.4 → 1（切り捨て側）
            assertThat(SlipTaxCalculator.externalTax(yen("14"), yen("10.00")))
                    .isEqualByComparingTo(yen("1"));
            // 8% でも同じ規則: 25 × 8% = 2.0 ちょうど
            assertThat(SlipTaxCalculator.externalTax(yen("25"), yen("8.00")))
                    .isEqualByComparingTo(yen("2"));
            // 8% の .5: 31.25 → 31 円 ではなく、312.5 → 313
            assertThat(SlipTaxCalculator.externalTax(yen("3906"), yen("8.00")))
                    .isEqualByComparingTo(yen("312"));   // 312.48 → 312
            assertThat(SlipTaxCalculator.externalTax(yen("3907"), yen("8.00")))
                    .isEqualByComparingTo(yen("313"));   // 312.56 → 313
        }

        @Test
        @DisplayName("丸めは伝票に1回だけ — 行ごとに丸めた和とは違ってよい(こちらが正)")
        void roundsOncePerSlip() {
            // 3 行 × 各 15 円（税抜）。行ごとに丸めると 2+2+2 = 6 円
            // 伝票で 1 回なら 45 × 10% = 4.5 → 5 円。インボイス制度は後者
            BigDecimal perLine = SlipTaxCalculator.externalTax(yen("15"), yen("10.00"))
                    .multiply(new BigDecimal("3"));
            BigDecimal perSlip = SlipTaxCalculator.externalTax(yen("45"), yen("10.00"));

            assertThat(perLine).isEqualByComparingTo(yen("6"));
            assertThat(perSlip).isEqualByComparingTo(yen("5"));
        }

        @Test
        @DisplayName("税率0%でも壊れない（非課税の受け皿）")
        void zeroRate() {
            SlipTaxCalculator.Totals t =
                    SlipTaxCalculator.compute("SALE", yen("49000"), yen("0.00"));
            assertThat(t.taxAmount()).isEqualByComparingTo(BigDecimal.ZERO);
            assertThat(t.totalAmount()).isEqualByComparingTo(yen("49000"));
        }
    }

    @Nested
    @DisplayName("仕入(内税) — 既存の口径を1円も動かさない")
    class PurchaseInternal {

        @Test
        @DisplayName("税込合計から逆算: round(合計 × 10 / 110)")
        void reverseCalculation() {
            // 110,000 円（税込）→ 税 10,000 円
            SlipTaxCalculator.Totals t =
                    SlipTaxCalculator.compute("PURCHASE", yen("110000"), null);
            assertThat(t.totalAmount()).isEqualByComparingTo(yen("110000"));
            assertThat(t.taxAmount()).isEqualByComparingTo(yen("10000"));
        }

        @Test
        @DisplayName("仕入は税率指定を無視する — 8% を渡しても内税10%のまま")
        void ignoresRequestedRate() {
            // 仕入の単価は税込で決まっているので、税率を変えても逆算式は動かない。
            // ここが動くと過去の全伝票の税額が遡って変わる
            SlipTaxCalculator.Totals with8 =
                    SlipTaxCalculator.compute("PURCHASE", yen("110000"), yen("8.00"));
            assertThat(with8.taxAmount()).isEqualByComparingTo(yen("10000"));
        }

        @Test
        @DisplayName("四捨五入の向き（既存テストと同じ値）")
        void rounding() {
            // 1,000 × 10 / 110 = 90.909… → 91
            assertThat(SlipTaxCalculator.internalTax(yen("1000")))
                    .isEqualByComparingTo(yen("91"));
            // 21,835 × 10 / 110 = 1985.0 ちょうど
            assertThat(SlipTaxCalculator.internalTax(yen("21835")))
                    .isEqualByComparingTo(yen("1985"));
        }
    }

    @Nested
    @DisplayName("税率の決め方 — 伝票 > 顧客 > 会社既定")
    class RateResolution {

        @Test
        @DisplayName("伝票で指定されていればそれを使う")
        void requestedWins() {
            assertThat(SlipTaxCalculator.resolveRate("SALE", yen("8.00"), yen("10.00")))
                    .isEqualByComparingTo(yen("8.00"));
        }

        @Test
        @DisplayName("伝票指定が無ければ顧客の既定")
        void customerDefault() {
            assertThat(SlipTaxCalculator.resolveRate("SALE", null, yen("8.00")))
                    .isEqualByComparingTo(yen("8.00"));
        }

        @Test
        @DisplayName("どちらも無ければ会社既定 10%")
        void companyDefault() {
            assertThat(SlipTaxCalculator.resolveRate("SALE", null, null))
                    .isEqualByComparingTo(yen("10.00"));
        }

        @Test
        @DisplayName("仕入は常に 10% を記録する（内税固定のため）")
        void purchaseAlwaysTen() {
            assertThat(SlipTaxCalculator.resolveRate("PURCHASE", yen("8.00"), yen("8.00")))
                    .isEqualByComparingTo(yen("10.00"));
        }

        @Test
        @DisplayName("域外の値は既定に落とす（DBのCHECKと同じ域）")
        void outOfRangeFallsBack() {
            assertThat(SlipTaxCalculator.normalizeRate(new BigDecimal("-1")))
                    .isEqualByComparingTo(yen("10.00"));
            assertThat(SlipTaxCalculator.normalizeRate(new BigDecimal("101")))
                    .isEqualByComparingTo(yen("10.00"));
        }
    }

    @Nested
    @DisplayName("旧伝票(tax_rate = NULL)の扱い")
    class LegacySlips {

        @Test
        @DisplayName("NULL は 10% として表示する — ただし再計算はしない(呼び出し側の責務)")
        void nullMeansTenPercent() {
            assertThat(SlipTaxCalculator.displayRate(null)).isEqualByComparingTo(yen("10.00"));
        }

        @Test
        @DisplayName("記録済みの税率はそのまま返す（既定で塗り潰さない）")
        void storedRateKept() {
            assertThat(SlipTaxCalculator.displayRate(yen("8.00"))).isEqualByComparingTo(yen("8.00"));
        }
    }

    @Nested
    @DisplayName("買い(PURCHASE)の5円取整 — 大王の裁定 2026-08-21")
    class PurchaseFiveYenRounding {

        @Test
        @DisplayName("roundDownToFive: 大王の実例そのまま — 37118→37115, 37114→37110")
        void roundDownToFiveMatchesUserExamples() {
            assertThat(SlipTaxCalculator.roundDownToFive(yen("37118"))).isEqualByComparingTo(yen("37115"));
            assertThat(SlipTaxCalculator.roundDownToFive(yen("37114"))).isEqualByComparingTo(yen("37110"));
        }

        @Test
        @DisplayName("すでに5の倍数なら何もしない")
        void alreadyMultipleOfFiveUnchanged() {
            assertThat(SlipTaxCalculator.roundDownToFive(yen("37115"))).isEqualByComparingTo(yen("37115"));
            assertThat(SlipTaxCalculator.roundDownToFive(BigDecimal.ZERO)).isEqualByComparingTo(BigDecimal.ZERO);
        }

        @Test
        @DisplayName("負数も -∞ 方向へ丸める（前端 Math.floor と同じ向き）")
        void negativeRoundsTowardNegativeInfinity() {
            // -251 → floor(-251/5)*5 = floor(-50.2)*5 = -51*5 = -255
            assertThat(SlipTaxCalculator.roundDownToFive(yen("-251"))).isEqualByComparingTo(yen("-255"));
            // すでに5の倍数の負数は不変
            assertThat(SlipTaxCalculator.roundDownToFive(yen("-1200"))).isEqualByComparingTo(yen("-1200"));
        }

        @Test
        @DisplayName("null は 0 として扱う")
        void nullTreatedAsZero() {
            assertThat(SlipTaxCalculator.roundDownToFive(null)).isEqualByComparingTo(BigDecimal.ZERO);
        }

        @Test
        @DisplayName("compute(): applyFiveYenRounding=true で先に合計を取整、税額はその値から逆算する"
                + "（totalAmount-taxAmount=税抜金額の恒等式を崩さないため）")
        void computeRoundsTotalThenDerivesTaxFromRoundedTotal() {
            // 明細和 37118（税込）→ 5円floorで 37115 → 税 = round(37115×10/110) = round(3374.09..) = 3374
            SlipTaxCalculator.Totals t =
                    SlipTaxCalculator.compute("PURCHASE", yen("37118"), null, true);

            assertThat(t.totalAmount()).isEqualByComparingTo(yen("37115"));
            assertThat(t.taxAmount()).isEqualByComparingTo(yen("3374"));
            // 恒等式 totalAmount - taxAmount = 税抜金額 が保たれていること（下流が多用する前提）
            assertThat(t.totalAmount().subtract(t.taxAmount())).isEqualByComparingTo(yen("33741"));
        }

        @Test
        @DisplayName("compute(): applyFiveYenRounding=false（既定・3引数版）なら従来通り取整しない")
        void computeDefaultDoesNotRound() {
            SlipTaxCalculator.Totals withFlag =
                    SlipTaxCalculator.compute("PURCHASE", yen("37118"), null, false);
            SlipTaxCalculator.Totals threeArg =
                    SlipTaxCalculator.compute("PURCHASE", yen("37118"), null);

            assertThat(withFlag.totalAmount()).isEqualByComparingTo(yen("37118"));
            assertThat(threeArg.totalAmount()).isEqualByComparingTo(yen("37118"));
            assertThat(threeArg.taxAmount()).isEqualByComparingTo(SlipTaxCalculator.internalTax(yen("37118")));
        }

        @Test
        @DisplayName("売り(SALE)は applyFiveYenRounding=true を渡しても無視する — 対象外")
        void saleIgnoresRoundingFlag() {
            SlipTaxCalculator.Totals t =
                    SlipTaxCalculator.compute("SALE", yen("49001"), yen("10.00"), true);

            // 外税加算のいつも通りの結果（5円取整は一切効かない）
            assertThat(t.taxAmount()).isEqualByComparingTo(SlipTaxCalculator.externalTax(yen("49001"), yen("10.00")));
            assertThat(t.totalAmount()).isEqualByComparingTo(
                    yen("49001").add(SlipTaxCalculator.externalTax(yen("49001"), yen("10.00"))));
        }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({
        "44000,550,10,48950,4450", "0,550,10,550,50", "500,0,10,550,50",
        "1000,108,8,1188,88", "0,5,10,5,0", "0,6,10,6,1",
        "5,5,10,11,1", "0,110,0,110,0", "1,1,100,3,2"
    })
    void mixedSaleHasOneRoundedTaxPerInputBasis(String excl, String incl, String rate, String total, String tax) {
        var actual = SlipTaxCalculator.mixedSale(new BigDecimal(excl), new BigDecimal(incl), new BigDecimal(rate));
        assertThat(actual.totalAmount()).isEqualByComparingTo(total);
        assertThat(actual.taxAmount()).isEqualByComparingTo(tax);
    }


    @Test
    void mixedAllocationLeavesInclusiveAmountAndUsesLargestFractionThenStableLineNumber() {
        var rows = java.util.List.of(
                new SlipTaxCalculator.SaleLine(3, 3L, new BigDecimal("6"), "EXCL"),
                new SlipTaxCalculator.SaleLine(2, 2L, new BigDecimal("6"), "EXCL"),
                new SlipTaxCalculator.SaleLine(1, 1L, new BigDecimal("5"), "EXCL"),
                new SlipTaxCalculator.SaleLine(4, 4L, new BigDecimal("550"), "INCL"));
        assertThat(SlipTaxCalculator.allocatedSaleAmounts(rows, BigDecimal.TEN))
                .containsExactly(new BigDecimal("7"),new BigDecimal("7"),new BigDecimal("5"),new BigDecimal("550"));
    }


    @Test
    void negativeSaleHalfRoundingMatchesExistingBackendContract() {
        var totals = SlipTaxCalculator.mixedSale(new BigDecimal("-5"),new BigDecimal("-6"),BigDecimal.TEN);
        assertThat(totals.totalAmount()).isEqualByComparingTo("-12");
        assertThat(totals.taxAmount()).isEqualByComparingTo("-2");
        assertThat(SlipTaxCalculator.allocatedSaleAmounts(java.util.List.of(
                new SlipTaxCalculator.SaleLine(1,1L,new BigDecimal("-5"),"EXCL"),
                new SlipTaxCalculator.SaleLine(2,2L,new BigDecimal("-6"),"INCL")),BigDecimal.TEN))
                .containsExactly(new BigDecimal("-6"),new BigDecimal("-6"));
    }

    @Nested
    @DisplayName("変異検証で漏れていた境目（2026-11-18）")
    class MutationGaps {

        @Test
        @DisplayName("外税を直接呼んでも域外の税率は既定 10% に落とす")
        void externalTaxNormalizesRate() {
            assertThat(SlipTaxCalculator.externalTax(new BigDecimal("1000"), new BigDecimal("150"))).isEqualByComparingTo("100");
            assertThat(SlipTaxCalculator.externalTax(new BigDecimal("1000"), new BigDecimal("-1"))).isEqualByComparingTo("100");
        }

        @Test
        @DisplayName("顧客の既定税率が域外でも既定 10% に落とす")
        void customerDefaultNormalized() {
            assertThat(SlipTaxCalculator.resolveRate("SALE", null, new BigDecimal("150"))).isEqualByComparingTo("10");
        }

        @Test
        @DisplayName("🔴 仕入の内税は 5 円取整の後の額から逆算する: 1009 → 1005・税 91（取整前の 1009 なら 92）")
        void purchaseTaxFromRoundedTotal() {
            SlipTaxCalculator.Totals t = SlipTaxCalculator.compute("PURCHASE", new BigDecimal("1009"), null, true);
            assertThat(t.totalAmount()).isEqualByComparingTo("1005");
            assertThat(t.taxAmount()).isEqualByComparingTo("91");
        }

        @Test
        @DisplayName("端数の大きさが同じ行は、行番号の小さい行へ 1 円を配る（id の順ではない）")
        void allocationTieBreaksByLineNo() {
            var rows = java.util.List.of(
                    new SlipTaxCalculator.SaleLine(2, 1L, new BigDecimal("5"), "EXCL"),
                    new SlipTaxCalculator.SaleLine(1, 2L, new BigDecimal("5"), "EXCL"));
            assertThat(SlipTaxCalculator.allocatedSaleAmounts(rows, BigDecimal.TEN))
                    .containsExactly(new BigDecimal("5"), new BigDecimal("6"));
        }
    }
}
