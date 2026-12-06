package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 買掛金支払期日計算テスト（V7 / F1会計基盤）
 *
 * ルール:
 *   MONTHLY かつ顧客に締日(closing_day)+支払日(payment_day)設定あり:
 *     締月 = 伝票日の日 <= 締日(月末クランプ) ? 当月 : 翌月
 *     期日 = 締月の翌月の支払日（31や月の日数超は月末にクランプ）
 *   TRANSFER または設定欠落（MONTHLY含む）: 伝票日 + 30日
 */
@DisplayName("PaymentDueDateCalculator 支払期日計算テスト")
class PaymentDueDateCalculatorTest {

    @Nested
    @DisplayName("MONTHLY: 締日/支払日ルール")
    class MonthlyRule {

        @Test
        @DisplayName("締20日・払10日: 6/19(締前) → 7/10")
        void testBeforeClosingDay() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 19), "MONTHLY", 20, 10))
                    .isEqualTo(LocalDate.of(2026, 7, 10));
        }

        @Test
        @DisplayName("締20日・払10日: 6/25(締後) → 締月7月 → 8/10")
        void testAfterClosingDayRollsToNextMonth() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 25), "MONTHLY", 20, 10))
                    .isEqualTo(LocalDate.of(2026, 8, 10));
        }

        @Test
        @DisplayName("締20日・払10日: 6/20(締日当日は当月扱い) → 7/10")
        void testOnClosingDayStaysInMonth() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 20), "MONTHLY", 20, 10))
                    .isEqualTo(LocalDate.of(2026, 7, 10));
        }

        @Test
        @DisplayName("月末締め翌月末払い(31/31): 6/19 → 7/31")
        void testEndOfMonthClosingAndPayment() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 19), "MONTHLY", 31, 31))
                    .isEqualTo(LocalDate.of(2026, 7, 31));
        }

        @Test
        @DisplayName("月末締め(31): 6/30は締日クランプ(30)当日 → 締月6月 → 7/31")
        void testClosingDayClampedToMonthEnd() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 30), "MONTHLY", 31, 31))
                    .isEqualTo(LocalDate.of(2026, 7, 31));
        }

        @Test
        @DisplayName("支払日31 → 2月は28日にクランプ(2026年平年): 1/31 → 2/28")
        void testPaymentDayClampedToFebruary() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 1, 31), "MONTHLY", 31, 31))
                    .isEqualTo(LocalDate.of(2026, 2, 28));
        }

        @Test
        @DisplayName("うるう年: 2024/1/31 → 2024/2/29")
        void testPaymentDayClampedToLeapFebruary() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2024, 1, 31), "MONTHLY", 31, 31))
                    .isEqualTo(LocalDate.of(2024, 2, 29));
        }

        @Test
        @DisplayName("支払日31 → 30日月にクランプ: 5/10(締20) → 6/30")
        void testPaymentDayClampedTo30DayMonth() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 5, 10), "MONTHLY", 20, 31))
                    .isEqualTo(LocalDate.of(2026, 6, 30));
        }

        @Test
        @DisplayName("年跨ぎ: 12/15(締20) → 締月12月 → 翌年1/10")
        void testYearRolloverDueInJanuary() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 12, 15), "MONTHLY", 20, 10))
                    .isEqualTo(LocalDate.of(2027, 1, 10));
        }

        @Test
        @DisplayName("年跨ぎ: 12/26(締20超過) → 締月翌年1月 → 翌年2/10")
        void testYearRolloverClosingInJanuary() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 12, 26), "MONTHLY", 20, 10))
                    .isEqualTo(LocalDate.of(2027, 2, 10));
        }
    }

    @Nested
    @DisplayName("TRANSFER / 設定欠落: 伝票日 + 30日")
    class FallbackRule {

        @Test
        @DisplayName("TRANSFER(設定ありでも) → +30日: 6/19 → 7/19")
        void testTransferPlus30Days() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 19), "TRANSFER", 20, 10))
                    .isEqualTo(LocalDate.of(2026, 7, 19));
        }

        @Test
        @DisplayName("MONTHLY だが締日なし → +30日")
        void testMonthlyMissingClosingDay() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 19), "MONTHLY", null, 10))
                    .isEqualTo(LocalDate.of(2026, 7, 19));
        }

        @Test
        @DisplayName("MONTHLY だが支払日なし → +30日")
        void testMonthlyMissingPaymentDay() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 19), "MONTHLY", 20, null))
                    .isEqualTo(LocalDate.of(2026, 7, 19));
        }

        @Test
        @DisplayName("方法null → +30日（防御的フォールバック）")
        void testNullMethodFallback() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 6, 19), null, 20, 10))
                    .isEqualTo(LocalDate.of(2026, 7, 19));
        }

        @Test
        @DisplayName("月末またぎ+30日: 12/15 → 翌年1/14")
        void testPlus30DaysAcrossYear() {
            assertThat(PaymentDueDateCalculator.computeDueDate(
                    LocalDate.of(2026, 12, 15), "TRANSFER", null, null))
                    .isEqualTo(LocalDate.of(2027, 1, 14));
        }
    }
}
