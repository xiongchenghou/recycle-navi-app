package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.PaymentDTO;
import com.scrapmetalrecycling.entity.Payment;
import com.scrapmetalrecycling.entity.PaymentAllocation;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.mapper.CollectionLogMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.PaymentMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import org.junit.jupiter.api.BeforeEach;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * Part 2 監査修正: 消込ステータスガード + 請求書ロールアップのテスト
 *
 * 旧問題: manualAllocate は任意ステータスの出荷に消込できたが、
 * updatePaymentStatus は awaiting_payment/partial_paid しか処理せず、
 * confirmed のまま取り残される出荷が発生していた。
 * 修正: confirmed は消込前に自動前進、それ以外（draft等）は消込拒否。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("PaymentService 消込ガード・請求書ロールアップテスト")
class PaymentServiceAllocationGuardTest {

    @Mock private PaymentMapper paymentMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentService shipmentService;
    @Mock private CollectionLogMapper collectionLogMapper;
    // toDTO が表示用の買主名をマスタから引くようになったため必要（未 stub なら name=null で通る）
    @Mock private CustomerMapper customerMapper;
    @Mock private InvoiceService invoiceService;

    @InjectMocks
    private PaymentService paymentService;

    private Payment payment;

    @BeforeEach
    void setUp() {
        payment = Payment.builder()
                .id(1L)
                .customerId(9L)
                .amount(new BigDecimal("50000"))
                .paymentDate(LocalDate.of(2026, 7, 27))
                .build();
        lenient().when(paymentMapper.selectById(1L)).thenReturn(payment);
        lenient().when(paymentMapper.lockById(1L)).thenReturn(payment);
        lenient().when(paymentAllocationMapper.sumAllocatedByPaymentId(1L)).thenReturn(BigDecimal.ZERO);
        lenient().when(paymentAllocationMapper.findByPaymentId(1L)).thenReturn(List.of());
    }

    private Shipment shipment(String status) {
        return Shipment.builder()
                .id(7L)
                .shipmentNo("S-20260715-001")
                .customerId(9L)
                .status(status)
                .totalInclTax(new BigDecimal("100000"))
                .build();
    }

    private List<PaymentDTO.AllocationRequest> alloc(String amount) {
        return List.of(PaymentDTO.AllocationRequest.builder()
                .shipmentId(7L)
                .amount(new BigDecimal(amount))
                .build());
    }

    @Test
    @DisplayName("confirmed の出荷への消込: 先に awaiting_payment へ自動前進してから消込する")
    void testConfirmedShipmentAutoAdvancedBeforeAllocation() {
        when(shipmentMapper.lockById(7L)).thenReturn(shipment("confirmed"));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(BigDecimal.ZERO);

        paymentService.manualAllocate(1L, alloc("30000"));

        verify(shipmentService).ensureAwaitingPayment(7L);
        verify(paymentAllocationMapper).insert(any(PaymentAllocation.class));
        verify(shipmentService).updatePaymentStatus(7L);
    }

    @Test
    @DisplayName("draft の出荷への消込は拒否される（409）")
    void testDraftShipmentAllocationRejected() {
        when(shipmentMapper.lockById(7L)).thenReturn(shipment("draft"));

        assertThatThrownBy(() -> paymentService.manualAllocate(1L, alloc("30000")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("消込できない状態");
        verify(paymentAllocationMapper, never()).insert(any(PaymentAllocation.class));
    }

    @Test
    @DisplayName("settled の出荷への消込も拒否される")
    void testSettledShipmentAllocationRejected() {
        when(shipmentMapper.lockById(7L)).thenReturn(shipment("settled"));

        assertThatThrownBy(() -> paymentService.manualAllocate(1L, alloc("30000")))
                .isInstanceOf(IllegalStateException.class);
        verify(paymentAllocationMapper, never()).insert(any(PaymentAllocation.class));
    }

    @Test
    @DisplayName("awaiting_payment への消込: 消込後に請求書ロールアップが呼ばれる")
    void testAllocationRollsUpToInvoice() {
        when(shipmentMapper.lockById(7L)).thenReturn(shipment("awaiting_payment"));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(BigDecimal.ZERO);

        paymentService.manualAllocate(1L, alloc("30000"));

        verify(invoiceService).rollUpPaymentToInvoice(7L);
    }

    @Test
    @DisplayName("resilience: 請求書ロールアップ失敗でも消込自体は成立する")
    void testRollUpFailureDoesNotBreakAllocation() {
        when(shipmentMapper.lockById(7L)).thenReturn(shipment("awaiting_payment"));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(BigDecimal.ZERO);
        doThrow(new RuntimeException("invoice error")).when(invoiceService).rollUpPaymentToInvoice(7L);

        PaymentDTO result = paymentService.manualAllocate(1L, alloc("30000"));

        assertThat(result).isNotNull();
        verify(paymentAllocationMapper).insert(any(PaymentAllocation.class));
    }

    @Test
    @DisplayName("FIFO自動消込でも請求書ロールアップが呼ばれる")
    void testAutoAllocateRollsUpToInvoice() {
        Shipment unpaid = shipment("awaiting_payment");
        when(shipmentMapper.findUnpaidByCustomerId(9L)).thenReturn(List.of(unpaid));
        when(shipmentMapper.lockById(7L)).thenReturn(unpaid);   // 額を決める前に行を取り直す（A 指摘 2026-10-10）
        when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(BigDecimal.ZERO);

        paymentService.autoAllocate(1L);

        verify(paymentAllocationMapper).insert(any(PaymentAllocation.class));
        verify(shipmentService).updatePaymentStatus(7L);
        verify(invoiceService).rollUpPaymentToInvoice(7L);
    }

    @Test
    @DisplayName("既存ガード維持: 出荷の未払い残高を超える消込は拒否される")
    void testOverAllocationStillRejected() {
        when(shipmentMapper.lockById(7L)).thenReturn(shipment("awaiting_payment"));
        when(paymentAllocationMapper.sumAllocatedByShipmentId(7L))
                .thenReturn(new BigDecimal("90000")); // 残高 10000 のみ

        assertThatThrownBy(() -> paymentService.manualAllocate(1L, alloc("20000")))
                .isInstanceOf(RuntimeException.class)
                .hasMessageContaining("未払い残高");
        verify(paymentAllocationMapper, never()).insert(any(PaymentAllocation.class));
    }

    @Test
    @DisplayName("取消済み(VOIDED)の入金には手動消込できない — void は消込行を物理削除するため「全額未充当」に見える")
    void manualAllocateRejectsVoidedPayment() {
        payment.setStatus("VOIDED");

        assertThatThrownBy(() -> paymentService.manualAllocate(1L, alloc("10000")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("取消済み");
        verify(paymentAllocationMapper, never()).insert(any(PaymentAllocation.class));
    }

    @Test
    @DisplayName("取消済み(VOIDED)の入金には自動消込もできない（陳旧タブの充当ボタン対策）")
    void autoAllocateRejectsVoidedPayment() {
        payment.setStatus("VOIDED");

        assertThatThrownBy(() -> paymentService.autoAllocate(1L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("取消済み");
        verify(paymentAllocationMapper, never()).insert(any(PaymentAllocation.class));
    }
}
