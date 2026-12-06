package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeAll;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * SALE伝票 ↔ 売掛金チェーン（正式Shipment）の連動テスト
 *
 * 双表分職（オーナー決定）:
 *   OutboundShipment — 在庫専用（Phase B: void/update ロールバック済み — 既存動作を維持）
 *   Shipment         — 売掛金チェーン（awaiting_payment で自動派生）
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 売掛金チェーン連動テスト")
class SlipServiceArChainTest {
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
    /** 作廃時に補打キューの死に行を閉じる（SlipService.closePrintTasksForVoidedSlip） */
    @Mock private com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;
    @Mock private ShipmentService shipmentService;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    /** MyBatis-Plus の LambdaWrapper は実体のテーブル情報（lambda cache）が要る。テストの実行順に頼らず自分で初期化する（全量実行で 8 例 Error・2026-10-07 のデプロイ門で発覚）。 */
    @BeforeAll
    static void initMybatisLambdaCache() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }

    @BeforeEach
    void setUp() {
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        lenient().when(slipMapper.nextSlipNo()).thenReturn(40200);
        // V17 楽観ロック: update() は updateById の戻り行数 0 を競合(409)とみなすため、
        // 正常系のモックは 1 行更新を返す必要がある。
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
        // cancelPrint / restore は NULL へ戻す列があるため updateById ではなく UpdateWrapper を通る
        // （既定戦略 NOT_NULL は null を SET 句から落とすため）。
        lenient().when(slipMapper.update(isNull(), any())).thenReturn(1);
    }

    private CreateSlipRequest saleRequest() {
        return CreateSlipRequest.builder()
                .customerName("富山繫")
                .operatorName("テスト操作員")
                .slipType("SALE")
                .skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productId(3L)
                        .productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("2000"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("50"))
                        .build()))
                .build();
    }

    private Slip saleSlip(Long id, String status) {
        return Slip.builder()
                .id(id)
                .slipNo(40200)
                .transactionDate(LocalDateTime.of(2026, 7, 27, 10, 0))
                .customerName("富山繫")
                .slipType("SALE")
                .status(status)
                .totalNetWeight(new BigDecimal("2000"))
                .totalAmount(new BigDecimal("100000"))
                .taxAmount(new BigDecimal("9091"))
                .build();
    }

    // ====================================================================
    //  create
    // ====================================================================

    @Nested
    @DisplayName("create: SALE伝票 → 派生Shipment自動作成")
    class CreateTests {

        @Test
        @DisplayName("SALE伝票作成で ShipmentService.createFromSaleSlip が呼ばれる")
        void testSaleCreateTriggersArShipment() {
            SlipDTO result = slipService.create(saleRequest());

            assertThat(result.getSlipType()).isEqualTo("SALE");
            verify(shipmentService).createFromSaleSlip(any(Slip.class));
            // 在庫用 OutboundShipment（Phase B）も従来通り作成される
            verify(inventoryService).createOutboundFromSaleSlip(any(Slip.class));
        }

        @Test
        @DisplayName("派生Shipment作成が UNIQUE 違反で落ちても、SlipService は握って伝票を返す"
                + "（※ 伝票が消えないことの保証本体は ShipmentService の NESTED（savepoint）。"
                + "ShipmentServiceSaleSlipDerivationTest の契約テストで固定している）")
        void testArShipmentFailureDoesNotBreakSlipCreation() {
            // このテストが検査できるのは「SlipService が例外を握り、明細まで書き終えた
            // 伝票を返す」ところまで。本番で伝票ごと消えていた原因はトランザクション境界で
            // あり、Mockito にはトランザクションもプロキシも存在しないため、
            // ここでは再現も検出もできない — 旧版はそれを「守れている」ように見せていた。
            // 実際に飛ぶ例外型（出荷番号の UNIQUE 違反）で握り漏らしが無いことだけを固定する。
            when(shipmentService.createFromSaleSlip(any(Slip.class)))
                    .thenThrow(new org.springframework.dao.DuplicateKeyException(
                            "duplicate key value violates unique constraint "
                                    + "\"shipments_shipment_no_key\""));

            SlipDTO result = slipService.create(saleRequest());

            assertThat(result).isNotNull();
            assertThat(result.getSlipNo()).isEqualTo(40200);
            // 付帯処理に入る前に伝票本体と明細を書き終えていること（順序の固定）
            verify(slipMapper).insert(any(Slip.class));
            verify(slipItemMapper).insert(any(SlipItem.class));
        }

        @Test
        @DisplayName("在庫出荷(OUTBOUND)の作成が落ちたら、伝票は返しつつ応答に一行の警告を載せる（ログだけにしない・2026-10-22 No.101780）")
        void testOutboundFailureSurfacesWarning() {
            org.mockito.Mockito.doThrow(new org.springframework.dao.DataIntegrityViolationException("not-null"))
                    .when(inventoryService).createOutboundFromSaleSlip(any(Slip.class));

            SlipDTO result = slipService.create(saleRequest());

            assertThat(result.getSlipNo()).isEqualTo(40200);
            assertThat(result.getOutboundWarning()).isEqualTo(SlipService.OUTBOUND_FAILED_WARNING);
        }

        @Test
        @DisplayName("在庫出荷が作れたときは警告を載せない")
        void testOutboundSuccessHasNoWarning() {
            assertThat(slipService.create(saleRequest()).getOutboundWarning()).isNull();
        }

        @Test
        @DisplayName("PURCHASE伝票では派生Shipmentを作成しない")
        void testPurchaseDoesNotTriggerArShipment() {
            CreateSlipRequest request = saleRequest();
            request.setSlipType("PURCHASE");

            slipService.create(request);

            verify(shipmentService, never()).createFromSaleSlip(any(Slip.class));
            verify(inventoryService, never()).createOutboundFromSaleSlip(any(Slip.class));
        }
    }

    // ====================================================================
    //  delete / batchVoid
    // ====================================================================

    @Nested
    @DisplayName("delete/batchVoid: SALE伝票作廃 → 派生Shipment削除")
    class VoidTests {

        @Test
        @DisplayName("delete(SALE) で removeDerivedShipmentBySlipId が呼ばれる")
        void testDeleteRemovesDerivedShipment() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));

            slipService.delete(5L, "テスト作廃", "admin");

            verify(shipmentService).removeDerivedShipmentBySlipId(5L);
            // Phase B（在庫）ロールバックも従来通り
            verify(inventoryService).removeOutboundBySlipId(5L);
        }

        @Test
        @DisplayName("resilience: 派生Shipment削除失敗でも作廃は成立する")
        void testDeleteResilientToArFailure() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));
            when(shipmentService.removeDerivedShipmentBySlipId(5L))
                    .thenThrow(new RuntimeException("guard error"));

            slipService.delete(5L, "テスト作廃", "admin");

            verify(slipMapper).updateById(any(Slip.class)); // VOID化は完了
        }

        @Test
        @DisplayName("batchVoid(SALE) でも派生Shipmentが削除される")
        void testBatchVoidRemovesDerivedShipment() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));

            int count = slipService.batchVoid(List.of(5L), "一括作廃", "admin");

            assertThat(count).isEqualTo(1);
            verify(shipmentService).removeDerivedShipmentBySlipId(5L);
        }

        @Test
        @DisplayName("batchVoid(SALE): 顧客統計も戻す（裁定 226・売買とも数える）")
        void testBatchVoidSaleRevertsCustomerStats() {
            Slip sale = saleSlip(5L, "PRINTED");
            sale.setCustomerId(1L);
            when(slipMapper.selectById(5L)).thenReturn(sale);

            assertThat(slipService.batchVoid(List.of(5L), "一括作廃", "admin")).isEqualTo(1);

            verify(customerMapper).revertTransactionStats(eq(1L), any(BigDecimal.class));
        }

        @Test
        @DisplayName("PURCHASE伝票の作廃では派生Shipmentに触れない")
        void testPurchaseVoidDoesNotTouchArShipment() {
            Slip purchase = saleSlip(5L, "SAVED");
            purchase.setSlipType("PURCHASE");
            purchase.setCustomerId(1L);
            when(slipMapper.selectById(5L)).thenReturn(purchase);

            slipService.delete(5L, "テスト作廃", "admin");

            verify(shipmentService, never()).removeDerivedShipmentBySlipId(anyLong());
        }
    }

    // ====================================================================
    //  update
    // ====================================================================

    @Nested
    @DisplayName("update: SALE伝票更新 → 派生Shipment金額更新")
    class UpdateTests {

        @Test
        @DisplayName("update(SALE) は売掛金の守門を通ってから、守門済み用の refreshDerivedShipmentFromGuardedSlip を呼ぶ")
        void testUpdateRefreshesDerivedShipment() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));

            slipService.update(5L, saleRequest());

            verify(receivableEditGuard).assertEditable(any(Slip.class), eq("SALE"), any());
            verify(shipmentService).refreshDerivedShipmentFromGuardedSlip(any(Slip.class));
            verify(shipmentService, never()).refreshDerivedShipmentFromSlip(any(Slip.class));
        }

        @Test
        @DisplayName("守門が拦したら（請求書済み・精算済み・新額<既収）何も保存せず例外のまま上へ。出荷にも触らない")
        void testGuardRefusalStopsBeforeAnyWrite() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));
            org.mockito.Mockito.doThrow(new com.scrapmetalrecycling.exception.ReceivableLockedException(
                    com.scrapmetalrecycling.exception.ReceivableLockedException.SETTLED, "精算済み", java.util.Map.of()))
                    .when(receivableEditGuard).assertEditable(any(Slip.class), any(), any());

            org.assertj.core.api.Assertions.assertThatThrownBy(() -> slipService.update(5L, saleRequest()))
                    .isInstanceOf(com.scrapmetalrecycling.exception.ReceivableLockedException.class);

            verify(slipMapper, never()).update(any(), any());   // version を進める更新は走らない（updateSlipGuarded は UpdateWrapper）
            verify(shipmentService, never()).refreshDerivedShipmentFromGuardedSlip(any(Slip.class));
            verify(shipmentService, never()).removeDerivedShipmentBySlipId(anyLong());
        }

        @Test
        @DisplayName("Web の改単で売掛金の同期が失敗したら握り潰さず例外にする（伝票は新しい数・売掛金は古い数、を残さない）")
        void testUpdateFailsLoudlyOnArFailure() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));
            when(shipmentService.refreshDerivedShipmentFromGuardedSlip(any(Slip.class)))
                    .thenThrow(new RuntimeException("guard error"));

            org.assertj.core.api.Assertions.assertThatThrownBy(() -> slipService.update(5L, saleRequest()))
                    .isInstanceOf(RuntimeException.class).hasMessageContaining("guard error");
        }

@Test
        @DisplayName("M1: PURCHASE → SALE の訂正で出荷・在庫・売掛金が作られる")
        void testFlipPurchaseToSaleCreatesDerivedData() {
            Slip purchase = saleSlip(5L, "SAVED");
            purchase.setSlipType("PURCHASE");
            when(slipMapper.selectById(5L)).thenReturn(purchase);

            slipService.update(5L, saleRequest());   // saleRequest は slipType="SALE" を明示

            verify(inventoryService).refreshOutboundFromSaleSlip(any(Slip.class));
            verify(shipmentService).refreshDerivedShipmentFromGuardedSlip(any(Slip.class));
            verify(shipmentService, never()).removeDerivedShipmentBySlipId(anyLong());
        }

@Test
        @DisplayName("M1: SALE → PURCHASE の訂正で出荷・売掛金を撤去する（二重計上を作らない）")
        void testFlipSaleToPurchaseRemovesDerivedData() {
            when(slipMapper.selectById(5L)).thenReturn(saleSlip(5L, "SAVED"));

            CreateSlipRequest req = saleRequest();
            req.setSlipType("PURCHASE");
            slipService.update(5L, req);

            // 残すと同じ1枚が売掛金にも仕入にも立つ
            verify(shipmentService).removeDerivedShipmentBySlipId(5L);
            verify(inventoryService).removeOutboundBySlipId(5L);
            verify(shipmentService, never()).refreshDerivedShipmentFromSlip(any(Slip.class));
            verify(shipmentService, never()).refreshDerivedShipmentFromGuardedSlip(any(Slip.class));
            verify(receivableEditGuard).assertEditable(any(Slip.class), eq("PURCHASE"), any());   // 区分変更は売り側の新額 0 として同じ守門を通る
            verify(inventoryService, never()).createOutboundFromSaleSlip(any(Slip.class));
        }
    }

    // ====================================================================
    //  restore
    // ====================================================================

    @Nested
    @DisplayName("restore: SALE伝票復元 → 派生Shipment再作成")
    class RestoreTests {

        @Test
        @DisplayName("restore(SALE) で createFromSaleSlip が再度呼ばれる（冪等）")
        void testRestoreRecreatesDerivedShipment() {
            Slip voided = saleSlip(5L, "VOID");
            voided.setPreviousStatus("SAVED");
            when(slipMapper.selectById(5L)).thenReturn(voided);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.restore(5L);

            verify(shipmentService).createFromSaleSlip(any(Slip.class));
            verify(inventoryService).createOutboundFromSaleSlip(any(Slip.class));
        }
    }
}
