package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.DeductionGate.Party;
import com.scrapmetalrecycling.util.SlipDeductionDecision.Decision;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("1 枚の伝票で差し引くかを決める（扣税の合流点）")
class SlipDeductionDecisionTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 9, 17);   // 割合 80%
    private static final BigDecimal TOTAL = new BigDecimal("147515");
    private static final BigDecimal TAX = new BigDecimal("13410");      // 147515×10/110

    private static Party missing() { return new Party(false, null, "田中", null); }
    private static Party provided() { return new Party(false, null, "田中 太郎", "東京都〇〇区1-2-3"); }

    private static Decision decide(Party p, boolean applied) {
        return SlipDeductionDecision.decide("PURCHASE", p, TODAY, TOTAL, TAX, applied);
    }

    @Nested
    @DisplayName("引くとき")
    class Deducted {

        @Test
        @DisplayName("氏名も住所も無い客から、操作員が押したら引く")
        void theSwitchWasPressed() {
            Decision d = decide(missing(), true);

            assertThat(d.infoStatus()).isEqualTo("NOT_PROVIDED");
            assertThat(d.rate()).isEqualTo(80);
            assertThat(d.deduction()).isEqualByComparingTo("2635");
            assertThat(d.totalAmount()).isEqualByComparingTo("144880");
            assertThat(d.taxAmount()).isEqualByComparingTo("13171");
            assertThat(d.deducted()).isTrue();
        }

        @Test
        @DisplayName("🔴 伝票に焼くのは「引いた後」＝ 実際に渡す額（現金箱と同じ数）")
        void theStoredTotalIsWhatTheCustomerActuallyGets() {
            Decision d = decide(missing(), true);
            assertThat(d.totalAmount()).isLessThan(TOTAL);
            assertThat(TOTAL.subtract(d.totalAmount())).isEqualByComparingTo(d.deduction());
        }
    }

    @Nested
    @DisplayName("引かないとき")
    class NotDeducted {

        @Test
        @DisplayName("🔴 条件が揃っていても、押されていなければ引かない（裁定 44-2: 交渉の材料）")
        void nothingHappensUntilAHumanPressesIt() {
            Decision d = decide(missing(), false);

            assertThat(d.infoStatus()).as("記録は「未提供」のまま残る").isEqualTo("NOT_PROVIDED");
            assertThat(d.deducted()).isFalse();
            assertThat(d.rate()).isNull();
            assertThat(d.totalAmount()).isEqualByComparingTo(TOTAL);
            assertThat(d.taxAmount()).isEqualByComparingTo(TAX);
        }

        @Test
        @DisplayName("氏名も住所も揃っている客は、押しても引かない")
        void aFullyDeclaredCustomerIsNeverDeductedFrom() {
            Decision d = decide(provided(), true);
            assertThat(d.infoStatus()).isEqualTo("PROVIDED");
            assertThat(d.deducted()).isFalse();
            assertThat(d.totalAmount()).isEqualByComparingTo(TOTAL);
        }

        @Test
        @DisplayName("🔴 買家（こちらが売る相手）は押しても引かない")
        void salesPartnersAreNeverDeductedFrom() {
            Decision d = decide(new Party(true, null, "大西", null), true);
            assertThat(d.infoStatus()).isEqualTo("NOT_APPLICABLE");
            assertThat(d.deducted()).isFalse();
        }

        @Test
        @DisplayName("🔴 登録番号を持つ相手は押しても引かない（適格請求書が出る）")
        void registeredCounterpartiesAreNeverDeductedFrom() {
            Decision d = decide(new Party(false, "T1234567890123", "〇〇", null), true);
            assertThat(d.infoStatus()).isEqualTo("NOT_APPLICABLE");
            assertThat(d.deducted()).isFalse();
        }

        @Test
        @DisplayName("🔴 販売の伝票には掛からない（仕入税額控除の話だから）")
        void saleSlipsAreOutOfScope() {
            Decision d = SlipDeductionDecision.decide("SALE", missing(), TODAY, TOTAL, TAX, true);
            assertThat(d.infoStatus()).isEqualTo("NOT_APPLICABLE");
            assertThat(d.deducted()).isFalse();
            assertThat(d.totalAmount()).isEqualByComparingTo(TOTAL);
        }

        @Test
        @DisplayName("合計が 0 以下なら、押されていても引かない")
        void anEmptySlipIsLeftAlone() {
            Decision d = SlipDeductionDecision.decide(
                    "PURCHASE", missing(), TODAY, BigDecimal.ZERO, BigDecimal.ZERO, true);
            assertThat(d.deducted()).isFalse();
            assertThat(d.infoStatus()).isEqualTo("NOT_PROVIDED");
        }
    }

    @Nested
    @DisplayName("割合は取引日で決まる（裁定 65-3）")
    class RateByDate {

        @Test
        @DisplayName("同じ伝票でも、取引日が変われば引く額が変わる")
        void theSameSlipOnADifferentDayDeductsDifferently() {
            Decision before = SlipDeductionDecision.decide(
                    "PURCHASE", missing(), LocalDate.of(2026, 9, 30), TOTAL, TAX, true);
            Decision after = SlipDeductionDecision.decide(
                    "PURCHASE", missing(), LocalDate.of(2026, 10, 1), TOTAL, TAX, true);

            assertThat(before.rate()).isEqualTo(80);
            assertThat(after.rate()).isEqualTo(70);
            assertThat(after.deduction()).isGreaterThan(before.deduction());
        }
    }
}
