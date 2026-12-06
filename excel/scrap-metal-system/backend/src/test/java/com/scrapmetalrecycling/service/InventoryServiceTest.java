package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.OutboundShipment;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * InventoryService テスト
 *
 * 対象:
 *   Fix4 — removeOutboundBySlipId: SALE伝票void時の出荷 + OUTBOUND在庫トランザクション削除
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("InventoryService 出荷ロールバックテスト")
class InventoryServiceTest {

    @Mock
    private InventoryTransactionMapper transactionMapper;

    @Mock
    private OutboundShipmentMapper shipmentMapper;

    @Mock
    private OutboundShipmentItemMapper shipmentItemMapper;

    @Mock
    private InventorySnapshotMapper snapshotMapper;

    @Mock
    private InventorySnapshotItemMapper snapshotItemMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private SlipItemMapper slipItemMapper;

    @Mock
    private VbaWriteAuditService vbaWriteAuditService;

    @InjectMocks
    private InventoryService inventoryService;

    @BeforeEach
    void injectOptionalAuditService() {
        org.springframework.test.util.ReflectionTestUtils.setField(
                inventoryService, "vbaWriteAuditService", vbaWriteAuditService);
    }

    @Test
    void vbaOutboundWriteIsAcceptedAndAudited() {
        when(shipmentMapper.findMaxShipmentNo()).thenReturn(null);
        com.scrapmetalrecycling.dto.InventoryDTO.OutboundShipmentRequest request =
                new com.scrapmetalrecycling.dto.InventoryDTO.OutboundShipmentRequest();
        request.setShipmentDate("2026-09-08");
        request.setBuyerName("テスト買主");
        request.setOperatorName("Excel");
        request.setItems(List.of());

        OutboundShipment result = inventoryService.createOutboundShipmentFromVba(request);

        assertThat(result.getShipmentNo()).isEqualTo("OS-000001");
        verify(vbaWriteAuditService).record(eq("OUTBOUND_SYNC"), eq("excel-vba"),
                eq("OS-000001"), eq("CREATED"), any());
    }

    @Nested
    @DisplayName("Fix4: removeOutboundBySlipId — SALE伝票の出荷・在庫ロールバック")
    class RemoveOutboundBySlipIdTests {

        @Test
        @DisplayName("slipIdに紐づく出荷がある場合: OUTBOUNDトランザクション + 明細 + 出荷本体を削除")
        void testRemoveDeletesShipmentAndTransactions() {
            OutboundShipment shipment = OutboundShipment.builder()
                    .id(30L)
                    .shipmentNo("OS-000030")
                    .shipmentDate(LocalDate.of(2026, 7, 27))
                    .buyerName("富山繫")
                    .totalWeight(new BigDecimal("100"))
                    .totalAmount(new BigDecimal("2500"))
                    .slipId(7L)
                    .build();
            when(shipmentMapper.selectList(any())).thenReturn(List.of(shipment));

            inventoryService.removeOutboundBySlipId(7L);

            // OUTBOUNDトランザクション削除 + 明細削除 + 出荷本体削除
            verify(transactionMapper, times(1)).delete(any());
            verify(shipmentItemMapper, times(1)).delete(any());
            verify(shipmentMapper, times(1)).deleteById(30L);
        }

        @Test
        @DisplayName("出荷が存在しない場合: 何も削除しない（冪等）")
        void testRemoveNoopWhenNoShipment() {
            when(shipmentMapper.selectList(any())).thenReturn(List.of());

            inventoryService.removeOutboundBySlipId(7L);

            verify(transactionMapper, never()).delete(any());
            verify(shipmentItemMapper, never()).delete(any());
            verify(shipmentMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("複数出荷が紐づく場合: 全て削除する")
        void testRemoveDeletesAllShipments() {
            OutboundShipment s1 = OutboundShipment.builder().id(30L).slipId(7L).build();
            OutboundShipment s2 = OutboundShipment.builder().id(31L).slipId(7L).build();
            when(shipmentMapper.selectList(any())).thenReturn(List.of(s1, s2));

            inventoryService.removeOutboundBySlipId(7L);

            verify(shipmentMapper, times(1)).deleteById(30L);
            verify(shipmentMapper, times(1)).deleteById(31L);
            verify(transactionMapper, times(2)).delete(any());
        }
    }

    @Nested
    @DisplayName("createStocktaking — 棚卸期間の反映")
    class CreateStocktakingPeriodTests {

        private java.util.Map<String, Object> stockRow() {
            java.util.Map<String, Object> row = new java.util.HashMap<>();
            row.put("product_id", 10L);
            row.put("product_name", "銅A");
            row.put("system_weight", new BigDecimal("120.5"));
            return row;
        }

        @Test
        @DisplayName("periodEnd指定時: 期末時点のシステム在庫クエリ（getSystemStockByProductAsOf）を使用する")
        void testUsesAsOfQueryWhenPeriodEndGiven() {
            LocalDate periodStart = LocalDate.of(2026, 7, 1);
            LocalDate periodEnd = LocalDate.of(2026, 7, 31);
            when(snapshotMapper.insert(any(com.scrapmetalrecycling.entity.InventorySnapshot.class))).thenAnswer(inv -> {
                com.scrapmetalrecycling.entity.InventorySnapshot s = inv.getArgument(0);
                s.setId(1L);
                return 1;
            });
            when(transactionMapper.getSystemStockByProductAsOf(periodEnd)).thenReturn(List.of(stockRow()));

            var snapshot = inventoryService.createStocktaking(periodStart, periodEnd, "テスト操作員");

            verify(transactionMapper, times(1)).getSystemStockByProductAsOf(periodEnd);
            verify(transactionMapper, never()).getSystemStockByProduct();
            org.assertj.core.api.Assertions.assertThat(snapshot.getItems()).hasSize(1);
            org.assertj.core.api.Assertions.assertThat(snapshot.getItems().get(0).getSystemWeight())
                    .isEqualByComparingTo("120.5");
        }

        @Test
        @DisplayName("periodEnd未指定時: 従来通り全期間累計クエリを使用する")
        void testFallsBackToAllTimeQueryWithoutPeriodEnd() {
            when(snapshotMapper.insert(any(com.scrapmetalrecycling.entity.InventorySnapshot.class))).thenAnswer(inv -> {
                com.scrapmetalrecycling.entity.InventorySnapshot s = inv.getArgument(0);
                s.setId(2L);
                return 1;
            });
            when(transactionMapper.getSystemStockByProduct()).thenReturn(List.of(stockRow()));

            inventoryService.createStocktaking(null, null, "テスト操作員");

            verify(transactionMapper, times(1)).getSystemStockByProduct();
            verify(transactionMapper, never()).getSystemStockByProductAsOf(any());
        }
    }
}
