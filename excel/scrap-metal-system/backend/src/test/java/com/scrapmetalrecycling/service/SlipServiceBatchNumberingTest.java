package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.VbaSyncResultDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * VBA同期の7行上限テスト
 *
 * 対象: 8行以上の伝票は当該伝票のみ ERROR（バッチは継続可能）
 *
 * （旧テスト名の「連番採番」部分は F6 で撤去 — 一括精算の廃止に伴い
 *   generateConsecutiveSlipNos / createWithReservedSlipNo は削除された）
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService VBA 7行上限テスト")
class SlipServiceBatchNumberingTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private ShipmentService shipmentService;
    @Mock private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenReturn(1);
    }

    private CreateSlipRequest.CreateSlipItemRequest item(String name) {
        return CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName(name)
                .grossWeight(new BigDecimal("100"))
                .emptyWeight(BigDecimal.ZERO)
                .dustRate(BigDecimal.ZERO)
                .weightDeduction(BigDecimal.ZERO)
                .unitPrice(new BigDecimal("25"))
                .build();
    }

    private CreateSlipRequest requestWithItems(int count) {
        List<CreateSlipRequest.CreateSlipItemRequest> items = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            items.add(item("鉄" + (i + 1)));
        }
        return CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .operatorName("op")
                .skipNotification(true)
                .items(items)
                .build();
    }

    @Nested
    @DisplayName("syncFromVba — 8行以上は当該伝票のみ ERROR")
    class VbaItemLimitTests {

        @Test
        @DisplayName("8行の伝票は ERROR になり、伝票は作成されず、同期ログは残る")
        void testEightItemsRejected() {
            CreateSlipRequest request = requestWithItems(8);
            request.setSlipNo(40500);

            VbaSyncResultDTO result = slipService.syncFromVba(request);

            assertThat(result.getStatus()).isEqualTo("ERROR");
            assertThat(result.getMessage()).contains("7行");
            assertThat(result.getSlipNo()).isEqualTo(40500);
            verify(slipMapper, never()).insert(any(Slip.class));
            // 例外でもバッチが継続できるよう ERROR ステータスで返し、ログにも記録する
            verify(vbaSyncLogMapper, times(1)).insert(any(com.scrapmetalrecycling.entity.VbaSyncLog.class));
        }

        @Test
        @DisplayName("7行ちょうどの伝票は従来どおり作成される（境界値）")
        void testSevenItemsAccepted() {
            when(slipMapper.selectOne(any())).thenReturn(null); // 幂等チェック: 既存なし
            when(productMapper.selectOne(any())).thenReturn(null);
            when(productMapper.insert(any(com.scrapmetalrecycling.entity.Product.class))).thenAnswer(inv -> {
                com.scrapmetalrecycling.entity.Product p = inv.getArgument(0);
                p.setId(500L);
                return 1;
            });
            CreateSlipRequest request = requestWithItems(7);
            request.setSlipNo(40501);

            VbaSyncResultDTO result = slipService.syncFromVba(request);

            assertThat(result.getStatus()).isEqualTo("CREATED");
            verify(slipMapper, times(1)).insert(any(Slip.class));
        }

        @Test
        @DisplayName("updateIfExists=true でも 8行なら更新前に ERROR で弾く")
        void testEightItemsRejectedOnUpdatePath() {
            CreateSlipRequest request = requestWithItems(8);
            request.setSlipNo(40502);
            request.setUpdateIfExists(true);

            VbaSyncResultDTO result = slipService.syncFromVba(request);

            assertThat(result.getStatus()).isEqualTo("ERROR");
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("既存 create() の挙動は不変（序列採番 + 期限切れ再利用チェック）")
        void testExistingCreateUnchanged() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40400);

            var dto = slipService.create(requestWithItems(1));

            assertThat(dto.getSlipNo()).isEqualTo(40400);
            verify(slipNoReservationMapper, times(1)).selectOne(any());
        }
    }
}
