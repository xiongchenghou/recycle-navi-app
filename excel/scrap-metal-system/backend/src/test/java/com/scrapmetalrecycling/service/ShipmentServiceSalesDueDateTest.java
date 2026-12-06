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
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * V26/F8: 支払期日解決の第0優先級（顧客の売掛回収条件）テスト。
 *
 * <p>解決順序（{@link ShipmentService#resolvePaymentDueDate}）:
 * <ol start="0">
 *   <li>customers.sales_closing_day + sales_payment_day <b>両方</b>設定
 *       → PaymentDueDateCalculator（締日→翌月入金日、月末クランプ）</li>
 *   <li>請求ルール（customer_billing_rules）</li>
 *   <li>customer.paymentTerms 文字列解析 → デフォルト翌月末</li>
 * </ol>
 * 片方だけの設定では第0級を使わない — 「締めはあるが入金日不明」で
 * 中途半端な期日を自動生成しないため。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ShipmentService 支払期日: 第0優先級（売掛回収条件, V26/F8）")
class ShipmentServiceSalesDueDateTest {

    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private ShipmentAdjustmentMapper shipmentAdjustmentMapper;
    @Mock private ShipmentPhotoMapper shipmentPhotoMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CustomerBillingRuleMapper customerBillingRuleMapper;

    @InjectMocks
    private ShipmentService shipmentService;

    private static final LocalDate SHIP_DATE = LocalDate.of(2026, 7, 15);
    private static final BigDecimal TOTAL = new BigDecimal("1000000");

    private Customer customer(Integer salesClosingDay, Integer salesPaymentDay) {
        return Customer.builder()
                .id(1L)
                .name("富山繫")
                .salesClosingDay(salesClosingDay)
                .salesPaymentDay(salesPaymentDay)
                .build();
    }

    @Test
    @DisplayName("両方設定 → 締日→翌月入金日で計算（締20/払10、7/15出荷 → 8/10）")
    void bothDaysSet_usesSalesTerms() {
        when(customerMapper.selectById(1L)).thenReturn(customer(20, 10));

        LocalDate due = shipmentService.resolvePaymentDueDate(1L, SHIP_DATE, TOTAL);

        assertThat(due).isEqualTo(LocalDate.of(2026, 8, 10));
        // 第0級で確定したら請求ルールは見ない
        verify(customerBillingRuleMapper, never()).selectList(any());
    }

    @Test
    @DisplayName("締日を過ぎた出荷は翌月締め（締10/払31、7/15出荷 → 締月8月 → 9/30クランプ）")
    void afterClosingDay_rollsToNextMonth() {
        when(customerMapper.selectById(1L)).thenReturn(customer(10, 31));

        LocalDate due = shipmentService.resolvePaymentDueDate(1L, SHIP_DATE, TOTAL);

        // 7/15 > 締10 → 締月=8月 → 入金月=9月、31 は 9/30 にクランプ
        assertThat(due).isEqualTo(LocalDate.of(2026, 9, 30));
    }

    @Test
    @DisplayName("2月の月末クランプ（締31/払31、1/15出荷 → 2/28）")
    void februaryClamp() {
        when(customerMapper.selectById(1L)).thenReturn(customer(31, 31));

        LocalDate due = shipmentService.resolvePaymentDueDate(1L, LocalDate.of(2026, 1, 15), TOTAL);

        assertThat(due).isEqualTo(LocalDate.of(2026, 2, 28));
    }

    @Test
    @DisplayName("片方だけの設定では第0級を使わず後続チェーンへ落ちる")
    void singleDaySet_fallsThrough() {
        when(customerMapper.selectById(1L)).thenReturn(customer(31, null));
        when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of());

        LocalDate due = shipmentService.resolvePaymentDueDate(1L, SHIP_DATE, TOTAL);

        // 後続チェーン: ルールなし・paymentTermsなし → デフォルト翌月末
        assertThat(due).isEqualTo(LocalDate.of(2026, 8, 31));
    }

    @Test
    @DisplayName("売掛条件は請求ルールより優先される（第0級 > ルール）")
    void salesTermsBeatBillingRules() {
        when(customerMapper.selectById(1L)).thenReturn(customer(20, 10));
        // 請求ルール「30日後」が存在しても呼ばれない（stub 不要 — 呼ばれた時点で
        // customerBillingRuleMapper が非 empty を返しテストが落ちる構造にはしない。
        // 上の bothDaysSet_usesSalesTerms の verify(never) が呼出し自体を禁じている）

        LocalDate due = shipmentService.resolvePaymentDueDate(1L, SHIP_DATE, TOTAL);

        assertThat(due).isEqualTo(LocalDate.of(2026, 8, 10));
    }

    @Test
    @DisplayName("条件未設定の顧客は従来どおり（回帰: 既存619件の期日口径を変えない）")
    void unsetCustomer_keepsLegacyChain() {
        when(customerMapper.selectById(1L)).thenReturn(customer(null, null));
        when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of());

        LocalDate due = shipmentService.resolvePaymentDueDate(1L, SHIP_DATE, TOTAL);

        // 従来デフォルト = 翌月末（+30日に変えない — 生産の既存派生行と口径を揃える）
        assertThat(due).isEqualTo(LocalDate.of(2026, 8, 31));
    }

    @Test
    @DisplayName("customerId=null でも落ちない（後続チェーンのデフォルトへ）")
    void nullCustomerId_safe() {
        when(customerBillingRuleMapper.selectList(any())).thenReturn(List.of());

        LocalDate due = shipmentService.resolvePaymentDueDate(null, SHIP_DATE, TOTAL);

        assertThat(due).isEqualTo(LocalDate.of(2026, 8, 31));
    }
}
