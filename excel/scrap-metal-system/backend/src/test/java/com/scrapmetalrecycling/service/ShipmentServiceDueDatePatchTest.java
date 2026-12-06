package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Shipment;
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
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 入金予定日の単筆変更（PATCH /shipments/{id}/due-date、F8 要求の未済分）。
 *
 * <p>守るもの: ①PATCH 語義（3列だけ SET、全行更新の updateById を使わない）
 * ②null は「自動計算に戻す」であって NULL 保存ではない
 * ③精算済み・作廃の期日は動かせない ④年 typo（2027年型の実傷）を止める
 * ⑤明細（items）には一切触れない。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ShipmentService: 入金予定日の単筆変更（PATCH due-date）")
class ShipmentServiceDueDatePatchTest {

    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private ShipmentAdjustmentMapper shipmentAdjustmentMapper;
    @Mock private ShipmentPhotoMapper shipmentPhotoMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CustomerBillingRuleMapper customerBillingRuleMapper;

    @InjectMocks
    private ShipmentService shipmentService;

    private static final LocalDateTime SHIP_AT = LocalDateTime.of(2026, 8, 5, 10, 0);

    private Shipment shipment(String status, LocalDate due) {
        return Shipment.builder().id(1L).shipmentNo("S-20260805-001").status(status)
                .customerId(1L).customerName("北村金属")
                .shipmentDate(SHIP_AT)
                .totalInclTax(new BigDecimal("1000000"))
                .paymentDueDate(due)
                .notes("既存メモ")
                .build();
    }

    /** changePaymentDueDate の戻り値が getById(id) 経由なので、その読み取り分を黙らせる */
    private void stubGetById() {
        when(shipmentItemMapper.findByShipmentId(anyLong())).thenReturn(List.of());
        when(shipmentAdjustmentMapper.findByShipmentId(anyLong())).thenReturn(List.of());
        when(shipmentPhotoMapper.countByShipmentId(anyLong())).thenReturn(0);
        when(paymentAllocationMapper.sumAllocatedByShipmentId(anyLong())).thenReturn(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("期日変更は専用 mapper で3列だけ更新し、監査スタンプに旧値→新値と操作者が残る")
    void patchesThreeColumnsWithAuditTrail() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("awaiting_payment", LocalDate.of(2026, 9, 30)));
        stubGetById();

        shipmentService.changePaymentDueDate(1L, LocalDate.of(2026, 10, 15), "大王");

        ArgumentCaptor<String> stamp = ArgumentCaptor.forClass(String.class);
        verify(shipmentMapper).updateDueDateWithStamp(
                eq(1L), eq(LocalDate.of(2026, 10, 15)), stamp.capture(), any(LocalDateTime.class));
        // notes に旧値→新値と操作者の痕跡（専用監査表が無い代わりの最低限）
        assertThat(stamp.getValue()).contains("2026-09-30").contains("2026-10-15").contains("大王");
        // 全行更新は使わない（PATCH 語義。null を SET から落とす罠も踏まない）
        verify(shipmentMapper, never()).updateById(any(Shipment.class));
    }

    @Test
    @DisplayName("null は自動計算に戻す — resolvePaymentDueDate を再実行して結果を保存（NULL は保存しない）")
    void nullRecalculatesInsteadOfStoringNull() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("awaiting_payment", LocalDate.of(2026, 12, 31)));
        stubGetById();
        // 売掛条件: 締31(月末)/払31(月末) → 8/5出荷 → 締8月 → 入金9月末 = 9/30
        when(customerMapper.selectById(1L)).thenReturn(Customer.builder()
                .id(1L).name("北村金属").salesClosingDay(31).salesPaymentDay(31).build());

        shipmentService.changePaymentDueDate(1L, null, "大王");

        verify(shipmentMapper).updateDueDateWithStamp(
                eq(1L), eq(LocalDate.of(2026, 9, 30)), anyString(), any(LocalDateTime.class));
    }

    @Test
    @DisplayName("confirmed は変更できる（支払フェーズ直前の通過状態）")
    void allowsConfirmed() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("confirmed", null));
        stubGetById();

        shipmentService.changePaymentDueDate(1L, LocalDate.of(2026, 9, 30), "大王");

        verify(shipmentMapper).updateDueDateWithStamp(
                eq(1L), any(LocalDate.class), anyString(), any(LocalDateTime.class));
    }

    @Test
    @DisplayName("settled の期日は変更できない（統計を汚すだけ）")
    void rejectsSettled() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("settled", LocalDate.of(2026, 9, 30)));

        assertThatThrownBy(() -> shipmentService.changePaymentDueDate(1L, LocalDate.of(2026, 10, 1), "大王"))
                .isInstanceOf(IllegalStateException.class);
        verify(shipmentMapper, never()).updateDueDateWithStamp(anyLong(), any(), anyString(), any());
    }

    @Test
    @DisplayName("voided の期日は変更できない")
    void rejectsVoided() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("voided", LocalDate.of(2026, 9, 30)));

        assertThatThrownBy(() -> shipmentService.changePaymentDueDate(1L, LocalDate.of(2026, 10, 1), "大王"))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("出荷日より前の期日は拒否")
    void rejectsBeforeShipmentDate() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("awaiting_payment", LocalDate.of(2026, 9, 30)));

        assertThatThrownBy(() -> shipmentService.changePaymentDueDate(1L, LocalDate.of(2026, 8, 4), "大王"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("出荷日より前");
        verify(shipmentMapper, never()).updateDueDateWithStamp(anyLong(), any(), anyString(), any());
    }

    @Test
    @DisplayName("出荷日から2年超の期日は拒否（2027年 typo 型の年打ち間違い防止）")
    void rejectsFarFuture() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("awaiting_payment", LocalDate.of(2026, 9, 30)));

        assertThatThrownBy(() -> shipmentService.changePaymentDueDate(1L, LocalDate.of(2028, 9, 30), "大王"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("2年");
    }

    @Test
    @DisplayName("存在しない出荷は 404")
    void unknownShipment() {
        when(shipmentMapper.selectById(404L)).thenReturn(null);

        assertThatThrownBy(() -> shipmentService.changePaymentDueDate(404L, LocalDate.of(2026, 10, 1), "大王"))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("明細（items）には一切書き込まない（PUT 全量再構築の事故経路を踏まない）")
    void neverTouchesItems() {
        when(shipmentMapper.selectById(1L)).thenReturn(shipment("awaiting_payment", LocalDate.of(2026, 9, 30)));
        stubGetById();

        shipmentService.changePaymentDueDate(1L, LocalDate.of(2026, 10, 15), "大王");

        verify(shipmentItemMapper, never()).insert(any(com.scrapmetalrecycling.entity.ShipmentItem.class));
        verify(shipmentItemMapper, never()).deleteById(anyLong());
        verify(shipmentItemMapper, never()).updateById(any(com.scrapmetalrecycling.entity.ShipmentItem.class));
    }
}
