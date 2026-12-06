package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerBillingRule;
import com.scrapmetalrecycling.mapper.CustomerBillingRuleMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentAdjustmentMapper;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.mapper.ShipmentPhotoMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * ShipmentService 支払期日解決テスト（請求ルール接続）
 *
 * 解決順序:
 *   1. 顧客の有効な請求ルール（customer_billing_rules, priority昇順）から計算
 *      - AMOUNT条件（GTE/LTE/EQ）は税込合計で判定、OTHER/条件なしは無条件適用
 *      - actionDescription から期日パターン（"30"=日数, 翌月末, 翌々月末）を解釈
 *   2. ルールがない/合致しない/解釈不能 → 従来の customer.paymentTerms 文字列解析
 *   3. それも不可 → デフォルト翌月末
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ShipmentService 支払期日（請求ルール）テスト")
class ShipmentServiceBillingRuleTest {

    @Mock
    private ShipmentMapper shipmentMapper;

    @Mock
    private ShipmentItemMapper shipmentItemMapper;

    @Mock
    private ShipmentAdjustmentMapper shipmentAdjustmentMapper;

    @Mock
    private ShipmentPhotoMapper shipmentPhotoMapper;

    @Mock
    private PaymentAllocationMapper paymentAllocationMapper;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private CustomerBillingRuleMapper customerBillingRuleMapper;

    @InjectMocks
    private ShipmentService shipmentService;

    private static final LocalDate SHIP_DATE = LocalDate.of(2026, 7, 15);

    private CustomerBillingRule rule(String condType, String condOp, String condValue,
                                     String action, int priority) {
        return CustomerBillingRule.builder()
                .id(1L)
                .customerId(1L)
                .conditionType(condType)
                .conditionOperator(condOp)
                .conditionValue(condValue != null ? new BigDecimal(condValue) : null)
                .actionDescription(action)
                .priority(priority)
                .isActive(true)
                .build();
    }

    private void stubCustomerTerms(String paymentTerms) {
        when(customerMapper.selectById(1L)).thenReturn(
                Customer.builder().id(1L).name("テスト買取先").paymentTerms(paymentTerms).build());
    }

    @Nested
    @DisplayName("請求ルールに基づく期日計算")
    class RuleBasedTests {

        @Test
        @DisplayName("AMOUNT GTE 条件に合致: ルールの「翌々月末」で計算する")
        void testAmountRuleMatchedUsesRuleTerms() {
            when(customerBillingRuleMapper.selectList(any())).thenReturn(
                    List.of(rule("AMOUNT", "GTE", "100000", "翌々月末払い", 0)));

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            // 2026-07-15 の翌々月末 = 2026-09-30
            assertThat(due).isEqualTo(LocalDate.of(2026, 9, 30));
            // V26/F8: 第0優先級（売掛回収条件）の判定で顧客を1回読むようになった。
            // ルール適用後にフォールバック解析まで落ちないことは期日の値（翌々月末）自体が保証する。
        }

        @Test
        @DisplayName("条件なし（OTHER）ルール: 無条件で適用され日数指定「30」で計算する")
        void testUnconditionalRuleWithDays() {
            when(customerBillingRuleMapper.selectList(any())).thenReturn(
                    List.of(rule("OTHER", null, null, "30", 0)));

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("50000"));

            assertThat(due).isEqualTo(SHIP_DATE.plusDays(30));
        }

        @Test
        @DisplayName("複数ルール: priority順に評価し最初に合致したルールを使う")
        void testPriorityOrderRespected() {
            // priority昇順で返る前提（クエリがorderByAsc(priority)）
            when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of(
                    rule("AMOUNT", "GTE", "1000000", "翌々月末払い", 0),  // 不一致（金額不足）
                    rule("OTHER", null, null, "翌月末払い", 1)));          // 合致

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            // 翌月末 = 2026-08-31
            assertThat(due).isEqualTo(LocalDate.of(2026, 8, 31));
        }
    }

    @Nested
    @DisplayName("フォールバック（従来の paymentTerms 解析）")
    class FallbackTests {

        @Test
        @DisplayName("ルールなし: customer.paymentTerms「30」→ 30日後")
        void testNoRulesFallsBackToCustomerTerms() {
            when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of());
            stubCustomerTerms("30");

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            assertThat(due).isEqualTo(SHIP_DATE.plusDays(30));
        }

        @Test
        @DisplayName("ルール条件不一致: paymentTerms「月末締め翌月末払い」→ 翌月末")
        void testRuleNotMatchedFallsBack() {
            when(customerBillingRuleMapper.selectList(any())).thenReturn(
                    List.of(rule("AMOUNT", "GTE", "1000000", "翌々月末払い", 0)));
            stubCustomerTerms("月末締め翌月末払い");

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            assertThat(due).isEqualTo(LocalDate.of(2026, 8, 31));
        }

        @Test
        @DisplayName("ルールの期日文言が解釈不能（例:「現金手渡し」）: フォールバックする")
        void testUnparseableRuleActionFallsBack() {
            when(customerBillingRuleMapper.selectList(any())).thenReturn(
                    List.of(rule("OTHER", null, null, "現金手渡し", 0)));
            stubCustomerTerms("翌々月末");

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            assertThat(due).isEqualTo(LocalDate.of(2026, 9, 30));
        }

        @Test
        @DisplayName("ルールなし + paymentTermsなし: デフォルト翌月末")
        void testDefaultNextMonthEnd() {
            when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of());
            when(customerMapper.selectById(1L)).thenReturn(
                    Customer.builder().id(1L).name("テスト買取先").build());

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            assertThat(due).isEqualTo(LocalDate.of(2026, 8, 31));
        }

        @Test
        @DisplayName("ルールクエリの失敗: 例外を漏らさずフォールバックする")
        void testRuleQueryFailureFallsBack() {
            when(customerBillingRuleMapper.selectList(any())).thenThrow(new RuntimeException("DB接続エラー"));
            stubCustomerTerms("30");

            LocalDate due = shipmentService.resolvePaymentDueDate(
                    1L, SHIP_DATE, new BigDecimal("150000"));

            assertThat(due).isEqualTo(SHIP_DATE.plusDays(30));
        }
    }
}
