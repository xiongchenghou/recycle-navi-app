package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PaymentDTO;
import com.scrapmetalrecycling.dto.ReceivableShipmentDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Payment;
import com.scrapmetalrecycling.entity.PaymentAllocation;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * 売掛金の入金まわり（F8-C）。
 *
 * <p>買掛側（{@code PayableServiceTest}）で潰した事故を、売掛側でも同じ形で防ぐ:
 * 統合済み顧客への入金・操作者のなりすまし・取消したのに精算済みのまま。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("PaymentService: 入金記録・サマリー・取消（F8-C）")
class PaymentServiceReceivableTest {

    @Mock private PaymentMapper paymentMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentService shipmentService;
    @Mock private CollectionLogMapper collectionLogMapper;
    @Mock private InvoiceService invoiceService;
    @Mock private CustomerMapper customerMapper;

    @InjectMocks private PaymentService paymentService;

    private Customer customer(Long id, String name, Long mergedInto) {
        return Customer.builder().id(id).name(name).mergedIntoCustomerId(mergedInto).build();
    }

    private Shipment shipment(Long id, String status, String total, LocalDate due) {
        return Shipment.builder().id(id).shipmentNo("S-1").status(status)
                .totalInclTax(new BigDecimal(total)).paymentDueDate(due).build();
    }

    /** insert 時に id を採番したことにする */
    private void stubInsertAssignsId(long id) {
        when(paymentMapper.insert(any(Payment.class))).thenAnswer(inv -> {
            inv.getArgument(0, Payment.class).setId(id);
            return 1;
        });
        when(paymentMapper.selectById(id)).thenAnswer(inv ->
                Payment.builder().id(id).customerId(1L).amount(new BigDecimal("1000"))
                        .status("ACTIVE").build());
        lenient().when(paymentMapper.lockById(id)).thenAnswer(inv ->
                Payment.builder().id(id).customerId(1L).amount(new BigDecimal("1000"))
                        .status("ACTIVE").build());
        when(paymentAllocationMapper.sumAllocatedByPaymentId(id)).thenReturn(BigDecimal.ZERO);
        when(paymentAllocationMapper.findByPaymentId(id)).thenReturn(List.of());
    }

    @Nested
    @DisplayName("入金記録")
    class RecordPayment {

        @Test
        @DisplayName("統合済み顧客IDで入金しても、お金は統合先に付く")
        void resolvesMergedCustomer() {
            // 旧ID 99 は 1 に統合済み
            when(customerMapper.selectById(99L)).thenReturn(customer(99L, "富山繁", 1L));
            when(customerMapper.selectById(1L)).thenReturn(customer(1L, "富山繫", null));
            stubInsertAssignsId(10L);
            when(shipmentMapper.findUnpaidByCustomerId(anyLong())).thenReturn(List.of());

            paymentService.recordPayment(PaymentDTO.builder()
                    .customerId(99L).amount(new BigDecimal("1000")).build(), "大王");

            verify(paymentMapper).insert(argThat((Payment p) ->
                    p.getCustomerId().equals(1L)));
        }

        @Test
        @DisplayName("統合が循環していたら例外で止まる（無限ループさせない）")
        void detectsMergeCycle() {
            when(customerMapper.selectById(1L)).thenReturn(customer(1L, "A", 2L));
            when(customerMapper.selectById(2L)).thenReturn(customer(2L, "B", 1L));

            assertThatThrownBy(() -> paymentService.recordPayment(
                    PaymentDTO.builder().customerId(1L).amount(BigDecimal.TEN).build(), "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("統合");
        }

        @Test
        @DisplayName("操作者は JWT が body より優先される（なりすまし防止）")
        void tokenOperatorWins() {
            when(customerMapper.selectById(1L)).thenReturn(customer(1L, "富山繫", null));
            stubInsertAssignsId(10L);
            when(shipmentMapper.findUnpaidByCustomerId(anyLong())).thenReturn(List.of());

            paymentService.recordPayment(PaymentDTO.builder()
                    .customerId(1L).amount(new BigDecimal("1000"))
                    .operatorName("他人のなまえ").build(), "大王");

            verify(paymentMapper).insert(argThat((Payment p) -> "大王".equals(p.getOperatorName())));
        }

        @Test
        @DisplayName("既定で FIFO 自動消込まで走る（同一トランザクション）")
        void autoAllocatesByDefault() {
            when(customerMapper.selectById(1L)).thenReturn(customer(1L, "富山繫", null));
            stubInsertAssignsId(10L);
            var unpaid = shipment(100L, "awaiting_payment", "600", LocalDate.now());
            when(shipmentMapper.findUnpaidByCustomerId(1L)).thenReturn(List.of(unpaid));
            when(shipmentMapper.lockById(100L)).thenReturn(unpaid);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(100L)).thenReturn(BigDecimal.ZERO);

            paymentService.recordPayment(PaymentDTO.builder()
                    .customerId(1L).amount(new BigDecimal("1000")).build(), "大王");

            verify(paymentAllocationMapper).insert(any(PaymentAllocation.class));
        }

        @Test
        @DisplayName("autoAllocate=false なら記録だけで消込しない")
        void skipsAllocationWhenDisabled() {
            when(customerMapper.selectById(1L)).thenReturn(customer(1L, "富山繫", null));
            stubInsertAssignsId(10L);

            paymentService.recordPayment(PaymentDTO.builder()
                    .customerId(1L).amount(new BigDecimal("1000")).autoAllocate(false).build(), "大王");

            verify(paymentAllocationMapper, never()).insert(any(PaymentAllocation.class));
        }

        @Test
        @DisplayName("顧客未指定・0円以下は受け付けない")
        void validatesInput() {
            assertThatThrownBy(() -> paymentService.recordPayment(
                    PaymentDTO.builder().amount(BigDecimal.TEN).build(), "大王"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> paymentService.recordPayment(
                    PaymentDTO.builder().customerId(1L).amount(BigDecimal.ZERO).build(), "大王"))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("存在しない顧客は 404")
        void unknownCustomer() {
            when(customerMapper.selectById(404L)).thenReturn(null);
            assertThatThrownBy(() -> paymentService.recordPayment(
                    PaymentDTO.builder().customerId(404L).amount(BigDecimal.TEN).build(), "大王"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    @Nested
    @DisplayName("売掛金サマリー")
    class Summary {

        @Test
        @DisplayName("未収 / 一部入金 / 期日超過 / 本日期日 を残額ベースで数える")
        void countsByRemaining() {
            LocalDate today = LocalDate.now();
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "awaiting_payment", "1000", today.minusDays(3)),  // 期日超過・未入金
                    shipment(2L, "partial_paid", "1000", today),                    // 本日期日・一部入金
                    shipment(3L, "awaiting_payment", "500", today.plusDays(10))));  // 未収のみ
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of(
                    Map.of("shipment_id", 2L, "allocated", new BigDecimal("400"))));

            Map<String, Object> s = paymentService.getReceivableSummary();

            assertThat(s.get("unpaidCount")).isEqualTo(2L);          // 1 と 3
            assertThat(s.get("partialCount")).isEqualTo(1L);         // 2
            assertThat(s.get("overdueCount")).isEqualTo(1L);         // 1
            assertThat(s.get("dueTodayCount")).isEqualTo(1L);        // 2
            // 一部入金の残額は 1000-400=600 で数える（額面の 1000 ではない）
            assertThat((BigDecimal) s.get("partialAmount")).isEqualByComparingTo("600");
            assertThat((BigDecimal) s.get("unpaidAmount")).isEqualByComparingTo("1500");
            assertThat((BigDecimal) s.get("openTotal")).isEqualByComparingTo("2100");
        }

        @Test
        @DisplayName("全額消込済みの行は数えない（残額 0 は未収ではない）")
        void excludesFullyPaid() {
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "partial_paid", "1000", LocalDate.now())));
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of(
                    Map.of("shipment_id", 1L, "allocated", new BigDecimal("1000"))));

            Map<String, Object> s = paymentService.getReceivableSummary();

            assertThat(s.get("unpaidCount")).isEqualTo(0L);
            assertThat(s.get("partialCount")).isEqualTo(0L);
            assertThat((BigDecimal) s.get("openTotal")).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("期日が無い出荷は超過にも本日にも数えない（判定材料が無い）")
        void nullDueDateIsNeither() {
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "awaiting_payment", "1000", null)));
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of());

            Map<String, Object> s = paymentService.getReceivableSummary();

            assertThat(s.get("unpaidCount")).isEqualTo(1L);
            assertThat(s.get("overdueCount")).isEqualTo(0L);
            assertThat(s.get("dueTodayCount")).isEqualTo(0L);
        }
    }

    @Nested
    @DisplayName("期日超過の段階")
    class OverdueStage {

        @Test
        @DisplayName("画面・自動通知と同じ 7日 / 30日 境界を返す")
        void usesSharedReminderBoundaries() {
            LocalDate today = LocalDate.now();
            when(shipmentMapper.findUnpaidByCustomerId(1L)).thenReturn(List.of(
                    shipment(1L, "awaiting_payment", "1000", today.minusDays(1)),
                    shipment(2L, "awaiting_payment", "1000", today.minusDays(7)),
                    shipment(3L, "awaiting_payment", "1000", today.minusDays(8)),
                    shipment(4L, "awaiting_payment", "1000", today.minusDays(30)),
                    shipment(5L, "awaiting_payment", "1000", today.minusDays(31)),
                    shipment(6L, "awaiting_payment", "1000", today.minusDays(91))));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(anyLong()))
                    .thenReturn(BigDecimal.ZERO);

            List<Map<String, Object>> rows = paymentService.getOverdueShipments(1L);

            assertThat(rows).extracting(r -> r.get("severity"))
                    .containsExactly("WARN", "WARN", "ALERT", "ALERT", "SEVERE", "SEVERE");
        }
    }

    @Nested
    @DisplayName("未収出荷の全量一覧（買主別ワークベンチの母数）")
    class ReceivableShipmentList {

        @Test
        @DisplayName("残額 0 以下の行は出さない（サマリーと同じ規則）")
        void excludesFullyPaidRows() {
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "partial_paid", "1000", LocalDate.now()),
                    shipment(2L, "awaiting_payment", "500", LocalDate.now())));
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of(
                    Map.of("shipment_id", 1L, "allocated", new BigDecimal("1000"))));

            List<ReceivableShipmentDTO> rows = paymentService.listReceivableShipments();

            assertThat(rows).hasSize(1);
            assertThat(rows.get(0).getShipmentId()).isEqualTo(2L);
        }

        @Test
        @DisplayName("一部入金の行は paidAmount と remaining が消込ベースで埋まる")
        void partialPaidAmounts() {
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "partial_paid", "1000", LocalDate.now())));
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of(
                    Map.of("shipment_id", 1L, "allocated", new BigDecimal("400"))));

            List<ReceivableShipmentDTO> rows = paymentService.listReceivableShipments();

            assertThat(rows.get(0).getPaidAmount()).isEqualByComparingTo("400");
            assertThat(rows.get(0).getRemaining()).isEqualByComparingTo("600");
        }

        @Test
        @DisplayName("消込が無い行でも金額3フィールドは null にならない（Jackson non_null で欄ごと消えるのを防ぐ）")
        void amountsNeverNull() {
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "awaiting_payment", "1000", null)));
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of());

            ReceivableShipmentDTO r = paymentService.listReceivableShipments().get(0);

            assertThat(r.getTotalInclTax()).isNotNull();
            assertThat(r.getPaidAmount()).isNotNull().isEqualByComparingTo("0");
            assertThat(r.getRemaining()).isNotNull().isEqualByComparingTo("1000");
        }

        @Test
        @DisplayName("一覧の残額合計 = サマリーの openTotal（同一算法・同一口径の回帰ガード）")
        void listTotalMatchesSummaryOpenTotal() {
            LocalDate today = LocalDate.now();
            when(shipmentMapper.findAllUnpaid()).thenReturn(List.of(
                    shipment(1L, "awaiting_payment", "1000", today.minusDays(3)),
                    shipment(2L, "partial_paid", "1000", today),
                    shipment(3L, "awaiting_payment", "500", today.plusDays(10))));
            when(paymentAllocationMapper.sumAllocatedGroupByShipment()).thenReturn(List.of(
                    Map.of("shipment_id", 2L, "allocated", new BigDecimal("400"))));

            BigDecimal listTotal = paymentService.listReceivableShipments().stream()
                    .map(ReceivableShipmentDTO::getRemaining)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal openTotal = (BigDecimal) paymentService.getReceivableSummary().get("openTotal");

            assertThat(listTotal).isEqualByComparingTo(openTotal);
        }
    }

    @Nested
    @DisplayName("入金取消")
    class VoidPayment {

        @Test
        @DisplayName("消込を全部ほどき、出荷の状態を再判定させる")
        void unwindsAllocations() {
            Payment p = Payment.builder().id(10L).customerId(1L)
                    .amount(new BigDecimal("1000")).status("ACTIVE").build();
            when(paymentMapper.lockById(10L)).thenReturn(p);
            when(paymentMapper.selectById(10L)).thenReturn(p);
            when(paymentAllocationMapper.findByPaymentId(10L)).thenReturn(List.of(
                    PaymentAllocation.builder().id(1L).paymentId(10L).shipmentId(100L)
                            .allocatedAmount(new BigDecimal("600")).build(),
                    PaymentAllocation.builder().id(2L).paymentId(10L).shipmentId(101L)
                            .allocatedAmount(new BigDecimal("400")).build()));
            when(paymentAllocationMapper.sumAllocatedByPaymentId(10L)).thenReturn(BigDecimal.ZERO);

            paymentService.voidPayment(10L, "大王");

            verify(paymentAllocationMapper).deleteById(1L);
            verify(paymentAllocationMapper).deleteById(2L);
            // 影響した出荷は両方とも状態を再判定させる（settled → 戻る）
            verify(shipmentService).updatePaymentStatus(100L);
            verify(shipmentService).updatePaymentStatus(101L);
            // 充て先を読む前に入金の行錠を取る（配分を直すと同時に来ても、付け替え後の充て先を読む・Codex P1 #1683）
            org.mockito.InOrder order = org.mockito.Mockito.inOrder(paymentMapper, paymentAllocationMapper);
            order.verify(paymentMapper).lockById(10L);
            order.verify(paymentAllocationMapper).findByPaymentId(10L);
        }

        @Test
        @DisplayName("行は消さず VOIDED の印を付ける（監査のため）")
        void marksVoidedWithoutDeleting() {
            Payment p = Payment.builder().id(10L).customerId(1L)
                    .amount(new BigDecimal("1000")).status("ACTIVE").build();
            when(paymentMapper.lockById(10L)).thenReturn(p);
            when(paymentMapper.selectById(10L)).thenReturn(p);
            when(paymentAllocationMapper.findByPaymentId(10L)).thenReturn(List.of());
            when(paymentAllocationMapper.sumAllocatedByPaymentId(10L)).thenReturn(BigDecimal.ZERO);

            paymentService.voidPayment(10L, "大王");

            verify(paymentMapper).updateById(argThat((Payment x) ->
                    "VOIDED".equals(x.getStatus()) && "大王".equals(x.getVoidedBy())
                            && x.getVoidedAt() != null));
            verify(paymentMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("二重取消はできない")
        void cannotVoidTwice() {
            when(paymentMapper.lockById(10L)).thenReturn(
                    Payment.builder().id(10L).status("VOIDED").amount(BigDecimal.TEN).build());

            assertThatThrownBy(() -> paymentService.voidPayment(10L, "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("取消済み");
        }

        @Test
        @DisplayName("存在しない入金は 404")
        void unknownPayment() {
            when(paymentMapper.lockById(404L)).thenReturn(null);
            assertThatThrownBy(() -> paymentService.voidPayment(404L, "大王"))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    @Nested
    @DisplayName("未充当サマリー（GET /payments/unallocated-summary）")
    class UnallocatedSummary {

        @Test
        @DisplayName("Mapper の集計を {count, total} の形で返す")
        void returnsCountAndTotal() {
            when(paymentMapper.sumUnallocated()).thenReturn(
                    Map.of("count", 3L, "total", new BigDecimal("125000")));

            Map<String, Object> out = paymentService.getUnallocatedSummary();

            assertThat(out).containsEntry("count", 3L);
            assertThat(out.get("total")).isEqualTo(new BigDecimal("125000"));
        }

        @Test
        @DisplayName("行が無い/列が欠けても 0 件・¥0 に倒す（NPE で KPI を殺さない）")
        void degradesToZero() {
            when(paymentMapper.sumUnallocated()).thenReturn(null);
            Map<String, Object> out = paymentService.getUnallocatedSummary();
            assertThat(out).containsEntry("count", 0L);
            assertThat(out.get("total")).isEqualTo(BigDecimal.ZERO);
        }
    }
}
