package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.OutboundShipment;
import com.scrapmetalrecycling.entity.OutboundShipmentItem;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.*;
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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * 販売伝票からの自動出荷（裁定 110「照记出货，不扣库存」）で、変異を入れても緑のままだった所（11-18 注文線の変異 m22）。
 * R7: 同じ伝票の出荷が既に 1 件あれば作らない（重ねて作ると売掛・在庫が二重になる）。
 * R8: 出荷の合計重量は伝票の正味合計を写す（0 にすると出荷一覧の重さが消える）。
 */
@ExtendWith(MockitoExtension.class)
class InventoryServiceSaleOutboundMutationTest {
    @Mock InventoryTransactionMapper transactionMapper;
    @Mock OutboundShipmentMapper shipmentMapper;
    @Mock OutboundShipmentItemMapper shipmentItemMapper;
    @Mock InventorySnapshotMapper snapshotMapper;
    @Mock InventorySnapshotItemMapper snapshotItemMapper;
    @Mock ProductMapper productMapper;
    @Mock SlipItemMapper slipItemMapper;
    @InjectMocks InventoryService inventoryService;

    static Slip sale() {
        SlipItem line = new SlipItem();
        line.setProductName("手打ち品名");
        line.setNetWeight(new BigDecimal("120.0"));
        line.setUnitPrice(new BigDecimal("500"));
        line.setAmount(new BigDecimal("60000"));
        Slip slip = new Slip();
        slip.setId(77L);
        slip.setSlipNo(100777);
        slip.setCustomerName("買い手");
        slip.setTransactionDate(LocalDateTime.of(2026, 11, 18, 10, 0));
        slip.setTotalNetWeight(new BigDecimal("120.0"));
        slip.setTotalAmount(new BigDecimal("66000"));
        slip.setItems(List.of(line));
        return slip;
    }

    @Test
    void 同じ伝票の出荷が既に1件あれば作り直さず既存を返す() {
        OutboundShipment existing = OutboundShipment.builder().shipmentNo("OS-000003").slipId(77L).build();
        when(shipmentMapper.selectCount(any())).thenReturn(1L);
        when(shipmentMapper.selectOne(any())).thenReturn(existing);

        assertThat(inventoryService.createOutboundFromSaleSlip(sale())).isSameAs(existing);
        verify(shipmentMapper, never()).insert(any(OutboundShipment.class));
        verifyNoInteractions(shipmentItemMapper, transactionMapper);
    }

    @Test
    void 出荷の合計重量と金額は伝票の合計を写す_品目の無い行は在庫を減らさない() {
        when(shipmentMapper.selectCount(any())).thenReturn(0L);
        when(shipmentMapper.findMaxShipmentNo()).thenReturn(5);

        OutboundShipment made = inventoryService.createOutboundFromSaleSlip(sale());

        ArgumentCaptor<OutboundShipment> head = ArgumentCaptor.forClass(OutboundShipment.class);
        verify(shipmentMapper).insert(head.capture());
        assertThat(head.getValue().getShipmentNo()).isEqualTo("OS-000006");
        assertThat(head.getValue().getTotalWeight()).isEqualByComparingTo("120.0");
        assertThat(head.getValue().getTotalAmount()).isEqualByComparingTo("66000");
        ArgumentCaptor<OutboundShipmentItem> line = ArgumentCaptor.forClass(OutboundShipmentItem.class);
        verify(shipmentItemMapper).insert(line.capture());
        assertThat(line.getValue().getProductName()).isEqualTo("手打ち品名");
        verifyNoInteractions(transactionMapper);
        assertThat(made.getItems()).hasSize(1);
    }
}
