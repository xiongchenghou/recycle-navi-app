package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.entity.DailyCashOpening;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.*;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.MockedStatic;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.scrapmetalrecycling.util.CounterDetailsConfirm;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

/**
 * 出納帳記入の核と日結の式の、変異検査で既存テストが捕まえなかった所だけを固定する（2026-11-18・第 3 批）。
 * 機能は変えない。1 件ずつ「この行を壊すと落ちる」ことを変異で確かめてから足した。
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("出納帳記入・日結の式 — 変異検査の穴埋め")
class CashLedgerEntryMutationGapsTest {

    @Mock private CashDepositMapper depositMapper;
    @Mock private CashLedgerEntryMapper ledgerMapper;
    @Mock private CashExpenseMapper expenseMapper;
    @Mock private ExpenseCategoryMapper categoryMapper;
    @Mock private DailyCashCountMapper cashCountMapper;
    @Mock private SlipMapper slipMapper;
    @Mock private InventoryService inventoryService;
    @Mock private SlipAuditService slipAuditService;
    @Mock private PurchasePayableMapper purchasePayableMapper;
    @Mock private PurchasePaymentMapper purchasePaymentMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashAuditLogMapper cashAuditLogMapper;
    @Mock private LedgerAnalyticsMapper ledgerAnalyticsMapper;
    @Mock private ExpenseAccountMapper expenseAccountMapper;
    @Mock private ExpenseAccountService expenseAccountService;
    @Mock private CashBusinessLinkProjector cashBusinessLinkProjector;
    @Mock private CashControlService cashControlService;
    @Mock private DailyCashOpeningMapper openingMapper;
    @Mock private CashSpentService cashSpentService;
    @Mock private DailyCashStampOutMapper stampOutMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;

    @InjectMocks
    private CashManagementService service;

    private final LocalDate day = LocalDate.of(2026, 11, 10);

    @BeforeAll
    static void initMybatisLambdaCache() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Slip.class);
    }

    @BeforeEach
    void stubSlipUpdateSucceeds() {
        when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
        when(slipMapper.update(isNull(), any())).thenReturn(1);
    }

    private static Slip slip(long id, int slipNo, String status, String method) {
        return Slip.builder().id(id).slipNo(slipNo)
                .transactionDate(LocalDateTime.of(2026, 11, 1, 10, 0))
                .customerId(1L).customerName("テスト顧客").plateNo("1234").operatorName("担当A")
                .totalAmount(new BigDecimal("12000")).status(status).slipType("PURCHASE")
                .paymentMethod(method).build();
    }

    @Nested
    @DisplayName("Web の伝票は印刷してから記入（webSlipNotYetPrinted）")
    class PrintGate {
        @Test
        @DisplayName("番号帯の下限が 0（未設定）なら、未印刷でも門を掛けない")
        void floorZeroNeverGates() {
            ReflectionTestUtils.setField(service, "slipNoFloor", 0);
            assertThat(service.webSlipNotYetPrinted(slip(1L, 100050, "SAVED", "CASH"))).isFalse();
        }

        @Test
        @DisplayName("ちょうど下限の番号は Web の伝票（未印刷なら止める）")
        void exactlyTheFloorIsAWebSlip() {
            ReflectionTestUtils.setField(service, "slipNoFloor", 100000);
            assertThat(service.webSlipNotYetPrinted(slip(1L, 100000, "SAVED", "CASH"))).isTrue();
            assertThat(service.webSlipNotYetPrinted(slip(1L, 99999, "SAVED", "CASH"))).isFalse();
        }

        @Test
        @DisplayName("記入済み（LEDGER_CONFIRMED）の Web 伝票は「未印刷」と言わない")
        void ledgerConfirmedIsNotUnprinted() {
            ReflectionTestUtils.setField(service, "slipNoFloor", 100000);
            assertThat(service.webSlipNotYetPrinted(slip(1L, 100050, "LEDGER_CONFIRMED", "CASH"))).isFalse();
        }
    }

    @Nested
    @DisplayName("後日払いの記入")
    class PayLater {
        @Test
        @DisplayName("外した行を元に戻す（confirmedAt 指定）なら、後日払いでも「支払う」を経ずに記入できる")
        void restoringARemovedRowIsAllowed() {
            Slip s = slip(5L, 40005, "PRINTED", "PAY_LATER");
            when(slipMapper.selectByIdForUpdate(5L)).thenReturn(s);
            LocalDateTime at = LocalDateTime.of(2026, 11, 3, 15, 30);

            CashLedgerEntry entry = service.confirmSlipToLedgerDetailed(5L, at).entry();

            assertThat(entry.getConfirmedAt()).isEqualTo(at);
            assertThat(entry.getPaymentMethod()).isEqualTo("CASH");
        }

        @Test
        @DisplayName("「支払う」は入庫を印刷の日の分で揃えるだけ（記入の日に新しく入庫しない）")
        void payLaterSyncsInboundInsteadOfCreatingIt() {
            Slip s = slip(6L, 40006, "PRINTED", "PAY_LATER");
            when(slipMapper.selectById(6L)).thenReturn(s);
            when(slipMapper.selectByIdForUpdate(6L)).thenReturn(s);

            service.payLater(6L, "担当B");

            verify(inventoryService).syncPayLaterInbound(s);
            verify(inventoryService, never()).createInboundFromLedger(any(), any());
        }
    }

    @Nested
    @DisplayName("客が iPad で確認した明細と違えば記入しない")
    class CounterConfirmGate {
        @Test
        @DisplayName("受付の門が止めたら、出納帳の行も伝票の状態も書かずに例外で止まる")
        void unconfirmedDetailsBlockTheEntry() {
            Slip s = slip(9L, 40009, "PRINTED", "CASH");
            when(slipMapper.selectByIdForUpdate(9L)).thenReturn(s);
            ReflectionTestUtils.setField(service, "counterJdbc", mock(org.springframework.jdbc.core.JdbcTemplate.class));
            try (MockedStatic<CounterSessionService> counter = mockStatic(CounterSessionService.class)) {
                counter.when(() -> CounterSessionService.detailsConfirmBlock(any(), eq(9L)))
                        .thenReturn(Optional.of(new CounterDetailsConfirm.Block("確認した金額と違います", 11000L, 12000L)));

                assertThatThrownBy(() -> service.confirmSlipToLedger(9L))
                        .isInstanceOf(CounterSessionService.CounterDetailsUnconfirmedException.class);
            }
            verify(ledgerMapper, never()).insert(any(CashLedgerEntry.class));
            verify(slipMapper, never()).updateById(any(Slip.class));
        }
    }

    @Nested
    @DisplayName("買掛金が立たないときの警告文")
    class PayableWarning {
        @Test
        @DisplayName("顧客未登録の振込は「振込」、月結は「月結」と言う")
        void warningNamesTheMethod() {
            Slip transfer = slip(7L, 40007, "PRINTED", "TRANSFER");
            transfer.setCustomerId(null);
            Slip monthly = slip(8L, 40008, "PRINTED", "MONTHLY");
            monthly.setCustomerId(null);

            assertThat(service.upsertPayableForSlip(transfer, "TRANSFER", LocalDateTime.now()))
                    .contains("振込").doesNotContain("月結");
            assertThat(service.upsertPayableForSlip(monthly, "MONTHLY", LocalDateTime.now()))
                    .contains("月結").doesNotContain("振込");
        }
    }

    @Nested
    @DisplayName("日結の式")
    class DailyFormula {
        private DailyCashCount closed(int version) {
            return DailyCashCount.builder().countDate(day).countedTotal(BigDecimal.ZERO).formulaVersion(version).build();
        }

        @Test
        @DisplayName("版の無い旧い結算は第 1 版として読む")
        void missingVersionIsVersionOne() {
            DailyCashCount old = DailyCashCount.builder().countDate(day).build();
            old.setFormulaVersion(null); // V139 以前の行（builder の既定 1 に頼らず、本当に null を作る）
            assertThat(CashManagementService.formulaVersionOf(old)).isEqualTo(1);
        }

        @Test
        @DisplayName("第 1 版: 買掛金の現金支払も引き出しから引く")
        void versionOneSubtractsCashPayablePayments() {
            when(cashCountMapper.findByDate(day)).thenReturn(closed(1));
            when(cashCountMapper.findLatestBefore(day)).thenReturn(
                    DailyCashCount.builder().countedTotal(new BigDecimal("500000")).build());
            when(depositMapper.sumPurchaseFundByDate(day)).thenReturn(new BigDecimal("100000"));
            when(ledgerMapper.sumCashByDate(day)).thenReturn(new BigDecimal("200000"));
            when(purchasePaymentMapper.sumCashByDate(day)).thenReturn(new BigDecimal("30000"));

            Map<String, Object> s = service.getDailySummary(day);

            // 500000 + 100000 − 200000 − 30000
            assertThat((BigDecimal) s.get("expectedRemaining")).isEqualByComparingTo("370000");
            // 第 1 版の ③ は現金伝票＋買掛現金
            assertThat((BigDecimal) s.get("purchaseSpent")).isEqualByComparingTo("230000");
        }

        @Test
        @DisplayName("第 1 版: 手で決めた開始残高の日は、旧「開始残高の修正」入金を補充から外す")
        void versionOneExcludesLegacyAdjustWhenOpeningIsManual() {
            when(cashCountMapper.findByDate(day)).thenReturn(closed(1));
            when(openingMapper.selectById(day)).thenReturn(
                    DailyCashOpening.builder().businessDate(day).amount(new BigDecimal("80000")).build());
            when(depositMapper.sumPurchaseFundByDate(day)).thenReturn(new BigDecimal("50000"));
            when(depositMapper.sumLegacyOpeningAdjustByDate(day)).thenReturn(new BigDecimal("30000"));

            Map<String, Object> s = service.getDailySummary(day);

            assertThat((BigDecimal) s.get("totalDeposits")).isEqualByComparingTo("20000");
            assertThat((BigDecimal) s.get("expectedRemaining")).isEqualByComparingTo("100000");
        }

        @Test
        @DisplayName("第 3 版: 手で決めていない日は、旧「開始残高の修正」入金も補充として数える")
        void currentVersionCountsLegacyAdjustWithoutManualOpening() {
            when(depositMapper.sumPurchaseFundByDate(day)).thenReturn(new BigDecimal("50000"));
            when(depositMapper.sumLegacyOpeningAdjustByDate(day)).thenReturn(new BigDecimal("30000"));

            Map<String, Object> s = service.getDailySummary(day);

            assertThat((BigDecimal) s.get("totalDeposits")).isEqualByComparingTo("50000");
            assertThat((BigDecimal) s.get("expectedRemaining")).isEqualByComparingTo("50000");
        }

        @Test
        @DisplayName("第 3 版: ③（今日の仕入で払った現金）に買掛金の現金支払を足さない")
        void currentVersionPurchaseSpentIgnoresPayablePayments() {
            when(ledgerMapper.sumCashByDate(day)).thenReturn(new BigDecimal("200000"));
            when(purchasePaymentMapper.sumCashByDate(day)).thenReturn(new BigDecimal("30000"));

            Map<String, Object> s = service.getDailySummary(day);

            assertThat(s.get("formulaVersion")).isEqualTo(3);
            assertThat((BigDecimal) s.get("purchaseSpent")).isEqualByComparingTo("200000");
        }
    }

    @Test
    @DisplayName("結算後の事後訂正（裁定 266）は、伝票の額ではなく「あるべき残高が動いた差」を出す")
    void afterChangeShowsTheExpectedDelta() {
        CashAuditLog a = CashAuditLog.builder().entityType("LEDGER").action("AFTER_CHANGE")
                .amount(new BigDecimal("12000")).detail("slipNo=100123 expectedDelta=-12000 from=CASH to=MONTHLY")
                .createdAt(LocalDateTime.of(2026, 11, 10, 18, 0)).operatorName("担当A").build();

        List<Map<String, Object>> items = CashManagementService.postCloseItems(List.of(a));

        assertThat(items).hasSize(1);
        assertThat(items.get(0).get("kind")).isEqualTo("LEDGER_AFTER_CHANGE");
        assertThat((BigDecimal) items.get(0).get("amount")).isEqualByComparingTo("-12000");
    }
}
