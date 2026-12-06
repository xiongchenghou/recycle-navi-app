package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashDeposit;
import com.scrapmetalrecycling.entity.CashExpense;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.entity.DailyCashOpening;
import com.scrapmetalrecycling.entity.DailyCashStampOut;
import com.scrapmetalrecycling.entity.ExpenseAccount;
import com.scrapmetalrecycling.entity.ExpenseCategory;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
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
 * CashManagementService テスト
 *
 * 対象:
 *   Fix1/Fix6 — confirmSlipToLedger（記帳の唯一の入口）: 冪等・VOID/SALE防護・在庫入庫・監査ログ
 *   Fix5 — 日次現金残高の前日繰越（opening_balance）計算
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("CashManagementService 記帳・日次残高テスト")
class CashManagementServiceTest {

    @Mock
    private CashDepositMapper depositMapper;

    @Mock
    private CashLedgerEntryMapper ledgerMapper;

    @Mock
    private CashExpenseMapper expenseMapper;

    @Mock
    private ExpenseCategoryMapper categoryMapper;

    @Mock
    private DailyCashCountMapper cashCountMapper;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private InventoryService inventoryService;

    @Mock
    private SlipAuditService slipAuditService;

    @Mock
    private PurchasePayableMapper purchasePayableMapper;

    @Mock
    private PurchasePaymentMapper purchasePaymentMapper;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private CashAuditLogMapper cashAuditLogMapper;

    @Mock
    private com.scrapmetalrecycling.mapper.LedgerAnalyticsMapper ledgerAnalyticsMapper;

    @Mock
    private ExpenseAccountMapper expenseAccountMapper;

    @Mock
    private ExpenseAccountService expenseAccountService;

    @Mock
    private CashBusinessLinkProjector cashBusinessLinkProjector;

    @Mock
    private CashControlService cashControlService;

    @Mock
    private DailyCashOpeningMapper openingMapper;

    /** 印紙控除（実付額）。既定のモックは null を返し、サービス側が 0 として扱う */
    @Mock
    private CashSpentService cashSpentService;

    /** 印紙代の取り出し（STEP 1・V163） */
    @Mock
    private com.scrapmetalrecycling.mapper.DailyCashStampOutMapper stampOutMapper;

    /** 現金外の経費「支払手数料」（裁定 275） */
    @Mock
    private com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;

    @InjectMocks
    private CashManagementService cashManagementService;

    /** 旧式（formula_version=1）で結算済みの日。歴史の日は結算した当時の式のまま読む（大王 2026-10-08・歴史は動かさない） */
    private static DailyCashCount legacyClosed(LocalDate date) {
        return DailyCashCount.builder().countDate(date).countedTotal(BigDecimal.ZERO).formulaVersion(1).build();
    }

    /**
     * LambdaUpdateWrapper が列名を解けるようにする。
     *
     * <p>素の Mockito 単体テストには MyBatis の {@code TableInfo} キャッシュが無く、
     * 記帳取消の {@code revertSlipToPrintedClearingLedgerConfirmedAt} が組む
     * {@code LambdaUpdateWrapper.set(Slip::getLedgerConfirmedAt, null)} が
     * 「can not find lambda cache for this entity [Slip]」で落ちる。
     * {@code mvn test} 全体では先に走る別クラス（SlipServiceSaleRecordTest 等）が
     * 静的キャッシュを埋めるので偶然通り、{@code -Dtest=CashManagementServiceTest} の
     * 単独実行だけ 9 件落ちていた（2026-09-02 実測）。ここで 1 度だけ用意して
     * 実行順に依存しないようにする。</p>
     */
    @BeforeAll
    static void initMybatisLambdaCache() {
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }

    /**
     * UPD ガード対応: 本体は updateById の返り値 0 を楽観ロック競合として弾くようになった。
     * Mockito の int 既定値は 0 = 全テストが「競合」に見えてしまうため、既定を 1(成功)にする。
     * 競合そのものの挙動は下の SlipUpdateConflictTests が個別に thenReturn(0) で検証する。
     *
     * <p>2026-08-22: 記帳取消の伝票更新は {@code updateById} ではなく明示 SET の
     * {@code slipMapper.update(null, LambdaUpdateWrapper)} 経由になった
     * （ledger_confirmed_at の NULL が updateById だと SET 句から落ちるため）。
     * 同じ理由でこちらにも既定 1(成功) を敷く。</p>
     */
    @org.junit.jupiter.api.BeforeEach
    void stubSlipUpdateSucceeds() {
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
        lenient().when(slipMapper.update(isNull(), any())).thenReturn(1);
    }

    // ========== 辅助方法 ==========

    private Slip buildSlip(Long id, String status, String slipType) {
        return Slip.builder()
                .id(id)
                .slipNo(40001)
                .transactionDate(LocalDateTime.of(2026, 7, 27, 10, 0))
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("テスト操作員")
                .totalAmount(new BigDecimal("2500"))
                .status(status)
                .slipType(slipType)
                .build();
    }

    // ====================================================================
    // Fix1/Fix6 — 記帳の唯一の入口
    // ====================================================================

    @Nested
    @DisplayName("Fix1/Fix6: confirmSlipToLedger — 記帳の唯一の入口")
    class ConfirmSlipToLedgerTests {

        @Test
        @DisplayName("正常記帳: 出納帳作成 + ステータス更新 + 在庫入庫 + 監査ログ LEDGER_CONFIRM")
        void testConfirmSuccess() {
            Slip slip = buildSlip(7L, "PRINTED", "PURCHASE");
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(slip);
            when(ledgerMapper.insert(any(CashLedgerEntry.class))).thenAnswer(inv -> {
                CashLedgerEntry e = inv.getArgument(0);
                e.setId(50L);
                return 1;
            });

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(7L);

            // 出納帳エントリの内容
            assertThat(entry.getSlipId()).isEqualTo(7L);
            assertThat(entry.getSlipNo()).isEqualTo(40001);
            assertThat(entry.getAmount()).isEqualByComparingTo("2500");
            assertThat(entry.getEntryDate()).isEqualTo(LocalDate.of(2026, 7, 27));

            // 伝票ステータス LEDGER_CONFIRMED + ledgerConfirmedAt
            ArgumentCaptor<Slip> slipCaptor = ArgumentCaptor.forClass(Slip.class);
            verify(slipMapper).updateById(slipCaptor.capture());
            assertThat(slipCaptor.getValue().getStatus()).isEqualTo("LEDGER_CONFIRMED");
            assertThat(slipCaptor.getValue().getLedgerConfirmedAt()).isNotNull();

            // 在庫入庫トランザクション生成
            verify(inventoryService, times(1)).createInboundFromLedger(50L, slip);

            // 監査ログ LEDGER_CONFIRM（Fix6）
            verify(slipAuditService, times(1))
                    .logAction(eq(slip), eq("LEDGER_CONFIRM"), isNull(), eq("テスト操作員"));
        }

        @Test
        @DisplayName("冪等: 既に記帳済み(slip_id)なら IllegalStateException")
        void testConfirmDuplicateThrows() {
            when(slipMapper.selectByIdForUpdate(7L))
                    .thenReturn(buildSlip(7L, "LEDGER_CONFIRMED", "PURCHASE"));
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(true);

            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(7L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("既に出納帳へ記入済み");

            verify(ledgerMapper, never()).insert(any(CashLedgerEntry.class));
        }

        @Test
        @DisplayName("VOID伝票の記帳は拒否（作廃済み伝票の蘇生防止）")
        void testConfirmVoidRejected() {
            Slip slip = buildSlip(7L, "VOID", "PURCHASE");
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(slip);

            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(7L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("作廃済み");

            verify(ledgerMapper, never()).insert(any(CashLedgerEntry.class));
            verify(inventoryService, never()).createInboundFromLedger(anyLong(), any());
        }

        // ---- Web 伝票は印刷してから記入（大王の問答卡 2026-09-26 01:2x）。Excel/VBA の伝票は対象外 ----

        private Slip webBandSlip(Long id, int slipNo, String status) {
            Slip s = buildSlip(id, status, "PURCHASE");
            s.setSlipNo(slipNo);
            return s;
        }

        @Test
        @DisplayName("🔴 Web の伝票（番号帯 >= 下限）は印刷前に出納帳へ記入できない")
        void testWebSlipMustBePrintedBeforeLedger() {
            org.springframework.test.util.ReflectionTestUtils.setField(cashManagementService, "slipNoFloor", 100000);
            lenient().when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(webBandSlip(7L, 100050, "SAVED"));

            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(7L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("印刷");

            verify(ledgerMapper, never()).insert(any(CashLedgerEntry.class));
        }

        @Test
        @DisplayName("Web の伝票でも印刷済みなら記入できる")
        void testPrintedWebSlipCanBeLedgered() {
            org.springframework.test.util.ReflectionTestUtils.setField(cashManagementService, "slipNoFloor", 100000);
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(webBandSlip(7L, 100050, "PRINTED"));

            cashManagementService.confirmSlipToLedger(7L);

            verify(ledgerMapper, times(1)).insert(any(CashLedgerEntry.class));
        }

        @Test
        @DisplayName("Excel/VBA から来た伝票（番号帯 < 下限）は印刷状態を問わず従来どおり記入できる")
        void testExcelSlipIsNotGatedByPrint() {
            org.springframework.test.util.ReflectionTestUtils.setField(cashManagementService, "slipNoFloor", 100000);
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(webBandSlip(7L, 53332, "SAVED"));

            cashManagementService.confirmSlipToLedger(7L);

            verify(ledgerMapper, times(1)).insert(any(CashLedgerEntry.class));
        }

        @Test
        @DisplayName("SALE伝票の記帳は拒否（出荷管理で管理）")
        void testConfirmSaleRejected() {
            Slip slip = buildSlip(7L, "PRINTED", "SALE");
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(slip);

            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(7L))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("販売");

            verify(ledgerMapper, never()).insert(any(CashLedgerEntry.class));
        }

        @Test
        @DisplayName("伝票不存在なら IllegalArgumentException")
        void testConfirmNotFound() {
            when(slipMapper.selectByIdForUpdate(99L)).thenReturn(null);

            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(99L))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("見つかりません");
        }

        @Test
        @DisplayName("confirmedAt を指定すると、その時刻で出納帳行が作られる（取消の巻き戻し用）")
        void testConfirmWithExplicitConfirmedAt() {
            Slip slip = buildSlip(7L, "PRINTED", "PURCHASE");
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(slip);
            when(ledgerMapper.insert(any(CashLedgerEntry.class))).thenAnswer(inv -> {
                CashLedgerEntry e = inv.getArgument(0);
                e.setId(50L);
                return 1;
            });
            LocalDateTime original = LocalDateTime.of(2026, 8, 20, 14, 30, 0);

            CashManagementService.LedgerConfirmOutcome outcome =
                    cashManagementService.confirmSlipToLedgerDetailed(7L, original);

            assertThat(outcome.entry().getConfirmedAt())
                    .as("撤销で戻したときは元の記帳時刻がそのまま残ること")
                    .isEqualTo(original);
        }

        @Test
        @DisplayName("confirmedAt を省略すると従来通り現在時刻が使われる（後方互換）")
        void testConfirmWithoutExplicitConfirmedAtUsesNow() {
            Slip slip = buildSlip(7L, "PRINTED", "PURCHASE");
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(slip);
            when(ledgerMapper.insert(any(CashLedgerEntry.class))).thenAnswer(inv -> {
                CashLedgerEntry e = inv.getArgument(0);
                e.setId(50L);
                return 1;
            });

            LocalDateTime before = LocalDateTime.now();
            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(7L);
            LocalDateTime after = LocalDateTime.now();

            assertThat(entry.getConfirmedAt()).isBetween(before, after);
        }
    }

    // ====================================================================
    // Q-20260926-16 — 今日の開始残高を手で決める／入金を金種で直す
    // ====================================================================

    @Nested
    @DisplayName("Q-20260926-16: 手で決めた開始残高が式に入る（表示と締めの両方）")
    class ManualOpeningTests {

        private final LocalDate day = LocalDate.of(2026, 9, 20);

        private void mockDay() {
            when(depositMapper.sumPurchaseFundByDate(day)).thenReturn(new BigDecimal("100000"));
            when(ledgerMapper.sumCashByDate(day)).thenReturn(new BigDecimal("30000"));
            lenient().when(ledgerMapper.sumByDate(day)).thenReturn(new BigDecimal("30000"));
            lenient().when(ledgerMapper.findByDate(day)).thenReturn(java.util.List.of());
            lenient().when(expenseMapper.sumByDate(day)).thenReturn(BigDecimal.ZERO);
            when(cashCountMapper.findLatestBefore(day)).thenReturn(DailyCashCount.builder()
                    .countDate(day.minusDays(1)).countedTotal(new BigDecimal("50000")).build());
        }

        @Test
        @DisplayName("手で決めた行があれば開始残高はその額・引き継いでいた額も返す")
        void summaryUsesManualOpening() {
            mockDay();
            when(openingMapper.selectById(day)).thenReturn(DailyCashOpening.builder()
                    .businessDate(day).amount(new BigDecimal("48500")).setBy("makoto").build());

            Map<String, Object> summary = cashManagementService.getDailySummary(day);

            assertThat((BigDecimal) summary.get("openingBalance")).isEqualByComparingTo("48500");
            assertThat(summary.get("openingSource")).isEqualTo("MANUAL");
            assertThat((BigDecimal) summary.get("carriedBalance")).isEqualByComparingTo("50000");
            // 48500 + 100000 - 30000
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("118500");
            assertThat(summary).containsKey("openingManual");
        }

        @Test
        @DisplayName("手で決めていなければ従来どおり前回の実測（CARRY）")
        void summaryFallsBackToCarry() {
            mockDay();
            when(cashCountMapper.findByDate(day)).thenReturn(legacyClosed(day)); // 旧式で結算済みの日＝承継の式のまま
            Map<String, Object> summary = cashManagementService.getDailySummary(day);
            assertThat((BigDecimal) summary.get("openingBalance")).isEqualByComparingTo("50000");
            assertThat(summary.get("openingSource")).isEqualTo("CARRY");
            assertThat(summary).doesNotContainKey("openingManual");
        }

        @Test
        @DisplayName("締め（saveCashCount）も同じ開始残高で期待値を出す —— 画面と締めが食い違わない")
        void saveUsesSameOpening() {
            mockDay();
            when(openingMapper.selectById(day)).thenReturn(DailyCashOpening.builder()
                    .businessDate(day).amount(new BigDecimal("48500")).setBy("makoto").build());
            when(cashCountMapper.findByDate(day)).thenReturn(null);

            DailyCashCount saved = cashManagementService.saveCashCount(day,
                    DailyCashCount.builder().yen10000(11).yen5000(1).yen1000(3).yen500(1).build());

            assertThat(saved.getOpeningBalance()).isEqualByComparingTo("48500");
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("118500");
            assertThat(saved.getDifference()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("手で決めた日は旧「開始残高の修正」入金を入金から外す —— ¥80,000 に決めて ¥30,000 の修正入金が残っても二重にならない（Codex #341）")
        void legacyOpeningAdjustIsNotCountedTwice() {
            mockDay();
            when(depositMapper.sumLegacyOpeningAdjustByDate(day)).thenReturn(new BigDecimal("30000"));
            when(openingMapper.selectById(day)).thenReturn(DailyCashOpening.builder()
                    .businessDate(day).amount(new BigDecimal("80000")).setBy("makoto").build());
            when(cashCountMapper.findByDate(day)).thenReturn(null);

            Map<String, Object> summary = cashManagementService.getDailySummary(day);
            // 80000 + (100000 - 30000) - 30000
            assertThat((BigDecimal) summary.get("totalDeposits")).isEqualByComparingTo("70000");
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("120000");
            assertThat((BigDecimal) summary.get("legacyOpeningAdjustExcluded")).isEqualByComparingTo("30000");

            DailyCashCount saved = cashManagementService.saveCashCount(day,
                    DailyCashCount.builder().yen10000(12).build());
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("120000");
        }

        @Test
        @DisplayName("手で決めていない日は旧い修正入金を従来どおり数える（過去の日の数字は動かさない）")
        void legacyOpeningAdjustCountedOnCarryDays() {
            mockDay();
            when(cashCountMapper.findByDate(day)).thenReturn(legacyClosed(day));
            lenient().when(depositMapper.sumLegacyOpeningAdjustByDate(day)).thenReturn(new BigDecimal("30000"));
            Map<String, Object> summary = cashManagementService.getDailySummary(day);
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("120000"); // 50000+100000-30000
            assertThat(summary).doesNotContainKey("legacyOpeningAdjustExcluded");
        }

        @Test
        @DisplayName("手で決めた時点の引き継ぎ額と日を控えのまま返す（後から前日の実測を直しても動かない・Codex #341）")
        @SuppressWarnings("unchecked")
        void manualReturnsCarrySnapshot() {
            mockDay();
            when(openingMapper.selectById(day)).thenReturn(DailyCashOpening.builder()
                    .businessDate(day).amount(new BigDecimal("48500")).setBy("makoto")
                    .carriedAmount(new BigDecimal("47000")).carriedFrom(day.minusDays(2)).build());
            Map<String, Object> manual = (Map<String, Object>) cashManagementService.getDailySummary(day).get("openingManual");
            assertThat((BigDecimal) manual.get("carriedAmount")).isEqualByComparingTo("47000");
            assertThat(manual.get("carriedFrom")).isEqualTo(day.minusDays(2).toString());
        }
    }

    @Nested
    @DisplayName("Q-20260926-16: 開始残高を決める・外す（監査つき）")
    class OpeningWriteTests {

        private final LocalDate day = LocalDate.of(2026, 9, 20);

        @Test
        @DisplayName("初めて決める: 行を入れ、引き継いでいた額を控え、監査 SET（entity_id は yyyyMMdd）")
        void setInsertsAndAudits() {
            when(cashCountMapper.findLatestBefore(day)).thenReturn(DailyCashCount.builder()
                    .countDate(day.minusDays(1)).countedTotal(new BigDecimal("50000")).build());
            when(openingMapper.selectById(day)).thenReturn(null);

            DailyCashOpening row = cashManagementService.setOpeningBalance(day, new BigDecimal("48500"), "  ", "makoto");

            ArgumentCaptor<DailyCashOpening> ins = ArgumentCaptor.forClass(DailyCashOpening.class);
            verify(openingMapper).insert(ins.capture());
            assertThat(ins.getValue().getCarriedAmount()).isEqualByComparingTo("50000");
            assertThat(ins.getValue().getCarriedFrom()).isEqualTo(day.minusDays(1));
            assertThat(ins.getValue().getNotes()).as("空白だけのメモは入れない").isNull();
            assertThat(row.getSetAt()).isNotNull();
            ArgumentCaptor<CashAuditLog> audit = ArgumentCaptor.forClass(CashAuditLog.class);
            verify(cashAuditLogMapper).insert(audit.capture());
            assertThat(audit.getValue().getEntityType()).isEqualTo("CASH_OPENING");
            assertThat(audit.getValue().getAction()).isEqualTo("SET");
            assertThat(audit.getValue().getEntityId()).isEqualTo(20260920L);
            assertThat(audit.getValue().getDetail()).contains("carried=50000");
        }

        @Test
        @DisplayName("決め直し: 上書きして監査 UPDATE（前の額を残す）")
        void setUpdatesExisting() {
            when(openingMapper.selectById(day)).thenReturn(DailyCashOpening.builder()
                    .businessDate(day).amount(new BigDecimal("40000")).setBy("rika").build());

            cashManagementService.setOpeningBalance(day, new BigDecimal("41000"), "両替分を足した", "makoto");

            verify(openingMapper, never()).insert(any(DailyCashOpening.class));
            verify(openingMapper).update(isNull(), any());
            ArgumentCaptor<CashAuditLog> audit = ArgumentCaptor.forClass(CashAuditLog.class);
            verify(cashAuditLogMapper).insert(audit.capture());
            assertThat(audit.getValue().getAction()).isEqualTo("UPDATE");
            assertThat(audit.getValue().getDetail()).contains("before=40000").contains("両替分を足した");
        }

        @Test
        @DisplayName("負・円未満・未来日は拒む（何も書かない）")
        void rejectsBadInput() {
            assertThatThrownBy(() -> cashManagementService.setOpeningBalance(day, new BigDecimal("-1"), null, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> cashManagementService.setOpeningBalance(day, new BigDecimal("100.5"), null, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> cashManagementService.setOpeningBalance(
                    com.scrapmetalrecycling.util.JstBusinessDate.today().plusDays(1), new BigDecimal("100"), null, "makoto"))
                    .isInstanceOf(IllegalArgumentException.class);
            verify(openingMapper, never()).insert(any(DailyCashOpening.class));
            verify(cashAuditLogMapper, never()).insert(any(CashAuditLog.class));
        }

        @Test
        @DisplayName("外す: 行を消して監査 DELETE。無ければ何もしない")
        void clear() {
            when(openingMapper.selectById(day)).thenReturn(null);
            cashManagementService.clearOpeningBalance(day, "makoto");
            verify(openingMapper, never()).deleteById(any(LocalDate.class));

            when(openingMapper.selectById(day)).thenReturn(DailyCashOpening.builder()
                    .businessDate(day).amount(new BigDecimal("40000")).setBy("rika").build());
            cashManagementService.clearOpeningBalance(day, "makoto");
            verify(openingMapper).deleteById(day);
            ArgumentCaptor<CashAuditLog> audit = ArgumentCaptor.forClass(CashAuditLog.class);
            verify(cashAuditLogMapper).insert(audit.capture());
            assertThat(audit.getValue().getAction()).isEqualTo("DELETE");
        }
    }

    @Nested
    @DisplayName("Q-20260926-16: 入金を金種で直すと内訳は捨てずに書き換える")
    class DepositDenominationUpdateTests {

        @Test
        @DisplayName("内訳から合計を出し直し、9 列を SET・監査に前の内訳を残す")
        void updatesDenominations() {
            LocalDate d = LocalDate.of(2026, 9, 20);
            CashDeposit before = CashDeposit.builder().id(7L).depositDate(d).amount(new BigDecimal("200000"))
                    .yen10000(20).build();
            when(depositMapper.findLiveById(7L)).thenReturn(before);
            when(depositMapper.update(isNull(), any())).thenReturn(1);
            CashDeposit counts = new CashDeposit();
            counts.setYen10000(15);
            counts.setYen1000(50);

            cashManagementService.updateDeposit(7L, d, new BigDecimal("1"), "朝の両替分", "makoto", counts);

            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>> uw =
                    ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
            verify(depositMapper).update(isNull(), uw.capture());
            String set = uw.getValue().getSqlSet();
            assertThat(set).contains("yen_10000").contains("yen_1000").contains("amount");
            assertThat(uw.getValue().getParamNameValuePairs().values())
                    .as("金額は画面の値ではなく内訳から（15万＋5万）")
                    .anySatisfy(v -> assertThat(v).isEqualTo(new BigDecimal("200000")))
                    .contains(15, 50);
            ArgumentCaptor<CashAuditLog> audit = ArgumentCaptor.forClass(CashAuditLog.class);
            verify(cashAuditLogMapper).insert(audit.capture());
            assertThat(audit.getValue().getDetail()).contains("10000x20");
        }

        @Test
        @DisplayName("読んだ後に別の画面が消していた（更新 0 行）→ 404・監査を書かない（金種で直す経路）")
        void deletedMeanwhileWithDenominations() {
            LocalDate d = LocalDate.of(2026, 9, 20);
            when(depositMapper.findLiveById(7L)).thenReturn(
                    CashDeposit.builder().id(7L).depositDate(d).amount(new BigDecimal("10000")).yen10000(1).build());
            when(depositMapper.update(isNull(), any())).thenReturn(0);
            CashDeposit counts = new CashDeposit();
            counts.setYen10000(2);

            assertThatThrownBy(() -> cashManagementService.updateDeposit(7L, d, null, "x", "makoto", counts))
                    .isInstanceOfSatisfying(com.scrapmetalrecycling.config.CashCodedException.class, e -> {
                        assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.NOT_FOUND);
                        assertThat(e.getCode()).isEqualTo("DEPOSIT_NOT_FOUND");
                    });
            verify(cashAuditLogMapper, never()).insert(any(CashAuditLog.class));
        }

        @Test
        @DisplayName("読んだ後に別の画面が消していた（更新 0 行）→ 404・監査を書かない（金額だけの経路）")
        void deletedMeanwhileAmountOnly() {
            LocalDate d = LocalDate.of(2026, 9, 20);
            when(depositMapper.findLiveById(8L)).thenReturn(
                    CashDeposit.builder().id(8L).depositDate(d).amount(new BigDecimal("10000")).build());
            when(depositMapper.update(isNull(), any())).thenReturn(0);

            assertThatThrownBy(() -> cashManagementService.updateDeposit(8L, d, new BigDecimal("20000"), "x", "makoto"))
                    .isInstanceOfSatisfying(com.scrapmetalrecycling.config.CashCodedException.class, e ->
                            assertThat(e.getCode()).isEqualTo("DEPOSIT_NOT_FOUND"));
            verify(cashAuditLogMapper, never()).insert(any(CashAuditLog.class));
        }
    }

    // ====================================================================
    // Fix5 — 日次現金の前日繰越（opening_balance）
    // ====================================================================

    @Nested
    @DisplayName("Fix5: 前日繰越 — expected = 繰越 + 補充 - 伝票支払(現金)")
    class OpeningBalanceTests {

        private final LocalDate today = LocalDate.of(2026, 7, 27);

        /** V7: 理論残高の伝票支払分量は現金口径（sumCashByDate）のみ。
         *  入金は手元（仕入用）だけ（経費用 EXPENSE_FUND は小口の財布 — 大王の運用定義 2026-08-07）。
         *  経費は表示値としてのみ照会される（式には入らない）。saveCashCount は照会すらしないので lenient */
        private void mockDayTotals(BigDecimal deposits, BigDecimal cashPayments, BigDecimal expenses) {
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(deposits);
            when(ledgerMapper.sumCashByDate(today)).thenReturn(cashPayments);
            lenient().when(expenseMapper.sumByDate(today)).thenReturn(expenses);
        }

        @Test
        @DisplayName("前日締めあり: getDailySummary の期待残高に繰越が加算される")
        void testDailySummaryWithCarryOver() {
            mockDayTotals(new BigDecimal("100000"), new BigDecimal("30000"), new BigDecimal("5000"));
            when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("30000"));
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(legacyClosed(today));
            // 前日締め: counted_total = 50000
            when(cashCountMapper.findLatestBefore(today)).thenReturn(
                    DailyCashCount.builder()
                            .countDate(today.minusDays(1))
                            .countedTotal(new BigDecimal("50000"))
                            .build());

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat((BigDecimal) summary.get("openingBalance")).isEqualByComparingTo("50000");
            // 50000 + 100000 - 30000 = 120000（経費5000は小口の財布 — 引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("120000");
        }

        @Test
        @DisplayName("前日締めなし（初回）: 繰越0で従来通りの計算")
        void testDailySummaryWithoutCarryOver() {
            mockDayTotals(new BigDecimal("100000"), new BigDecimal("30000"), new BigDecimal("5000"));
            when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("30000"));
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat((BigDecimal) summary.get("openingBalance")).isEqualByComparingTo("0");
            // 0 + 100000 - 30000 = 70000（経費は引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("70000");
        }

        @Test
        @DisplayName("saveCashCount: 手填の初期資金＋補充−実付額で expected/difference を保存する（前日の実測は承継しない）")
        void testSaveCashCountWithCarryOver() {
            mockDayTotals(new BigDecimal("100000"), new BigDecimal("30000"), new BigDecimal("5000"));
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(openingMapper.selectById(today)).thenReturn(DailyCashOpening.builder()
                    .businessDate(today).amount(new BigDecimal("50000")).setBy("makoto").build());
            when(cashCountMapper.findLatestBefore(today)).thenReturn(
                    DailyCashCount.builder()
                            .countDate(today.minusDays(1))
                            .countedTotal(new BigDecimal("50000"))
                            .build());

            // 実査: 1万円札12枚 = 120000円
            DailyCashCount input = DailyCashCount.builder().yen10000(12).build();
            DailyCashCount saved = cashManagementService.saveCashCount(today, input);

            verify(cashCountMapper, times(1)).insert(any(DailyCashCount.class));
            assertThat(saved.getOpeningBalance()).isEqualByComparingTo("50000");
            assertThat(saved.getCountedTotal()).isEqualByComparingTo("120000");
            // expected = 50000（手填）+ 100000 - 30000 = 120000（経費は小口から出るので引かない）
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("120000");
            assertThat(saved.getDifference()).isEqualByComparingTo("0");
            assertThat(saved.getFormulaVersion()).isEqualTo(3);  // 未結算の日は第 3 版（V163）
        }

        @Test
        @DisplayName("saveCashCount(既存更新・新式の日): 新式で上書きする（再入力）")
        void testSaveCashCountUpdateExisting() {
            mockDayTotals(new BigDecimal("0"), new BigDecimal("20000"), new BigDecimal("0"));
            when(openingMapper.selectById(today)).thenReturn(DailyCashOpening.builder()
                    .businessDate(today).amount(new BigDecimal("30000")).setBy("makoto").build());
            DailyCashCount existing = DailyCashCount.builder()
                    .id(9L).countDate(today).countedTotal(BigDecimal.ZERO).formulaVersion(2).build();
            when(cashCountMapper.findByDate(today)).thenReturn(existing);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(
                    DailyCashCount.builder().countedTotal(new BigDecimal("30000")).build());

            DailyCashCount input = DailyCashCount.builder().yen10000(1).closedBy("大王").build();
            DailyCashCount saved = cashManagementService.saveCashCount(today, input);

            verify(cashCountMapper, times(1)).updateById(existing);
            assertThat(saved.getOpeningBalance()).isEqualByComparingTo("30000");
            assertThat(saved.getFormulaVersion()).isEqualTo(2);
            // expected = 30000（手填）+ 0 - 20000 = 10000, counted = 10000 → diff 0
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("10000");
            assertThat(saved.getDifference()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("saveCashCount(既存更新): 訂正の監査を残す（過去日の随时訂正でも痕跡が残る）")
        void testSaveCashCountUpdateExistingWritesAudit() {
            mockDayTotals(new BigDecimal("0"), new BigDecimal("20000"), new BigDecimal("0"));
            DailyCashCount existing = DailyCashCount.builder()
                    .id(9L).countDate(today).countedTotal(new BigDecimal("5000"))
                    .expectedTotal(new BigDecimal("10000")).difference(new BigDecimal("-5000"))
                    .closedBy("四本松誠").notes("差額あり").build();
            when(cashCountMapper.findByDate(today)).thenReturn(existing);
            when(openingMapper.selectById(today)).thenReturn(DailyCashOpening.builder()
                    .businessDate(today).amount(new BigDecimal("30000")).setBy("makoto").build());

            DailyCashCount input = DailyCashCount.builder().yen10000(1).closedBy("大王").notes("").build();
            cashManagementService.saveCashCount(today, input);

            verify(cashAuditLogMapper).insert(argThat((CashAuditLog a) ->
                    "CASH_COUNT".equals(a.getEntityType()) && "UPDATE".equals(a.getAction())
                            && Long.valueOf(9L).equals(a.getEntityId())
                            && today.equals(a.getEntryDate())
                            && a.getAmount().compareTo(new BigDecimal("10000")) == 0
                            && "大王".equals(a.getOperatorName())
                            && a.getDetail().contains("before:") && a.getDetail().contains("5000")
                            && a.getDetail().contains("formulaVersion=1")));
        }

        @Test
        @DisplayName("saveCashCount(初回作成): 訂正ではないので監査を残さない")
        void testSaveCashCountCreateDoesNotWriteAudit() {
            mockDayTotals(new BigDecimal("100000"), new BigDecimal("30000"), new BigDecimal("0"));
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);

            DailyCashCount input = DailyCashCount.builder().yen10000(7).closedBy("大王").build();
            cashManagementService.saveCashCount(today, input);

            verify(cashAuditLogMapper, never()).insert(any(CashAuditLog.class));
        }
    }

    // ====================================================================
    // V7 — 記帳分流: 出納帳は全支払方法を記録、理論残高はCASHのみ
    // ====================================================================

    @Nested
    @DisplayName("V7: 記帳分流 — 出納帳の支払方法スナップショットと現金口径")
    class PaymentMethodSplitTests {

        private final LocalDate today = LocalDate.of(2026, 6, 19);

        private Slip buildSlipWithMethod(Long id, String paymentMethod, Long customerId,
                                          BigDecimal amount) {
            return Slip.builder()
                    .id(id)
                    .slipNo(40100)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerId(customerId)
                    .customerName("法人顧客A")
                    .plateNo("5678")
                    .operatorName("操作員X")
                    .totalAmount(amount)
                    .status("PRINTED")
                    .slipType("PURCHASE")
                    .paymentMethod(paymentMethod)
                    .build();
        }

        @Test
        @DisplayName("CASH伝票の記帳: entry.paymentMethod=CASH、買掛金は作成しない")
        void testConfirmCashNoPayable() {
            Slip slip = buildSlipWithMethod(11L, "CASH", 1L, new BigDecimal("2500"));
            when(ledgerMapper.existsBySlipId(11L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(11L)).thenReturn(slip);

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(11L);

            assertThat(entry.getPaymentMethod()).isEqualTo("CASH");
            verify(purchasePayableMapper, never()).insert(any(PurchasePayable.class));
            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
        }

        @Test
        @DisplayName("paymentMethod=null の旧伝票: CASH として記帳（後方互換）")
        void testConfirmNullMethodDefaultsToCash() {
            Slip slip = buildSlipWithMethod(12L, null, 1L, new BigDecimal("2500"));
            when(ledgerMapper.existsBySlipId(12L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(12L)).thenReturn(slip);

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(12L);

            assertThat(entry.getPaymentMethod()).isEqualTo("CASH");
            verify(purchasePayableMapper, never()).insert(any(PurchasePayable.class));
        }

        @Test
        @DisplayName("MONTHLY伝票の記帳: entry=MONTHLY + 買掛金作成（締20/払10 → 6/19伝票は期日7/10）")
        void testConfirmMonthlyCreatesPayable() {
            Slip slip = buildSlipWithMethod(13L, "MONTHLY", 9L, new BigDecimal("500000"));
            when(ledgerMapper.existsBySlipId(13L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(13L)).thenReturn(slip);
            when(customerMapper.selectById(9L)).thenReturn(
                    Customer.builder().id(9L).name("法人顧客A")
                            .closingDay(20).paymentDay(10).build());
            when(purchasePayableMapper.findBySlipId(13L)).thenReturn(null);

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(13L);

            assertThat(entry.getPaymentMethod()).isEqualTo("MONTHLY");

            ArgumentCaptor<PurchasePayable> captor = ArgumentCaptor.forClass(PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).insert(captor.capture());
            PurchasePayable payable = captor.getValue();
            assertThat(payable.getSlipId()).isEqualTo(13L);
            assertThat(payable.getCustomerId()).isEqualTo(9L);
            assertThat(payable.getCustomerName()).isEqualTo("法人顧客A");
            assertThat(payable.getAmount()).isEqualByComparingTo("500000");
            assertThat(payable.getPaidAmount()).isEqualByComparingTo("0");
            assertThat(payable.getStatus()).isEqualTo("UNPAID");
            assertThat(payable.getDueDate()).isEqualTo(LocalDate.of(2026, 7, 10));
        }

        @Test
        @DisplayName("TRANSFER伝票（顧客の締日/支払日設定は参照しない）: 期日 = 伝票日 + 30日")
        void testConfirmTransferDuePlus30() {
            Slip slip = buildSlipWithMethod(14L, "TRANSFER", 9L, new BigDecimal("21000000"));
            when(ledgerMapper.existsBySlipId(14L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(14L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(14L)).thenReturn(null);

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(14L);

            assertThat(entry.getPaymentMethod()).isEqualTo("TRANSFER");

            ArgumentCaptor<PurchasePayable> captor = ArgumentCaptor.forClass(PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).insert(captor.capture());
            assertThat(captor.getValue().getDueDate()).isEqualTo(LocalDate.of(2026, 7, 19));
            // TRANSFER は顧客設定を参照しない
            verify(customerMapper, never()).selectById(anyLong());
        }

        @Test
        @DisplayName("再記帳（作廃→復元→再記帳）: CANCELLED買掛金は復活（insertしない）")
        void testConfirmRevivesCancelledPayable() {
            Slip slip = buildSlipWithMethod(15L, "TRANSFER", 9L, new BigDecimal("300000"));
            when(ledgerMapper.existsBySlipId(15L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(15L)).thenReturn(slip);
            PurchasePayable cancelled = PurchasePayable.builder()
                    .id(80L).slipId(15L).status("CANCELLED")
                    .amount(new BigDecimal("250000"))
                    .paidAmount(BigDecimal.ZERO)
                    .build();
            when(purchasePayableMapper.findBySlipId(15L)).thenReturn(cancelled);

            cashManagementService.confirmSlipToLedger(15L);

            verify(purchasePayableMapper, never()).insert(any(PurchasePayable.class));
            ArgumentCaptor<PurchasePayable> captor = ArgumentCaptor.forClass(PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).updateById(captor.capture());
            PurchasePayable revived = captor.getValue();
            assertThat(revived.getStatus()).isEqualTo("UNPAID");
            assertThat(revived.getAmount()).isEqualByComparingTo("300000");
            assertThat(revived.getDueDate()).isEqualTo(LocalDate.of(2026, 7, 19));
        }

        @Test
        @DisplayName("既にアクティブな買掛金が残っている場合は変更しない（冪等）")
        void testConfirmKeepsActivePayable() {
            Slip slip = buildSlipWithMethod(16L, "TRANSFER", 9L, new BigDecimal("300000"));
            when(ledgerMapper.existsBySlipId(16L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(16L)).thenReturn(slip);
            PurchasePayable active = PurchasePayable.builder()
                    .id(81L).slipId(16L).status("PARTIAL")
                    .amount(new BigDecimal("300000"))
                    .paidAmount(new BigDecimal("100000"))
                    .build();
            when(purchasePayableMapper.findBySlipId(16L)).thenReturn(active);

            cashManagementService.confirmSlipToLedger(16L);

            verify(purchasePayableMapper, never()).insert(any(PurchasePayable.class));
            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
        }

        @Test
        @DisplayName("6/19回帰シナリオ: 巨額TRANSFER伝票は理論残高に影響しない")
        void testDailySummaryOnlyCountsCashPayments() {
            // 現金伝票30万 + 振込伝票2,100万が同日に記帳された状況
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(new BigDecimal("1000000"));
            when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("21300000"));
            when(ledgerMapper.sumCashByDate(today)).thenReturn(new BigDecimal("300000"));
            when(expenseMapper.sumByDate(today)).thenReturn(new BigDecimal("50000"));
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(legacyClosed(today));
            when(cashCountMapper.findLatestBefore(today)).thenReturn(
                    DailyCashCount.builder().countedTotal(new BigDecimal("500000")).build());

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            // 理論残高 = 500000 + 1000000 - 300000(現金のみ) = 1200000（経費50000は引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("1200000");
            // 表示用: 全口径と現金口径の両方を返す
            assertThat((BigDecimal) summary.get("totalSlipPayments")).isEqualByComparingTo("21300000");
            assertThat((BigDecimal) summary.get("totalCashSlipPayments")).isEqualByComparingTo("300000");
        }

        @Test
        @DisplayName("期間サマリー: expectedRemaining も現金口径で計算")
        void testRangeSummaryUsesCashScope() {
            LocalDate from = LocalDate.of(2026, 6, 1);
            LocalDate to = LocalDate.of(2026, 6, 30);
            when(depositMapper.sumPurchaseFundByDateRange(from, to)).thenReturn(new BigDecimal("2000000"));
            when(ledgerMapper.sumByDateRange(from, to)).thenReturn(new BigDecimal("22500000"));
            when(ledgerMapper.sumCashByDateRange(from, to)).thenReturn(new BigDecimal("1500000"));
            when(expenseMapper.sumByDateRange(from, to)).thenReturn(new BigDecimal("100000"));
            when(ledgerMapper.findByDateRange(from, to)).thenReturn(java.util.List.of());

            Map<String, Object> summary = cashManagementService.getRangeSummary(from, to);

            // expected = 2000000 - 1500000(現金のみ) = 500000（経費100000は引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("500000");
            assertThat((BigDecimal) summary.get("totalSlipPayments")).isEqualByComparingTo("22500000");
            assertThat((BigDecimal) summary.get("totalCashSlipPayments")).isEqualByComparingTo("1500000");
        }
    }

    // ====================================================================
    // Fix2 — 現金（CASH）買掛金支払の日次締め算入
    // ====================================================================

    @Nested
    @DisplayName("Fix2: ACTIVE CASH 買掛金支払は理論残高から控除される")
    class CashPayablePaymentTests {

        private final LocalDate today = LocalDate.of(2026, 7, 30);

        private void mockDayTotals() {
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(new BigDecimal("500000"));
            when(ledgerMapper.sumCashByDate(today)).thenReturn(new BigDecimal("100000"));
            // 経費は表示値のみ（saveCashCount は照会しない → lenient）
            lenient().when(expenseMapper.sumByDate(today)).thenReturn(new BigDecimal("20000"));
        }

        @Test
        @DisplayName("買掛金の現金支払は式に入れない（大王 2026-10-08）: expectedRemaining は減らず、参考として totalCashPayablePayments に出る")
        void testDailySummarySubtractsCashPayablePayments() {
            mockDayTotals();
            when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("100000"));
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);
            // 当日、引き出しから現金 80000 円で買掛金を支払った
            when(purchasePaymentMapper.sumCashByDate(today)).thenReturn(new BigDecimal("80000"));

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            // 0（初期資金は手填のみ）+ 500000 - 100000 = 400000（買掛現金 80000 も経費 20000 も引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("400000");
            assertThat((BigDecimal) summary.get("totalCashPayablePayments")).isEqualByComparingTo("80000");
            assertThat(summary.get("formulaVersion")).isEqualTo(3);  // 未結算の日は第 3 版（V163）
        }

        @Test
        @DisplayName("TRANSFER支払・VOIDED支払のみの日: 現金口径SUMは0 → expectedRemaining に影響しない")
        void testTransferAndVoidedPayablePaymentsDoNotAffectCash() {
            // TRANSFER支払・取消済み支払は sumCashByDate の SQL（method='CASH' AND status='ACTIVE'）
            // で除外され 0 が返る（口径は MapperSqlScopeTest でガード）。
            mockDayTotals();
            when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("100000"));
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);
            when(purchasePaymentMapper.sumCashByDate(today)).thenReturn(BigDecimal.ZERO);

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            // 買掛金支払控除なし: 0 + 500000 - 100000 = 400000（経費は引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("400000");
            assertThat((BigDecimal) summary.get("totalCashPayablePayments")).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("saveCashCount: 結算の理論残高にも買掛金の現金支払は入れない（新式・組成項と式の版を保存する）")
        void testSaveCashCountSubtractsCashPayablePayments() {
            mockDayTotals();
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);
            when(purchasePaymentMapper.sumCashByDate(today)).thenReturn(new BigDecimal("80000"));

            DailyCashCount input = DailyCashCount.builder().yen10000(40).build();
            DailyCashCount saved = cashManagementService.saveCashCount(today, input);

            // expected = 0 + 500000 - 100000 = 400000（買掛現金 80000・経費は引かない）
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("400000");
            assertThat(saved.getDifference()).isEqualByComparingTo("0");
            assertThat(saved.getFormulaVersion()).isEqualTo(3);  // 未結算の日は第 3 版（V163）
            assertThat(saved.getOpeningAmount()).isEqualByComparingTo("0");
            assertThat(saved.getMidDeposits()).isEqualByComparingTo("500000");
            assertThat(saved.getPurchaseSpent()).isEqualByComparingTo("100000");
        }

        @Test
        @DisplayName("期間サマリー: 買掛金の現金支払は式に入れない（参考として totalCashPayablePayments は返す）")
        void testRangeSummarySubtractsCashPayablePayments() {
            LocalDate from = LocalDate.of(2026, 7, 1);
            LocalDate to = LocalDate.of(2026, 7, 31);
            when(depositMapper.sumPurchaseFundByDateRange(from, to)).thenReturn(new BigDecimal("2000000"));
            when(ledgerMapper.sumByDateRange(from, to)).thenReturn(new BigDecimal("900000"));
            when(ledgerMapper.sumCashByDateRange(from, to)).thenReturn(new BigDecimal("900000"));
            when(expenseMapper.sumByDateRange(from, to)).thenReturn(new BigDecimal("100000"));
            when(ledgerMapper.findByDateRange(from, to)).thenReturn(java.util.List.of());
            when(purchasePaymentMapper.sumCashByDateRange(from, to)).thenReturn(new BigDecimal("250000"));

            Map<String, Object> summary = cashManagementService.getRangeSummary(from, to);

            // 2000000 - 900000 = 1100000（買掛現金 250000 も経費 100000 も引かない）
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("1100000");
            assertThat((BigDecimal) summary.get("totalCashPayablePayments")).isEqualByComparingTo("250000");
        }
    }

    // ====================================================================
    // 第 3 版（V163・大王 2026-10-18 D 草稿 v1+v2）— 買取は伝票合計、印紙代は決算のときに取り出す
    // ====================================================================

    @Nested
    @DisplayName("第 3 版: あるはずの額 = 初期資金 + 補充 − 伝票合計（印紙代は STEP 1 で先に取り出す）")
    class FormulaV3StampOutTests {

        private final LocalDate today = LocalDate.of(2026, 10, 19);

        private void mockDay() {
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(new BigDecimal("500000"));
            when(ledgerMapper.sumCashByDate(today)).thenReturn(new BigDecimal("180000"));
            lenient().when(expenseMapper.sumByDate(today)).thenReturn(BigDecimal.ZERO);
            lenient().when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("180000"));
            lenient().when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashSpentService.stampSummary(today, today))
                    .thenReturn(new CashSpentService.StampSummary(new BigDecimal("400"), 2));
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);
        }

        @Test
        @DisplayName("未結算の日: 伝票合計で引き、印紙代の額と件数を返す（③＝伝票合計）")
        void summaryUsesGrossAndReportsStamp() {
            mockDay();
            when(cashCountMapper.findByDate(today)).thenReturn(null);

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            // 0 + 500000 − 180000（伝票合計）= 320000。第 2 版なら 500000 − (180000 − 400) = 320400
            assertThat((BigDecimal) summary.get("expectedRemaining")).isEqualByComparingTo("320000");
            assertThat((BigDecimal) summary.get("purchaseSpent")).isEqualByComparingTo("180000");
            assertThat(summary.get("formulaVersion")).isEqualTo(3);
            assertThat((BigDecimal) summary.get("stampDeductionTotal")).isEqualByComparingTo("400");
            assertThat(summary.get("stampCount")).isEqualTo(2);
            assertThat(summary).doesNotContainKey("stampOut");
        }

        @Test
        @DisplayName("STEP 1 を押した後: 押した額が今の印紙代と同じなら current=true、変わったら false（画面は押し直しを出す）")
        void summaryReportsStampOutCurrentFlag() {
            mockDay();
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(stampOutMapper.selectById(today)).thenReturn(DailyCashStampOut.builder()
                    .outDate(today).amount(new BigDecimal("200")).slipCount(1).takenBy("四本松誠")
                    .takenAt(LocalDateTime.of(2026, 10, 19, 17, 30)).build());

            @SuppressWarnings("unchecked")
            Map<String, Object> out = (Map<String, Object>) cashManagementService.getDailySummary(today).get("stampOut");

            assertThat(out.get("takenBy")).isEqualTo("四本松誠");
            assertThat(out.get("current")).isEqualTo(false);
        }

        @Test
        @DisplayName("決算: 第 3 版で保存し、STEP 1 の人と時刻は額が今の印紙代と一致するときだけ写す")
        void settleWritesV3AndCopiesStampOut() {
            mockDay();
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            LocalDateTime at = LocalDateTime.of(2026, 10, 19, 17, 30);
            when(stampOutMapper.selectById(today)).thenReturn(DailyCashStampOut.builder()
                    .outDate(today).amount(new BigDecimal("400")).slipCount(2).takenBy("四本松誠").takenAt(at).build());

            DailyCashCount saved = cashManagementService.saveCashCount(today,
                    DailyCashCount.builder().yen10000(32).build());

            assertThat(saved.getFormulaVersion()).isEqualTo(3);
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("320000");
            assertThat(saved.getDifference()).isEqualByComparingTo("0");
            assertThat(saved.getPurchaseSpent()).isEqualByComparingTo("180000");
            assertThat(saved.getStampTotal()).isEqualByComparingTo("400");
            assertThat(saved.getStampCount()).isEqualTo(2);
            assertThat(saved.getStampOutBy()).isEqualTo("四本松誠");
            assertThat(saved.getStampOutAt()).isEqualTo(at);
        }

        @Test
        @DisplayName("決算: STEP 1 の額が古い（後から印紙代が変わった）なら人と時刻を写さない")
        void settleSkipsStaleStampOut() {
            mockDay();
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(stampOutMapper.selectById(today)).thenReturn(DailyCashStampOut.builder()
                    .outDate(today).amount(new BigDecimal("200")).slipCount(1).takenBy("四本松誠")
                    .takenAt(LocalDateTime.of(2026, 10, 19, 17, 30)).build());

            DailyCashCount saved = cashManagementService.saveCashCount(today,
                    DailyCashCount.builder().yen10000(32).build());

            assertThat(saved.getStampTotal()).isEqualByComparingTo("400");
            assertThat(saved.getStampOutBy()).isNull();
            assertThat(saved.getStampOutAt()).isNull();
        }

        @Test
        @DisplayName("第 2 版で決算済みの日: 再入力しても第 2 版の式（伝票合計 − 印紙代）のまま")
        void settledV2DayKeepsV2() {
            mockDay();
            DailyCashCount existing = DailyCashCount.builder()
                    .id(9L).countDate(today).countedTotal(BigDecimal.ZERO).formulaVersion(2).build();
            when(cashCountMapper.findByDate(today)).thenReturn(existing);

            DailyCashCount saved = cashManagementService.saveCashCount(today,
                    DailyCashCount.builder().yen10000(32).notes("印紙代 ¥400 の差").build());

            assertThat(saved.getFormulaVersion()).isEqualTo(2);
            // 500000 − (180000 − 400) = 320400
            assertThat(saved.getExpectedTotal()).isEqualByComparingTo("320400");
            assertThat(saved.getStampOutBy()).isNull();
        }

        @Test
        @DisplayName("STEP 1 を押す: 今の印紙代（額・件数）と押した人を残す。取り消しは行を消す")
        void markAndClearStampOut() {
            when(cashSpentService.stampSummary(today, today))
                    .thenReturn(new CashSpentService.StampSummary(new BigDecimal("400"), 2));
            when(stampOutMapper.selectById(today)).thenReturn(null);

            Map<String, Object> view = cashManagementService.markStampOut(today, "四本松誠");

            verify(stampOutMapper).insert(argThat((DailyCashStampOut r) -> today.equals(r.getOutDate())
                    && r.getAmount().compareTo(new BigDecimal("400")) == 0 && r.getSlipCount() == 2
                    && "四本松誠".equals(r.getTakenBy()) && r.getTakenAt() != null));
            assertThat(view.get("current")).isEqualTo(true);

            cashManagementService.clearStampOut(today, "四本松誠");
            verify(stampOutMapper).deleteById(today);
        }
    }

    // ====================================================================
    // Fix6/Fix8 — 買掛金計上のガード（SALE伝票・顧客未登録）
    // ====================================================================

    @Nested
    @DisplayName("Fix6/Fix8: SALE伝票・顧客未登録伝票は買掛金を計上しない")
    class PayableGuardTests {

        @Test
        @DisplayName("Fix6: SALE伝票はMONTHLY/TRANSFERでも買掛金を作成しない")
        void testSaleSlipNeverCreatesPayable() {
            // 記帳入口はSALEを拒否するが、upsertPayableForSlip 自体も防御的にガードする
            Slip saleSlip = Slip.builder()
                    .id(31L).slipNo(40900)
                    .transactionDate(LocalDateTime.of(2026, 7, 30, 10, 0))
                    .customerId(9L).customerName("富山繫")
                    .totalAmount(new BigDecimal("800000"))
                    .status("PRINTED").slipType("SALE")
                    .paymentMethod("TRANSFER")
                    .build();

            cashManagementService.upsertPayableForSlip(saleSlip, "TRANSFER", LocalDateTime.now());

            verify(purchasePayableMapper, never()).insert(any(PurchasePayable.class));
            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
            verify(purchasePayableMapper, never()).findBySlipId(anyLong());
        }

        @Test
        @DisplayName("Fix8: 顧客未登録（customerId=null）の伝票は買掛金を計上しない（記帳自体は成功）")
        void testNoPayableWithoutCustomerId() {
            Slip slip = Slip.builder()
                    .id(32L).slipNo(40901)
                    .transactionDate(LocalDateTime.of(2026, 7, 30, 10, 0))
                    .customerId(null).customerName("通りすがり業者")
                    .plateNo("9999").operatorName("操作員X")
                    .totalAmount(new BigDecimal("300000"))
                    .status("PRINTED").slipType("PURCHASE")
                    .paymentMethod("TRANSFER")
                    .build();
            when(ledgerMapper.existsBySlipId(32L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(32L)).thenReturn(slip);

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(32L);

            // 記帳（出納帳スナップショット）は成立するが、支払先に紐づかない死に債務は作らない
            assertThat(entry.getPaymentMethod()).isEqualTo("TRANSFER");
            verify(purchasePayableMapper, never()).insert(any(PurchasePayable.class));
            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
        }
    }

    // ====================================================================
    // V7 — 記帳取消時の買掛金ロールバック
    // ====================================================================

    @Nested
    @DisplayName("V7: 記帳取消 — 買掛金の取消/保留")
    class CancelLedgerPayableTests {

        private Slip confirmedSlip(Long id) {
            return Slip.builder()
                    .id(id).slipNo(40200)
                    .transactionDate(LocalDateTime.of(2026, 6, 19, 10, 0))
                    .customerName("法人顧客B")
                    .totalAmount(new BigDecimal("400000"))
                    .status("LEDGER_CONFIRMED")
                    .slipType("PURCHASE")
                    .paymentMethod("MONTHLY")
                    .build();
        }

        @Test
        @DisplayName("未払い(paid=0)の買掛金 → CANCELLED にする")
        void testCancelLedgerCancelsUnpaidPayable() {
            Slip slip = confirmedSlip(21L);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(51L).slipId(21L).build();
            when(ledgerMapper.findBySlipId(21L)).thenReturn(entry);
            when(slipMapper.selectById(21L)).thenReturn(slip);
            PurchasePayable payable = PurchasePayable.builder()
                    .id(90L).slipId(21L).status("UNPAID")
                    .amount(new BigDecimal("400000")).paidAmount(BigDecimal.ZERO)
                    .build();
            when(purchasePayableMapper.findBySlipId(21L)).thenReturn(payable);

            cashManagementService.cancelLedgerBySlipId(21L);

            ArgumentCaptor<PurchasePayable> captor = ArgumentCaptor.forClass(PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("CANCELLED");
            // 既存の反冲は従来通り実行される
            verify(inventoryService, times(1)).reverseInboundByLedgerEntry(51L);
            verify(ledgerMapper, times(1)).deleteById(51L);
        }

        @Test
        @DisplayName("一部支払済み(paid>0)の買掛金 → 取消せず保留（警告ログ）、現金/在庫反冲は実行")
        void testCancelLedgerKeepsPaidPayable() {
            Slip slip = confirmedSlip(22L);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(52L).slipId(22L).build();
            when(ledgerMapper.findBySlipId(22L)).thenReturn(entry);
            when(slipMapper.selectById(22L)).thenReturn(slip);
            PurchasePayable payable = PurchasePayable.builder()
                    .id(91L).slipId(22L).status("PARTIAL")
                    .amount(new BigDecimal("400000")).paidAmount(new BigDecimal("150000"))
                    .build();
            when(purchasePayableMapper.findBySlipId(22L)).thenReturn(payable);

            cashManagementService.cancelLedgerBySlipId(22L);

            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
            verify(inventoryService, times(1)).reverseInboundByLedgerEntry(52L);
            verify(ledgerMapper, times(1)).deleteById(52L);
        }

        @Test
        @DisplayName("買掛金が存在しない（CASH伝票等） → 従来通りの取消のみ")
        void testCancelLedgerNoPayable() {
            Slip slip = confirmedSlip(23L);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(53L).slipId(23L).build();
            when(ledgerMapper.findBySlipId(23L)).thenReturn(entry);
            when(slipMapper.selectById(23L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(23L)).thenReturn(null);

            cashManagementService.cancelLedgerBySlipId(23L);

            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
            verify(ledgerMapper, times(1)).deleteById(53L);
        }

        @Test
        @DisplayName("cancelLedgerEntry(id) 経路でも買掛金を取消す")
        void testCancelLedgerEntryByIdAlsoCancelsPayable() {
            Slip slip = confirmedSlip(24L);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(54L).slipId(24L).build();
            when(ledgerMapper.selectById(54L)).thenReturn(entry);
            when(slipMapper.selectById(24L)).thenReturn(slip);
            PurchasePayable payable = PurchasePayable.builder()
                    .id(92L).slipId(24L).status("UNPAID")
                    .amount(new BigDecimal("400000")).paidAmount(BigDecimal.ZERO)
                    .build();
            when(purchasePayableMapper.findBySlipId(24L)).thenReturn(payable);

            cashManagementService.cancelLedgerEntry(54L, "管理者");

            ArgumentCaptor<PurchasePayable> captor = ArgumentCaptor.forClass(PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("CANCELLED");
        }

@Test
        @DisplayName("P1: 一部支払済みの買掛金がある伝票の作廃は 409 で拒否し、何も書き込まない")
        void testAssertSlipVoidableRejectsPartiallyPaidPayable() {
            Slip slip = confirmedSlip(31L);
            PurchasePayable payable = PurchasePayable.builder()
                    .id(95L).slipId(31L).status("PARTIAL").customerName("法人顧客B")
                    .amount(new BigDecimal("1000000")).paidAmount(new BigDecimal("300000"))
                    .build();
            when(purchasePayableMapper.findBySlipId(31L)).thenReturn(payable);

            assertThatThrownBy(() -> cashManagementService.assertSlipVoidableForPayable(slip))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("300000")
                    .hasMessageContaining("支払を取り消して");

            // ガードは判定だけ。ここで状態を変えると「拒否したのに副作用が残る」最悪の形になる
            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

@Test
        @DisplayName("P1: 未払(paid=0)・取消済み買掛金・買掛金なし は作廃を止めない")
        void testAssertSlipVoidableAllowsCleanSlips() {
            Slip unpaidSlip = confirmedSlip(32L);
            when(purchasePayableMapper.findBySlipId(32L)).thenReturn(PurchasePayable.builder()
                    .id(96L).slipId(32L).status("UNPAID")
                    .amount(new BigDecimal("1000000")).paidAmount(BigDecimal.ZERO)
                    .build());
            Slip cancelledPayableSlip = confirmedSlip(33L);
            when(purchasePayableMapper.findBySlipId(33L)).thenReturn(PurchasePayable.builder()
                    .id(97L).slipId(33L).status("CANCELLED")
                    .amount(new BigDecimal("1000000")).paidAmount(new BigDecimal("300000"))
                    .build());
            Slip cashSlip = confirmedSlip(34L);
            when(purchasePayableMapper.findBySlipId(34L)).thenReturn(null);

            // いずれも例外を投げないこと（投げればテストが落ちる）
            cashManagementService.assertSlipVoidableForPayable(unpaidSlip);
            cashManagementService.assertSlipVoidableForPayable(cancelledPayableSlip);
            cashManagementService.assertSlipVoidableForPayable(cashSlip);

            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
        }

@Test
        @DisplayName("P1: 記帳取消で保留した買掛金は警告文を返す（log.warn だけで終わらせない）")
        void testCancelLedgerReturnsWarningWhenPayablePartiallyPaid() {
            Slip slip = confirmedSlip(35L);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(55L).slipId(35L).build();
            when(ledgerMapper.findBySlipId(35L)).thenReturn(entry);
            when(slipMapper.selectById(35L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(35L)).thenReturn(PurchasePayable.builder()
                    .id(98L).slipId(35L).status("PARTIAL")
                    .amount(new BigDecimal("1000000")).paidAmount(new BigDecimal("300000"))
                    .build());

            String warning = cashManagementService.cancelLedgerBySlipId(35L);

            assertThat(warning).contains("300000").contains("支払を取り消して");
            // 買掛金は保留（記帳取消なら伝票は PRINTED として生き続けるので消さない）
            verify(purchasePayableMapper, never()).updateById(any(PurchasePayable.class));
            verify(inventoryService, times(1)).reverseInboundByLedgerEntry(55L);
            verify(ledgerMapper, times(1)).deleteById(55L);
        }

@Test
        @DisplayName("P1: 正常に取消できたときは警告を返さない（狼少年にしない）")
        void testCancelLedgerReturnsNoWarningWhenPayableCancelled() {
            Slip slip = confirmedSlip(36L);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(56L).slipId(36L).build();
            when(ledgerMapper.findBySlipId(36L)).thenReturn(entry);
            when(slipMapper.selectById(36L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(36L)).thenReturn(PurchasePayable.builder()
                    .id(99L).slipId(36L).status("UNPAID")
                    .amount(new BigDecimal("1000000")).paidAmount(BigDecimal.ZERO)
                    .build());

            String warning = cashManagementService.cancelLedgerBySlipId(36L);

            assertThat(warning).isNull();
            ArgumentCaptor<PurchasePayable> captor = ArgumentCaptor.forClass(PurchasePayable.class);
            verify(purchasePayableMapper, times(1)).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("CANCELLED");
        }

        /**
         * <b>この 1 本がこのファイルで一番大事。</b>
         *
         * <p>MyBatis Plus の既定（{@code FieldStrategy.NOT_NULL}）は null を SET 句から落とす。
         * {@code slip.setLedgerConfirmedAt(null); updateById(slip);} は<b>黙って何もしない</b>。
         * 本番実測 2026-08-18: この書き方のせいで status が LEDGER_CONFIRMED でないのに
         * ledger_confirmed_at が残っている伝票がミラーに 42 件あった
         * （{@code slips.id=58185 / slip_no=90021} が実例。status=PRINTED なのに
         * ledger_confirmed_at は記帳した時刻のまま）。</p>
         */
        @Test
        @DisplayName("NULL を SET 句に明示する（updateById 経由だと黙って消えない）")
        void cancelWritesLedgerConfirmedAtNullExplicitly() {
            Slip slip = confirmedSlip(37L);
            slip.setLedgerConfirmedAt(LocalDateTime.of(2026, 8, 11, 17, 39, 11));
            slip.setVersion(3);
            CashLedgerEntry entry = CashLedgerEntry.builder().id(60L).slipId(37L).build();
            when(ledgerMapper.findBySlipId(37L)).thenReturn(entry);
            when(slipMapper.selectById(37L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(37L)).thenReturn(null);

            cashManagementService.cancelLedgerBySlipId(37L);

            // updateById は使わない（使うと ledger_confirmed_at の NULL が落ちる）
            verify(slipMapper, never()).updateById(any(Slip.class));

            @SuppressWarnings("unchecked")
            ArgumentCaptor<LambdaUpdateWrapper<Slip>> cap =
                    ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
            verify(slipMapper).update(isNull(), cap.capture());
            String sqlSet = cap.getValue().getSqlSet();
            assertThat(sqlSet)
                    .as("SET 句に ledger_confirmed_at が無い — 記帳取消が黙って効かない")
                    .contains("ledger_confirmed_at");
            assertThat(sqlSet)
                    .as("status も同じ SET 句で PRINTED へ戻すこと")
                    .contains("status");

            // in-memory の slip にも反映される（監査ログの newData スナップショット用）
            assertThat(slip.getStatus()).isEqualTo("PRINTED");
            assertThat(slip.getLedgerConfirmedAt()).isNull();
        }

        @Test
        @DisplayName("cancelLedgerEntry(id) 経路でも ledger_confirmed_at を明示 NULL する")
        void cancelLedgerEntryWritesLedgerConfirmedAtNullExplicitly() {
            Slip slip = confirmedSlip(38L);
            slip.setLedgerConfirmedAt(LocalDateTime.of(2026, 8, 11, 18, 0, 0));
            CashLedgerEntry entry = CashLedgerEntry.builder().id(61L).slipId(38L).build();
            when(ledgerMapper.selectById(61L)).thenReturn(entry);
            when(slipMapper.selectById(38L)).thenReturn(slip);
            when(purchasePayableMapper.findBySlipId(38L)).thenReturn(null);

            cashManagementService.cancelLedgerEntry(61L, "管理者");

            verify(slipMapper, never()).updateById(any(Slip.class));
            @SuppressWarnings("unchecked")
            ArgumentCaptor<LambdaUpdateWrapper<Slip>> cap =
                    ArgumentCaptor.forClass(LambdaUpdateWrapper.class);
            verify(slipMapper).update(isNull(), cap.capture());
            assertThat(cap.getValue().getSqlSet()).contains("ledger_confirmed_at");
        }

    }

    // ====================================================================
    //  V22: 入金・費用の削除監査
    // ====================================================================

    @Nested
    @DisplayName("V22: 入金・費用の削除は監査を書いてから消す")
    class AuditedDeleteTests {

        @Test
        @DisplayName("入金削除: スナップショット（日付・金額・種別）を監査に残してから消す")
        void testDeleteDepositWritesAudit() {
            CashDeposit row = CashDeposit.builder()
                    .id(11L).depositDate(LocalDate.of(2026, 8, 2))
                    .amount(new BigDecimal("300000")).depositType("OPENING")
                    .operatorName("rika").notes("朝の準備金").build();
            when(depositMapper.findLiveById(11L)).thenReturn(row);
            when(depositMapper.update(isNull(), any())).thenReturn(1);

            cashManagementService.deleteDeposit(11L, "makoto");

            ArgumentCaptor<CashAuditLog> captor = ArgumentCaptor.forClass(CashAuditLog.class);
            verify(cashAuditLogMapper).insert(captor.capture());
            CashAuditLog audit = captor.getValue();
            assertThat(audit.getEntityType()).isEqualTo("DEPOSIT");
            assertThat(audit.getEntityId()).isEqualTo(11L);
            assertThat(audit.getAction()).isEqualTo("DELETE");
            assertThat(audit.getEntryDate()).isEqualTo(LocalDate.of(2026, 8, 2));
            assertThat(audit.getAmount()).isEqualByComparingTo("300000");
            assertThat(audit.getDetail()).contains("OPENING").contains("rika");
            assertThat(audit.getOperatorName())
                    .as("消した金額だけでなく『誰が消したか』が残ること")
                    .isEqualTo("makoto");
            // V164: 行は消さず隠すだけ（deleted_at・deleted_by を書く）。生きている行だけに当てる
            verify(depositMapper, never()).deleteById(anyLong());
            @SuppressWarnings("unchecked")
            ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>> uw =
                    ArgumentCaptor.forClass(com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
            verify(depositMapper).update(isNull(), uw.capture());
            assertThat(uw.getValue().getSqlSet()).contains("deleted_at").contains("deleted_by").contains("delete_reason");
            assertThat(uw.getValue().getSqlSegment()).contains("deleted_at IS NULL");
            assertThat(uw.getValue().getParamNameValuePairs().values()).contains("makoto");
        }

        @Test
        @DisplayName("費用削除: 同じ極性（監査→削除）")
        void testDeleteExpenseWritesAudit() {
            CashExpense row = CashExpense.builder()
                    .id(21L).expenseDate(LocalDate.of(2026, 8, 2))
                    .amount(new BigDecimal("8000")).categoryName("燃料費")
                    .description("ガソリン").operatorName("ryui").build();
            when(expenseMapper.selectById(21L)).thenReturn(row);
            when(expenseMapper.deleteById(21L)).thenReturn(1);

            cashManagementService.deleteExpense(21L, "makoto");

            ArgumentCaptor<CashAuditLog> captor = ArgumentCaptor.forClass(CashAuditLog.class);
            verify(cashAuditLogMapper).insert(captor.capture());
            assertThat(captor.getValue().getEntityType()).isEqualTo("EXPENSE");
            assertThat(captor.getValue().getAmount()).isEqualByComparingTo("8000");
            verify(expenseMapper).deleteById(21L);
        }

        @Test
        @DisplayName("並行削除に負けた側（隠す UPDATE=0行）は監査を書かない — 同じ削除が2回記録されると対帳で被削除額が倍に見える")
        void testLosingConcurrentDeleteDoesNotWriteAudit() {
            CashDeposit row = CashDeposit.builder()
                    .id(11L).depositDate(LocalDate.of(2026, 8, 2))
                    .amount(new BigDecimal("50000")).depositType("ADDITIONAL").build();
            when(depositMapper.findLiveById(11L)).thenReturn(row);
            // select 時点では行が見えたが、コミット競争に負けて隠す UPDATE は0行（deleted_at IS NULL に当たらない）
            when(depositMapper.update(isNull(), any())).thenReturn(0);

            cashManagementService.deleteDeposit(11L, "makoto");

            verify(cashAuditLogMapper, never()).insert(any(CashAuditLog.class));
        }

        @Test
        @DisplayName("行が既に無ければ何も書かず何も消さない（二重クリック冪等）")
        void testDeleteMissingRowIsNoop() {
            when(depositMapper.findLiveById(99L)).thenReturn(null);

            cashManagementService.deleteDeposit(99L, "makoto");

            verify(cashAuditLogMapper, never()).insert(any(CashAuditLog.class));
            verify(depositMapper, never()).deleteById(anyLong());
            verify(depositMapper, never()).update(any(), any());
        }
    }

    // ====================================================================
    //  L14: 前日未締め警告
    // ====================================================================

    @Nested
    @DisplayName("L14: 前日未締めなら getDailySummary が警告を返す")
    class PrevCloseWarningTests {

        private final LocalDate today = LocalDate.of(2026, 8, 3);

        private void stubToday() {
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.sumByDate(today)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.sumCashByDate(today)).thenReturn(BigDecimal.ZERO);
            when(expenseMapper.sumByDate(today)).thenReturn(BigDecimal.ZERO);
            when(purchasePaymentMapper.sumCashByDate(today)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            lenient().when(cashCountMapper.findByDate(today)).thenReturn(null);
        }

        private DailyCashCount closedOn(LocalDate date) {
            return DailyCashCount.builder()
                    .countDate(date).countedTotal(new BigDecimal("500000")).build();
        }

        @Test
        @DisplayName("空白日に現金の動きがある → 警告文 + 繰越元の日付を返す")
        void testWarnsWhenGapDayHadCashActivity() {
            stubToday();
            when(cashCountMapper.findByDate(today)).thenReturn(legacyClosed(today));
            // 前回の締めは 8/1 — 8/2 が未締め
            when(cashCountMapper.findLatestBefore(today)).thenReturn(closedOn(LocalDate.of(2026, 8, 1)));
            LocalDate gap = LocalDate.of(2026, 8, 2);
            // 判定は || の短絡評価 — 入金 0 → 出納帳(現金) 380万 で確定し、以降は照会されない
            when(depositMapper.sumPurchaseFundByDateRange(gap, gap)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.sumCashByDateRange(gap, gap)).thenReturn(new BigDecimal("3800000"));

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat(summary.get("openingBalanceDate"))
                    .as("繰越元がいつの実盤かを画面が表示できること")
                    .isEqualTo("2026-08-01");
            assertThat((String) summary.get("prevCloseWarning"))
                    .as("8/2 の現金 380万円が算式に居ないことを人に知らせる")
                    .contains("8月1日").contains("8月2日");
        }

        @Test
        @DisplayName("空白日が休業（現金の動きゼロ）→ 警告なし（誤報は警告を無視する習慣を作る）")
        void testNoWarningWhenGapWasIdle() {
            stubToday();
            when(cashCountMapper.findByDate(today)).thenReturn(legacyClosed(today));
            when(cashCountMapper.findLatestBefore(today)).thenReturn(closedOn(LocalDate.of(2026, 8, 1)));
            LocalDate gap = LocalDate.of(2026, 8, 2);
            when(ledgerMapper.sumCashByDateRange(gap, gap)).thenReturn(BigDecimal.ZERO);
            when(depositMapper.sumPurchaseFundByDateRange(gap, gap)).thenReturn(BigDecimal.ZERO);
            // 経費は小口現金の鎖 — 手元の空白期判定では見ない（経費だけの日は休業扱いのまま）
            when(purchasePaymentMapper.sumCashByDateRange(gap, gap)).thenReturn(BigDecimal.ZERO);

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat(summary.get("prevCloseWarning")).isNull();
        }

        @Test
        @DisplayName("前日まで締めてある → 警告なし")
        void testNoWarningWhenClosedYesterday() {
            stubToday();
            when(cashCountMapper.findLatestBefore(today)).thenReturn(closedOn(today.minusDays(1)));

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat(summary.get("prevCloseWarning")).isNull();
            assertThat(summary.get("openingBalanceDate")).isEqualTo("2026-08-02");
        }

        @Test
        @DisplayName("締めの実績がまだ無い（初回）→ 警告なし・繰越元 null")
        void testNoWarningOnFirstEverDay() {
            stubToday();
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat(summary.get("prevCloseWarning")).isNull();
            assertThat(summary.get("openingBalanceDate")).isNull();
        }
    }

    // ====================================================================
    //  UPD: 記帳/取消中の楽観ロック競合
    // ====================================================================

    @Nested
    @DisplayName("UPD: 記帳・記帳取消中の updateById=0 は SlipConflictException で弾く")
    class SlipUpdateConflictTests {

        @Test
        @DisplayName("記帳: 伝票更新が0行なら投げる（出納帳行・在庫入庫だけ残る分裂を防ぐ）")
        void confirmThrowsSlipConflictOnZeroRows() {
            Slip slip = buildSlip(7L, "PRINTED", "PURCHASE");
            when(ledgerMapper.existsBySlipId(7L)).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(7L)).thenReturn(slip);
            when(ledgerMapper.insert(any(CashLedgerEntry.class))).thenReturn(1);
            when(slipMapper.updateById(any(Slip.class))).thenReturn(0);

            assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(7L))
                    .as("素の IllegalStateException だと batchVoid の型選別に漏れ、"
                            + "rollback-only の事務が UnexpectedRollbackException(500) で死ぬ")
                    .isInstanceOf(com.scrapmetalrecycling.exception.SlipConflictException.class)
                    .hasMessageContaining("他の端末で更新されています");
        }

        @Test
        @DisplayName("記帳取消(by slipId): 伝票更新が0行なら投げる（2026-08-22: ledger_confirmed_at のNULLをupdateByIdで書かないよう変更後もガードは維持）")
        void cancelBySlipIdThrowsSlipConflictOnZeroRows() {
            Slip slip = buildSlip(7L, "LEDGER_CONFIRMED", "PURCHASE");
            CashLedgerEntry entry = CashLedgerEntry.builder().id(50L).slipId(7L).slipNo(40001).build();
            when(ledgerMapper.findBySlipId(7L)).thenReturn(entry);
            when(slipMapper.selectById(7L)).thenReturn(slip);
            // 伝票更新はもう updateById ではなく明示 SET の update(null, wrapper) 経由
            when(slipMapper.update(isNull(), any())).thenReturn(0);

            assertThatThrownBy(() -> cashManagementService.cancelLedgerBySlipId(7L))
                    .isInstanceOf(com.scrapmetalrecycling.exception.SlipConflictException.class);

            verify(ledgerMapper, never()).deleteById(anyLong());
        }
    }

    // ====================================================================
    //  V23: 入金の金種内訳（帯封のまま入れる運用）
    // ====================================================================

    @Nested
    @DisplayName("V23: 入金の金種内訳 — 束を入れるたびに1件、後から追える")
    class DepositDenominationTests {

        @Test
        @DisplayName("内訳から合計を計算する（紙幣100枚1束・硬貨50枚1本を束数で入れても合う）")
        void computesAmountFromDenominations() {
            // 1万円札 1束(100枚) + 千円札 1束(100枚) + 500円玉 1本(50枚)
            //   = 1,000,000 + 100,000 + 25,000 = 1,125,000
            CashDeposit denom = CashDeposit.builder()
                    .yen10000(100).yen1000(100).yen500(50).build();
            when(depositMapper.insert(any(CashDeposit.class))).thenReturn(1);

            CashDeposit saved = cashManagementService.addDeposit(
                    LocalDate.of(2026, 8, 2), new BigDecimal("999"), "ADDITIONAL", "rika", "束で投入", denom);

            assertThat(saved.getAmount())
                    .as("人が数えたのは束であって合計額ではない。内訳を正とする")
                    .isEqualByComparingTo("1125000");
            assertThat(saved.getYen10000()).isEqualTo(100);
            assertThat(saved.getYen500()).isEqualTo(50);
        }

        @Test
        @DisplayName("内訳なし（金額直接入力）は従来どおり")
        void withoutDenominationsKeepsGivenAmount() {
            when(depositMapper.insert(any(CashDeposit.class))).thenReturn(1);

            CashDeposit saved = cashManagementService.addDeposit(
                    LocalDate.of(2026, 8, 2), new BigDecimal("300000"), "EXPENSE_FUND", "makoto", "", null);

            assertThat(saved.getAmount()).isEqualByComparingTo("300000");
            assertThat(saved.getYen10000()).isNull();
        }

        @Test
        @DisplayName("入金種別は3種のみ（未知の種別は経費一覧の口径を壊すので弾く）")
        void rejectsUnknownDepositType() {
            assertThatThrownBy(() -> cashManagementService.addDeposit(
                    LocalDate.of(2026, 8, 2), new BigDecimal("1000"), "SOMETHING", "x", "", null))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("EXPENSE_FUND");
        }

        @Test
        @DisplayName("内訳が全部0なら金額も0 — 0円の入金は弾く")
        void rejectsZeroTotal() {
            CashDeposit denom = CashDeposit.builder().yen10000(0).yen1000(0).build();
            assertThatThrownBy(() -> cashManagementService.addDeposit(
                    LocalDate.of(2026, 8, 2), new BigDecimal("5000"), "ADDITIONAL", "x", "", denom))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("0より大きい");
        }
    }

    // ====================================================================
    //  財布の分離（大王の運用定義 2026-08-07）
    //  手元（仕入用）: 繰越 + 補充 − 伝票支払(現金) − 買掛金現金
    //  小口（経費用）: EXPENSE_FUND入金 − 経費 — 互いに一切影響しない
    // ====================================================================

    @Nested
    @DisplayName("財布の分離: 経費と経費用入金は手元の理論残高を動かさない")
    class WalletSeparationTests {

        private final LocalDate today = LocalDate.of(2026, 8, 8);

        @Test
        @DisplayName("経費がいくらあっても expectedRemaining は動かない（表示値には出る）")
        void expensesNeverMoveExpectedRemaining() {
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(new BigDecimal("1000000"));
            when(ledgerMapper.sumByDate(today)).thenReturn(new BigDecimal("300000"));
            when(ledgerMapper.sumCashByDate(today)).thenReturn(new BigDecimal("300000"));
            // 経費 999,999 円 — 旧式ならこのぶん残高が減り、夕の点鈔で必ず「足りない」偽差額になる
            when(expenseMapper.sumByDate(today)).thenReturn(new BigDecimal("999999"));
            when(purchasePaymentMapper.sumCashByDate(today)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);

            Map<String, Object> summary = cashManagementService.getDailySummary(today);

            assertThat((BigDecimal) summary.get("expectedRemaining"))
                    .as("経費は小口現金（専用の財布）から出る。手元の現金は動かない")
                    .isEqualByComparingTo("700000");
            assertThat((BigDecimal) summary.get("totalExpenses"))
                    .as("表示値としては返す（小口ページが使う）")
                    .isEqualByComparingTo("999999");
        }

        @Test
        @DisplayName("入金の合計は sumPurchaseFundByDate（EXPENSE_FUND を含む sumByDate ではない）")
        void depositsUseThePurchaseFundScope() {
            when(depositMapper.sumPurchaseFundByDate(today)).thenReturn(new BigDecimal("500000"));
            when(ledgerMapper.sumByDate(today)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.sumCashByDate(today)).thenReturn(BigDecimal.ZERO);
            when(expenseMapper.sumByDate(today)).thenReturn(BigDecimal.ZERO);
            when(purchasePaymentMapper.sumCashByDate(today)).thenReturn(BigDecimal.ZERO);
            when(ledgerMapper.findByDate(today)).thenReturn(java.util.List.of());
            when(cashCountMapper.findByDate(today)).thenReturn(null);
            when(cashCountMapper.findLatestBefore(today)).thenReturn(null);

            cashManagementService.getDailySummary(today);

            // 全種別合算の sumByDate を式に使うと、小口へ入れた EXPENSE_FUND のぶん
            // 手元が多く見え、夕に必ず「足りない」が出る
            verify(depositMapper, times(1)).sumPurchaseFundByDate(today);
            verify(depositMapper, never()).sumByDate(today);
        }
    }

    // ====================================================================
    //  小口現金の月次帳簿
    // ====================================================================

    @Nested
    @DisplayName("小口現金: 紙の小口帳と同じ残高連算で返す")
    class PettyCashMonthTests {

        private CashDeposit refill(LocalDate date, int hour, String amount, String notes) {
            return CashDeposit.builder()
                    .id(100L).depositDate(date).depositTime(date.atTime(hour, 0))
                    .depositType("EXPENSE_FUND").amount(new BigDecimal(amount)).notes(notes)
                    .build();
        }

        private CashExpense spend(long id, LocalDate date, int hour, String amount,
                                  Long accountId, String desc) {
            return CashExpense.builder()
                    .id(id).expenseDate(date).expenseTime(date.atTime(hour, 0))
                    .amount(new BigDecimal(amount)).accountId(accountId).description(desc)
                    .build();
        }

        @Test
        @DisplayName("期首繰越 → 支出 → 補充 → 支出 の順で残高が連算される")
        void runningBalanceLikeAPaperLedger() {
            LocalDate first = LocalDate.of(2026, 8, 1);
            LocalDate last = LocalDate.of(2026, 8, 31);
            // 期首 = 月初前の EXPENSE_FUND 40,000 − 経費 10,000 = 30,000
            when(depositMapper.sumExpenseLedgerBeforeDate(first)).thenReturn(new BigDecimal("40000"));
            when(expenseMapper.sumBeforeDate(first)).thenReturn(new BigDecimal("10000"));
            when(depositMapper.findExpenseFundByDateRange(first, last)).thenReturn(java.util.List.of(
                    refill(LocalDate.of(2026, 8, 3), 9, "30000", null)));
            when(expenseMapper.findByDateRange(first, last)).thenReturn(java.util.List.of(
                    spend(1L, LocalDate.of(2026, 8, 1), 10, "1280", 5L, "ボールペン"),
                    spend(2L, LocalDate.of(2026, 8, 4), 11, "2980", 5L, "作業手袋")));
            when(expenseAccountMapper.selectList(null)).thenReturn(java.util.List.of(
                    ExpenseAccount.builder().id(5L).name("消耗品費").build()));

            Map<String, Object> out = cashManagementService.getPettyCashMonth(2026, 8);

            assertThat((BigDecimal) out.get("openingBalance")).isEqualByComparingTo("30000");
            assertThat((BigDecimal) out.get("totalRefill")).isEqualByComparingTo("30000");
            assertThat((BigDecimal) out.get("totalExpense")).isEqualByComparingTo("4260");
            assertThat((BigDecimal) out.get("closingBalance")).isEqualByComparingTo("55740");

            @SuppressWarnings("unchecked")
            java.util.List<Map<String, Object>> entries =
                    (java.util.List<Map<String, Object>>) out.get("entries");
            // 8/1 支出 → 8/3 補充 → 8/4 支出 の時系列
            assertThat(entries).hasSize(3);
            assertThat((BigDecimal) entries.get(0).get("balance")).isEqualByComparingTo("28720");
            assertThat((BigDecimal) entries.get(1).get("balance")).isEqualByComparingTo("58720");
            assertThat((BigDecimal) entries.get(2).get("balance")).isEqualByComparingTo("55740");
            assertThat(entries.get(1).get("kind")).isEqualTo("REFILL");

            @SuppressWarnings("unchecked")
            Map<String, BigDecimal> byAccount = (Map<String, BigDecimal>) out.get("byAccount");
            assertThat(byAccount.get("消耗品費")).isEqualByComparingTo("4260");
        }

        @Test
        @DisplayName("振込手数料として締めた差額（現金外の支払手数料・裁定 275）は注記に出るが、残高・支出・科目別には 1 円も足さない")
        void transferFeesAreNotesOutsideTheCashBalance() {
            LocalDate first = LocalDate.of(2026, 8, 1);
            LocalDate last = LocalDate.of(2026, 8, 31);
            when(depositMapper.sumExpenseLedgerBeforeDate(first)).thenReturn(new BigDecimal("40000"));
            when(expenseMapper.sumBeforeDate(first)).thenReturn(new BigDecimal("10000"));
            when(depositMapper.findExpenseFundByDateRange(first, last)).thenReturn(java.util.List.of());
            when(expenseMapper.findByDateRange(first, last)).thenReturn(java.util.List.of(
                    spend(1L, LocalDate.of(2026, 8, 1), 10, "1280", 5L, "ボールペン")));
            when(expenseAccountMapper.selectList(null)).thenReturn(java.util.List.of(
                    ExpenseAccount.builder().id(5L).name("消耗品費").build()));
            when(paymentAllocationMapper.findTransferFeesByPaymentDate(first, last)).thenReturn(java.util.List.of(
                    com.scrapmetalrecycling.dto.TransferFeeExpenseRow.builder().paymentDate(LocalDate.of(2026, 8, 5))
                            .amount(new BigDecimal("660")).paymentId(31L).allocationId(91L).slipNo(100201)
                            .buyerName("架空メタル商会").build(),
                    com.scrapmetalrecycling.dto.TransferFeeExpenseRow.builder().paymentDate(LocalDate.of(2026, 8, 5))
                            .amount(new BigDecimal("440")).paymentId(31L).allocationId(92L).slipNo(100202)
                            .buyerName("架空メタル商会").build()));

            Map<String, Object> out = cashManagementService.getPettyCashMonth(2026, 8);

            // 現金の帳簿は手数料が無い時と 1 円も変わらない
            assertThat((BigDecimal) out.get("openingBalance")).isEqualByComparingTo("30000");
            assertThat((BigDecimal) out.get("totalExpense")).isEqualByComparingTo("1280");
            assertThat((BigDecimal) out.get("closingBalance")).isEqualByComparingTo("28720");
            @SuppressWarnings("unchecked")
            java.util.List<Map<String, Object>> entries = (java.util.List<Map<String, Object>>) out.get("entries");
            assertThat(entries).hasSize(1);
            @SuppressWarnings("unchecked")
            Map<String, BigDecimal> byAccount = (Map<String, BigDecimal>) out.get("byAccount");
            assertThat(byAccount).containsOnlyKeys("消耗品費");
            // 注記: 伝票ごとに入金日で・合計つき
            @SuppressWarnings("unchecked")
            java.util.List<Map<String, Object>> fees = (java.util.List<Map<String, Object>>) out.get("transferFees");
            assertThat(fees).hasSize(2);
            assertThat(fees.get(0)).containsEntry("date", "2026-08-05").containsEntry("slipNo", 100201)
                    .containsEntry("buyerName", "架空メタル商会").containsEntry("paymentId", 31L);
            assertThat((BigDecimal) fees.get(0).get("amount")).isEqualByComparingTo("660");
            assertThat((BigDecimal) out.get("totalTransferFee")).isEqualByComparingTo("1100");
        }

        @Test
        @DisplayName("手数料が無い月は空の注記と 0（画面が「無い」と「読めない」を取り違えない）")
        void noTransferFeesGivesEmptyNotes() {
            LocalDate first = LocalDate.of(2026, 8, 1);
            LocalDate last = LocalDate.of(2026, 8, 31);
            when(depositMapper.sumExpenseLedgerBeforeDate(first)).thenReturn(BigDecimal.ZERO);
            when(expenseMapper.sumBeforeDate(first)).thenReturn(BigDecimal.ZERO);
            when(depositMapper.findExpenseFundByDateRange(first, last)).thenReturn(java.util.List.of());
            when(expenseMapper.findByDateRange(first, last)).thenReturn(java.util.List.of());
            when(expenseAccountMapper.selectList(null)).thenReturn(java.util.List.of());

            Map<String, Object> out = cashManagementService.getPettyCashMonth(2026, 8);

            assertThat((java.util.List<?>) out.get("transferFees")).isEmpty();
            assertThat((BigDecimal) out.get("totalTransferFee")).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("科目未設定の支出は「未分類」に集計される（税理士検査10と同じ言葉）")
        void unclassifiedExpensesGroupUnderMibunrui() {
            LocalDate first = LocalDate.of(2026, 8, 1);
            LocalDate last = LocalDate.of(2026, 8, 31);
            when(depositMapper.sumExpenseLedgerBeforeDate(first)).thenReturn(BigDecimal.ZERO);
            when(expenseMapper.sumBeforeDate(first)).thenReturn(BigDecimal.ZERO);
            when(depositMapper.findExpenseFundByDateRange(first, last)).thenReturn(java.util.List.of());
            when(expenseMapper.findByDateRange(first, last)).thenReturn(java.util.List.of(
                    spend(1L, LocalDate.of(2026, 8, 2), 10, "500", null, "駐車場")));
            when(expenseAccountMapper.selectList(null)).thenReturn(java.util.List.of());

            Map<String, Object> out = cashManagementService.getPettyCashMonth(2026, 8);

            @SuppressWarnings("unchecked")
            Map<String, BigDecimal> byAccount = (Map<String, BigDecimal>) out.get("byAccount");
            assertThat(byAccount.get("未分類")).isEqualByComparingTo("500");
            assertThat((BigDecimal) out.get("closingBalance")).isEqualByComparingTo("-500");
        }

        @Test
        @DisplayName("現金事実リンクを月次帳簿へ投影し、支払済み行を固定として返す")
        void projectsImmutableCashFactLinksIntoMonthlyEntries() {
            LocalDate first = LocalDate.of(2026, 8, 1);
            LocalDate last = LocalDate.of(2026, 8, 31);
            CashExpense expense = spend(9L, LocalDate.of(2026, 8, 2), 10,
                    "1800", 5L, "作業用品");
            when(depositMapper.sumExpenseLedgerBeforeDate(first)).thenReturn(BigDecimal.ZERO);
            when(expenseMapper.sumBeforeDate(first)).thenReturn(BigDecimal.ZERO);
            when(depositMapper.findExpenseFundByDateRange(first, last)).thenReturn(java.util.List.of());
            when(expenseMapper.findByDateRange(first, last)).thenReturn(java.util.List.of(expense));
            when(expenseAccountMapper.selectList(null)).thenReturn(java.util.List.of(
                    ExpenseAccount.builder().id(5L).name("消耗品費").build()));
            doAnswer(invocation -> {
                @SuppressWarnings("unchecked")
                List<CashExpense> rows = invocation.getArgument(0);
                rows.get(0).setCashPayoutEventId(501L);
                rows.get(0).setCashReturnEventId(null);
                rows.get(0).setCashFactImmutable(true);
                return null;
            }).when(cashBusinessLinkProjector).projectExpenses(any());

            Map<String, Object> out = cashManagementService.getPettyCashMonth(2026, 8);

            verify(cashBusinessLinkProjector).projectExpenses(any());
            @SuppressWarnings("unchecked")
            java.util.List<Map<String, Object>> entries =
                    (java.util.List<Map<String, Object>>) out.get("entries");
            assertThat(entries).singleElement().satisfies(entry -> {
                assertThat(entry.get("cashPayoutEventId")).isEqualTo(501L);
                assertThat(entry.get("cashReturnEventId")).isNull();
                assertThat(entry.get("cashFactImmutable")).isEqualTo(true);
            });
        }
    }

    // ====================================================================
    //  小口現金の記録・訂正（大王の実操作フィードバック 2026-08-07）
    // ====================================================================

    @Nested
    @DisplayName("経費の記録時自動分類と訂正")
    class ExpenseRecordingTests {

        private final LocalDate today = LocalDate.of(2026, 8, 7);

        @Test
        @DisplayName("記録時にカテゴリ名から科目を自動解決する（帳簿に最初から科目が出る）")
        void addExpenseAutoClassifies() {
            // 大王の実操作: カテゴリ「高速道路代」を選んで記録したのに帳簿は「未分類」だった。
            // 選んだカテゴリが別名索引に居るなら、その場で科目が立たなければならない
            when(expenseAccountService.resolveAccountIdFor("高速道路代")).thenReturn(7L);

            CashExpense saved = cashManagementService.addExpense(
                    today, 3L, "高速道路代", null, new BigDecimal("11231"), "", "大王");

            assertThat(saved.getAccountId()).isEqualTo(7L);
            assertThat(saved.getClassifiedBy()).isEqualTo("自動");
            assertThat(saved.getClassifiedAt()).isNotNull();
            verify(expenseMapper).insert(saved);
        }

        @Test
        @DisplayName("別名に一致しなければ従来どおり未分類（推測で科目を付けない）")
        void addExpenseUnmatchedStaysUnclassified() {
            when(expenseAccountService.resolveAccountIdFor("謎の新カテゴリ")).thenReturn(null);

            CashExpense saved = cashManagementService.addExpense(
                    today, null, "謎の新カテゴリ", null, new BigDecimal("500"), "", "大王");

            assertThat(saved.getAccountId()).isNull();
            assertThat(saved.getClassifiedBy()).isNull();
        }

        @Test
        @DisplayName("科目を直接選んだら推測せず、摘要列に出る名前も正式科目名になる")
        void addExpenseWithAccountIdSkipsGuessing() {
            // 一本化の本線。画面が正式科目を選ばせるので、別名索引を通す必要が無い。
            // category_name は税理士の経費一覧 CSV の摘要列にそのまま出るので、
            // ここに入る文字が交付物の文字になる
            when(expenseAccountMapper.selectById(11L)).thenReturn(
                    ExpenseAccount.builder().id(11L).code("F01").name("工場用品").build());

            CashExpense saved = cashManagementService.addExpense(
                    today, null, null, 11L, new BigDecimal("3300"), "軍手とウエス", "大王");

            assertThat(saved.getAccountId()).isEqualTo(11L);
            assertThat(saved.getCategoryName()).isEqualTo("工場用品");
            // カテゴリ側は使わない（旧テーブルへの紐付けを新しく作らない）
            assertThat(saved.getCategoryId()).isNull();
            // 「自動」ではなく、決めた人の名前が残る
            assertThat(saved.getClassifiedBy()).isEqualTo("大王");
            assertThat(saved.getClassifiedAt()).isNotNull();
            // 推測経路は通っていない
            verify(expenseAccountService, never()).resolveAccountIdFor(any());
        }

        @Test
        @DisplayName("存在しない科目 ID なら推測経路へ落ちる（黙って空の科目を付けない）")
        void addExpenseWithUnknownAccountIdFallsBack() {
            when(expenseAccountMapper.selectById(999L)).thenReturn(null);
            when(expenseAccountService.resolveAccountIdFor("ガソリン代")).thenReturn(1L);

            CashExpense saved = cashManagementService.addExpense(
                    today, null, "ガソリン代", 999L, new BigDecimal("500"), "", "大王");

            assertThat(saved.getAccountId()).isEqualTo(1L);
            assertThat(saved.getClassifiedBy()).isEqualTo("自動");
        }

        @Test
        @DisplayName("訂正: 監査を書き、自動分類はカテゴリ変更に追随する")
        void updateExpenseAuditsAndReclassifies() {
            CashExpense row = CashExpense.builder()
                    .id(9L).expenseDate(today).amount(new BigDecimal("555"))
                    .categoryId(3L).categoryName("高速道路代")
                    .accountId(7L).classifiedBy("自動").build();
            when(expenseMapper.selectById(9L)).thenReturn(row);
            when(expenseAccountService.resolveAccountIdFor("駐車場代")).thenReturn(8L);

            CashExpense saved = cashManagementService.updateExpense(
                    9L, today, 4L, "駐車場代", null, new BigDecimal("600"), "", "大王");

            assertThat(saved.getAmount()).isEqualByComparingTo("600");
            assertThat(saved.getCategoryName()).isEqualTo("駐車場代");
            // 旧カテゴリの科目が残ると、税理士の科目別集計が新カテゴリと食い違う
            assertThat(saved.getAccountId()).isEqualTo(8L);
            // updateById は禁止 — 既定更新戦略(NOT_NULL)が null を SET から落とし、
            // 「未分類へ戻す」が DB に届かない。全列明示 set の UpdateWrapper を検証する
            @SuppressWarnings({"unchecked", "rawtypes"})
            org.mockito.ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashExpense>> uw =
                    org.mockito.ArgumentCaptor.forClass((Class) com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
            verify(expenseMapper).update(org.mockito.ArgumentMatchers.isNull(), uw.capture());
            verify(expenseMapper, never()).updateById(any(CashExpense.class));
            String sqlSet = uw.getValue().getSqlSet();
            // null になり得る列も SET に必ず含まれる(値が null でも書かれる)こと
            assertThat(sqlSet).contains("category_id", "category_name", "account_id",
                    "classified_at", "classified_by", "expense_date", "amount", "description");
            verify(cashAuditLogMapper).insert(argThat((CashAuditLog a) ->
                    "EXPENSE".equals(a.getEntityType()) && "UPDATE".equals(a.getAction())
                            && a.getDetail().contains("before:")));
        }

        @Test
        @DisplayName("訂正: 手動分類（人が決めた科目）はカテゴリを変えても守る")
        void updateExpenseKeepsManualClassification() {
            CashExpense row = CashExpense.builder()
                    .id(9L).expenseDate(today).amount(new BigDecimal("555"))
                    .categoryName("高速道路代")
                    .accountId(7L).classifiedBy("四本松 誠").build();
            when(expenseMapper.selectById(9L)).thenReturn(row);

            cashManagementService.updateExpense(
                    9L, today, null, "駐車場代", null, new BigDecimal("600"), "", "大王");

            assertThat(row.getAccountId()).isEqualTo(7L);
            verify(expenseAccountService, never()).resolveAccountIdFor(any());
        }

        @Test
        @DisplayName("訂正: 科目を直接選び直したら推測せず、摘要列の名前も正式科目名に揃う")
        void updateExpenseWithAccountIdSkipsGuessing() {
            // 一本化の本線。記録が科目・訂正がカテゴリ、というちぐはぐを作らないための経路
            CashExpense row = CashExpense.builder()
                    .id(9L).expenseDate(today).amount(new BigDecimal("555"))
                    .categoryName("工場用品").accountId(11L).classifiedBy("大王").build();
            when(expenseMapper.selectById(9L)).thenReturn(row);
            when(expenseAccountMapper.selectById(1L)).thenReturn(
                    ExpenseAccount.builder().id(1L).code("V01").name("ガソリン代").build());

            CashExpense saved = cashManagementService.updateExpense(
                    9L, today, null, null, 1L, new BigDecimal("600"), "軽油", "四本松 誠");

            assertThat(saved.getAccountId()).isEqualTo(1L);
            assertThat(saved.getCategoryName()).isEqualTo("ガソリン代");
            assertThat(saved.getCategoryId()).isNull();
            assertThat(saved.getClassifiedBy()).isEqualTo("四本松 誠");
            verify(expenseAccountService, never()).resolveAccountIdFor(any());
        }

        @Test
        @DisplayName("訂正: 科目が同じなら摘要を書き換えない（提出済み CSV の文字が後から動かない）")
        void updateExpenseKeepsCategoryNameWhenAccountUnchanged() {
            // category_name は税理士へ渡す経費一覧 CSV の摘要列そのもの。
            // 旧いカテゴリ名で記録された歴史行の金額を直しただけで、
            // 摘要が正式科目名へ化けると、提出済みの月の CSV の文字が後から変わる
            CashExpense row = CashExpense.builder()
                    .id(9L).expenseDate(today).amount(new BigDecimal("555"))
                    .categoryName("昼食・飲料代")      // 旧カテゴリ名のまま記録された歴史行
                    .accountId(5L).classifiedBy("大王").build();
            when(expenseMapper.selectById(9L)).thenReturn(row);
            when(expenseAccountMapper.selectById(5L)).thenReturn(
                    ExpenseAccount.builder().id(5L).code("B01").name("飲料代").build());

            // 科目は変えず、金額だけ直す
            cashManagementService.updateExpense(
                    9L, today, null, null, 5L, new BigDecimal("600"), "", "四本松 誠");

            assertThat(row.getAmount()).isEqualByComparingTo("600");
            // 摘要は当時の文字のまま
            assertThat(row.getCategoryName()).isEqualTo("昼食・飲料代");
            assertThat(row.getAccountId()).isEqualTo(5L);
            // 分類し直していないので、分類の痕跡も上書きしない
            assertThat(row.getClassifiedBy()).isEqualTo("大王");
        }

        @Test
        @DisplayName("記録: 科目 ID が失効していても 500 にせず、未分類として記録は通す")
        void addExpenseWithStaleAccountIdStillRecords() {
            // 新しい画面は accountId しか送らない。科目が削除された等で引けないとき、
            // category_name が null のまま INSERT すると NOT NULL 制約で 500 になり、
            // 現場は経費を記録する手段を失う
            when(expenseAccountMapper.selectById(999L)).thenReturn(null);
            when(expenseAccountService.resolveAccountIdFor(any())).thenReturn(null);

            CashExpense saved = cashManagementService.addExpense(
                    today, null, null, 999L, new BigDecimal("500"), "軍手", "大王");

            assertThat(saved.getCategoryName()).isEqualTo("");   // NOT NULL 列を満たす
            assertThat(saved.getAccountId()).isNull();           // 未分類として残る
            verify(expenseMapper).insert(saved);
        }

        @Test
        @DisplayName("訂正: 科目経路でも全列明示の UpdateWrapper で書く（null が SET から落ちない）")
        void updateExpenseWithAccountIdStillWritesAllColumns() {
            CashExpense row = CashExpense.builder()
                    .id(9L).expenseDate(today).amount(new BigDecimal("555"))
                    .categoryId(3L).categoryName("高速道路代").accountId(7L).build();
            when(expenseMapper.selectById(9L)).thenReturn(row);
            when(expenseAccountMapper.selectById(1L)).thenReturn(
                    ExpenseAccount.builder().id(1L).code("V01").name("ガソリン代").build());

            cashManagementService.updateExpense(
                    9L, today, null, null, 1L, new BigDecimal("600"), "", "大王");

            @SuppressWarnings({"unchecked", "rawtypes"})
            org.mockito.ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashExpense>> uw =
                    org.mockito.ArgumentCaptor.forClass((Class) com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
            verify(expenseMapper).update(org.mockito.ArgumentMatchers.isNull(), uw.capture());
            verify(expenseMapper, never()).updateById(any(CashExpense.class));
            // category_id は null を書きに行く（旧テーブルへの紐付けを外す）ので、
            // SET 句に居なければ DB には古い値が残り続ける
            assertThat(uw.getValue().getSqlSet()).contains("category_id", "category_name", "account_id",
                    "classified_at", "classified_by", "expense_date", "amount", "description");
        }

        @Test
        @DisplayName("入金の訂正: 金額を変えたら金種内訳を破棄する（数えていない内訳は嘘になる）")
        void updateDepositDropsDenominationsOnAmountChange() {
            CashDeposit row = CashDeposit.builder()
                    .id(5L).depositDate(today).amount(new BigDecimal("300000"))
                    .depositType("EXPENSE_FUND").yen10000(30).build();
            when(depositMapper.findLiveById(5L)).thenReturn(row);
            when(depositMapper.update(isNull(), any())).thenReturn(1);

            cashManagementService.updateDeposit(5L, today, new BigDecimal("310000"), "", "大王");

            assertThat(row.getAmount()).isEqualByComparingTo("310000");
            assertThat(row.getYen10000()).isNull();
            // 「破棄」は DB に書かれて初めて破棄 — 既定更新戦略では金種9列の null が
            // SET に含まれず、監査だけが「破棄」と記録する嘘になっていた
            @SuppressWarnings({"unchecked", "rawtypes"})
            org.mockito.ArgumentCaptor<com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<CashDeposit>> uw =
                    org.mockito.ArgumentCaptor.forClass((Class) com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class);
            verify(depositMapper).update(org.mockito.ArgumentMatchers.isNull(), uw.capture());
            String sqlSet = uw.getValue().getSqlSet();
            assertThat(sqlSet).contains("yen_10000", "yen_5000", "yen_1000",
                    "yen_500", "yen_100", "yen_50", "yen_10", "yen_5", "yen_1");
            assertThat(sqlSet).doesNotContain("yen_2000");
            verify(cashAuditLogMapper).insert(argThat((CashAuditLog a) ->
                    "DEPOSIT".equals(a.getEntityType()) && "UPDATE".equals(a.getAction())
                            && a.getDetail().contains("金種内訳は破棄")));
        }

        @Test
        @DisplayName("カテゴリ追加: 同名が居れば新規作成せずそれを返す（重複カテゴリを作らない）")
        void addCategoryReusesSameName() {
            ExpenseCategory existing = new ExpenseCategory();
            existing.setId(3L);
            existing.setName("高速道路代");
            when(categoryMapper.selectOne(any())).thenReturn(existing);

            ExpenseCategory got = cashManagementService.addExpenseCategory(" 高速道路代 ");

            assertThat(got.getId()).isEqualTo(3L);
            verify(categoryMapper, never()).insert(any(ExpenseCategory.class));
        }
    }

    /**
     * 出納帳に居てはいけない/居るのが怪しい行（2026-08-22）。
     *
     * <p>一覧も理論残高も仕入だけを見るようになったので、外れた行は<b>誰の目にも触れなくなる</b>。
     * 行そのものは残り、{@code uk_ledger_slip} も在庫入庫も買掛金も抱えたままなので、
     * 数えずに隠すのは元のバグより悪い。ここはその行を人へ返す窓の口径を固定する。</p>
     */
    @Nested
    @DisplayName("要確認: 出納帳に居てはいけない行")
    class LedgerMisfiledTests {

        private Map<String, Object> row(String slipType, boolean salesPartner) {
            return Map.of(
                    "entry_id", 11L, "entry_date", java.sql.Date.valueOf("2026-08-13"),
                    "slip_id", 7L, "slip_no", 39979, "customer_name", "富山繫",
                    "amount", new BigDecimal("282920"), "payment_method", "CASH",
                    "slip_type", slipType, "slip_version", 3,
                    "customer_sales_partner", salesPartner);
        }

        @Test
        @DisplayName("伝票が既に売り → SALE_IN_LEDGER（この行はそもそも存在してはいけない）")
        void saleSlipInLedger() {
            when(ledgerAnalyticsMapper.findMisfiled(any(), any()))
                    .thenReturn(List.of(row("SALE", true)));

            var out = cashManagementService.getLedgerMisfiled(
                    LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31));

            assertThat(out).hasSize(1);
            assertThat(out.get(0).getReason())
                    .isEqualTo(CashManagementService.MISFILED_SALE_IN_LEDGER);
            assertThat(out.get(0).getSlipNo()).isEqualTo(39979);
            assertThat(out.get(0).getAmount()).isEqualByComparingTo("282920");
            // 版数を載せないと、画面が古い値を見せたまま新しい記録を不可逆に訂正できてしまう
            assertThat(out.get(0).getSlipVersion())
                    .as("要確認の行に版数が載っていないと、前端は照合を省いた要求しか作れない")
                    .isEqualTo(3);
        }

        @Test
        @DisplayName("伝票は仕入だが相手が売り先 → SALES_PARTNER_AS_PURCHASE（要人手確認・自動で直さない）")
        void salesPartnerBookedAsPurchase() {
            when(ledgerAnalyticsMapper.findMisfiled(any(), any()))
                    .thenReturn(List.of(row("PURCHASE", true)));

            var out = cashManagementService.getLedgerMisfiled(
                    LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31));

            assertThat(out.get(0).getReason())
                    .isEqualTo(CashManagementService.MISFILED_SALES_PARTNER_AS_PURCHASE);
            assertThat(out.get(0).isCustomerSalesPartner()).isTrue();
        }

        /**
         * 売りが先。既に売りなら「相手が売り先か」はもう論点ではない —— 直し方が違う
         * （前者は出納帳から外すだけ、後者は人が売りかどうかを判断する）ので、
         * ここが入れ替わると画面が誤った操作を勧める。
         */
        @Test
        @DisplayName("売り かつ 相手も売り先 のときは SALE を優先する")
        void saleWinsOverSalesPartner() {
            when(ledgerAnalyticsMapper.findMisfiled(any(), any()))
                    .thenReturn(List.of(row("SALE", true), row("PURCHASE", true)));

            var out = cashManagementService.getLedgerMisfiled(
                    LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31));

            assertThat(out).extracting(r -> r.getReason())
                    .containsExactly(CashManagementService.MISFILED_SALE_IN_LEDGER,
                            CashManagementService.MISFILED_SALES_PARTNER_AS_PURCHASE);
        }

        @Test
        @DisplayName("ここは判定するだけ — 1 行も書かない")
        void readOnly() {
            when(ledgerAnalyticsMapper.findMisfiled(any(), any()))
                    .thenReturn(List.of(row("SALE", true)));

            cashManagementService.getLedgerMisfiled(
                    LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31));

            verify(ledgerMapper, never()).deleteById(anyLong());
            verify(slipMapper, never()).updateById(any(com.scrapmetalrecycling.entity.Slip.class));
            verify(slipAuditService, never()).logAction(any(), any(), any(), any());
        }
    }

    /**
     * まだ出納帳に届いていない・届いたら {@link LedgerMisfiledTests} と同じ形の事故になる伝票
     * （2026-08-22）。大王が本番の未記入帯で実際に見つけた実例（印刷済み84〜115日放置）を
     * 先出しする窓のマッピングを固定する。
     */
    @Nested
    @DisplayName("未記入の先出し: まだ出納帳に届いていない伝票")
    class UnconfirmedSalesPartnerTests {

        private Map<String, Object> row() {
            return Map.of(
                    "slip_id", 7L, "slip_no", 43265, "customer_name", "北村金属",
                    "amount", new BigDecimal("21721700"), "payment_method", "CASH",
                    "printed_at", java.sql.Timestamp.valueOf("2026-04-30 10:00:00"),
                    "slip_version", 2);
        }

        @Test
        @DisplayName("マッピングが正しい（entryId/entryDateではなくprintedAtを持つ）")
        void mapsFields() {
            when(ledgerAnalyticsMapper.findUnconfirmedSalesPartnerPurchases(LocalDate.of(2026, 4, 1)))
                    .thenReturn(List.of(row()));

            var out = cashManagementService.getUnconfirmedSalesPartnerPurchases();

            assertThat(out).hasSize(1);
            assertThat(out.get(0).getSlipNo()).isEqualTo(43265);
            assertThat(out.get(0).getCustomerName()).isEqualTo("北村金属");
            assertThat(out.get(0).getAmount()).isEqualByComparingTo("21721700");
            assertThat(out.get(0).getPrintedAt())
                    .isEqualTo(java.time.LocalDateTime.of(2026, 4, 30, 10, 0, 0));
            // 版数を載せないと、画面は照合を省いた区分訂正しか出せない
            assertThat(out.get(0).getSlipVersion())
                    .as("先出しの行に版数が載っていないと、前端は照合を省いた要求しか作れない")
                    .isEqualTo(2);
        }

        @Test
        @DisplayName("ここは判定するだけ — 1 行も書かない")
        void readOnly() {
            when(ledgerAnalyticsMapper.findUnconfirmedSalesPartnerPurchases(LocalDate.of(2026, 4, 1)))
                    .thenReturn(List.of(row()));

            cashManagementService.getUnconfirmedSalesPartnerPurchases();

            verify(slipMapper, never()).updateById(any(com.scrapmetalrecycling.entity.Slip.class));
            verify(slipAuditService, never()).logAction(any(), any(), any(), any());
        }
    }

    @Test
    @DisplayName("二つの未記入一覧は同じ設定境界を使い、選択中の月に依存しない")
    void pendingListsShareConfiguredFloor() {
        org.springframework.test.util.ReflectionTestUtils.setField(
                cashManagementService, "pendingFloorDate", "2026-06-15");
        when(ledgerAnalyticsMapper.findUnconfirmedSalesPartnerPurchases(any()))
                .thenReturn(List.of());
        when(ledgerAnalyticsMapper.findPendingPrintedPurchases(any(), anyBoolean()))
                .thenReturn(List.of());

        cashManagementService.getUnconfirmedSalesPartnerPurchases();
        cashManagementService.getLedgerPendingPrinted(true);

        verify(ledgerAnalyticsMapper).findUnconfirmedSalesPartnerPurchases(LocalDate.of(2026, 6, 15));
        verify(ledgerAnalyticsMapper).findPendingPrintedPurchases(LocalDate.of(2026, 6, 15), true);
        verifyNoInteractions(slipMapper, slipAuditService);
    }

    // ====================================================================
    // 未記入帯の母数（GET /cash/ledger/pending — floor の後端化）
    // ====================================================================

    @Nested
    @DisplayName("getLedgerPendingPrinted — 印刷済み・未記入の一覧")
    class LedgerPendingPrinted {

        private Map<String, Object> pendingRow() {
            Map<String, Object> row = new java.util.HashMap<>();
            row.put("id", 7L);
            row.put("slip_no", 43265);
            row.put("customer_name", "北村金属");
            row.put("plate_no", "1234");
            row.put("total_amount", new BigDecimal("21721700"));
            row.put("payment_method", "MONTHLY");
            row.put("status", "PRINTED");
            row.put("slip_type", "PURCHASE");
            row.put("printed_at", java.sql.Timestamp.valueOf(
                    java.time.LocalDateTime.of(2026, 4, 30, 10, 0, 0)));
            row.put("version", 2);
            return row;
        }

        @Test
        @DisplayName("floor はプロパティ（app.cash.pending-floor-date）から読んで Mapper へ渡す — 既定 2026-04-01")
        void floorComesFromProperty() {
            when(ledgerAnalyticsMapper.findPendingPrintedPurchases(any(), anyBoolean()))
                    .thenReturn(List.of());

            cashManagementService.getLedgerPendingPrinted(false);

            verify(ledgerAnalyticsMapper).findPendingPrintedPurchases(
                    eq(LocalDate.of(2026, 4, 1)), eq(false));
        }

        @Test
        @DisplayName("nonCashOnly はそのまま Mapper へ伝わる")
        void nonCashOnlyIsPassedThrough() {
            when(ledgerAnalyticsMapper.findPendingPrintedPurchases(any(), anyBoolean()))
                    .thenReturn(List.of());

            cashManagementService.getLedgerPendingPrinted(true);

            verify(ledgerAnalyticsMapper).findPendingPrintedPurchases(
                    eq(LocalDate.of(2026, 4, 1)), eq(true));
        }

        @Test
        @DisplayName("snake_case の行を camelCase の DTO へ写す（前端 selectPendingSlips がそのまま食べる形）")
        void mapsRowToCamelCaseDto() {
            when(ledgerAnalyticsMapper.findPendingPrintedPurchases(any(), anyBoolean()))
                    .thenReturn(List.of(pendingRow()));

            var out = cashManagementService.getLedgerPendingPrinted(false);

            assertThat(out).hasSize(1);
            var dto = out.get(0);
            assertThat(dto.getId()).isEqualTo(7L);
            assertThat(dto.getSlipNo()).isEqualTo(43265);
            assertThat(dto.getCustomerName()).isEqualTo("北村金属");
            assertThat(dto.getPlateNo()).isEqualTo("1234");
            assertThat(dto.getTotalAmount()).isEqualByComparingTo("21721700");
            assertThat(dto.getPaymentMethod()).isEqualTo("MONTHLY");
            assertThat(dto.getStatus()).isEqualTo("PRINTED");
            assertThat(dto.getSlipType()).isEqualTo("PURCHASE");
            assertThat(dto.getPrintedAt())
                    .isEqualTo(java.time.LocalDateTime.of(2026, 4, 30, 10, 0, 0));
            assertThat(dto.getVersion()).isEqualTo(2);
        }
    }

    @Nested
    @DisplayName("出納帳の行に相手の登録番号（大王 09-27「法人客户一定要带上登録番号」）")
    class LedgerInvoiceRegistrationTests {

        private CashLedgerEntry entry(long slipId) {
            return CashLedgerEntry.builder().id(slipId * 10).slipId(slipId).build();
        }

        private Slip slip(long id, Long customerId) {
            Slip s = new Slip();
            s.setId(id);
            s.setCustomerId(customerId);
            return s;
        }

        private Customer customer(long id, String reg) {
            Customer c = new Customer();
            c.setId(id);
            c.setInvoiceRegistration(reg);
            return c;
        }

        private Map<String, Object> snap(long slipId, String registration) {
            Map<String, Object> m = new java.util.HashMap<>();
            m.put("slipId", slipId);
            m.put("registration", registration);
            return m;
        }

        @Test
        @DisplayName("刷った控えの番号が先・控えが無ければ顧客マスタ・壊れた控えはマスタへ回る・番号の無い客は null")
        void snapshotFirstThenMaster() {
            when(slipMapper.findLatestPrintedRegistration(anyList())).thenReturn(List.of(
                    snap(1, "T1234567890123"),
                    snap(3, null),            // 壊れた控え・番号の無い控え（SQL の正規表現が当たらない）
                    snap(4, null)));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    slip(1, 100L), slip(2, 200L), slip(3, 300L), slip(4, 400L)));
            when(customerMapper.selectBatchIds(any())).thenReturn(List.of(
                    customer(100, "T9999999999999"), customer(200, "Ｔ１１１１１１１１１１１１１"),
                    customer(300, "T3333333333333"), customer(400, null)));
            List<CashLedgerEntry> rows = List.of(entry(1), entry(2), entry(3), entry(4));

            cashManagementService.fillInvoiceRegistrations(rows);

            assertThat(rows.get(0).getInvoiceRegistration()).as("紙に載った番号が先").isEqualTo("T1234567890123");
            assertThat(rows.get(1).getInvoiceRegistration()).as("控えが無ければマスタ（全角は揃える）").isEqualTo("T1111111111111");
            assertThat(rows.get(2).getInvoiceRegistration()).as("壊れた控えはマスタへ").isEqualTo("T3333333333333");
            assertThat(rows.get(3).getInvoiceRegistration()).as("個人（番号なし）は null").isNull();
        }

        @Test
        @DisplayName("番号を刷らない伝票（個人名義・番号違い）はマスタの番号で補わない・刷った控えはそのまま（V192〔仮番〕）")
        void suppressedSlipIsNotFilledFromMaster() {
            when(slipMapper.findLatestPrintedRegistration(anyList())).thenReturn(List.of());
            Slip personal = slip(1, 100L);
            personal.setInvoiceNumberSuppressed("PERSONAL");
            Slip denied = slip(2, 100L);
            denied.setInvoiceNumberSuppressed("CUSTOMER_DENIED");
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(personal, denied, slip(3, 100L)));
            when(customerMapper.selectBatchIds(any())).thenReturn(List.of(customer(100, "T2810754663577")));
            List<CashLedgerEntry> rows = List.of(entry(1), entry(2), entry(3));

            cashManagementService.fillInvoiceRegistrations(rows);

            assertThat(rows.get(0).getInvoiceRegistration()).isNull();
            assertThat(rows.get(1).getInvoiceRegistration()).isNull();
            assertThat(rows.get(2).getInvoiceRegistration()).as("ふつうの伝票は今までどおり").isEqualTo("T2810754663577");
        }

        @Test
        @DisplayName("形の正しくない番号は貼らない（桁不足）")
        void invalidIsDropped() {
            when(slipMapper.findLatestPrintedRegistration(anyList())).thenReturn(List.of());
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(1, 100L)));
            when(customerMapper.selectBatchIds(any())).thenReturn(List.of(customer(100, "T12345")));
            List<CashLedgerEntry> rows = List.of(entry(1));
            cashManagementService.fillInvoiceRegistrations(rows);
            assertThat(rows.get(0).getInvoiceRegistration()).isNull();
        }

        @Test
        @DisplayName("控えから抜いた番号も形を確かめる：桁不足は貼らずマスタへ回る・全角は揃える")
        void snapshotRegistrationIsValidated() {
            when(slipMapper.findLatestPrintedRegistration(anyList())).thenReturn(List.of(
                    snap(1, "T12345"), snap(2, "Ｔ２２２２２２２２２２２２２")));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(slip(1, 100L), slip(2, 200L)));
            when(customerMapper.selectBatchIds(any())).thenReturn(List.of(
                    customer(100, "T7777777777777"), customer(200, null)));
            List<CashLedgerEntry> rows = List.of(entry(1), entry(2));
            cashManagementService.fillInvoiceRegistrations(rows);
            assertThat(rows.get(0).getInvoiceRegistration()).as("桁不足の控え番号は捨ててマスタ").isEqualTo("T7777777777777");
            assertThat(rows.get(1).getInvoiceRegistration()).as("全角は揃える").isEqualTo("T2222222222222");
        }
    }

    /**
     * 記帳の監査は「押した人」を書く（2026-11-06 本番実測: LEDGER_CONFIRM 3,962 行すべてが伝票の作成者だった）。
     * ログインの無い経路（VBA・代理・バッチ）だけ、従来どおり伝票の作成者へ戻す。
     */
    @Nested
    @DisplayName("記帳の監査に書く操作者")
    class LedgerConfirmAuditActor {

        @org.junit.jupiter.api.AfterEach
        void clearRequest() {
            org.springframework.web.context.request.RequestContextHolder.resetRequestAttributes();
        }

        private org.springframework.mock.web.MockHttpServletRequest bindRequest() {
            var request = new org.springframework.mock.web.MockHttpServletRequest();
            org.springframework.web.context.request.RequestContextHolder.setRequestAttributes(
                    new org.springframework.web.context.request.ServletRequestAttributes(request));
            return request;
        }

        private Slip stubConfirmable(Slip slip) {
            when(ledgerMapper.existsBySlipId(slip.getId())).thenReturn(false);
            when(slipMapper.selectByIdForUpdate(slip.getId())).thenReturn(slip);
            when(ledgerMapper.insert(any(CashLedgerEntry.class))).thenAnswer(inv -> {
                CashLedgerEntry e = inv.getArgument(0);
                e.setId(50L);
                return 1;
            });
            return slip;
        }

        @Test
        @DisplayName("ログインした人が押せば、作成者ではなくその人を監査へ（出納帳の担当は作成者のまま）")
        void loggedInActorIsAudited() {
            Slip slip = stubConfirmable(buildSlip(7L, "PRINTED", "PURCHASE"));
            bindRequest().setAttribute("operatorName", "押した人");

            CashLedgerEntry entry = cashManagementService.confirmSlipToLedger(7L);

            verify(slipAuditService).logAction(eq(slip), eq("LEDGER_CONFIRM"), isNull(), eq("押した人"));
            assertThat(entry.getOperatorName()).isEqualTo("テスト操作員");
        }

        @Test
        @DisplayName("現金交付（監査が取引に相乗りする入口）でも押した人を書く")
        void atomicEntryAuditsActor() {
            Slip slip = stubConfirmable(buildSlip(7L, "PRINTED", "PURCHASE"));
            bindRequest().setAttribute("operatorName", "押した人");

            cashManagementService.confirmSlipToLedgerDetailedAtomic(7L);

            verify(slipAuditService).logActionRequired(eq(slip), eq("LEDGER_CONFIRM"), isNull(), eq("押した人"));
        }

        @Test
        @DisplayName("リクエストはあるがログインの無い経路（VBA・代理）は作成者へ戻す")
        void requestWithoutActorFallsBackToCreator() {
            Slip slip = stubConfirmable(buildSlip(7L, "PRINTED", "PURCHASE"));
            bindRequest();

            cashManagementService.confirmSlipToLedger(7L);

            verify(slipAuditService).logAction(eq(slip), eq("LEDGER_CONFIRM"), isNull(), eq("テスト操作員"));
        }

        @Test
        @DisplayName("リクエストの無い経路（バッチ）は作成者へ戻す")
        void noRequestFallsBackToCreator() {
            Slip slip = stubConfirmable(buildSlip(7L, "PRINTED", "PURCHASE"));

            cashManagementService.confirmSlipToLedger(7L);

            verify(slipAuditService).logAction(eq(slip), eq("LEDGER_CONFIRM"), isNull(), eq("テスト操作員"));
        }

        @Test
        @DisplayName("後日払いの「支払う」は、渡された担当を監査へ書く")
        void payLaterAuditsGivenOperator() {
            Slip slip = buildSlip(7L, "PRINTED", "PURCHASE");
            slip.setPaymentMethod("PAY_LATER");
            when(slipMapper.selectById(7L)).thenReturn(slip);
            stubConfirmable(slip);
            bindRequest().setAttribute("operatorName", "ログインの人");

            cashManagementService.payLater(7L, "払った人");

            verify(slipAuditService).logAction(eq(slip), eq("LEDGER_CONFIRM"), isNull(), eq("払った人"));
        }
    }
}
