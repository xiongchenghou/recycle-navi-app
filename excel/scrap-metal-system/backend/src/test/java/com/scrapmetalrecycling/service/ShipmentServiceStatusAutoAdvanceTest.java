package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.mapper.CustomerBillingRuleMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentAdjustmentMapper;
import com.scrapmetalrecycling.mapper.ShipmentItemMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.mapper.ShipmentPhotoMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.dto.ShipmentDTO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * Part 2: confirmed → awaiting_payment 自動遷移テスト
 *
 * オーナー決定: 出荷が confirmed に到達したら即座に awaiting_payment へ前進する。
 * 'confirmed' は enum から削除しない（フロントは confirmed を送信し続ける）— 通過状態となる。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ShipmentService confirmed→awaiting_payment 自動遷移テスト")
class ShipmentServiceStatusAutoAdvanceTest {

    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private ShipmentAdjustmentMapper shipmentAdjustmentMapper;
    @Mock private ShipmentPhotoMapper shipmentPhotoMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CustomerBillingRuleMapper customerBillingRuleMapper;
    @Mock private SlipItemMapper slipItemMapper;

    @InjectMocks
    private ShipmentService shipmentService;

    private Shipment shipment(String status) {
        return Shipment.builder()
                .id(7L)
                .shipmentNo("S-20260715-001")
                .shipmentDate(LocalDateTime.of(2026, 7, 15, 10, 0))
                .customerName("西田金属")
                .status(status)
                .totalInclTax(new BigDecimal("110000"))
                .build();
    }

    private void stubGetById(Shipment s) {
        when(shipmentItemMapper.findByShipmentId(7L)).thenReturn(List.of());
        when(shipmentAdjustmentMapper.findByShipmentId(7L)).thenReturn(List.of());
        when(shipmentPhotoMapper.countByShipmentId(7L)).thenReturn(0);
        when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("pending_confirm → confirmed: 即座に awaiting_payment へ自動前進する")
    void testConfirmAutoAdvancesFromPendingConfirm() {
        Shipment s = shipment("pending_confirm");
        when(shipmentMapper.selectById(7L)).thenReturn(s);
        stubGetById(s);

        ShipmentDTO dto = shipmentService.changeStatus(7L, "confirmed", null);

        ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
        verify(shipmentMapper).updateById(captor.capture());
        assertThat(captor.getValue().getStatus()).isEqualTo("awaiting_payment");
        assertThat(captor.getValue().getConfirmedAt()).isNotNull();
        assertThat(dto.getStatus()).isEqualTo("awaiting_payment");
    }

    @Test
    @DisplayName("adjusting → confirmed: 同様に awaiting_payment へ自動前進する")
    void testConfirmAutoAdvancesFromAdjusting() {
        Shipment s = shipment("adjusting");
        when(shipmentMapper.selectById(7L)).thenReturn(s);
        stubGetById(s);

        shipmentService.changeStatus(7L, "confirmed", null);

        ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
        verify(shipmentMapper).updateById(captor.capture());
        assertThat(captor.getValue().getStatus()).isEqualTo("awaiting_payment");
    }

    @Test
    @DisplayName("draft → confirmed は従来通り無効な遷移として拒否される")
    void testInvalidTransitionStillRejected() {
        when(shipmentMapper.selectById(7L)).thenReturn(shipment("draft"));

        assertThatThrownBy(() -> shipmentService.changeStatus(7L, "confirmed", null))
                .isInstanceOf(RuntimeException.class)
                .hasMessageContaining("無効なステータス遷移");
        verify(shipmentMapper, never()).updateById(any(Shipment.class));
    }

    @Test
    @DisplayName("ensureAwaitingPayment: confirmed で停止中の出荷を前進させる（監査修正）")
    void testEnsureAwaitingPaymentAdvancesConfirmed() {
        Shipment s = shipment("confirmed");
        when(shipmentMapper.selectById(7L)).thenReturn(s);

        shipmentService.ensureAwaitingPayment(7L);

        ArgumentCaptor<Shipment> captor = ArgumentCaptor.forClass(Shipment.class);
        verify(shipmentMapper).updateById(captor.capture());
        assertThat(captor.getValue().getStatus()).isEqualTo("awaiting_payment");
    }

    @Test
    @DisplayName("ensureAwaitingPayment: awaiting_payment/settled 等は何もしない")
    void testEnsureAwaitingPaymentNoopForOtherStatuses() {
        when(shipmentMapper.selectById(7L)).thenReturn(shipment("awaiting_payment"));
        shipmentService.ensureAwaitingPayment(7L);

        when(shipmentMapper.selectById(8L)).thenReturn(null);
        shipmentService.ensureAwaitingPayment(8L);

        verify(shipmentMapper, never()).updateById(any(Shipment.class));
    }

    @Test
    @DisplayName("awaiting_payment からの void は従来通り可能（Phase B互換）")
    void testVoidFromAwaitingPaymentStillWorks() {
        Shipment s = shipment("awaiting_payment");
        when(shipmentMapper.selectById(7L)).thenReturn(s);
        stubGetById(s);

        ShipmentDTO dto = shipmentService.changeStatus(7L, "voided", "テスト作廃");

        assertThat(dto.getStatus()).isEqualTo("voided");
        verify(shipmentMapper).updateById(any(Shipment.class));
    }
}
