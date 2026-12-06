package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.entity.SlipNoReservation;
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
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

/**
 * 伝票番号治理テスト（連番・欠番なしルールの防護）
 *
 * 対象:
 *   1) reserveNextSlipNo — 予約番号を slip_no_reservations に記録する
 *   2) generateNextSlipNo — 期限切れ予約の再利用と Excel/VBA 使用済み番号の回避
 *   3) reclaimExpiredReservations — 消し込み漏れ予約の整理（未使用予約は残す）
 *   4) permanentDelete / batchPermanentDelete — 末尾（最大伝票番号）のみ物理削除可
 *   5) permanentDelete — 在庫反冲（出納帳取消経路の呼び出し + SALE出荷削除）
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 伝票番号治理テスト")
class SlipServiceSlipNoGovernanceTest {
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
    private VbaSyncLogMapper vbaSyncLogMapper;

    @Mock
    private SlipNoReservationMapper slipNoReservationMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.PurchasePayableMapper purchasePayableMapper;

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
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(100L);
            return 1;
        });
    }

    private Slip buildVoidSlip(Long id, Integer slipNo, String slipType) {
        return Slip.builder()
                .id(id)
                .slipNo(slipNo)
                .transactionDate(LocalDateTime.of(2026, 7, 27, 10, 0))
                .customerId(1L)
                .customerName("テスト顧客")
                .totalAmount(new BigDecimal("2500"))
                .status("VOID")
                .slipType(slipType)
                .build();
    }

    private CreateSlipRequest createRequest() {
        return CreateSlipRequest.builder()
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("テスト操作員")
                .skipNotification(true)
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .build()))
                .build();
    }

    private SlipNoReservation expiredReservation(int slipNo) {
        return SlipNoReservation.builder()
                .slipNo(slipNo)
                .reservedAt(LocalDateTime.now().minusHours(48))
                .build();
    }

    // ====================================================================
    // 1) 予約の記録
    // ====================================================================

    @Nested
    @DisplayName("reserveNextSlipNo — 予約番号を記録する")
    class ReserveTests {

        @Test
        @DisplayName("採番した番号を slip_no_reservations に記録して返す")
        void testReserveRecordsReservation() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40100);

            Integer slipNo = slipService.reserveNextSlipNo();

            assertThat(slipNo).isEqualTo(40100);
            ArgumentCaptor<SlipNoReservation> captor = ArgumentCaptor.forClass(SlipNoReservation.class);
            verify(slipNoReservationMapper, times(1)).insert(captor.capture());
            assertThat(captor.getValue().getSlipNo()).isEqualTo(40100);
            assertThat(captor.getValue().getReservedAt()).isNotNull();
        }

        @Test
        @DisplayName("予約記録の失敗は採番自体を妨げない")
        void testReserveRecordFailureSwallowed() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40101);
            when(slipNoReservationMapper.insert(any(SlipNoReservation.class)))
                    .thenThrow(new RuntimeException("DB接続エラー"));

            Integer slipNo = slipService.reserveNextSlipNo();

            assertThat(slipNo).isEqualTo(40101);
        }
    }

    // ====================================================================
    // 2) 期限切れ予約の再利用（採番時）
    // ====================================================================

    @Nested
    @DisplayName("generateNextSlipNo — 期限切れ予約の再利用と使用済み番号の回避")
    class ReclaimOnGenerateTests {

        @Test
        @DisplayName("24時間超の未使用予約があれば nextval せずその番号を再利用する")
        void testCreateReusesExpiredReservation() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(expiredReservation(40005));
            when(slipMapper.selectOne(any())).thenReturn(null); // その番号の伝票は未作成

            slipService.create(createRequest());

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getSlipNo()).isEqualTo(40005);
            // 序列は消費しない
            verify(slipMapper, never()).nextSlipNo();
            // 予約行は削除される（再利用時 + 作成時の消し込み）
            verify(slipNoReservationMapper, atLeastOnce()).deleteById(40005);
        }

        @Test
        @DisplayName("期限切れ予約の番号で伝票が既に存在する場合は再利用せず序列採番（予約行のみ削除）")
        void testCreateSkipsConsumedReservation() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(expiredReservation(40005));
            when(slipMapper.selectOne(any()))
                    .thenReturn(buildVoidSlip(9L, 40005, "PURCHASE"))
                    .thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40200);

            slipService.create(createRequest());

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getSlipNo()).isEqualTo(40200);
            verify(slipNoReservationMapper, times(1)).deleteById(40005);
        }

        @Test
        @DisplayName("期限切れ予約がなければ従来通り序列から採番する")
        void testCreateFallsBackToSequence() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40300);

            slipService.create(createRequest());

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getSlipNo()).isEqualTo(40300);
        }

        @Test
        @DisplayName("Excel が先に使用した序列番号は飛ばして次の未使用番号を採番する")
        void testCreateSkipsSequenceNumberAlreadyUsedByExcel() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40302, 40303);
            when(slipMapper.selectOne(any()))
                    .thenReturn(buildVoidSlip(9L, 40302, "PURCHASE"))
                    .thenReturn(null);

            slipService.create(createRequest());

            ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).insert(captor.capture());
            assertThat(captor.getValue().getSlipNo()).isEqualTo(40303);
            verify(slipMapper, times(2)).nextSlipNo();
        }

        @Test
        @DisplayName("伝票作成時に予約行を消し込む（reserve→create の正常フロー）")
        void testCreateClearsReservation() {
            when(slipNoReservationMapper.selectOne(any())).thenReturn(null);
            when(slipMapper.nextSlipNo()).thenReturn(40301);

            slipService.create(createRequest());

            verify(slipNoReservationMapper, times(1)).deleteById(40301);
        }
    }

    // ====================================================================
    // 3) 期限切れ予約の定期整理
    // ====================================================================

    @Nested
    @DisplayName("reclaimExpiredReservations — 定期整理")
    class ScheduledReclaimTests {

        @Test
        @DisplayName("伝票作成済みの期限切れ予約行は削除し、未使用の予約行は再利用のため残す")
        void testReclaimDeletesConsumedKeepsFree() {
            SlipNoReservation consumed = expiredReservation(40001);
            SlipNoReservation free = expiredReservation(40002);
            when(slipNoReservationMapper.selectList(any())).thenReturn(List.of(consumed, free));
            // 40001 は伝票あり、40002 は伝票なし
            when(slipMapper.selectOne(any()))
                    .thenReturn(buildVoidSlip(9L, 40001, "PURCHASE"))
                    .thenReturn(null);

            slipService.reclaimExpiredReservations();

            verify(slipNoReservationMapper, times(1)).deleteById(40001);
            verify(slipNoReservationMapper, never()).deleteById(40002);
        }

        @Test
        @DisplayName("整理処理の失敗は例外を外に漏らさない")
        void testReclaimFailureSwallowed() {
            when(slipNoReservationMapper.selectList(any())).thenThrow(new RuntimeException("DB接続エラー"));

            slipService.reclaimExpiredReservations(); // 例外が出ないこと
        }
    }

    // ====================================================================
    // 4) 物理削除は末尾（最大伝票番号）のみ
    // ====================================================================

    @Nested
    @DisplayName("permanentDelete / batchPermanentDelete — 作廃済みなら位置を問わず削除可（欠番は許容）")
    class TailOnlyDeleteTests {

        @Test
        @DisplayName("途中の番号でも物理削除できる（2026-08-14 裁定: 欠番を許容する）")
        void testPermanentDeleteAllowsNonTail() {
            // かつては末尾以外を拒否していた。根拠は「欠番が同期健全性を赤くする」だったが、
            // 本番実測で欠番アラートは14営業日中12日鳴り、60件すべて実害ゼロ、
            // さらに 284枚の取込全断は構造上検出できていなかった。大王の裁定で撤廃。
            Slip slip = buildVoidSlip(7L, 40001, "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            // 途中削除では MAX が動かない → setval は同じ値を入れ直すだけ（番号は二重に出ない）
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            slipService.permanentDelete(7L, "admin");

            verify(slipMapper, times(1)).deleteById(7L);
            verify(slipItemMapper, times(1)).delete(any());
        }

        @Test
        @DisplayName("最大伝票番号（末尾）の伝票も物理削除できる（番号は回収しない・統合テストが序列を確かめる）")
        void testPermanentDeleteAllowsTail() {
            Slip slip = buildVoidSlip(7L, 40010, "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip); // 削除後
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            slipService.permanentDelete(7L, "admin");

            verify(slipMapper, times(1)).deleteById(7L);
            verify(slipItemMapper, times(1)).delete(any());
            verify(cashLedgerEntryMapper, times(1)).delete(any());
        }

        @Test
        @DisplayName("batchPermanentDelete: 最大番号から連続する末尾ブロックは削除できる")
        void testBatchDeleteAllowsContiguousTail() {
            Slip s9 = buildVoidSlip(9L, 40009, "PURCHASE");
            Slip s10 = buildVoidSlip(10L, 40010, "PURCHASE");
            when(slipMapper.selectById(9L)).thenReturn(s9);
            when(slipMapper.selectById(10L)).thenReturn(s10);
            when(cashManagementService.isSlipConfirmed(anyLong())).thenReturn(false);

            int count = slipService.batchPermanentDelete(List.of(9L, 10L), "admin");

            assertThat(count).isEqualTo(2);
            verify(slipMapper, times(1)).deleteById(9L);
            verify(slipMapper, times(1)).deleteById(10L);
        }

        @Test
        @DisplayName("batchPermanentDelete: 飛び番の組も削除できる（欠番を許容）")
        void testBatchDeleteAllowsNonContiguous() {
            Slip s8 = buildVoidSlip(8L, 40008, "PURCHASE");
            Slip s10 = buildVoidSlip(10L, 40010, "PURCHASE");
            when(slipMapper.selectById(8L)).thenReturn(s8);
            when(slipMapper.selectById(10L)).thenReturn(s10);
            when(cashManagementService.isSlipConfirmed(anyLong())).thenReturn(false);

            int count = slipService.batchPermanentDelete(List.of(8L, 10L), "admin");

            assertThat(count).isEqualTo(2);
            verify(slipMapper, times(1)).deleteById(8L);
            verify(slipMapper, times(1)).deleteById(10L);
        }

        @Test
        @DisplayName("batchPermanentDelete: 同じ伝票を2回指定したら拒否（件数が実態とズレるため）")
        void testBatchDeleteRejectsDuplicates() {
            Slip s8 = buildVoidSlip(8L, 40008, "PURCHASE");
            when(slipMapper.selectById(8L)).thenReturn(s8);

            assertThatThrownBy(() -> slipService.batchPermanentDelete(List.of(8L, 8L), "admin"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("重複");

            verify(slipMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("batchPermanentDelete: 末尾を含まないブロックも削除できる（欠番を許容）")
        void testBatchDeleteAllowsNonTailBlock() {
            Slip s8 = buildVoidSlip(8L, 40008, "PURCHASE");
            Slip s9 = buildVoidSlip(9L, 40009, "PURCHASE");
            when(slipMapper.selectById(8L)).thenReturn(s8);
            when(slipMapper.selectById(9L)).thenReturn(s9);
            when(cashManagementService.isSlipConfirmed(anyLong())).thenReturn(false);

            int count = slipService.batchPermanentDelete(List.of(8L, 9L), "admin");

            assertThat(count).isEqualTo(2);
            verify(slipMapper, times(1)).deleteById(8L);
            verify(slipMapper, times(1)).deleteById(9L);
        }

        @Test
        @DisplayName("batchPermanentDelete: 印刷した伝票が 1 枚でもあれば 1 枚も消さず、番号を言う")
        void testBatchDeleteRejectsPrinted() {
            Slip clean = buildVoidSlip(8L, 40008, "PURCHASE");
            Slip printed = buildVoidSlip(9L, 40009, "PURCHASE");
            when(slipMapper.selectById(8L)).thenReturn(clean);
            when(slipMapper.selectById(9L)).thenReturn(printed);
            when(slipMapper.hasPrintRecord(8L)).thenReturn(false);
            when(slipMapper.hasPrintRecord(9L)).thenReturn(true);

            assertThatThrownBy(() -> slipService.batchPermanentDelete(List.of(8L, 9L), "admin"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("No.40009")
                    .hasMessageContaining("1 枚も削除していません");

            verify(slipMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("permanentDelete: 印刷の記録がある作廃伝票は消さない（ADMIN でも）")
        void testPermanentDeleteRejectsPrintRecord() {
            Slip slip = buildVoidSlip(7L, 40007, "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(slipMapper.hasPrintRecord(7L)).thenReturn(true);

            assertThatThrownBy(() -> slipService.permanentDelete(7L, "admin"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("No.40007")
                    .hasMessageContaining("作廃のまま残ります");

            verify(slipMapper, never()).deleteById(anyLong());
        }

        @Test
        @DisplayName("batchPermanentDelete: VOIDでない伝票が含まれる場合は全体を拒否")
        void testBatchDeleteRejectsNonVoid() {
            Slip s10 = buildVoidSlip(10L, 40010, "PURCHASE");
            s10.setStatus("PRINTED");
            when(slipMapper.selectById(10L)).thenReturn(s10);

            assertThatThrownBy(() -> slipService.batchPermanentDelete(List.of(10L), "admin"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("作廃済み");

            verify(slipMapper, never()).deleteById(anyLong());
        }

    }

    // ====================================================================
    // 5) 物理削除時の在庫反冲
    // ====================================================================

    @Nested
    @DisplayName("permanentDelete — 在庫反冲（INBOUND取消 + SALE出荷削除）")
    class InventoryReversalTests {

        @Test
        @DisplayName("出納帳エントリが残っている場合は cancelLedgerBySlipId で在庫INBOUNDを反冲してから削除")
        void testPermanentDeleteReversesLedgerInventory() {
            Slip slip = buildVoidSlip(7L, 40010, "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(true);

            slipService.permanentDelete(7L, "admin");

            var order = inOrder(cashManagementService, slipMapper);
            order.verify(cashManagementService).cancelLedgerBySlipId(7L);
            order.verify(slipMapper).deleteById(7L);
        }

        @Test
        @DisplayName("出納帳エントリがなければ cancelLedgerBySlipId は呼ばない")
        void testPermanentDeleteSkipsLedgerCancelWhenNotConfirmed() {
            Slip slip = buildVoidSlip(7L, 40010, "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            slipService.permanentDelete(7L, "admin");

            verify(cashManagementService, never()).cancelLedgerBySlipId(anyLong());
            verify(slipMapper, times(1)).deleteById(7L);
        }

        @Test
        @DisplayName("SALE伝票の物理削除は出荷 + OUTBOUND在庫トランザクションも削除する")
        void testPermanentDeleteSaleRemovesOutbound() {
            Slip slip = buildVoidSlip(7L, 40010, "SALE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            slipService.permanentDelete(7L, "admin");

            verify(inventoryService, times(1)).removeOutboundBySlipId(7L);
            verify(slipMapper, times(1)).deleteById(7L);
        }

        @Test
        @DisplayName("PURCHASE伝票の物理削除は出荷ロールバックを呼ばない")
        void testPermanentDeletePurchaseSkipsOutbound() {
            Slip slip = buildVoidSlip(7L, 40010, "PURCHASE");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            when(cashManagementService.isSlipConfirmed(7L)).thenReturn(false);

            slipService.permanentDelete(7L, "admin");

            verify(inventoryService, never()).removeOutboundBySlipId(anyLong());
        }
    }
}
