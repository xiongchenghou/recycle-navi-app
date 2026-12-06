package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.math.BigDecimal;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("情報未提供の仕入れで差し引く額（経過措置・裁定 E-6 / 36-4 / 69-2）")
class TransitionalDeductionTest {

    @Nested
    @DisplayName("控除割合は取引日で引く")
    class Rate {

        @ParameterizedTest(name = "{0} → {1}%")
        @CsvSource({
                // 🔴 令和8年度税制改正「後」の 5 段。3 段（80/50/0）の表は古い
                "2026-09-01, 80",
                "2026-09-30, 80",   // 期限「当日」はその段に入る
                "2026-10-01, 70",
                "2028-09-30, 70",
                "2028-10-01, 50",
                "2030-09-30, 50",
                "2030-10-01, 30",
                "2031-09-30, 30",
                "2031-10-01,  0",   // ここから先は 1 円も控除できない
                "2040-01-01,  0",
        })
        void theTableIsReadByTheTransactionDate(String date, int expected) {
            assertThat(TransitionalDeduction.ratePercent(LocalDate.parse(date))).isEqualTo(expected);
        }

        @Test
        @DisplayName("取引日が無ければ黙って既定へ倒れない")
        void aMissingDateIsRefused() {
            assertThatThrownBy(() -> TransitionalDeduction.ratePercent(null))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Nested
    @DisplayName("差し引く額")
    class Amount {

        /** 裁定 69-2 に載っている検算。ここが動いたら裁定と食い違っている。 */
        @Test
        @DisplayName("🔴 裁定 69-2 の実例: 147,515・80% → 2,635 を引いて 144,880")
        void theWorkedExampleFromTheRuling() {
            TransitionalDeduction.Result r = TransitionalDeduction.compute(
                    new BigDecimal("147515"), LocalDate.of(2026, 9, 17));

            assertThat(r.ratePercent()).isEqualTo(80);
            assertThat(r.shortfallPercent()).isEqualTo(20);
            assertThat(r.deduction()).isEqualByComparingTo("2635");
            assertThat(r.totalAfter()).isEqualByComparingTo("144880");
            assertThat(r.taxAfter()).isEqualByComparingTo("13171");
        }

        @Test
        @DisplayName("🔴 引いた額 ≒ 引いた後の消費税のうち控除できない分（引き算では合わない所）")
        void whatIsDeductedMatchesWhatTheCompanyActuallyLoses() {
            // 素朴な引き算（税込 × 10/110 × 20%）だと 2,682 になり、47 円ずれる
            BigDecimal naive = new BigDecimal("147515")
                    .multiply(BigDecimal.TEN)
                    .divide(new BigDecimal("110"), 0, java.math.RoundingMode.HALF_UP)
                    .multiply(new BigDecimal("0.20"));
            assertThat(naive.intValue()).isNotEqualTo(2635);

            TransitionalDeduction.Result r = TransitionalDeduction.compute(
                    new BigDecimal("147515"), LocalDate.of(2026, 9, 17));
            BigDecimal shouldBe = r.taxAfter().multiply(new BigDecimal("0.20"));
            assertThat(r.deduction().subtract(shouldBe).abs())
                    .as("5 円取整の分だけずれるが、それ以上はずれない")
                    .isLessThan(new BigDecimal("5"));
        }

        @ParameterizedTest(name = "税込 {0}")
        @CsvSource({"1000", "1234", "5", "99999", "147515", "1000000", "3"})
        @DisplayName("🔴 引いた後の合計は必ず 5 円の倍数（現金で 1 円玉を出さない）")
        void whatIsLeftIsAlwaysAMultipleOfFive(String total) {
            for (String date : new String[]{"2026-09-17", "2026-10-01", "2029-01-01", "2031-10-01"}) {
                TransitionalDeduction.Result r =
                        TransitionalDeduction.compute(new BigDecimal(total), LocalDate.parse(date));
                assertThat(r.totalAfter().remainder(new BigDecimal("5")))
                        .as("%s / %s", total, date)
                        .isEqualByComparingTo("0");
            }
        }

        @ParameterizedTest(name = "税込 {0}")
        @CsvSource({"1000", "1234", "99999", "147515", "1000000"})
        @DisplayName("端数は 0〜4 円、会社が負担する側へ倒れる")
        void theRoundingSlackFallsOnTheCompany(String total) {
            BigDecimal t = new BigDecimal(total);
            TransitionalDeduction.Result r = TransitionalDeduction.compute(t, LocalDate.of(2026, 9, 17));
            BigDecimal exact = t.subtract(t.multiply(new BigDecimal("1100"))
                    .divide(new BigDecimal("1120"), 6, java.math.RoundingMode.HALF_UP));
            BigDecimal slack = r.deduction().subtract(exact);
            assertThat(slack).isGreaterThanOrEqualTo(BigDecimal.ZERO);
            assertThat(slack).isLessThan(new BigDecimal("5"));
        }

        @Test
        @DisplayName("2031-10-01 以降は控除が 0% なので、消費税相当額を丸ごと引く")
        void afterTheLastTierTheWholeTaxIsDeducted() {
            TransitionalDeduction.Result r = TransitionalDeduction.compute(
                    new BigDecimal("120000"), LocalDate.of(2031, 10, 1));

            assertThat(r.ratePercent()).isZero();
            assertThat(r.totalAfter()).isEqualByComparingTo("110000");
            assertThat(r.deduction()).isEqualByComparingTo("10000");
            // 引いた額 ＝ 引いた後の内消費税そのもの
            assertThat(r.deduction()).isEqualByComparingTo(r.taxAfter());
        }
    }

    @Nested
    @DisplayName("引かない場合")
    class Noop {

        @Test
        @DisplayName("合計が 0 なら引かない")
        void zeroIsLeftAlone() {
            TransitionalDeduction.Result r =
                    TransitionalDeduction.compute(BigDecimal.ZERO, LocalDate.of(2026, 9, 17));
            assertThat(r.isNoop()).isTrue();
            assertThat(r.deduction()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("🔴 値引きで合計が負の伝票では引かない（引くと客の受取が増える）")
        void aNegativeTotalIsNeverDeductedFrom() {
            TransitionalDeduction.Result r =
                    TransitionalDeduction.compute(new BigDecimal("-3000"), LocalDate.of(2026, 9, 17));
            assertThat(r.isNoop()).isTrue();
            assertThat(r.deduction()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("合計が null でも落ちない")
        void nullIsTreatedAsZero() {
            assertThat(TransitionalDeduction.compute(null, LocalDate.of(2026, 9, 17)).isNoop()).isTrue();
        }
    }
}
