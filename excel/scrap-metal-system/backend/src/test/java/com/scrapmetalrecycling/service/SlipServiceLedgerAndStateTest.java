package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import org.junit.jupiter.api.BeforeAll;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import org.apache.ibatis.builder.MapperBuilderAssistant;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * SlipService 記帳入口収斂・伝票状態機・顧客統計補償・SALE出荷ロールバックのテスト
 *
 * 対象:
 *   Fix1 — confirmLedgerEntry() / createFromVba() が CashManagementService.confirmSlipToLedger() に委譲すること
 *   Fix2 — 状態遷移 (SAVED→PRINTED→LEDGER_CONFIRMED, any→VOID, VOID→restore のみ) の防護
 *   Fix3 — update() 時の customers.total_amount 差分補償
 *   Fix4 — SALE伝票の void/update 時の出荷・在庫ロールバック
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 記帳・状態遷移・補償テスト")
class SlipServiceLedgerAndStateTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private SlipItemMapper slipItemMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private NotificationService notificationService;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private CashLedgerEntryMapper cashLedgerEntryMapper;

    @Mock
    private SlipAuditService slipAuditService;

    @Mock
    private CashManagementService cashManagementService;

    @Mock
    private InventoryService inventoryService;

    @Mock
    private com.scrapmetalrecycling.mapper.SlipNoReservationMapper slipNoReservationMapper;

    /** 作廃時に補打キューの死に行を閉じる（SlipService.closePrintTasksForVoidedSlip） */
    @Mock
    private com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;

    /**
     * ⚠️ このモックが無いと {@code slipService.delete/batchVoid} が NPE で落ちる。
     *
     * <p>以前は無くても通っていたが、それは {@code removeDerivedShipmentBySlipId} の
     * 呼び出しが全部 try/catch の中にあり、<b>null 参照の NPE ごと握り潰されていた</b>から。
     * 2026-08-09 に売り側の作廃ガード {@code assertSlipVoidableForReceivable} を
     * try の外へ置いた時点で、その隠れていた欠落が表に出た。</p>
     */
    @Mock
    private ShipmentService shipmentService;

    @Mock
    private VbaWriteAuditService vbaWriteAuditService;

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
        org.springframework.test.util.ReflectionTestUtils.setField(
                slipService, "vbaWriteAuditService", vbaWriteAuditService);
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(100L);
            return 1;
        });
        // V17 楽観ロック: update() は updateById の戻り行数 0 を競合(409)とみなす
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
        // cancelPrint / restore は NULL へ戻す列があるため updateById ではなく UpdateWrapper を通る
        // （既定戦略 NOT_NULL は null を SET 句から落とすため）。
        lenient().when(slipMapper.update(isNull(), any())).thenReturn(1);
        // 記帳は買掛金の警告つき結果を返す（顧客未登録などで警告が載る）。既定は警告なし。
        lenient().when(cashManagementService.confirmSlipToLedgerDetailed(anyLong()))
                .thenReturn(new CashManagementService.LedgerConfirmOutcome(null, null));
    }

    // ========== 辅助方法 ==========

    private Slip buildSlip(Long id, Integer slipNo, String status, String slipType) {
        return Slip.builder()
                .id(id)
                .slipNo(slipNo)
                .transactionDate(LocalDateTime.of(2026, 7, 27, 10, 0))
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("テスト操作員")
                .totalNetWeight(new BigDecimal("100"))
                .totalAmount(new BigDecimal("2500"))
                .taxAmount(new BigDecimal("227"))
                .status(status)
                .slipType(slipType)
                .build();
    }

    private CreateSlipRequest.CreateSlipItemRequest simpleItem() {
        return CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName("鉄スクラップ")
                .grossWeight(new BigDecimal("100"))
                .emptyWeight(BigDecimal.ZERO)
                .dustRate(BigDecimal.ZERO)
                .weightDeduction(BigDecimal.ZERO)
                .unitPrice(new BigDecimal("25"))
                .build();
    }

    @Test
    void vbaNumberReservationIsAcceptedAndAudited() {
        when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
        when(slipMapper.nextSlipNo()).thenReturn(40002);

        Integer result = slipService.reserveNextSlipNoFromVba();

        assertThat(result).isEqualTo(40002);
        verify(vbaWriteAuditService).record(eq("RESERVE_SLIP_NO"), eq("excel-vba"),
                eq(40002), eq("RESERVED"), any());
    }

    // ====================================================================
    // Fix 1 — 記帳入口収斂
    // ====================================================================

    @Nested
    @DisplayName("Fix1: 記帳入口収斂 — confirmLedgerEntry は confirmSlipToLedger に委譲")
    class LedgerConvergenceTests {

        @Test
        void vbaLedgerConfirmationIsAcceptedAndAudited() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectOne(any())).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            Map<String, Object> result = slipService.confirmLedgerEntryFromVba(40001);

            assertThat(result.get("status")).isEqualTo("CREATED");
            verify(vbaWriteAuditService).record(eq("LEDGER_CONFIRM"), eq("excel-vba"),
                    eq(40001), eq("CREATED"), any());
        }

        @Test
        @DisplayName("正常記帳: CashManagementService.confirmSlipToLedger に委譲し CREATED を返す")
        void testConfirmLedgerEntryDelegates() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectOne(any())).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            Map<String, Object> result = slipService.confirmLedgerEntry(40001);

            assertThat(result.get("status")).isEqualTo("CREATED");
            verify(cashManagementService, times(1)).confirmSlipToLedgerDetailed(7L);
            // 直接インサート・直接ステータス更新はしない（唯一の入口に集約）
            verify(cashLedgerEntryMapper, never()).insert(any(CashLedgerEntry.class));
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("冪等: 既に記帳済み(slipIdキー)なら ALREADY_EXISTS で委譲しない")
        void testConfirmLedgerEntryIdempotent() {
            Slip slip = buildSlip(7L, 40001, "LEDGER_CONFIRMED", "PURCHASE");
            when(slipMapper.selectOne(any())).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(true);

            Map<String, Object> result = slipService.confirmLedgerEntry(40001);

            assertThat(result.get("status")).isEqualTo("ALREADY_EXISTS");
            verify(cashManagementService, never()).confirmSlipToLedgerDetailed(anyLong());
        }

        @Test
        @DisplayName("SALE伝票は SALE_NOT_ALLOWED")
        void testConfirmLedgerEntrySaleNotAllowed() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "SALE");
            when(slipMapper.selectOne(any())).thenReturn(slip);

            Map<String, Object> result = slipService.confirmLedgerEntry(40001);

            assertThat(result.get("status")).isEqualTo("SALE_NOT_ALLOWED");
            verify(cashManagementService, never()).confirmSlipToLedgerDetailed(anyLong());
        }

        @Test
        @DisplayName("Web の伝票で未印刷なら NOT_PRINTED と理由を返し、記帳の核を呼ばない（大王 2026-09-26）")
        void testConfirmLedgerEntryWebSlipNotPrinted() {
            Slip slip = buildSlip(7L, 100050, "SAVED", "PURCHASE");
            when(slipMapper.selectOne(any())).thenReturn(slip);
            when(cashManagementService.webSlipNotYetPrinted(slip)).thenReturn(true);

            Map<String, Object> result = slipService.confirmLedgerEntry(100050);

            assertThat(result.get("status")).isEqualTo("NOT_PRINTED");
            assertThat((String) result.get("message")).contains("印刷");
            verify(cashManagementService, never()).confirmSlipToLedgerDetailed(anyLong());
        }

        @Test
        @DisplayName("VOID伝票は VOID_NOT_ALLOWED（作廃済み伝票の記帳防止）")
        void testConfirmLedgerEntryVoidNotAllowed() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            when(slipMapper.selectOne(any())).thenReturn(slip);

            Map<String, Object> result = slipService.confirmLedgerEntry(40001);

            assertThat(result.get("status")).isEqualTo("VOID_NOT_ALLOWED");
            verify(cashManagementService, never()).confirmSlipToLedgerDetailed(anyLong());
        }

        @Test
        @DisplayName("伝票が存在しない場合は NOT_FOUND")
        void testConfirmLedgerEntryNotFound() {
            when(slipMapper.selectOne(any())).thenReturn(null);

            Map<String, Object> result = slipService.confirmLedgerEntry(99999);

            assertThat(result.get("status")).isEqualTo("NOT_FOUND");
            verify(cashManagementService, never()).confirmSlipToLedgerDetailed(anyLong());
        }

        @Test
        @DisplayName("createFromVba(記録する): confirmSlipToLedger に委譲し status=LEDGER_CONFIRMED を返す")
        void testCreateFromVbaLedgerBranchDelegates() {
            when(slipMapper.selectOne(any())).thenReturn(null); // 幂等チェック: 新規
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            CreateSlipRequest request = CreateSlipRequest.builder()
                    .slipNo(40100)
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .plateNo("1234")
                    .operatorName("テスト操作員")
                    .createLedgerEntry(true)
                    .items(List.of(simpleItem()))
                    .build();

            when(cashManagementService.confirmSlipToLedgerDetailed(anyLong()))
                    .thenReturn(new CashManagementService.LedgerConfirmOutcome(null, null));

            SlipDTO dto = slipService.createFromVba(request);

            // 唯一の入口に委譲（ledgerConfirmedAt/countTodaySlips が正しくなる）。
            // Detailed 版なのは、買掛金が立たなかった警告を受け取って捨てないため —
            // ここは生産の主経路で、単引数版だと警告がどこにも出ない
            verify(cashManagementService, times(1)).confirmSlipToLedgerDetailed(5L);
            verify(cashManagementService, never()).confirmSlipToLedger(anyLong());
            // インライン直接インサートはしない
            verify(cashLedgerEntryMapper, never()).insert(any(CashLedgerEntry.class));
            // 返却DTOにも記帳済みステータスが反映される
            assertThat(dto.getStatus()).isEqualTo("LEDGER_CONFIRMED");
            assertThat(dto.getLedgerConfirmedAt()).isNotNull();
        }

        @Test
        @DisplayName("createFromVba: 記帳失敗しても伝票同期自体は成功する")
        void testCreateFromVbaLedgerFailureSwallowed() {
            when(slipMapper.selectOne(any())).thenReturn(null);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());
            when(cashManagementService.confirmSlipToLedgerDetailed(anyLong()))
                    .thenThrow(new IllegalStateException("既に記録されています"));

            CreateSlipRequest request = CreateSlipRequest.builder()
                    .slipNo(40101)
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .operatorName("テスト操作員")
                    .createLedgerEntry(true)
                    .items(List.of(simpleItem()))
                    .build();

            SlipDTO dto = slipService.createFromVba(request);

            assertThat(dto).isNotNull();
            // 記帳に失敗した場合はステータスは PRINTED のまま
            assertThat(dto.getStatus()).isEqualTo("PRINTED");
        }

        @Test
        @DisplayName("createFromVba: createLedgerEntry=false なら記帳しない")
        void testCreateFromVbaWithoutLedger() {
            when(slipMapper.selectOne(any())).thenReturn(null);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            CreateSlipRequest request = CreateSlipRequest.builder()
                    .slipNo(40102)
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .operatorName("テスト操作員")
                    .createLedgerEntry(false)
                    .items(List.of(simpleItem()))
                    .build();

            SlipDTO dto = slipService.createFromVba(request);

            assertThat(dto.getStatus()).isEqualTo("PRINTED");
            verify(cashManagementService, never()).confirmSlipToLedger(anyLong());
        }
    }

    // ====================================================================
    // 印刷したら後端が必ず通知する（大王 2026-10-18「印刷时后端必发」）
    // ====================================================================

    @Nested
    @DisplayName("印刷点の通知: 自動印刷・F8・強制印刷など前端の経路に依らず後端が送る")
    class NotifyOnPrintTests {

        @Test
        @DisplayName("markAsPrinted: SAVED→PRINTED で伝票通知を 1 回送る")
        void markAsPrintedNotifiesOnTransition() {
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "SAVED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(7L, "CASH");

            verify(notificationService, times(1)).notifySlipPrinted(any(SlipDTO.class));
        }

        @Test
        @DisplayName("markAsPrinted: 既に印刷済み（再印刷）は送らない")
        void markAsPrintedAlreadyPrintedDoesNotNotify() {
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "PRINTED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(7L, "CASH");

            verify(notificationService, never()).notifySlipPrinted(any(SlipDTO.class));
        }

        @Test
        @DisplayName("executeActions(print) は通知の勾選が無くても送る")
        void executeActionsPrintNotifiesWithoutChannelFlags() {
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "SAVED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.executeActions(7L, Map.of("print", true));

            verify(notificationService, times(1)).notifySlipPrinted(any(SlipDTO.class));
        }

        @Test
        @DisplayName("executeActions(print): 通知は印刷済み・印刷時刻・支払区分を反映した後の姿で送り、同じ要求の Slack は COMMIT 後に任せる")
        void executeActionsPrintNotifiesWithUpdatedDto() {
            when(notificationService.isSlackEnabled()).thenReturn(true);
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "SAVED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            Map<String, Object> r = slipService.executeActions(7L, Map.of("print", true, "slack", true, "paymentType", "CASH"));

            ArgumentCaptor<SlipDTO> sent = ArgumentCaptor.forClass(SlipDTO.class);
            verify(notificationService).notifySlipPrinted(sent.capture());
            assertThat(sent.getValue().getStatus()).isEqualTo("PRINTED");
            assertThat(sent.getValue().getPrintedAt()).isNotNull();
            verify(notificationService, never()).notifySlipCreatedChannel(any(), eq("SLACK"));
            assertThat(r.get("slack")).isEqualTo(true);
        }

        @Test
        @DisplayName("印刷と同時の Slack: 全体 OFF なら true ではなく disabled を返す（漏れを画面に出す）")
        void executeActionsPrintSlackDisabledIsNotReportedAsSent() {
            when(notificationService.isSlackEnabled()).thenReturn(false);
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "SAVED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            Map<String, Object> r = slipService.executeActions(7L, Map.of("print", true, "slack", true, "paymentType", "CASH"));

            assertThat(r.get("slack")).isEqualTo("disabled");
        }

        @Test
        @DisplayName("印刷と同時の Slack: テスト伝票はカードを送らないので test を返す")
        void executeActionsPrintSlackOnTestSlipIsNotReportedAsSent() {
            Slip s = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            s.setIsTest(true);
            when(slipMapper.selectById(7L)).thenReturn(s);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            Map<String, Object> r = slipService.executeActions(7L, Map.of("print", true, "slack", true, "paymentType", "CASH"));

            assertThat(r.get("slack")).isEqualTo("test");
            verify(notificationService, never()).notifySlipPrinted(any(SlipDTO.class));
        }

        @Test
        @DisplayName("テスト伝票の印刷は業務の通知先へ自動では送らない")
        void testSlipPrintDoesNotNotify() {
            Slip s = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            s.setIsTest(true);
            when(slipMapper.selectById(7L)).thenReturn(s);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.markAsPrinted(7L, "CASH");

            verify(notificationService, never()).notifySlipPrinted(any(SlipDTO.class));
        }

        @Test
        @DisplayName("通知が失敗しても印刷済みへの遷移は止めない（宁可记错，也不能挡营业）")
        void notifyFailureDoesNotBlockPrint() {
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "SAVED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());
            doThrow(new RuntimeException("slack down")).when(notificationService).notifySlipPrinted(any());

            SlipDTO dto = slipService.markAsPrinted(7L, "CASH");

            assertThat(dto.getStatus()).isEqualTo("PRINTED");
        }

        @Test
        @DisplayName("事務の中では COMMIT 後に送る（巻き戻った印刷を通知しない）")
        void notifyDeferredUntilCommit() {
            when(slipMapper.selectById(7L)).thenReturn(buildSlip(7L, 40001, "SAVED", "PURCHASE"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of());
            org.springframework.transaction.support.TransactionSynchronizationManager.initSynchronization();
            try {
                slipService.markAsPrinted(7L, "CASH");
                verify(notificationService, never()).notifySlipPrinted(any(SlipDTO.class));

                for (var s : org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations()) {
                    s.afterCommit();
                }
                verify(notificationService, times(1)).notifySlipPrinted(any(SlipDTO.class));
            } finally {
                org.springframework.transaction.support.TransactionSynchronizationManager.clearSynchronization();
            }
        }
    }

    // ====================================================================
    // Fix 2 — 伝票状態機
    // ====================================================================

    @Nested
    @DisplayName("Fix2: 伝票状態機 — SAVED→PRINTED→LEDGER_CONFIRMED / any→VOID / VOID→restore")
    class StateMachineTests {

        @Test
        @DisplayName("markAsPrinted: VOID伝票は印刷済みに蘇生できない（409）")
        void testMarkAsPrintedRejectsVoid() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            assertThatThrownBy(() -> slipService.markAsPrinted(7L, "CASH"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("VOID")
                    .hasMessageContaining("PRINTED");

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("markAsPrinted: SAVED→PRINTED は正常に遷移する")
        void testMarkAsPrintedFromSaved() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.markAsPrinted(7L, "CASH");

            assertThat(dto.getStatus()).isEqualTo("PRINTED");
            assertThat(dto.getPrintedAt()).isNotNull();
        }

        @Test
        @DisplayName("update: VOID伝票は編集できない（409）")
        void testUpdateRejectsVoid() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            CreateSlipRequest request = CreateSlipRequest.builder()
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .operatorName("テスト操作員")
                    .items(List.of(simpleItem()))
                    .build();

            assertThatThrownBy(() -> slipService.update(7L, request))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("作廃済み");

            verify(slipItemMapper, never()).delete(any());
        }

        @Test
        @DisplayName("delete: 二重作廃は拒否（409）")
        void testDeleteDoubleVoidRejected() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            assertThatThrownBy(() -> slipService.delete(7L, "理由", "操作員"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("取消済み");
        }

        @Test
        @DisplayName("delete: 作廃時に previousStatus に作廃前ステータスを記録する")
        void testDeleteRecordsPreviousStatus() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            slipService.delete(7L, "テスト作廃", "操作員");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("VOID");
            assertThat(captor.getValue().getPreviousStatus()).isEqualTo("PRINTED");
        }

        @Test
        @DisplayName("delete: LEDGER_CONFIRMED作廃時は出納帳取消後も previousStatus=LEDGER_CONFIRMED を記録")
        void testDeleteLedgerConfirmedRecordsOriginalStatus() {
            Slip confirmed = buildSlip(7L, 40001, "LEDGER_CONFIRMED", "PURCHASE");
            Slip afterCancel = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(confirmed, afterCancel);

            slipService.delete(7L, "テスト作廃", "操作員");

            verify(cashManagementService, times(1)).cancelLedgerBySlipId(7L);
            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("VOID");
            // 出納帳取消前の元ステータスを記録する
            assertThat(captor.getValue().getPreviousStatus()).isEqualTo("LEDGER_CONFIRMED");
        }

        @Test
        @DisplayName("restore: previousStatus=PRINTED なら PRINTED に復元（SAVEDに落とさない）")
        void testRestoreToPreviousPrinted() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            slip.setPreviousStatus("PRINTED");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.restore(7L);

            assertThat(dto.getStatus()).isEqualTo("PRINTED");
        }

        @Test
        @DisplayName("restore: previousStatus=LEDGER_CONFIRMED は PRINTED に復元し出納帳を再作成しない")
        void testRestoreLedgerConfirmedDowngradesToPrinted() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            slip.setPreviousStatus("LEDGER_CONFIRMED");
            slip.setLedgerConfirmedAt(LocalDateTime.now());
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.restore(7L);

            // 出納帳は作廃時に取消済み → 黙って再記帳せず PRINTED まで
            assertThat(dto.getStatus()).isEqualTo("PRINTED");
            assertThat(dto.getLedgerConfirmedAt()).isNull();
            verify(cashManagementService, never()).confirmSlipToLedger(anyLong());
            verify(cashLedgerEntryMapper, never()).insert(any(CashLedgerEntry.class));
        }

        @Test
        @DisplayName("restore: previousStatus=null（旧データ）は SAVED に復元")
        void testRestoreFallbackToSaved() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            slip.setPreviousStatus(null);
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            SlipDTO dto = slipService.restore(7L);

            assertThat(dto.getStatus()).isEqualTo("SAVED");
        }

        @Test
        @DisplayName("restore: VOID以外の伝票は復元できない（409）")
        void testRestoreRejectsNonVoid() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            assertThatThrownBy(() -> slipService.restore(7L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("作廃済み");
        }

        @Test
        @DisplayName("V17: markAsPrinted は更新後の版数を返す")
        void testMarkAsPrintedReturnsFreshVersion() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            slip.setVersion(1);
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());
            when(slipMapper.updateById(any(Slip.class))).thenAnswer(inv -> {
                Slip s = inv.getArgument(0);
                s.setVersion(s.getVersion() + 1);
                return 1;
            });

            SlipDTO dto = slipService.markAsPrinted(7L, "CASH");

            assertThat(dto.getStatus()).isEqualTo("PRINTED");
            assertThat(dto.getVersion()).isEqualTo(2);
        }
        @Test
        @DisplayName("V17: cancelPrint は更新後の版数を返す（「編集に戻す」直後に保存できるように）")
        void testCancelPrintReturnsFreshVersion() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            slip.setVersion(5);
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());
            // cancelPrint は printed_at を NULL へ戻すので updateById ではなく UpdateWrapper を通る
            // （updateById は null 列を SET 句から落とす）。@Version の自動加算も効かないので
            // 版数は Service 側が明示的に +1 する — 画面はこの値を次の保存で送り返す。

            SlipDTO dto = slipService.cancelPrint(7L);

            assertThat(dto.getStatus()).isEqualTo("SAVED");
            // 画面はこの値を savedSlipVersion に入れて、次の保存で送り返す
            assertThat(dto.getVersion()).isEqualTo(6);
        }
        @Test
        @DisplayName("10-19 訂正カード: cancelPrint は取り消す前の中身（金額・印刷時刻・明細）を監査の old_data に残す（A 変異 auditold）")
        void testCancelPrintAuditKeepsBeforeData() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            LocalDateTime printedAt = LocalDateTime.of(2026, 10, 19, 9, 30);
            slip.setPrintedAt(printedAt);
            when(slipMapper.selectById(7L)).thenReturn(slip);
            SlipItem it = new SlipItem();
            it.setProductName("一本線");
            it.setAmount(new BigDecimal("2500"));
            when(slipItemMapper.selectList(any())).thenReturn(List.of(it));

            slipService.cancelPrint(7L);

            ArgumentCaptor<Slip> old = ArgumentCaptor.forClass(Slip.class);
            verify(slipAuditService).logAction(any(Slip.class), eq("CANCEL_PRINT"), old.capture(), any());
            assertThat(old.getValue()).isNotNull();
            assertThat(old.getValue().getStatus()).isEqualTo("PRINTED");
            assertThat(old.getValue().getPrintedAt()).isEqualTo(printedAt);
            assertThat(old.getValue().getTotalAmount()).isEqualByComparingTo("2500");
            assertThat(old.getValue().getItems()).extracting(SlipItem::getProductName).containsExactly("一本線");
        }
        @Test
        @DisplayName("V17: executeActions は更新後の版数を返す（画面が savedSlipVersion を書き戻せるように）")
        void testExecuteActionsReturnsFreshVersion() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            slip.setVersion(3);
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());
            // 実DBでは OptimisticLockerInnerInterceptor が版数を +1 する。ここではその効果を模す
            when(slipMapper.updateById(any(Slip.class))).thenAnswer(inv -> {
                Slip s = inv.getArgument(0);
                s.setVersion(s.getVersion() + 1);
                return 1;
            });

            Map<String, Object> result = slipService.executeActions(7L, Map.of("print", true));

            // これを返さないと、印刷後の編集保存が必ず 409 になる（FE-1）
            assertThat(result.get("version")).isEqualTo(4);
            assertThat(result.get("status")).isEqualTo("PRINTED");
        }

@Test
        @DisplayName("P1: 買掛金が一部支払済みなら delete は何も書かずに 409 で止まる")
        void testDeleteBlockedByPartiallyPaidPayable() {
            Slip slip = buildSlip(7L, 40001, "LEDGER_CONFIRMED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            doThrow(new IllegalStateException(
                    "伝票No.40001（法人顧客B）は買掛金 1000000円 のうち 300000円 が支払済みのため作廃できません。"))
                    .when(cashManagementService).assertSlipVoidableForPayable(slip);

            assertThatThrownBy(() -> slipService.delete(7L, "計量ミス", "操作員"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("支払済み");

            // 出納帳・伝票・顧客統計のどれにも触っていないこと
            verify(cashManagementService, never()).cancelLedgerBySlipId(anyLong());
            verify(slipMapper, never()).updateById(any(Slip.class));
            verify(customerMapper, never()).revertTransactionStats(anyLong(), any(BigDecimal.class));
            verify(slipAuditService, never()).logAction(any(Slip.class), eq("VOID"), any(), any());
        }

@Test
        @DisplayName("P1: 一括作廃は支払済み買掛金が1件でも混ざれば全件中止（黙って skip しない）")
        void testBatchVoidAbortsEntirelyWhenAnySlipHasPaidPayable() {
            Slip clean = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            Slip blocked = buildSlip(8L, 40002, "LEDGER_CONFIRMED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(clean);
            when(slipMapper.selectById(8L)).thenReturn(blocked);
            // 事前検査は全件を回すので、通る側も明示的に桩を置く（strict stubbing 対策 兼 意図の明示）
            doNothing().when(cashManagementService).assertSlipVoidableForPayable(clean);
            doThrow(new IllegalStateException(
                    "伝票No.40002（法人顧客B）は買掛金 1000000円 のうち 300000円 が支払済みのため作廃できません。"))
                    .when(cashManagementService).assertSlipVoidableForPayable(blocked);

            assertThatThrownBy(() -> slipService.batchVoid(List.of(7L, 8L), "一括作廃", "操作員"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("1件も作廃していません");

            // 正常な 7L も作廃されないこと（部分適用を残さない）
            verify(slipMapper, never()).updateById(any(Slip.class));
            verify(cashManagementService, never()).cancelLedgerBySlipId(anyLong());
        }
    }

    // ====================================================================
    // Fix 3 — update() の顧客統計差分補償
    // ====================================================================

    @Nested
    @DisplayName("Fix3: update() は customers.total_amount を差分補償する")
    class UpdateCustomerStatsCompensationTests {

        private CreateSlipRequest updateRequest(Long customerId, BigDecimal grossWeight, BigDecimal unitPrice) {
            return CreateSlipRequest.builder()
                    .customerId(customerId)
                    .customerName("テスト顧客")
                    .plateNo("1234")
                    .operatorName("テスト操作員")
                    .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄スクラップ")
                            .grossWeight(grossWeight)
                            .emptyWeight(BigDecimal.ZERO)
                            .dustRate(BigDecimal.ZERO)
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(unitPrice)
                            .build()))
                    .build();
        }

        @Test
        @DisplayName("PURCHASE伝票更新: 旧金額をrevert + 新金額をaddで差分補償（2500 → 5000）")
        void testUpdateCompensatesDelta() {
            // 旧: totalAmount=2500, customerId=1
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            // 新: 200kg × 25円 = 5000
            slipService.update(7L, updateRequest(1L, new BigDecimal("200"), new BigDecimal("25")));

            // 旧値で戻す
            ArgumentCaptor<BigDecimal> revertCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(customerMapper, times(1)).revertTransactionStats(eq(1L), revertCaptor.capture());
            assertThat(revertCaptor.getValue()).isEqualByComparingTo("2500");

            // 新値で加算し直す
            ArgumentCaptor<BigDecimal> addCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), addCaptor.capture());
            assertThat(addCaptor.getValue()).isEqualByComparingTo("5000");
        }

        @Test
        @DisplayName("顧客変更を伴う更新: 旧顧客からrevert、新顧客にadd")
        void testUpdateCompensatesAcrossCustomers() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE"); // 旧 customerId=1
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            slipService.update(7L, updateRequest(2L, new BigDecimal("100"), new BigDecimal("30")));

            verify(customerMapper, times(1)).revertTransactionStats(eq(1L), any(BigDecimal.class));
            ArgumentCaptor<BigDecimal> addCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(customerMapper, times(1)).updateTransactionStats(eq(2L), any(), addCaptor.capture());
            assertThat(addCaptor.getValue()).isEqualByComparingTo("3000");
        }

        @Test
        @DisplayName("SALE伝票の更新も顧客統計を差分補償する（裁定 226・売買とも数える）")
        void testUpdateSaleSlipCompensatesStats() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            slipService.update(7L, updateRequest(1L, new BigDecimal("100"), new BigDecimal("25")));

            verify(customerMapper, times(1)).revertTransactionStats(eq(1L), any(BigDecimal.class));
            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), any(BigDecimal.class));
        }

        @Test
        @DisplayName("DI 外で savepoint が無い統計補償の失敗は成功扱いにしない（実 DB の隔離は統合試験）")
        void compensationFailureWithoutTransactionManagerIsNotSwallowed() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());
            doThrow(new RuntimeException("DB接続エラー"))
                    .when(customerMapper).revertTransactionStats(anyLong(), any(BigDecimal.class));

            assertThatThrownBy(() -> slipService.update(7L, updateRequest(1L, new BigDecimal("200"), new BigDecimal("25"))))
                    .isInstanceOf(RuntimeException.class).hasMessage("DB接続エラー");
        }

@Test
        @DisplayName("M1: SALE→PURCHASE の訂正は revert と add が 1 回ずつ（裁定 226・売買とも数えるので差し引き 0）")
        void testFlipSaleToPurchaseRevertsAndAdds() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            CreateSlipRequest req = updateRequest(1L, new BigDecimal("100"), new BigDecimal("25"));
            req.setSlipType("PURCHASE");
            slipService.update(7L, req);

            verify(customerMapper, times(1)).revertTransactionStats(eq(1L), any(BigDecimal.class));
            ArgumentCaptor<BigDecimal> addCaptor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), addCaptor.capture());
            assertThat(addCaptor.getValue()).isEqualByComparingTo("2500");
        }
    }

    // ====================================================================
    // Fix 4 — SALE伝票の void/update 時の出荷・在庫ロールバック
    // ====================================================================

    @Nested
    @DisplayName("Fix4: SALE伝票 void/update の出荷・在庫(OUTBOUND)ロールバック")
    class SaleOutboundRollbackTests {

        private CreateSlipRequest updateRequest() {
            return CreateSlipRequest.builder()
                    .customerId(1L)
                    .customerName("富山繫")
                    .operatorName("テスト操作員")
                    .items(List.of(simpleItem()))
                    .build();
        }

        @Test
        @DisplayName("SALE伝票のvoid: removeOutboundBySlipId が呼ばれる")
        void testDeleteSaleRollsBackOutbound() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            slipService.delete(7L, "テスト作廃", "操作員");

            verify(inventoryService, times(1)).removeOutboundBySlipId(7L);
        }

        @Test
        @DisplayName("PURCHASE伝票のvoid: removeOutboundBySlipId は呼ばれない")
        void testDeletePurchaseDoesNotTouchOutbound() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            slipService.delete(7L, "テスト作廃", "操作員");

            verify(inventoryService, never()).removeOutboundBySlipId(anyLong());
        }

        @Test
        @DisplayName("batchVoid: SALE伝票のみ出荷ロールバックが呼ばれる")
        void testBatchVoidRollsBackOnlySale() {
            Slip sale = buildSlip(7L, 40001, "PRINTED", "SALE");
            Slip purchase = buildSlip(8L, 40002, "PRINTED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(sale);
            when(slipMapper.selectById(8L)).thenReturn(purchase);

            int count = slipService.batchVoid(List.of(7L, 8L), "テスト", "操作員");

            assertThat(count).isEqualTo(2);
            verify(inventoryService, times(1)).removeOutboundBySlipId(7L);
            verify(inventoryService, never()).removeOutboundBySlipId(8L);
        }

        @Test
        @DisplayName("SALE伝票のupdate: 出荷を削除して再作成する（金額・重量の更新反映）")
        void testUpdateSaleRecreatesOutbound() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            slipService.update(7L, updateRequest());

            // remove→create の2連呼びではなく、1 つの savepoint に閉じた refresh を呼ぶこと。
            // 分けると途中で落ちたとき「消したのに作れていない」半端な状態が残る。
            verify(inventoryService).refreshOutboundFromSaleSlip(any(Slip.class));
            verify(inventoryService, never()).removeOutboundBySlipId(anyLong());
            verify(inventoryService, never()).createOutboundFromSaleSlip(any(Slip.class));
        }

        @Test
        @DisplayName("PURCHASE伝票のupdate: 出荷は触らない")
        void testUpdatePurchaseDoesNotTouchOutbound() {
            Slip slip = buildSlip(7L, 40001, "SAVED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            slipService.update(7L, updateRequest());

            verify(inventoryService, never()).removeOutboundBySlipId(anyLong());
            verify(inventoryService, never()).createOutboundFromSaleSlip(any(Slip.class));
        }

        @Test
        @DisplayName("SALE伝票のrestore: 出荷を再作成する")
        void testRestoreSaleRecreatesOutbound() {
            Slip slip = buildSlip(7L, 40001, "VOID", "SALE");
            slip.setPreviousStatus("PRINTED");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.restore(7L);

            verify(inventoryService, times(1)).createOutboundFromSaleSlip(any(Slip.class));
        }

        @Test
        @DisplayName("出荷ロールバック失敗はvoid自体を妨げない")
        void testRollbackFailureSwallowed() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            doThrow(new RuntimeException("在庫エラー"))
                    .when(inventoryService).removeOutboundBySlipId(7L);

            slipService.delete(7L, "テスト作廃", "操作員");

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("VOID");
        }
    }

    // ====================================================================
    // Fix 7 — 顧客統計の口径統一（統計 = PURCHASE のみ）
    // ====================================================================

    @Nested
    @DisplayName("Fix7: 顧客統計は売買とも数える（裁定 226）— create/delete/restore の口径統一")
    class CustomerStatsScopeTests {

        private CreateSlipRequest createRequest(String slipType) {
            return CreateSlipRequest.builder()
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .plateNo("1234")
                    .operatorName("テスト操作員")
                    .slipType(slipType)
                    .skipNotification(true)
                    .items(List.of(simpleItem()))
                    .build();
        }

        @Test
        @DisplayName("create(PURCHASE): 顧客統計を加算する")
        void testCreatePurchaseUpdatesStats() {
            when(slipMapper.nextSlipNo()).thenReturn(40001);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            slipService.create(createRequest("PURCHASE"));

            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), any(BigDecimal.class));
        }

        @Test
        @DisplayName("create(SALE): 顧客統計を加算する（裁定 226・売買とも数える）")
        void testCreateSaleAddsStats() {
            when(slipMapper.nextSlipNo()).thenReturn(40001);
            when(productMapper.selectOne(any())).thenReturn(
                    com.scrapmetalrecycling.entity.Product.builder().id(10L).name("鉄スクラップ").build());

            slipService.create(createRequest("SALE"));

            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), any(BigDecimal.class));
            // SALE伝票は出荷管理に記録される
            verify(inventoryService, times(1)).createOutboundFromSaleSlip(any(Slip.class));
        }

        @Test
        @DisplayName("delete(SALE): 顧客統計をrevertする（裁定 226・createと対称）")
        void testDeleteSaleReverts() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            slipService.delete(7L, "テスト作廃", "操作員");

            verify(customerMapper, times(1)).revertTransactionStats(eq(1L), any(BigDecimal.class));
        }

        @Test
        @DisplayName("delete(PURCHASE): 顧客統計をrevertする")
        void testDeletePurchaseReverts() {
            Slip slip = buildSlip(7L, 40001, "PRINTED", "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);

            slipService.delete(7L, "テスト作廃", "操作員");

            ArgumentCaptor<BigDecimal> captor = ArgumentCaptor.forClass(BigDecimal.class);
            verify(customerMapper, times(1)).revertTransactionStats(eq(1L), captor.capture());
            assertThat(captor.getValue()).isEqualByComparingTo("2500");
        }

        @Test
        @DisplayName("restore(SALE): 顧客統計を再加算する（裁定 226・voidと対称）")
        void testRestoreSaleReAddsStats() {
            Slip slip = buildSlip(7L, 40001, "VOID", "SALE");
            slip.setPreviousStatus("PRINTED");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.restore(7L);

            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), any(BigDecimal.class));
        }

        @Test
        @DisplayName("restore(PURCHASE): 顧客統計を再加算する")
        void testRestorePurchaseReAddsStats() {
            Slip slip = buildSlip(7L, 40001, "VOID", "PURCHASE");
            slip.setPreviousStatus("SAVED");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipItemMapper.selectList(any())).thenReturn(List.of());

            slipService.restore(7L);

            verify(customerMapper, times(1)).updateTransactionStats(eq(1L), any(), any(BigDecimal.class));
        }
    }
}
