package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PayableDTO;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.PayablePaymentRequest;
import com.scrapmetalrecycling.dto.BankReconciliationDTO;
import com.scrapmetalrecycling.dto.BankReconciliationRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.CustomerPrepaidBalance;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.PurchasePayment;
import com.scrapmetalrecycling.entity.PurchasePaymentAllocation;
import com.scrapmetalrecycling.entity.PurchasePaymentReconciliation;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.CustomerPrepaidBalanceMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.PurchasePaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.PurchasePaymentMapper;
import com.scrapmetalrecycling.mapper.PurchasePaymentReconciliationMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * PayableService 買掛金モジュールテスト（V7 / F1会計基盤）
 *
 * 対象:
 *   - 一覧: remaining/overdue 算出
 *   - サマリー: unpaid/partial/overdue/dueToday（残額ベース）+ prepaidTotal
 *   - 支払記録: 明示配分の検証 / 自動配分（期日古い順）/ 過払い→前払繰越 / 前払使用
 *   - 支払取消: 全逆向 / 前払消費済みの場合の拒否
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("PayableService 買掛金テスト")
class PayableServiceTest {

    @Mock
    private PurchasePayableMapper payableMapper;

    @Mock
    private PurchasePaymentMapper paymentMapper;

    @Mock
    private PurchasePaymentReconciliationMapper reconciliationMapper;

    @Mock
    private PurchasePaymentAllocationMapper allocationMapper;

    @Mock
    private CustomerPrepaidBalanceMapper prepaidMapper;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private SlipMapper slipMapper;

    @InjectMocks
    private PayableService payableService;

    private final LocalDate today = LocalDate.now();

    @BeforeEach
    void setUp() {
        lenient().when(paymentMapper.insert(any(PurchasePayment.class))).thenAnswer(inv -> {
            PurchasePayment p = inv.getArgument(0);
            p.setId(500L);
            return 1;
        });
        lenient().when(allocationMapper.insert(any(PurchasePaymentAllocation.class))).thenAnswer(inv -> {
            PurchasePaymentAllocation a = inv.getArgument(0);
            a.setId(600L);
            return 1;
        });
    }

    @Nested
    @DisplayName("銀行明細照合: 元支払を変えずに追記")
    class BankReconciliationTests {

        private PurchasePayment transfer() {
            return PurchasePayment.builder()
                    .id(500L).customerId(7L).customerName("法人顧客A")
                    .paymentDate(LocalDate.of(2026, 9, 8)).method("TRANSFER")
                    .bankName("みずほ銀行").amount(new BigDecimal("100000"))
                    .status("ACTIVE").build();
        }

        @Test
        void recordsAMatchWithoutMutatingThePayment() {
            when(paymentMapper.selectByIdForUpdate(500L)).thenReturn(transfer());
            when(reconciliationMapper.findOne(500L)).thenReturn(BankReconciliationDTO.builder()
                    .paymentId(500L).outcome("MATCHED").reconciliationCount(1).build());

            BankReconciliationDTO result = payableService.reconcileBankPayment(500L,
                    BankReconciliationRequest.builder().statementAmount(new BigDecimal("100000")).build(),
                    "経理担当");

            ArgumentCaptor<PurchasePaymentReconciliation> saved =
                    ArgumentCaptor.forClass(PurchasePaymentReconciliation.class);
            verify(reconciliationMapper).insert(saved.capture());
            assertThat(saved.getValue().getSystemAmount()).isEqualByComparingTo("100000");
            assertThat(saved.getValue().getStatementAmount()).isEqualByComparingTo("100000");
            assertThat(saved.getValue().getDifferenceAmount()).isZero();
            assertThat(saved.getValue().getOutcome()).isEqualTo("MATCHED");
            assertThat(saved.getValue().getReconciledBy()).isEqualTo("経理担当");
            assertThat(result.getOutcome()).isEqualTo("MATCHED");
            verify(paymentMapper, never()).updateById(any(PurchasePayment.class));
        }

        @Test
        void requiresANoteForDifferencesAndDoesNotWriteHalfAnAudit() {
            when(paymentMapper.selectByIdForUpdate(500L)).thenReturn(transfer());

            assertThatThrownBy(() -> payableService.reconcileBankPayment(500L,
                    BankReconciliationRequest.builder().statementAmount(new BigDecimal("99000")).build(),
                    "経理担当"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("差異がある場合");

            verify(reconciliationMapper, never()).insert(any(PurchasePaymentReconciliation.class));
            verify(paymentMapper, never()).updateById(any(PurchasePayment.class));
        }

        @Test
        void treatsAVoidedTransferAsZeroExpectedWithoutLosingTheOriginalAmount() {
            PurchasePayment voided = transfer();
            voided.setStatus("VOIDED");
            when(paymentMapper.selectByIdForUpdate(500L)).thenReturn(voided);
            when(reconciliationMapper.findOne(500L)).thenReturn(BankReconciliationDTO.builder()
                    .paymentId(500L).systemAmount(BigDecimal.ZERO)
                    .recordedAmount(new BigDecimal("100000"))
                    .outcome("MATCHED").reconciliationCount(1).build());

            payableService.reconcileBankPayment(500L,
                    BankReconciliationRequest.builder().statementAmount(BigDecimal.ZERO).build(),
                    "経理担当");

            ArgumentCaptor<PurchasePaymentReconciliation> saved =
                    ArgumentCaptor.forClass(PurchasePaymentReconciliation.class);
            verify(reconciliationMapper).insert(saved.capture());
            assertThat(saved.getValue().getSystemAmount()).isZero();
            assertThat(saved.getValue().getStatementAmount()).isZero();
            assertThat(saved.getValue().getOutcome()).isEqualTo("MATCHED");
            assertThat(voided.getAmount()).isEqualByComparingTo("100000");
            verify(paymentMapper, never()).updateById(any(PurchasePayment.class));
        }

        @Test
        void rejectsCashPaymentsAndFractionalYen() {
            PurchasePayment cash = transfer();
            cash.setMethod("CASH");
            when(paymentMapper.selectByIdForUpdate(500L)).thenReturn(cash);
            assertThatThrownBy(() -> payableService.reconcileBankPayment(500L,
                    BankReconciliationRequest.builder().statementAmount(new BigDecimal("100000")).build(),
                    "経理担当"))
                    .hasMessageContaining("振込支払だけ");

            when(paymentMapper.selectByIdForUpdate(500L)).thenReturn(transfer());
            assertThatThrownBy(() -> payableService.reconcileBankPayment(500L,
                    BankReconciliationRequest.builder().statementAmount(new BigDecimal("100000.5")).build(),
                    "経理担当"))
                    .hasMessageContaining("整数円");
        }
    }

    private PurchasePayable payable(Long id, LocalDate due, String amount, String paid, String status) {
        return PurchasePayable.builder()
                .id(id).slipId(id + 1000).customerId(7L).customerName("法人顧客A")
                .dueDate(due)
                .amount(new BigDecimal(amount))
                .paidAmount(new BigDecimal(paid))
                .status(status)
                .build();
    }

    private PayablePaymentRequest paymentRequest(String amount, Boolean usePrepaid,
                                                 List<PayablePaymentRequest.AllocationRequest> allocations) {
        return PayablePaymentRequest.builder()
                .customerId(7L)
                .paymentDate(LocalDate.of(2026, 7, 30))
                .method("TRANSFER")
                .bankName("みずほ銀行")
                .amount(new BigDecimal(amount))
                .usePrepaid(usePrepaid)
                .allocations(allocations)
                .operatorName("経理担当")
                .build();
    }

    // ====================================================================
    // 一覧
    // ====================================================================

    @Nested
    @DisplayName("一覧: remaining / overdue 算出")
    class ListTests {

        @Test
        @DisplayName("remaining = amount - paidAmount、期限超過の未決済のみ overdue=true")
        void testListComputesRemainingAndOverdue() {
            PayableDTO overdueRow = PayableDTO.builder()
                    .id(1L).slipNo(40001).status("UNPAID")
                    .dueDate(today.minusDays(1))
                    .amount(new BigDecimal("300000")).paidAmount(new BigDecimal("0"))
                    .build();
            PayableDTO paidRow = PayableDTO.builder()
                    .id(2L).slipNo(40002).status("PAID")
                    .dueDate(today.minusDays(10))
                    .amount(new BigDecimal("200000")).paidAmount(new BigDecimal("200000"))
                    .build();
            PayableDTO futureRow = PayableDTO.builder()
                    .id(3L).slipNo(40003).status("PARTIAL")
                    .dueDate(today.plusDays(5))
                    .amount(new BigDecimal("100000")).paidAmount(new BigDecimal("40000"))
                    .build();
            when(payableMapper.findWithSlipNo(null, null, null, null))
                    .thenReturn(List.of(overdueRow, paidRow, futureRow));

            List<PayableDTO> result = payableService.list(null, null, null, null);

            assertThat(result).hasSize(3);
            assertThat(result.get(0).getRemaining()).isEqualByComparingTo("300000");
            assertThat(result.get(0).getOverdue()).isTrue();
            // PAID は期限が過ぎていても overdue=false
            assertThat(result.get(1).getRemaining()).isEqualByComparingTo("0");
            assertThat(result.get(1).getOverdue()).isFalse();
            // 期限内の PARTIAL は overdue=false
            assertThat(result.get(2).getRemaining()).isEqualByComparingTo("60000");
            assertThat(result.get(2).getOverdue()).isFalse();
        }

@Test
        @DisplayName("P1: 元伝票が作廃・削除された行は slipVoided=true で返る（一覧が伝票状態を見る）")
        void testListFlagsDetachedRows() {
            PayableDTO liveRow = PayableDTO.builder()
                    .id(1L).slipNo(40001).status("UNPAID").slipStatus("LEDGER_CONFIRMED")
                    .dueDate(today.plusDays(3))
                    .amount(new BigDecimal("1000000")).paidAmount(BigDecimal.ZERO)
                    .build();
            PayableDTO voidedRow = PayableDTO.builder()
                    .id(2L).slipNo(40002).status("PARTIAL").slipStatus("VOID")
                    .dueDate(today.plusDays(3))
                    .amount(new BigDecimal("1000000")).paidAmount(new BigDecimal("300000"))
                    .build();
            PayableDTO deletedSlipRow = PayableDTO.builder()
                    .id(3L).status("UNPAID").slipStatus("DELETED")
                    .dueDate(today.plusDays(3))
                    .amount(new BigDecimal("50000")).paidAmount(BigDecimal.ZERO)
                    .build();
            when(payableMapper.findWithSlipNo(null, null, null, null))
                    .thenReturn(List.of(liveRow, voidedRow, deletedSlipRow));

            List<PayableDTO> result = payableService.list(null, null, null, null);

            assertThat(result.get(0).getSlipVoided()).isFalse();
            assertThat(result.get(1).getSlipVoided()).isTrue();
            assertThat(result.get(2).getSlipVoided()).isTrue();
            // 残額の算出は従来どおり（作廃済みでも金額は隠さない — 見えないと直せない）
            assertThat(result.get(1).getRemaining()).isEqualByComparingTo("700000");
        }
    }

    // ====================================================================
    // サマリー
    // ====================================================================

    @Nested
    @DisplayName("サマリー: 残額ベース集計 + prepaidTotal")
    class SummaryTests {

        @Test
        @DisplayName("unpaid/partial/overdue/dueToday は残額で集計、prepaidTotal は全顧客合計")
        void testSummary() {
            // UNPAID 期限超過 300000
            PurchasePayable overdueUnpaid = payable(1L, today.minusDays(3), "300000", "0", "UNPAID");
            // PARTIAL 本日期日 残 150000
            PurchasePayable dueTodayPartial = payable(2L, today, "250000", "100000", "PARTIAL");
            // UNPAID 期限内 100000
            PurchasePayable future = payable(3L, today.plusDays(10), "100000", "0", "UNPAID");
            when(payableMapper.findOpen(null)).thenReturn(List.of(overdueUnpaid, dueTodayPartial, future));
            // P1: 根拠を失った買掛金は無し（この検証の対象外）
            when(payableMapper.findDetachedOpen()).thenReturn(List.of());
            when(prepaidMapper.sumBalances()).thenReturn(new BigDecimal("50000"));

            Map<String, Object> summary = payableService.getSummary();

            assertThat(summary.get("unpaidCount")).isEqualTo(2L);
            assertThat((BigDecimal) summary.get("unpaidAmount")).isEqualByComparingTo("400000");
            assertThat(summary.get("partialCount")).isEqualTo(1L);
            assertThat((BigDecimal) summary.get("partialAmount")).isEqualByComparingTo("150000");
            assertThat(summary.get("overdueCount")).isEqualTo(1L);
            assertThat((BigDecimal) summary.get("overdueAmount")).isEqualByComparingTo("300000");
            assertThat(summary.get("dueTodayCount")).isEqualTo(1L);
            assertThat((BigDecimal) summary.get("dueTodayAmount")).isEqualByComparingTo("150000");
            assertThat(summary.get("detachedCount")).isEqualTo(0L);
            assertThat((BigDecimal) summary.get("prepaidTotal")).isEqualByComparingTo("50000");
        }

@Test
        @DisplayName("首页: 期限から 8 日以上過ぎた買掛は overdueLong* にも数える（7 日は数えない・大王 11-06 卡①）")
        void testSummaryOverdueLongBucket() {
            when(payableMapper.findOpen(null)).thenReturn(List.of(
                    payable(1L, today.minusDays(7), "100000", "0", "UNPAID"),      // 7 日超過 → 黄
                    payable(2L, today.minusDays(8), "200000", "50000", "PARTIAL"),  // 8 日超過 → 赤（残 15 万）
                    payable(3L, today.minusDays(40), "300000", "0", "UNPAID"),      // 40 日超過 → 赤
                    payable(4L, today, "999", "0", "UNPAID")));                      // 今日期限 → どちらでもない
            when(payableMapper.findDetachedOpen()).thenReturn(List.of());
            when(prepaidMapper.sumBalances()).thenReturn(BigDecimal.ZERO);

            Map<String, Object> summary = payableService.getSummary();

            assertThat(summary.get("overdueCount")).isEqualTo(3L);
            assertThat(summary.get("overdueLongCount")).isEqualTo(2L);
            assertThat((BigDecimal) summary.get("overdueLongAmount")).isEqualByComparingTo("450000");
        }

        @Test
        @DisplayName("P1: 元伝票が作廃された買掛金は未払合計から外し detached* として別に返す")
        void testSummaryReportsDetachedPayables() {
            when(payableMapper.findOpen(null)).thenReturn(List.of(
                    payable(1L, today.plusDays(5), "100000", "0", "UNPAID")));
            // 100万の伝票に30万の内金を払った後で伝票を作廃した幽霊行
            when(payableMapper.findDetachedOpen()).thenReturn(List.of(
                    payable(9L, today.minusDays(2), "1000000", "300000", "PARTIAL")));
            when(prepaidMapper.sumBalances()).thenReturn(BigDecimal.ZERO);

            Map<String, Object> summary = payableService.getSummary();

            // 幽霊行は通常の集計に一切入らない（findOpen が返さない前提の口径）
            assertThat((BigDecimal) summary.get("unpaidAmount")).isEqualByComparingTo("100000");
            assertThat((BigDecimal) summary.get("partialAmount")).isEqualByComparingTo("0");
            // 気づける場所: 残額と「裏付けの無い支払済額」を別枠で出す
            assertThat(summary.get("detachedCount")).isEqualTo(1L);
            assertThat((BigDecimal) summary.get("detachedAmount")).isEqualByComparingTo("700000");
            assertThat((BigDecimal) summary.get("detachedPaidAmount")).isEqualByComparingTo("300000");
        }
    }

    // ====================================================================
    // 支払記録 — 自動配分
    // ====================================================================

    @Nested
    @DisplayName("支払記録: 自動配分（期日古い順）・過払い・前払使用")
    class RecordPaymentTests {

        @Test
        @DisplayName("自動配分: 期日の古い順に消込（先頭PAID、次PARTIAL）")
        void testAutoAllocationOldestFirst() {
            PurchasePayable first = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            PurchasePayable second = payable(2L, LocalDate.of(2026, 8, 10), "200000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(first, second));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            PayablePaymentDTO result = payableService.recordPayment(
                    paymentRequest("400000", null, null), null);

            // 配分: 300000 + 100000
            assertThat(result.getAllocations()).hasSize(2);
            assertThat(result.getAllocations().get(0).getPayableId()).isEqualTo(1L);
            assertThat(result.getAllocations().get(0).getAmount()).isEqualByComparingTo("300000");
            assertThat(result.getAllocations().get(1).getPayableId()).isEqualTo(2L);
            assertThat(result.getAllocations().get(1).getAmount()).isEqualByComparingTo("100000");
            assertThat(result.getPrepaidAdded()).isEqualByComparingTo("0");
            assertThat(result.getPrepaidUsed()).isEqualByComparingTo("0");

            // 買掛金ステータス更新
            assertThat(first.getPaidAmount()).isEqualByComparingTo("300000");
            assertThat(first.getStatus()).isEqualTo("PAID");
            assertThat(second.getPaidAmount()).isEqualByComparingTo("100000");
            assertThat(second.getStatus()).isEqualTo("PARTIAL");
            verify(payableMapper, times(2)).updateById(any(PurchasePayable.class));
            verify(allocationMapper, times(2)).insert(any(PurchasePaymentAllocation.class));

            // 支払レコード ACTIVE
            ArgumentCaptor<PurchasePayment> captor = ArgumentCaptor.forClass(PurchasePayment.class);
            verify(paymentMapper, times(1)).insert(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("ACTIVE");
            assertThat(captor.getValue().getCustomerName()).isEqualTo("法人顧客A");
        }

        @Test
        @DisplayName("過払い: 残りは前払残高へ繰越（prepaidAdded）")
        void testOverpayGoesToPrepaid() {
            PurchasePayable only = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(only));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            PayablePaymentDTO result = payableService.recordPayment(
                    paymentRequest("500000", null, null), null);

            assertThat(result.getPrepaidAdded()).isEqualByComparingTo("200000");
            assertThat(result.getPrepaidUsed()).isEqualByComparingTo("0");

            // Fix4: 絶対値上書きではなく原子的デルタ（+200000）で繰越
            ArgumentCaptor<BigDecimal> deltaCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(prepaidMapper, times(1)).applyDelta(eq(7L), deltaCaptor.capture());
            assertThat(deltaCaptor.getValue()).isEqualByComparingTo("200000");
            verify(prepaidMapper, never()).insert(any(CustomerPrepaidBalance.class));
            verify(prepaidMapper, never()).updateById(any(CustomerPrepaidBalance.class));
        }

        @Test
        @DisplayName("usePrepaid=true: 前払残高を行ロックで読みプールに含め、使用分をデルタ減算")
        void testUsePrepaidExpandsPool() {
            PurchasePayable only = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(only));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());
            CustomerPrepaidBalance prepaid = CustomerPrepaidBalance.builder()
                    .customerId(7L).balance(new BigDecimal("250000")).build();
            // Fix4: 消費時は selectForUpdate（FOR UPDATE）で読む
            when(prepaidMapper.selectForUpdate(7L)).thenReturn(prepaid);

            PayablePaymentDTO result = payableService.recordPayment(
                    paymentRequest("100000", true, null), null);

            // プール = 100000 + 250000 → 300000 消込 → 前払使用 200000
            assertThat(result.getAllocations()).hasSize(1);
            assertThat(result.getAllocations().get(0).getAmount()).isEqualByComparingTo("300000");
            assertThat(result.getPrepaidUsed()).isEqualByComparingTo("200000");
            assertThat(result.getPrepaidAdded()).isEqualByComparingTo("0");
            assertThat(only.getStatus()).isEqualTo("PAID");

            // Fix4: 原子的デルタ -200000（残高 250000 → 50000 はDB側で加算）
            ArgumentCaptor<BigDecimal> deltaCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(prepaidMapper, times(1)).applyDelta(eq(7L), deltaCaptor.capture());
            assertThat(deltaCaptor.getValue()).isEqualByComparingTo("-200000");
            verify(prepaidMapper, never()).updateById(any(CustomerPrepaidBalance.class));
        }

        @Test
        @DisplayName("usePrepaid=false（既定）: 前払残高はプールに含めず、読みも行わない")
        void testWithoutUsePrepaidPoolIsAmountOnly() {
            PurchasePayable only = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(only));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            PayablePaymentDTO result = payableService.recordPayment(
                    paymentRequest("100000", null, null), null);

            assertThat(result.getAllocations()).hasSize(1);
            assertThat(result.getAllocations().get(0).getAmount()).isEqualByComparingTo("100000");
            assertThat(result.getPrepaidUsed()).isEqualByComparingTo("0");
            assertThat(only.getStatus()).isEqualTo("PARTIAL");
            // 前払は読みも書きもしない
            verify(prepaidMapper, never()).selectForUpdate(anyLong());
            verify(prepaidMapper, never()).applyDelta(anyLong(), any(BigDecimal.class));
        }
    }

    // ====================================================================
    // 支払記録 — 明示配分の検証
    // ====================================================================

    @Nested
    @DisplayName("支払記録: 明示配分の検証")
    class ExplicitAllocationTests {

        @Test
        @DisplayName("明示配分が残額を超える → 拒否")
        void testAllocationExceedsRemaining() {
            PurchasePayable only = payable(1L, LocalDate.of(2026, 7, 10), "300000", "250000", "PARTIAL");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(only));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            List<PayablePaymentRequest.AllocationRequest> allocs = List.of(
                    PayablePaymentRequest.AllocationRequest.builder()
                            .payableId(1L).amount(new BigDecimal("100000")).build());

            assertThatThrownBy(() -> payableService.recordPayment(
                    paymentRequest("100000", null, allocs), null))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("残額");

            verify(paymentMapper, never()).insert(any(PurchasePayment.class));
        }

        @Test
        @DisplayName("明示配分の合計が支払額を超える → 拒否")
        void testAllocationSumExceedsAmount() {
            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            PurchasePayable b = payable(2L, LocalDate.of(2026, 8, 10), "200000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(a, b));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            List<PayablePaymentRequest.AllocationRequest> allocs = List.of(
                    PayablePaymentRequest.AllocationRequest.builder()
                            .payableId(1L).amount(new BigDecimal("300000")).build(),
                    PayablePaymentRequest.AllocationRequest.builder()
                            .payableId(2L).amount(new BigDecimal("200000")).build());

            assertThatThrownBy(() -> payableService.recordPayment(
                    paymentRequest("400000", null, allocs), null))
                    .isInstanceOf(IllegalArgumentException.class);

            verify(paymentMapper, never()).insert(any(PurchasePayment.class));
        }

        @Test
        @DisplayName("他顧客・存在しない買掛金への配分 → 拒否")
        void testAllocationToUnknownPayable() {
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of());
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            List<PayablePaymentRequest.AllocationRequest> allocs = List.of(
                    PayablePaymentRequest.AllocationRequest.builder()
                            .payableId(999L).amount(new BigDecimal("100000")).build());

            assertThatThrownBy(() -> payableService.recordPayment(
                    paymentRequest("100000", null, allocs), null))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("Fix5: 明示配分の空配列 = 消込なし（自動配分に落ちず、全額前払へ繰越）")
        void testEmptyAllocationsMeansAllocateNothing() {
            // 未決済買掛金があっても、空配列は「どれにも消し込まない」の明示指示
            PurchasePayable only = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(only));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            PayablePaymentDTO result = payableService.recordPayment(
                    paymentRequest("100000", null, List.of()), null);

            assertThat(result.getAllocations()).isEmpty();
            assertThat(result.getPrepaidAdded()).isEqualByComparingTo("100000");
            assertThat(result.getPrepaidUsed()).isEqualByComparingTo("0");
            verify(allocationMapper, never()).insert(any(PurchasePaymentAllocation.class));
            verify(payableMapper, never()).updateById(any(PurchasePayable.class));
            assertThat(only.getPaidAmount()).isEqualByComparingTo("0");

            ArgumentCaptor<BigDecimal> deltaCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(prepaidMapper, times(1)).applyDelta(eq(7L), deltaCaptor.capture());
            assertThat(deltaCaptor.getValue()).isEqualByComparingTo("100000");
        }

        @Test
        @DisplayName("Fix5: allocations=null は従来通り自動配分（期日古い順）")
        void testNullAllocationsStillAutoAllocates() {
            PurchasePayable only = payable(1L, LocalDate.of(2026, 7, 10), "300000", "0", "UNPAID");
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of(only));
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            PayablePaymentDTO result = payableService.recordPayment(
                    paymentRequest("100000", null, null), null);

            assertThat(result.getAllocations()).hasSize(1);
            assertThat(result.getAllocations().get(0).getPayableId()).isEqualTo(1L);
        }

        @Test
        @DisplayName("amount<=0 → 拒否")
        void testNonPositiveAmountRejected() {
            assertThatThrownBy(() -> payableService.recordPayment(
                    paymentRequest("0", null, null), null))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("不正な支払方法 → 拒否")
        void testInvalidMethodRejected() {
            PayablePaymentRequest req = paymentRequest("100000", null, null);
            req.setMethod("BITCOIN");

            assertThatThrownBy(() -> payableService.recordPayment(req, null))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    // ====================================================================
    // 操作者帰属（Fix9）・顧客存在検証（Fix10）
    // ====================================================================

    @Nested
    @DisplayName("Fix9/Fix10: 操作者帰属と顧客存在検証")
    class OperatorAndCustomerValidationTests {

        @Test
        @DisplayName("Fix9: JWT操作者があればボディの operatorName より優先（なりすまし防止）")
        void testJwtOperatorPreferredOverBody() {
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of());
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            // リクエストボディは operatorName="経理担当" を主張しているが JWT は "JWT操作員"
            payableService.recordPayment(paymentRequest("100000", null, null), "JWT操作員");

            ArgumentCaptor<PurchasePayment> captor = ArgumentCaptor.forClass(PurchasePayment.class);
            verify(paymentMapper, times(1)).insert(captor.capture());
            assertThat(captor.getValue().getOperatorName()).isEqualTo("JWT操作員");
        }

        @Test
        @DisplayName("Fix9: JWT属性がない場合のみボディの operatorName をフォールバック使用")
        void testBodyOperatorUsedOnlyAsFallback() {
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of());
            when(customerMapper.selectById(7L)).thenReturn(Customer.builder().id(7L).name("法人顧客A").build());

            payableService.recordPayment(paymentRequest("100000", null, null), null);

            ArgumentCaptor<PurchasePayment> captor = ArgumentCaptor.forClass(PurchasePayment.class);
            verify(paymentMapper, times(1)).insert(captor.capture());
            assertThat(captor.getValue().getOperatorName()).isEqualTo("経理担当");
        }

        @Test
        @DisplayName("Fix10: 存在しない顧客への支払記録 → 404（一切の書き込み前）")
        void testUnknownCustomerRejectedBeforeAnyWrite() {
            when(customerMapper.selectById(99L)).thenReturn(null);

            PayablePaymentRequest req = PayablePaymentRequest.builder()
                    .customerId(99L)
                    .amount(new BigDecimal("100000"))
                    .method("TRANSFER")
                    .build();

            assertThatThrownBy(() -> payableService.recordPayment(req, "操作員"))
                    .isInstanceOf(ResourceNotFoundException.class)
                    .hasMessageContaining("顧客");

            verify(paymentMapper, never()).insert(any(PurchasePayment.class));
            verify(allocationMapper, never()).insert(any(PurchasePaymentAllocation.class));
            verify(payableMapper, never()).findOpenForUpdate(anyLong());
            verify(prepaidMapper, never()).applyDelta(anyLong(), any(BigDecimal.class));
        }
    }

    // ====================================================================
    // 統合済み顧客への書き込み（V12/F4）
    // ====================================================================

    @Nested
    @DisplayName("V12: 統合済み顧客IDでの支払記録は統合先へ解決される")
    class MergedCustomerResolutionTests {

        private Customer merged(Long id, String name, Long mergedInto) {
            Customer c = Customer.builder().id(id).name(name).build();
            c.setMergedIntoCustomerId(mergedInto);
            return c;
        }

        @Test
        @DisplayName("統合済みIDで支払うと、支払記録も消込も統合先に付く（金が迷子にならない）")
        void paymentIsRepointedToLiveTarget() {
            // 7 は 8 に統合済み。古い画面・ブックマークが 7 を送ってくる想定
            when(customerMapper.selectById(7L)).thenReturn(merged(7L, "田中商店", 8L));
            when(customerMapper.selectById(8L))
                    .thenReturn(Customer.builder().id(8L).name("田中商事").build());
            when(payableMapper.findOpenForUpdate(8L)).thenReturn(List.of());

            payableService.recordPayment(paymentRequest("100000", null, null), "経理担当");

            ArgumentCaptor<PurchasePayment> captor = ArgumentCaptor.forClass(PurchasePayment.class);
            verify(paymentMapper).insert(captor.capture());
            assertThat(captor.getValue().getCustomerId()).isEqualTo(8L);
            assertThat(captor.getValue().getCustomerName()).isEqualTo("田中商事");
            // 消込対象も統合先の買掛金を見る（統合元のリストを引かない）
            verify(payableMapper).findOpenForUpdate(8L);
            verify(payableMapper, never()).findOpenForUpdate(7L);
        }

        @Test
        @DisplayName("前払残高の繰越先も統合先（誰にも見えない顧客に残高を積まない）")
        void prepaidCarryOverGoesToLiveTarget() {
            when(customerMapper.selectById(7L)).thenReturn(merged(7L, "田中商店", 8L));
            when(customerMapper.selectById(8L))
                    .thenReturn(Customer.builder().id(8L).name("田中商事").build());
            when(payableMapper.findOpenForUpdate(8L)).thenReturn(List.of());

            // 未決済の買掛金が無いので全額が前払へ繰り越される
            payableService.recordPayment(paymentRequest("100000", null, null), "経理担当");

            verify(prepaidMapper).applyDelta(8L, new BigDecimal("100000"));
            verify(prepaidMapper, never()).applyDelta(eq(7L), any(BigDecimal.class));
        }

        @Test
        @DisplayName("連鎖統合（A→B→C）でも最終の現役顧客まで辿る")
        void followsMergeChainToTheEnd() {
            when(customerMapper.selectById(7L)).thenReturn(merged(7L, "田中商店", 8L));
            when(customerMapper.selectById(8L)).thenReturn(merged(8L, "田中商事", 9L));
            when(customerMapper.selectById(9L))
                    .thenReturn(Customer.builder().id(9L).name("田中グループ").build());
            when(payableMapper.findOpenForUpdate(9L)).thenReturn(List.of());

            payableService.recordPayment(paymentRequest("100000", null, null), "経理担当");

            ArgumentCaptor<PurchasePayment> captor = ArgumentCaptor.forClass(PurchasePayment.class);
            verify(paymentMapper).insert(captor.capture());
            assertThat(captor.getValue().getCustomerId()).isEqualTo(9L);
        }

        @Test
        @DisplayName("統合が循環していたら書き込まずに 409（無限ループさせない）")
        void cyclicMergeChainRejected() {
            when(customerMapper.selectById(7L)).thenReturn(merged(7L, "A", 8L));
            when(customerMapper.selectById(8L)).thenReturn(merged(8L, "B", 7L));

            assertThatThrownBy(() ->
                    payableService.recordPayment(paymentRequest("100000", null, null), "経理担当"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("統合先");

            verify(paymentMapper, never()).insert(any(PurchasePayment.class));
        }

        @Test
        @DisplayName("統合先の行が消えていたら 404（黙って統合元に書かない）")
        void danglingMergeTargetRejected() {
            when(customerMapper.selectById(7L)).thenReturn(merged(7L, "田中商店", 8L));
            when(customerMapper.selectById(8L)).thenReturn(null);

            assertThatThrownBy(() ->
                    payableService.recordPayment(paymentRequest("100000", null, null), "経理担当"))
                    .isInstanceOf(ResourceNotFoundException.class);

            verify(paymentMapper, never()).insert(any(PurchasePayment.class));
        }

        @Test
        @DisplayName("現役の顧客なら余計な解決はしない（従来どおり）")
        void liveCustomerIsUsedAsIs() {
            when(customerMapper.selectById(7L))
                    .thenReturn(Customer.builder().id(7L).name("法人顧客A").build());
            when(payableMapper.findOpenForUpdate(7L)).thenReturn(List.of());

            payableService.recordPayment(paymentRequest("100000", null, null), "経理担当");

            ArgumentCaptor<PurchasePayment> captor = ArgumentCaptor.forClass(PurchasePayment.class);
            verify(paymentMapper).insert(captor.capture());
            assertThat(captor.getValue().getCustomerId()).isEqualTo(7L);
        }
    }

    // ====================================================================
    // 支払取消
    // ====================================================================

    @Nested
    @DisplayName("支払取消: 全逆向・前払消費済み拒否")
    class VoidPaymentTests {

        private PurchasePayment activePayment(Long id, String amount) {
            return PurchasePayment.builder()
                    .id(id).customerId(7L).customerName("法人顧客A")
                    .paymentDate(LocalDate.of(2026, 7, 30))
                    .method("TRANSFER")
                    .amount(new BigDecimal(amount))
                    .status("ACTIVE")
                    .build();
        }

        /** payable(id) の slipId は id+1000（ヘルパー準拠）。記帳済み伝票を返す */
        private void stubLedgerConfirmedSlip(Long slipId) {
            when(slipMapper.selectById(slipId)).thenReturn(
                    Slip.builder().id(slipId).slipNo(40000 + slipId.intValue())
                            .status("LEDGER_CONFIRMED").build());
        }

        @Test
        @DisplayName("現金交付事実がある支払はロック後に409で拒否し、旧取消は一切行わない")
        void testCashPayoutPaymentVoidRequiresCashReturn() {
            PurchasePayment payment = activePayment(508L, "100000");
            payment.setMethod("CASH");
            when(paymentMapper.selectByIdForUpdate(508L)).thenReturn(payment);
            when(paymentMapper.hasCashPayoutEvent(508L)).thenReturn(true);

            assertThatThrownBy(() -> payableService.voidPayment(508L, "管理者"))
                    .isInstanceOfSatisfying(CashControlException.class, error -> {
                        assertThat(error.status().value()).isEqualTo(409);
                        assertThat(error.code()).isEqualTo("CASH_PAYABLE_CASH_FACT_IMMUTABLE");
                        assertThat(error).hasMessageContaining("現金返還");
                    });

            var paymentOrder = inOrder(paymentMapper);
            paymentOrder.verify(paymentMapper).selectByIdForUpdate(508L);
            paymentOrder.verify(paymentMapper).hasCashPayoutEvent(508L);
            assertThat(payment.getStatus()).isEqualTo("ACTIVE");
            verifyNoInteractions(payableMapper, prepaidMapper);
            verify(allocationMapper, never()).findByPaymentId(anyLong());
            verify(paymentMapper, never()).updateById(any(PurchasePayment.class));
        }

        @Test
        @DisplayName("TRANSFER支払は現金事実ガード後も取消でき、配分を全逆向する")
        void testVoidReversesAllocations() {
            PurchasePayment payment = activePayment(500L, "400000");
            when(paymentMapper.selectByIdForUpdate(500L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(500L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(1L).paymentId(500L).payableId(1L)
                            .amount(new BigDecimal("300000")).build(),
                    PurchasePaymentAllocation.builder()
                            .id(2L).paymentId(500L).payableId(2L)
                            .amount(new BigDecimal("100000")).build()));

            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "300000", "PAID");
            PurchasePayable b = payable(2L, LocalDate.of(2026, 8, 10), "200000", "100000", "PARTIAL");
            when(payableMapper.selectByIdForUpdate(1L)).thenReturn(a);
            when(payableMapper.selectByIdForUpdate(2L)).thenReturn(b);
            stubLedgerConfirmedSlip(1001L);
            stubLedgerConfirmedSlip(1002L);

            payableService.voidPayment(500L, "管理者");

            assertThat(a.getPaidAmount()).isEqualByComparingTo("0");
            assertThat(a.getStatus()).isEqualTo("UNPAID");
            assertThat(b.getPaidAmount()).isEqualByComparingTo("0");
            assertThat(b.getStatus()).isEqualTo("UNPAID");
            verify(payableMapper, times(2)).updateById(any(PurchasePayable.class));

            assertThat(payment.getStatus()).isEqualTo("VOIDED");
            verify(paymentMapper).hasCashPayoutEvent(500L);
            verify(paymentMapper, times(1)).updateById(payment);
        }

        @Test
        @DisplayName("V60以前の現金支払は現金事実が無ければ従来どおり取消できる")
        void testHistoricalCashWithoutPayoutFactCanStillBeVoided() {
            PurchasePayment payment = activePayment(509L, "100000");
            payment.setMethod("CASH");
            when(paymentMapper.selectByIdForUpdate(509L)).thenReturn(payment);
            when(paymentMapper.hasCashPayoutEvent(509L)).thenReturn(false);
            when(allocationMapper.findByPaymentId(509L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(9L).paymentId(509L).payableId(9L)
                            .amount(new BigDecimal("100000")).build()));
            PurchasePayable payable = payable(9L, LocalDate.of(2026, 7, 10),
                    "100000", "100000", "PAID");
            when(payableMapper.selectByIdForUpdate(9L)).thenReturn(payable);
            stubLedgerConfirmedSlip(1009L);

            payableService.voidPayment(509L, "管理者");

            assertThat(payable.getPaidAmount()).isEqualByComparingTo("0");
            assertThat(payable.getStatus()).isEqualTo("UNPAID");
            assertThat(payment.getStatus()).isEqualTo("VOIDED");
            verify(paymentMapper).updateById(payment);
        }

        @Test
        @DisplayName("取消: 過払い繰越分（prepaidAdded）を前払残高から回収")
        void testVoidReversesPrepaidAdded() {
            // 支払500000のうち配分300000 → prepaidAdded 200000 だった支払
            PurchasePayment payment = activePayment(501L, "500000");
            when(paymentMapper.selectByIdForUpdate(501L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(501L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(3L).paymentId(501L).payableId(1L)
                            .amount(new BigDecimal("300000")).build()));
            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "300000", "PAID");
            when(payableMapper.selectByIdForUpdate(1L)).thenReturn(a);
            stubLedgerConfirmedSlip(1001L);
            CustomerPrepaidBalance prepaid = CustomerPrepaidBalance.builder()
                    .customerId(7L).balance(new BigDecimal("200000")).build();
            when(prepaidMapper.selectForUpdate(7L)).thenReturn(prepaid);

            payableService.voidPayment(501L, "管理者");

            // Fix4: 原子的デルタ -200000（繰越分の回収）
            ArgumentCaptor<BigDecimal> deltaCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(prepaidMapper, times(1)).applyDelta(eq(7L), deltaCaptor.capture());
            assertThat(deltaCaptor.getValue()).isEqualByComparingTo("-200000");
            verify(prepaidMapper, never()).updateById(any(CustomerPrepaidBalance.class));
            assertThat(payment.getStatus()).isEqualTo("VOIDED");
        }

        @Test
        @DisplayName("取消拒否: 繰越した前払が既に消費されている場合（残高不足）")
        void testVoidRefusedWhenPrepaidConsumed() {
            PurchasePayment payment = activePayment(502L, "500000");
            when(paymentMapper.selectByIdForUpdate(502L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(502L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(4L).paymentId(502L).payableId(1L)
                            .amount(new BigDecimal("300000")).build()));
            // prepaidAdded 200000 だが現在残高は 50000 しかない（既に消費された）
            when(prepaidMapper.selectForUpdate(7L)).thenReturn(
                    CustomerPrepaidBalance.builder()
                            .customerId(7L).balance(new BigDecimal("50000")).build());

            assertThatThrownBy(() -> payableService.voidPayment(502L, "管理者"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("前払");

            // 何も変更されない
            assertThat(payment.getStatus()).isEqualTo("ACTIVE");
            verify(paymentMapper, never()).updateById(any(PurchasePayment.class));
            verify(payableMapper, never()).updateById(any(PurchasePayable.class));
            verify(prepaidMapper, never()).applyDelta(anyLong(), any(BigDecimal.class));
        }

        @Test
        @DisplayName("取消: 前払使用分（prepaidUsed）は残高へ返却")
        void testVoidRestoresPrepaidUsed() {
            // 支払100000 + 前払200000 で配分300000 だった支払
            PurchasePayment payment = activePayment(503L, "100000");
            when(paymentMapper.selectByIdForUpdate(503L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(503L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(5L).paymentId(503L).payableId(1L)
                            .amount(new BigDecimal("300000")).build()));
            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "300000", "PAID");
            when(payableMapper.selectByIdForUpdate(1L)).thenReturn(a);
            stubLedgerConfirmedSlip(1001L);
            CustomerPrepaidBalance prepaid = CustomerPrepaidBalance.builder()
                    .customerId(7L).balance(new BigDecimal("50000")).build();
            when(prepaidMapper.selectForUpdate(7L)).thenReturn(prepaid);

            payableService.voidPayment(503L, "管理者");

            // Fix4: 原子的デルタ +200000（使用分の返却。残高 50000 → 250000 はDB側で加算）
            ArgumentCaptor<BigDecimal> deltaCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(prepaidMapper, times(1)).applyDelta(eq(7L), deltaCaptor.capture());
            assertThat(deltaCaptor.getValue()).isEqualByComparingTo("200000");
            assertThat(a.getStatus()).isEqualTo("UNPAID");
            assertThat(payment.getStatus()).isEqualTo("VOIDED");
        }

        @Test
        @DisplayName("Fix4: VOIDED済みの支払は再取消不可（並行二重取消はロック待ち後にここで拒否される）")
        void testVoidAlreadyVoidedRejected() {
            // selectByIdForUpdate はロック取得後の最新状態を返す。
            // 並行する2つ目の取消はロック解放後に VOIDED を観測してこのガードに落ちる。
            PurchasePayment payment = activePayment(504L, "100000");
            payment.setStatus("VOIDED");
            when(paymentMapper.selectByIdForUpdate(504L)).thenReturn(payment);

            assertThatThrownBy(() -> payableService.voidPayment(504L, "管理者"))
                    .isInstanceOf(IllegalStateException.class);

            verify(payableMapper, never()).updateById(any(PurchasePayable.class));
            verify(prepaidMapper, never()).applyDelta(anyLong(), any(BigDecimal.class));
        }

        @Test
        @DisplayName("存在しない支払 → 404")
        void testVoidNotFound() {
            when(paymentMapper.selectByIdForUpdate(999L)).thenReturn(null);

            assertThatThrownBy(() -> payableService.voidPayment(999L, "管理者"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }

        @Test
        @DisplayName("Fix11: 記帳取消済み（伝票がLEDGER_CONFIRMEDでない）なら paid=0 で UNPAID ではなく CANCELLED")
        void testVoidAfterLedgerCancelMarksCancelled() {
            PurchasePayment payment = activePayment(505L, "300000");
            when(paymentMapper.selectByIdForUpdate(505L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(505L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(6L).paymentId(505L).payableId(1L)
                            .amount(new BigDecimal("300000")).build()));
            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "300000", "PAID");
            when(payableMapper.selectByIdForUpdate(1L)).thenReturn(a);
            // 記帳取消済み: 伝票は PRINTED に戻っている（cancelLedger時 paid>0 で保留された買掛金）
            when(slipMapper.selectById(1001L)).thenReturn(
                    Slip.builder().id(1001L).slipNo(41001).status("PRINTED").build());

            payableService.voidPayment(505L, "管理者");

            assertThat(a.getPaidAmount()).isEqualByComparingTo("0");
            assertThat(a.getStatus()).isEqualTo("CANCELLED");
            assertThat(payment.getStatus()).isEqualTo("VOIDED");
        }

        @Test
        @DisplayName("Fix11: 伝票が物理削除済み（null）でも paid=0 なら CANCELLED（UNPAID蘇生なし）")
        void testVoidAfterSlipDeletedMarksCancelled() {
            PurchasePayment payment = activePayment(506L, "300000");
            when(paymentMapper.selectByIdForUpdate(506L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(506L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(7L).paymentId(506L).payableId(1L)
                            .amount(new BigDecimal("300000")).build()));
            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "300000", "PAID");
            when(payableMapper.selectByIdForUpdate(1L)).thenReturn(a);
            when(slipMapper.selectById(1001L)).thenReturn(null);

            payableService.voidPayment(506L, "管理者");

            assertThat(a.getStatus()).isEqualTo("CANCELLED");
            assertThat(payment.getStatus()).isEqualTo("VOIDED");
        }

        @Test
        @DisplayName("Fix11: 一部だけ戻った（paid>0）場合は従来通り PARTIAL（伝票状態は参照しない）")
        void testVoidPartialReversalKeepsPartial() {
            PurchasePayment payment = activePayment(507L, "100000");
            when(paymentMapper.selectByIdForUpdate(507L)).thenReturn(payment);
            when(allocationMapper.findByPaymentId(507L)).thenReturn(List.of(
                    PurchasePaymentAllocation.builder()
                            .id(8L).paymentId(507L).payableId(1L)
                            .amount(new BigDecimal("100000")).build()));
            PurchasePayable a = payable(1L, LocalDate.of(2026, 7, 10), "300000", "300000", "PAID");
            when(payableMapper.selectByIdForUpdate(1L)).thenReturn(a);

            payableService.voidPayment(507L, "管理者");

            assertThat(a.getPaidAmount()).isEqualByComparingTo("200000");
            assertThat(a.getStatus()).isEqualTo("PARTIAL");
            verify(slipMapper, never()).selectById(anyLong());
        }
    }
}
