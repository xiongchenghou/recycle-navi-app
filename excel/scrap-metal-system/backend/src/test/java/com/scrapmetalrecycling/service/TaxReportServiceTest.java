package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.TaxReportDTO.*;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.util.Sha256;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * TaxReportService テスト（F2 税理士月次報告センター）
 *
 * 対象: バージョン管理・修正版フロー・送付済みガード・送付後変化検知・
 *       本番データマッピング（フラグ/重量/税込単価/経費時系列）・
 *       ファイル保存・メール草稿・履歴
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("TaxReportService 月次報告センターテスト")
class TaxReportServiceTest {

    @Mock private SlipMapper slipMapper;
    @Mock private PurchasePayableMapper purchasePayableMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ShipmentMapper shipmentMapper;
    @Mock private ShipmentItemMapper shipmentItemMapper;
    @Mock private CashDepositMapper cashDepositMapper;
    @Mock private CashExpenseMapper cashExpenseMapper;
    @Mock private com.scrapmetalrecycling.mapper.ExpenseLedgerOpeningMapper expenseLedgerOpeningMapper;
    @Mock private DailyCashCountMapper dailyCashCountMapper;
    @Mock private CustomerMapper customerMapper;
    @Mock private CompanySettingsMapper companySettingsMapper;

    /**
     * 社名が空で、V237〔仮番〕が短い名前に今までの既定値「仁和商事」を入れた本番の既存行と同じ形。
     * 以前はコードの既定値が出していた名前が、今は設定から出る（ファイル名は不変）。
     */
    @org.junit.jupiter.api.BeforeEach
    void companyRowAsAfterV237() {
        com.scrapmetalrecycling.entity.CompanySettings row = new com.scrapmetalrecycling.entity.CompanySettings();
        row.setReportBrandName("仁和商事");
        org.mockito.Mockito.lenient().when(companySettingsMapper.selectList(org.mockito.ArgumentMatchers.any()))
                .thenReturn(java.util.List.of(row));
    }
    @Mock private NotificationSettingsMapper notificationSettingsMapper;
    @Mock private MonthlyTaxReportMapper reportMapper;
    @Mock private MonthlyTaxReportFileMapper fileMapper;
    @Mock private NotificationService notificationService;
    @Mock private ShipmentService shipmentService;
    @Mock private ArchiveSchemaRegistry archiveSchemaRegistry;
    @Spy private TaxReportFrozenFileReviewService frozenFileReviewService =
            new TaxReportFrozenFileReviewService();

    @Mock private SlipLegalLedgerService legalLedgerService;

    @Mock private com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    @Mock private com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;
    @InjectMocks
    private TaxReportService service;

    // ---------- ヘルパー ----------

    private void stubReportInsertAssignsId() {
        doAnswer(inv -> {
            inv.getArgument(0, MonthlyTaxReport.class).setId(99L);
            return 1;
        }).when(reportMapper).insert(any(MonthlyTaxReport.class));
    }

    private MonthlyTaxReport report(int version, String status) {
        return MonthlyTaxReport.builder()
                .id(10L).yearMonth("2026-06").version(version).status(status)
                .generatedAt(LocalDateTime.of(2026, 7, 1, 9, 0))
                .sourceSnapshotHash("oldhash")
                .build();
    }

    private Slip purchaseSlip(long id, int day, String customer, long amount) {
        return Slip.builder()
                .id(id).slipNo((int) (38000 + id))
                .transactionDate(LocalDateTime.of(2026, 6, day, 10, 0))
                .customerId(null).customerName(customer)
                .totalAmount(BigDecimal.valueOf(amount))
                .slipType("PURCHASE").status("LEDGER_CONFIRMED")
                .paymentMethod("CASH")
                .build();
    }

    private List<MonthlyTaxReportFile> capturedFiles() {
        ArgumentCaptor<MonthlyTaxReportFile> captor =
                ArgumentCaptor.forClass(MonthlyTaxReportFile.class);
        verify(fileMapper, atLeastOnce()).insert(captor.capture());
        return captor.getAllValues();
    }

    @org.junit.jupiter.api.Test
    @DisplayName("ZIPエントリ名はメール本文・DBファイル名と同じ日本語名（2026-08-03 業主決定。UTF-8で読めること）")
    void zipEntryNamesMatchMailAndAreJapanese() throws Exception {
        when(slipMapper.selectList(any())).thenReturn(List.of(purchaseSlip(1L, 10, "山田", 10000)));
        service.generate(2026, 6, false, null, "大王");

        byte[] zip = capturedFiles().stream()
                .filter(f -> "ZIP".equals(f.getFileType()))
                .findFirst().orElseThrow().getContent();
        // 読み側も UTF-8 を明示（EFS フラグ前提の読み出し）— ここで日本語名が復元できることが
        // 「メールに書いてある名前のファイルが解凍で出てくる」ことの担保
        java.util.List<String> names = new java.util.ArrayList<>();
        try (java.util.zip.ZipInputStream zis = new java.util.zip.ZipInputStream(
                new java.io.ByteArrayInputStream(zip), java.nio.charset.StandardCharsets.UTF_8)) {
            java.util.zip.ZipEntry e;
            while ((e = zis.getNextEntry()) != null) {
                names.add(e.getName());
            }
        }
        assertThat(names).containsExactly(
                "202606_仁和商事_仕入記録.csv",
                "202606_仁和商事_売上記録.csv",
                "202606_仁和商事_経費一覧.csv",
                "202606_仁和商事_仕入税額根拠.csv",
                // 経過措置適用一覧（扣税・裁定 11-3）。差し引きが 0 件の月でも見出し行だけで同梱する
                // —— 「無い月は無い」ことが分かるほうが、添付が月ごとに増減するより読みやすい
                "202606_仁和商事_経過措置適用一覧.csv");
    }

    // ================================================================
    // ステータス
    // ================================================================

    @Nested
    @DisplayName("ステータスと送付後変化検知")
    class StatusTests {

        @Test
        @DisplayName("レポート未生成の月は NOT_STARTED / version 0")
        void notStarted() {
            StatusResponse res = service.getStatus(2026, 6);
            assertThat(res.getYearMonth()).isEqualTo("2026-06");
            assertThat(res.getStatus()).isEqualTo("NOT_STARTED");
            assertThat(res.getVersion()).isZero();
            assertThat(res.isCorrectionRequired()).isFalse();
            assertThat(res.getDataStatus().getPurchaseCount()).isZero();
        }

        @Test
        @DisplayName("dataStatus: 件数集計（非VOID仕入/非voided売上/待確認/作廃/未締め日）")
        void dataStatusCounts() {
            Slip active = purchaseSlip(1, 1, "吉田", 1000);
            Slip voided = purchaseSlip(2, 2, "杉山", 2000);
            voided.setStatus("VOID");
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(active, voided));
            Shipment confirmed = Shipment.builder().id(1L).status("confirmed")
                    .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build();
            Shipment pending = Shipment.builder().id(2L).status("pending_confirm")
                    .shipmentDate(LocalDateTime.of(2026, 6, 4, 9, 0)).build();
            Shipment dead = Shipment.builder().id(3L).status("voided")
                    .shipmentDate(LocalDateTime.of(2026, 6, 5, 9, 0)).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(confirmed, pending, dead));

            StatusResponse res = service.getStatus(2026, 6);
            DataStatus ds = res.getDataStatus();
            assertThat(ds.getPurchaseCount()).isEqualTo(1);
            assertThat(ds.getSaleCount()).isEqualTo(2);
            assertThat(ds.getPendingShipmentCount()).isEqualTo(1);
            assertThat(ds.getVoidedPurchaseCount()).isEqualTo(1);
            // 取引日 6/1 に日次締めがない → 未締め営業日 1
            assertThat(ds.getDaysWithoutClose()).isEqualTo(1);
        }

        @Test
        @DisplayName("SENT中にソースハッシュが変化 → CHANGED_AFTER_SENT に遷移・永続化・correctionRequired=true")
        void changeDetectionAfterSent() {
            MonthlyTaxReport sent = report(1, "SENT");
            sent.setSourceSnapshotHash("stale-hash");
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(sent);
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(purchaseSlip(1, 1, "吉田", 1000)));

            StatusResponse res = service.getStatus(2026, 6);

            assertThat(res.getStatus()).isEqualTo("CHANGED_AFTER_SENT");
            assertThat(res.isCorrectionRequired()).isTrue();
            ArgumentCaptor<MonthlyTaxReport> captor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).updateById(captor.capture());
            assertThat(captor.getValue().getStatus()).isEqualTo("CHANGED_AFTER_SENT");
        }

        @Test
        @DisplayName("SENT中でハッシュ一致なら SENT のまま（更新なし）")
        void noChangeStaysSent() {
            String currentHash = service.computeSnapshotHash(service.loadMonthData(2026, 6));
            MonthlyTaxReport sent = report(1, "SENT");
            sent.setSourceSnapshotHash(currentHash);
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(sent);

            StatusResponse res = service.getStatus(2026, 6);

            assertThat(res.getStatus()).isEqualTo("SENT");
            assertThat(res.isCorrectionRequired()).isFalse();
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("旧3ファイル版は新しい税務項目の追加だけで送付後変更扱いにしない")
        void legacyThreeFileHashRemainsCompatible() {
            Slip slip = purchaseSlip(1, 1, "吉田", 1000);
            slip.setCustomerId(7L);
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                    SlipItem.builder().slipId(1L).lineNo(1).productName("銅A")
                            .taxMaterialClassification("UNCLASSIFIED")
                            .taxMaterialClassificationSource("LEGACY_UNCLASSIFIED").build()));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).address("埼玉県三郷市")
                            .invoiceRegistrationStatus("UNVERIFIED").build()));
            TaxReportService.MonthData data = service.loadMonthData(2026, 6);
            MonthlyTaxReport sent = report(1, "SENT");
            sent.setSourceSnapshotHash(service.computeLegacySnapshotHash(data));
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(sent);

            StatusResponse res = service.getStatus(2026, 6);

            assertThat(res.getStatus()).isEqualTo("SENT");
            assertThat(res.isContentStale()).isFalse();
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("スナップショットハッシュは伝票の状態変化で変わる（決定的シリアライズ）")
        void hashSensitivity() {
            Slip slip = purchaseSlip(1, 1, "吉田", 1000);
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            String h1 = service.computeSnapshotHash(service.loadMonthData(2026, 6));

            slip.setStatus("VOID");
            String h2 = service.computeSnapshotHash(service.loadMonthData(2026, 6));

            assertThat(h1).hasSize(64).isNotEqualTo(h2);
        }

        @Test
        @DisplayName("不正な月はエラー（400）")
        void invalidMonth() {
            assertThatThrownBy(() -> service.getStatus(2026, 13))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    // ================================================================
    // スナップショットハッシュ（CSV供給フィールドの網羅性）
    // ================================================================

    @Nested
    @DisplayName("スナップショットハッシュはCSVへ出力される全フィールドを含む")
    class SnapshotHashCoverageTests {

        private String hash() {
            return service.computeSnapshotHash(service.loadMonthData(2026, 6));
        }

        private Slip slipWithCustomer(long customerId) {
            Slip slip = purchaseSlip(1, 1, "吉田", 1000);
            slip.setCustomerId(customerId);
            return slip;
        }

        @Test
        @DisplayName("同一データからの2回計算は同一ハッシュ（新しい等値インスタンスでも決定的）")
        void stableAcrossComputations() {
            // 呼び出しごとに「新しいが等値な」オブジェクト群を返す —
            // ID同一性やMap反復順に依存しない決定性を証明する
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenAnswer(inv -> List.of(slipWithCustomer(7L)));
            when(slipItemMapper.findBySlipIds(anyList()))
                    .thenAnswer(inv -> List.of(
                            SlipItem.builder().slipId(1L).lineNo(1).productName("鉄くず")
                                    .netWeight(new BigDecimal("120.5"))
                                    .unitPrice(new BigDecimal("49"))
                                    .amount(new BigDecimal("5904")).build()));
            when(customerMapper.findByIdList(anyList()))
                    .thenAnswer(inv -> List.of(
                            Customer.builder().id(7L).invoiceRegistration("T6021001069224").build()));
            when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                    .thenAnswer(inv -> List.of(Shipment.builder().id(2L).status("confirmed")
                            .customerName("富山繫")
                            .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build()));
            when(shipmentItemMapper.findByShipmentIds(anyList()))
                    .thenAnswer(inv -> List.of(ShipmentItem.builder().shipmentId(2L).lineNo(1)
                            .productName("長尺").netWeight(new BigDecimal("9990"))
                            .agreedUnitPrice(new BigDecimal("50")).build()));

            assertThat(hash()).hasSize(64).isEqualTo(hash());
        }

        @Test
        @DisplayName("仕入先名（摘要のソース）の変更でハッシュが変わる")
        void customerNameChangesHash() {
            Slip slip = purchaseSlip(1, 1, "吉田", 1000);
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            String before = hash();

            slip.setCustomerName("杉山");  // 金額・状態・日付は同一のまま摘要だけ変わる編集
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("仕入明細の品目名（摘要のソース）の変更でハッシュが変わる")
        void slipItemProductNameChangesHash() {
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(purchaseSlip(1, 1, "吉田", 1000)));
            SlipItem item = SlipItem.builder().slipId(1L).lineNo(1).productName("鉄くず").build();
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(item));
            String before = hash();

            item.setProductName("銅A");
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("仕入明細の税務材質スナップショットと覆写監査の変更でハッシュが変わる")
        void slipItemTaxMaterialAuditChangesHash() {
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(purchaseSlip(1, 1, "吉田", 1000)));
            SlipItem item = SlipItem.builder().slipId(1L).lineNo(1).productName("銅A")
                    .taxMaterialClassification("UNCLASSIFIED")
                    .taxMaterialClassificationSource("LEGACY_UNCLASSIFIED").build();
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(item));
            String before = hash();

            item.setTaxMaterialOriginalClassification("UNCLASSIFIED");
            item.setTaxMaterialClassification("COPPER_BASED");
            item.setTaxMaterialClassificationSource("MANUAL_OVERRIDE");
            item.setTaxMaterialOverrideReason("分析結果で銅が重量の半分以上");
            item.setTaxMaterialOverriddenBy("operator");
            item.setTaxMaterialOverriddenAt(LocalDateTime.of(2026, 9, 1, 10, 30));
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("顧客の invoice_registration（フラグ列のソース）の変更でハッシュが変わる")
        void invoiceRegistrationChangesHash() {
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(slipWithCustomer(7L)));
            Customer customer = Customer.builder().id(7L).invoiceRegistration(null).build();
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(customer));
            String before = hash();

            customer.setInvoiceRegistration("T6021001069224");  // フラグ空 → 「T」に変わる編集
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("顧客の住所・支払条件・登録確認情報の変更でハッシュが変わる")
        void customerTaxEvidenceFieldsChangeHash() {
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(slipWithCustomer(7L)));
            Customer customer = Customer.builder().id(7L).address("埼玉県三郷市")
                    .defaultPaymentMethod("MONTHLY").closingDay(31).paymentDay(31)
                    .invoiceRegistrationStatus("UNVERIFIED").build();
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(customer));
            String before = hash();

            customer.setAddress("埼玉県三郷市1-2-3");
            customer.setInvoiceRegistrationStatus("VERIFIED_NOT_FOUND");
            customer.setInvoiceRegistrationVerifiedAt(LocalDateTime.of(2026, 9, 1, 10, 20));
            customer.setInvoiceRegistrationVerificationSource("MANUAL");
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("経費一覧の期首繰越（経費帳自走残高・P0-7）の変更でハッシュが変わる")
        void expenseOpeningBalanceChangesHash() {
            String before = hash();  // 過去の入金・経費なし → 期首0

            when(cashExpenseMapper.sumBeforeDate(LocalDate.of(2026, 6, 1)))
                    .thenReturn(new BigDecimal("8290"));
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("仕入用の現金補充も未締め・締め後変更警告に使う登録情報をハッシュする")
        void purchaseFloatDepositWarningFieldsChangeHash() {
            CashDeposit opening = CashDeposit.builder().id(7L)
                    .depositDate(LocalDate.of(2026, 6, 2))
                    .depositTime(LocalDateTime.of(2026, 6, 2, 7, 30))
                    .depositType("OPENING").amount(new BigDecimal("3190000"))
                    .createdAt(LocalDateTime.of(2026, 6, 2, 7, 31)).build();
            when(cashDepositMapper.findByDateRange(any(), any())).thenReturn(List.of(opening));
            String before = hash();

            opening.setCreatedAt(LocalDateTime.of(2026, 6, 2, 18, 1));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("経費補充（EXPENSE_FUND）の追加ではハッシュが変わる（CSVに載る入金は検知する）")
        void expenseFundDepositChangesHash() {
            String before = hash();

            when(cashDepositMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    CashDeposit.builder().id(11L).depositDate(LocalDate.of(2026, 6, 2))
                            .depositTime(LocalDateTime.of(2026, 6, 2, 9, 0))
                            .depositType("EXPENSE_FUND")
                            .amount(new BigDecimal("300000")).build()));
            assertThat(hash())
                    .as("経費一覧の借方が変われば『送信後変更』として検知されなければならない")
                    .isNotEqualTo(before);
        }

        @Test
        @DisplayName("経費の受控科目分類で未分類警告用ハッシュが変わる")
        void expenseAccountClassificationChangesHash() {
            CashExpense expense = CashExpense.builder().id(21L)
                    .expenseDate(LocalDate.of(2026, 6, 4))
                    .expenseTime(LocalDateTime.of(2026, 6, 4, 12, 0))
                    .categoryName("消耗品費").amount(new BigDecimal("5000"))
                    .accountId(null).build();
            when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(expense));
            String before = hash();

            expense.setAccountId(9L);

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("入金・経費の登録時刻で締め後変更警告用ハッシュが変わる")
        void ledgerEntryCreationTimeChangesHash() {
            CashDeposit deposit = CashDeposit.builder().id(22L)
                    .depositDate(LocalDate.of(2026, 6, 4))
                    .depositTime(LocalDateTime.of(2026, 6, 4, 11, 0))
                    .depositType("EXPENSE_FUND").amount(new BigDecimal("30000"))
                    .createdAt(LocalDateTime.of(2026, 6, 4, 11, 1)).build();
            CashExpense expense = CashExpense.builder().id(23L)
                    .expenseDate(LocalDate.of(2026, 6, 4))
                    .expenseTime(LocalDateTime.of(2026, 6, 4, 12, 0))
                    .categoryName("消耗品費").amount(new BigDecimal("5000"))
                    .createdAt(LocalDateTime.of(2026, 6, 4, 12, 1)).build();
            when(cashDepositMapper.findByDateRange(any(), any())).thenReturn(List.of(deposit));
            when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(expense));
            String before = hash();

            deposit.setCreatedAt(LocalDateTime.of(2026, 6, 4, 18, 1));
            String afterDeposit = hash();
            assertThat(afterDeposit).isNotEqualTo(before);

            expense.setCreatedAt(LocalDateTime.of(2026, 6, 4, 18, 2));
            assertThat(hash()).isNotEqualTo(afterDeposit);
        }

        @Test
        @DisplayName("経費CSV対象外の仕入用入金でも未締め・締め後変更警告用ハッシュが変わる")
        void nonExpenseLedgerDepositChangesWarningHash() {
            String before = hash();
            when(cashDepositMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    CashDeposit.builder().id(24L)
                            .depositDate(LocalDate.of(2026, 6, 5))
                            .depositTime(LocalDateTime.of(2026, 6, 5, 9, 0))
                            .depositType("OPENING").amount(new BigDecimal("100000"))
                            .createdAt(LocalDateTime.of(2026, 6, 5, 9, 1)).build()));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("出荷明細（売上行のソース: 品名/重量/単価）の変更でハッシュが変わる")
        void shipmentItemChangesHash() {
            when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(Shipment.builder().id(2L).status("confirmed")
                            .customerName("富山繫")
                            .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build()));
            ShipmentItem item = ShipmentItem.builder().shipmentId(2L).lineNo(1)
                    .productName("長尺").netWeight(new BigDecimal("9990"))
                    .agreedUnitPrice(new BigDecimal("50")).build();
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));
            String before = hash();

            item.setFinalWeight(new BigDecimal("9500"));  // 確定重量の追記
            String afterWeight = hash();
            assertThat(afterWeight).isNotEqualTo(before);

            item.setFinalUnitPrice(new BigDecimal("51"));  // 確定単価の追記
            assertThat(hash()).isNotEqualTo(afterWeight);
        }

        @Test
        @DisplayName("得意先名（売上の第12フィールド）の変更でハッシュが変わる")
        void shipmentCustomerNameChangesHash() {
            Shipment shipment = Shipment.builder().id(2L).status("confirmed")
                    .customerName("富山繫")
                    .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            String before = hash();

            shipment.setCustomerName("神田商事");
            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("派生元売上伝票の計上確定時刻の変更でハッシュが変わる")
        void saleParentConfirmationChangesHash() {
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(
                    Shipment.builder().id(2L).slipId(9L).status("confirmed")
                            .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build()));
            Slip parent = Slip.builder().id(9L).status("SAVED").taxRate(new BigDecimal("10.0")).build();
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(parent));
            String before = hash();

            parent.setSaleConfirmedAt(LocalDateTime.of(2026, 6, 3, 10, 0));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("下書き売上除外のサンプル伝票番号変更でハッシュが変わる")
        void draftSaleParentSlipNumberChangesHash() {
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(
                    Shipment.builder().id(2L).slipId(9L).status("confirmed")
                            .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build()));
            Slip parent = Slip.builder().id(9L).slipNo(38009).status("SAVED").build();
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(parent));
            String before = hash();

            parent.setSlipNo(38010);

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("派生元売上伝票の税率の変更でハッシュが変わる")
        void saleParentTaxRateChangesHash() {
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(
                    Shipment.builder().id(2L).slipId(9L).status("confirmed")
                            .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build()));
            Slip parent = Slip.builder().id(9L).status("LEDGER_CONFIRMED")
                    .saleConfirmedAt(LocalDateTime.of(2026, 6, 3, 10, 0))
                    .taxRate(new BigDecimal("10.0")).build();
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(parent));
            String before = hash();

            parent.setTaxRate(new BigDecimal("8.0"));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("日次締めの追加で警告メタデータ用ハッシュが変わる")
        void dailyCloseChangesHash() {
            String before = hash();
            when(dailyCashCountMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    DailyCashCount.builder()
                            .id(41L).countDate(LocalDate.of(2026, 6, 3))
                            .openingBalance(new BigDecimal("1000"))
                            .countedTotal(new BigDecimal("900"))
                            .closedAt(LocalDateTime.of(2026, 6, 3, 18, 0)).build()));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("対象月最初の日次締めより前の直近締め変更でハッシュが変わる")
        void previousDailyCloseChangesHash() {
            when(dailyCashCountMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    DailyCashCount.builder()
                            .id(41L).countDate(LocalDate.of(2026, 6, 3))
                            .openingBalance(new BigDecimal("1000"))
                            .countedTotal(new BigDecimal("900")).build()));
            DailyCashCount previous = DailyCashCount.builder()
                    .id(40L).countDate(LocalDate.of(2026, 5, 31))
                    .countedTotal(new BigDecimal("1000")).build();
            when(dailyCashCountMapper.findLatestBefore(LocalDate.of(2026, 6, 3)))
                    .thenReturn(previous);
            String before = hash();

            previous.setCountedTotal(new BigDecimal("1200"));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("未払買掛金の追加で警告メタデータ用ハッシュが変わる")
        void unpaidPayableChangesHash() {
            String before = hash();
            when(purchasePayableMapper.findUnpaidInPeriod(any(), any())).thenReturn(List.of(
                    PurchasePayable.builder().id(51L).slipId(1L)
                            .amount(new BigDecimal("10000"))
                            .paidAmount(new BigDecimal("3000"))
                            .status("PARTIAL").build()));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    Slip.builder().id(1L).slipNo(38001).build()));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("異常年クエリ結果の追加で警告メタデータ用ハッシュが変わる")
        void futureYearAnomalyChangesHash() {
            String before = hash();
            when(slipMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(
                    Slip.builder().id(61L).slipNo(38061)
                            .transactionDate(LocalDateTime.of(2027, 6, 2, 9, 0))
                            .createdAt(LocalDateTime.of(2026, 6, 2, 9, 0)).build()));

            assertThat(hash()).isNotEqualTo(before);
        }

        @Test
        @DisplayName("派生出荷のない売鉄クエリ結果の追加で警告メタデータ用ハッシュが変わる")
        void saleWithoutShipmentChangesHash() {
            String before = hash();
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(
                    Slip.builder().id(71L).slipNo(38071).status("LEDGER_CONFIRMED")
                            .transactionDate(LocalDateTime.of(2026, 6, 7, 9, 0))
                            .totalAmount(new BigDecimal("40000")).build()));

            assertThat(hash()).isNotEqualTo(before);
        }
    }

    // ================================================================
    // 生成・バージョン・修正版
    // ================================================================

    @Nested
    @DisplayName("生成とバージョン管理")
    class GenerateTests {

        @Test
        @DisplayName("初回生成: version 1 / GENERATED / 7ファイル保存 / チェック16件返却")
        void firstGenerate() {
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, null, "大王");

            assertThat(res.getReportId()).isEqualTo(99L);
            assertThat(res.getVersion()).isEqualTo(1);
            assertThat(res.getStatus()).isEqualTo("GENERATED");
            // 売上単位不明と、下書き由来売上・未払買掛・空月まで含む固定契約。
            assertThat(res.getChecks()).hasSize(21);  // +2: 仕入先住所が空 / 銅を含む仕入で住所が空（扣税・裁定 11-2）・+1: 材質未確認（裁定 207）・+1: 前の版の後に直した売鉄伝票（裁定 261）
            assertThat(res.getFiles()).extracting(FileInfo::getFileType)
                    .containsExactlyInAnyOrder("PURCHASE", "SALES", "EXPENSE",
                            "PURCHASE_TAX_BASIS", "TRANSITIONAL_RELIEF", "ZIP",
                            "PENDING_OUTBOUND", "VOIDED_PURCHASE");
            // 社名が空 → 短い名前（V237 が入れた仁和商事）、修正版マーカーなし
            assertThat(res.getFiles()).extracting(FileInfo::getFileName)
                    .contains("202606_仁和商事_仕入記録.csv", "202606_仁和商事_売上記録.csv",
                            "202606_仁和商事_経費一覧.csv", "202606_仁和商事_仕入税額根拠.csv",
                            "202606_仁和商事_経過措置適用一覧.csv",
                            "202606_仁和商事_税理士提出.zip",
                            "202606_仁和商事_待確認出荷一覧.csv", "202606_仁和商事_作廃仕入一覧.csv");

            ArgumentCaptor<MonthlyTaxReport> captor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).insert(captor.capture());
            MonthlyTaxReport saved = captor.getValue();
            assertThat(saved.getYearMonth()).isEqualTo("2026-06");
            assertThat(saved.getCheckResultJson()).contains("ANOMALOUS_DATE");
            assertThat(saved.getSourceSnapshotHash()).hasSize(64);
            assertThat(saved.getOperatorName()).isEqualTo("大王");
        }

        @Test
        @DisplayName("🔴 経過措置適用一覧は「実際に差し引いた伝票」だけ（扣税・裁定 11-3）")
        void transitionalReliefListsOnlyDeductedSlips() {
            stubReportInsertAssignsId();
            Slip deducted = Slip.builder().id(1L).slipNo(90026)
                    .transactionDate(LocalDateTime.of(2026, 6, 10, 10, 0))
                    .customerName("佐藤").plateNo("4321")
                    .slipType("PURCHASE").status("LEDGER_CONFIRMED").paymentMethod("CASH")
                    .totalAmount(new BigDecimal("144880")).taxAmount(new BigDecimal("13171"))
                    .infoProvisionStatus("NOT_PROVIDED").transitionalRate(80)
                    .deductionAmount(2635L).build();
            // 「未提供だったが引かなかった」（当店都合＝会社が負担・裁定 44-3）。
            // 🔴 これが混ざると、税理士が「経過措置を適用した」と読んで申告を誤る
            Slip notDeducted = Slip.builder().id(2L).slipNo(90027)
                    .transactionDate(LocalDateTime.of(2026, 6, 11, 10, 0))
                    .customerName("鈴木").plateNo("88")
                    .slipType("PURCHASE").status("LEDGER_CONFIRMED").paymentMethod("CASH")
                    .totalAmount(new BigDecimal("50000")).taxAmount(new BigDecimal("4545"))
                    .infoProvisionStatus("NOT_PROVIDED").deductionAmount(0L).build();
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(deducted, notDeducted));

            service.generate(2026, 6, true, null, "大王");

            MonthlyTaxReportFile relief = capturedFiles().stream()
                    .filter(f -> "TRANSITIONAL_RELIEF".equals(f.getFileType())).findFirst().orElseThrow();
            byte[] bytes = relief.getContent();
            String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
            List<String> lines = text.lines().toList();

            assertThat(lines).as("見出し + 1 行だけ").hasSize(2);
            assertThat(lines.get(1)).startsWith("90026,2026-06-10,佐藤,4321,144880,147515,80%,");
            assertThat(text).as("🔴 引かなかった伝票は載せない").doesNotContain("90027");
        }

        private com.scrapmetalrecycling.dto.TransferFeeExpenseRow fee(int day, long amount, int slipNo) {
            return com.scrapmetalrecycling.dto.TransferFeeExpenseRow.builder()
                    .paymentDate(java.time.LocalDate.of(2026, 6, day)).amount(BigDecimal.valueOf(amount))
                    .paymentId(7L).allocationId((long) slipNo).slipNo(slipNo).buyerName("大和金属").build();
        }

        @Test
        @DisplayName("🔴 振込手数料一覧（裁定 275）: 手数料が在る月だけ 1 本足して ZIP にも入れる・経費一覧（小口現金）には入れない")
        void transferFeeCsvOnlyInMonthsWithFees() throws Exception {
            stubReportInsertAssignsId();
            when(paymentAllocationMapper.findTransferFeesByPaymentDate(any(), any()))
                    .thenReturn(List.of(fee(5, 660, 100201), fee(20, 440, 100202)));

            GenerateResponse res = service.generate(2026, 6, false, null, "大王");

            assertThat(res.getFiles()).extracting(FileInfo::getFileName).contains("202606_仁和商事_振込手数料一覧.csv");
            MonthlyTaxReportFile file = capturedFiles().stream()
                    .filter(f -> "TRANSFER_FEE".equals(f.getFileType())).findFirst().orElseThrow();
            byte[] bytes = file.getContent();
            List<String> lines = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8).lines().toList();
            assertThat(lines).containsExactly(
                    "入金日,買主,伝票番号,金額,勘定科目,摘要",
                    "2026-06-05,大和金属,100201,660,支払手数料," + TaxReportCsvGenerator.TRANSFER_FEE_NOTE,
                    "2026-06-20,大和金属,100202,440,支払手数料," + TaxReportCsvGenerator.TRANSFER_FEE_NOTE);

            MonthlyTaxReportFile expense = capturedFiles().stream()
                    .filter(f -> "EXPENSE".equals(f.getFileType())).findFirst().orElseThrow();
            assertThat(new String(expense.getContent(), StandardCharsets.UTF_8))
                    .as("🔴 小口現金の帳簿の写しに現金外の手数料を混ぜない（差引残高が狂う）")
                    .doesNotContain("振込手数料").doesNotContain("支払手数料");

            byte[] zip = capturedFiles().stream().filter(f -> "ZIP".equals(f.getFileType()))
                    .findFirst().orElseThrow().getContent();
            java.util.Map<String, byte[]> entries = new java.util.LinkedHashMap<>();
            try (java.util.zip.ZipInputStream zis = new java.util.zip.ZipInputStream(
                    new java.io.ByteArrayInputStream(zip), StandardCharsets.UTF_8)) {
                java.util.zip.ZipEntry e;
                while ((e = zis.getNextEntry()) != null) {
                    entries.put(e.getName(), zis.readAllBytes());
                }
            }
            assertThat(entries.keySet()).containsExactly(
                    "202606_仁和商事_仕入記録.csv", "202606_仁和商事_売上記録.csv",
                    "202606_仁和商事_経費一覧.csv", "202606_仁和商事_仕入税額根拠.csv",
                    "202606_仁和商事_経過措置適用一覧.csv", "202606_仁和商事_振込手数料一覧.csv");
            assertThat(entries.get("202606_仁和商事_振込手数料一覧.csv")).as("ZIP の中身と単体の BLOB は同じバイト").isEqualTo(bytes);
        }

        @Test
        @DisplayName("🔴 指紋: 手数料の無い月はこの便の前と同じ式（送付済みの月を CHANGED_AFTER_SENT へ落とさない）・在れば変わる")
        void snapshotHashIgnoresTransferFeesOnlyWhenThereAreNone() throws Exception {
            TaxReportService.MonthData empty = service.loadMonthData(2026, 6);
            assertThat(service.transferFeeSource(empty)).isEmpty();
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            String before = java.util.HexFormat.of().formatHex(md.digest(
                    (service.snapshotSource(empty, true) + service.purchaseRowSource(empty)).getBytes(StandardCharsets.UTF_8)));
            assertThat(service.computeSnapshotHash(empty)).as("手数料なし ＝ 旧い式と 1 文字も違わない").isEqualTo(before);

            when(paymentAllocationMapper.findTransferFeesByPaymentDate(any(), any())).thenReturn(List.of(fee(5, 660, 100201)));
            String withFee = service.computeSnapshotHash(service.loadMonthData(2026, 6));
            assertThat(withFee).as("生成後に手数料で締めた → 送付済みなら送付後に変更").isNotEqualTo(before);
            when(paymentAllocationMapper.findTransferFeesByPaymentDate(any(), any())).thenReturn(List.of(fee(5, 550, 100201)));
            assertThat(service.computeSnapshotHash(service.loadMonthData(2026, 6))).as("額が変わっても変わる").isNotEqualTo(withFee);
        }

        @Test
        @DisplayName("生成時の売上出荷件数をチェック結果メタデータに凍結する")
        void persistsImmutableSalesShipmentCount() {
            stubReportInsertAssignsId();
            Shipment shipment = Shipment.builder().id(2L).slipId(9L).status("confirmed")
                    .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    Slip.builder().id(9L).status("LEDGER_CONFIRMED")
                            .saleConfirmedAt(LocalDateTime.of(2026, 6, 3, 10, 0))
                            .taxRate(new BigDecimal("10.0")).build()));

            service.generate(2026, 6, false, null, "大王");

            ArgumentCaptor<MonthlyTaxReport> captor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).insert(captor.capture());
            assertThat(captor.getValue().getCheckResultJson())
                    .contains("\"checks\"").contains("\"salesShipmentCount\":1");
        }

        @Test
        @DisplayName("保存されるCSVはBOM+LF形式で、仕入記録には伝票行が入る")
        void persistedCsvContent() {
            stubReportInsertAssignsId();
            Slip slip = purchaseSlip(1, 1, "吉田", 8866);
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                    SlipItem.builder().slipId(1L).lineNo(1).productName("鉄くず").build()));
            // WARNING(未締め日等)を force で通過
            GenerateResponse res = service.generate(2026, 6, true, null, "大王");
            assertThat(res.getVersion()).isEqualTo(1);

            MonthlyTaxReportFile purchase = capturedFiles().stream()
                    .filter(f -> "PURCHASE".equals(f.getFileType())).findFirst().orElseThrow();
            byte[] bytes = purchase.getContent();
            assertThat(bytes[0] & 0xFF).isEqualTo(0xEF);
            String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
            String dataLine = text.lines().filter(line -> line.startsWith("8,6,1,")).findFirst().orElseThrow();
            // 便6 E-3（裁定 11-1）で客の 7 欄が付き 13 → 20 列。先頭 13 列は一字も動かない
            assertThat(dataLine.split(",", -1)).hasSize(20);
            assertThat(dataLine).startsWith("8,6,1,吉田 鉄くず仕入,,8866 ,-8866 ,,,")
                    .contains(",UNVERIFIED,");
            // 本番既定: 末尾空行アーティファクトなし
            assertThat(text).doesNotContain(",,,,,,,,,\n年");
            assertThat(text.split("\n", -1)).hasSize(4);  // ヘッダー+期首+1行+末尾LF後の空
        }

        @Test
        @DisplayName("確認事項があっても生成し、正式ZIPは提出用4 CSVだけに固定する")
        void confirmationIssuesDoNotChangeFormalZipContents() {
            Slip bad = purchaseSlip(1, 1, "吉田", 0);
            bad.setTotalAmount(null);
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(bad));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, true, null, "大王");

            assertThat(res.getStatus()).isEqualTo("GENERATED");
            byte[] zip = capturedFiles().stream()
                    .filter(f -> "ZIP".equals(f.getFileType()))
                    .findFirst().orElseThrow().getContent();
            java.util.List<String> names = new java.util.ArrayList<>();
            try (java.util.zip.ZipInputStream zis = new java.util.zip.ZipInputStream(
                    new java.io.ByteArrayInputStream(zip), java.nio.charset.StandardCharsets.UTF_8)) {
                java.util.zip.ZipEntry e;
                while ((e = zis.getNextEntry()) != null) names.add(e.getName());
            } catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
            assertThat(names).containsExactly(
                    "202606_仁和商事_仕入記録.csv",
                    "202606_仁和商事_売上記録.csv",
                    "202606_仁和商事_経費一覧.csv",
                    "202606_仁和商事_仕入税額根拠.csv",
                    "202606_仁和商事_経過措置適用一覧.csv");
        }

        @Test
        @DisplayName("WARNING があっても force 有無に関わらず生成できる（業主決定でブロック廃止）")
        void warningNeedsForce() {
            // 未記帳(SAVED)の仕入伝票 → LEDGER_UNCONFIRMED / MISSING_DAILY_CLOSE (WARNING)
            Slip slip = purchaseSlip(1, 1, "吉田", 1000);
            slip.setStatus("SAVED");
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, null, "大王");
            assertThat(res.getStatus()).isEqualTo("GENERATED");
        }

        @Test
        @DisplayName("派生出荷が無い販売伝票は force=true でも生成を止める")
        void missingSaleAlwaysBlocksGeneration() {
            Slip sale = Slip.builder().id(71L).slipNo(38071).status("LEDGER_CONFIRMED")
                    .slipType("SALE").transactionDate(LocalDateTime.of(2026, 6, 7, 9, 0))
                    .totalAmount(new BigDecimal("40000")).build();
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(sale));

            assertThatThrownBy(() -> service.generate(2026, 6, true, null, "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("38071")
                    .hasMessageContaining("派生出荷");
            verify(reportMapper, never()).insert(any(MonthlyTaxReport.class));
            verify(fileMapper, never()).insert(any(MonthlyTaxReportFile.class));
        }

        @Test
        @DisplayName("既存GENERATED月の再生成はバージョン+1（未送付なので理由不要・修正版マーカーなし）")
        void regenerateBumpsVersion() {
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(1, "GENERATED"));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, null, "大王");

            assertThat(res.getVersion()).isEqualTo(2);
            assertThat(res.getStatus()).isEqualTo("GENERATED");
            assertThat(res.getFiles()).extracting(FileInfo::getFileName)
                    .noneMatch(n -> n.contains("修正版"));

            ArgumentCaptor<MonthlyTaxReport> reportCaptor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).insert(reportCaptor.capture());
            MonthlyTaxReport regenerated = reportCaptor.getValue();
            assertThat(regenerated.getReviewedAt()).isNull();
            assertThat(regenerated.getReviewedBy()).isNull();
            assertThat(regenerated.getReviewedZipSha256()).isNull();

            MonthlyTaxReportFile regeneratedZip = capturedFiles().stream()
                    .filter(file -> "ZIP".equals(file.getFileType()))
                    .findFirst().orElseThrow();
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(regenerated);
            when(fileMapper.findMetaByReportId(99L)).thenReturn(List.of());
            when(fileMapper.findByReportIdAndType(99L, "ZIP")).thenReturn(regeneratedZip);

            StatusResponse newest = service.getStatus(2026, 6);
            assertThat(newest.getVersion()).isEqualTo(2);
            assertThat(newest.getReviewedAt()).isNull();
            assertThat(newest.isCanSend()).isFalse();
        }

        @Test
        @DisplayName("送付前でも、前の版の後に直した売鉄伝票が在れば訂正理由が要る（400・枚数を言う・何も保存しない）")
        void correctedSalesRequireReasonEvenBeforeSent() {
            MonthlyTaxReport previous = report(1, "GENERATED");
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(previous);
            when(reportMapper.findSaleSlipNosChangedAfter(any(), any(), eq(previous.getGeneratedAt())))
                    .thenReturn(List.of(38011, 38012));

            for (String blank : new String[] {null, "", "  "}) {
                assertThatThrownBy(() -> service.generate(2026, 6, false, blank, "大王"))
                        .as("reason=[" + blank + "]")
                        .isInstanceOf(IllegalArgumentException.class)
                        .hasMessageContaining("2 枚")
                        .hasMessageContaining("correctionReason");
            }
            verify(reportMapper, never()).insert(any(MonthlyTaxReport.class));
            verify(fileMapper, never()).insert(any(MonthlyTaxReportFile.class));
        }

        @Test
        @DisplayName("送付前の訂正: 理由を保存するが、状態は GENERATED のまま・ファイル名に「修正版」を付けない")
        void correctedSalesStoreReasonWithoutCorrectionMarker() {
            MonthlyTaxReport previous = report(1, "GENERATED");
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(previous);
            when(reportMapper.findSaleSlipNosChangedAfter(any(), any(), eq(previous.getGeneratedAt())))
                    .thenReturn(List.of(38011));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, "仕切書に合わせて No.38011 を直した", "大王");

            assertThat(res.getVersion()).isEqualTo(2);
            assertThat(res.getStatus()).isEqualTo("GENERATED");
            assertThat(res.getFiles()).extracting(FileInfo::getFileName).noneMatch(n -> n.contains("修正版"));
            ArgumentCaptor<MonthlyTaxReport> captor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).insert(captor.capture());
            assertThat(captor.getValue().getCorrectionReason()).isEqualTo("仕切書に合わせて No.38011 を直した");
        }

        @Test
        @DisplayName("直した売鉄伝票が無い送付前の再生成は、理由を送られても保存しない（従来どおり）")
        void reasonIsNotStoredWhenNotRequired() {
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(1, "GENERATED"));
            stubReportInsertAssignsId();

            service.generate(2026, 6, false, "念のため", "大王");

            ArgumentCaptor<MonthlyTaxReport> captor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).insert(captor.capture());
            assertThat(captor.getValue().getCorrectionReason()).isNull();
        }

        @Test
        @DisplayName("SENT/CHANGED_AFTER_SENT/CORRECTION_GENERATED からの再生成は correctionReason 必須（400）")
        void correctionPhaseRequiresReason() {
            for (String status : List.of("SENT", "CHANGED_AFTER_SENT", "CORRECTION_GENERATED")) {
                when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(1, status));
                assertThatThrownBy(() -> service.generate(2026, 6, false, null, "大王"))
                        .as("status=" + status)
                        .isInstanceOf(IllegalArgumentException.class)
                        .hasMessageContaining("correctionReason");
                assertThatThrownBy(() -> service.generate(2026, 6, false, "  ", "大王"))
                        .as("blank reason, status=" + status)
                        .isInstanceOf(IllegalArgumentException.class);
            }
            verify(reportMapper, never()).insert(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("送付後の修正版生成: v2 / CORRECTION_GENERATED / ファイル名に_修正版v2 / 理由を保存")
        void correctionGenerate() {
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(1, "SENT"));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, "6/15の伝票金額修正のため", "大王");

            assertThat(res.getVersion()).isEqualTo(2);
            assertThat(res.getStatus()).isEqualTo("CORRECTION_GENERATED");
            assertThat(res.getFiles()).extracting(FileInfo::getFileName)
                    .contains("202606_仁和商事_仕入記録_修正版v2.csv",
                            "202606_仁和商事_売上記録_修正版v2.csv",
                            "202606_仁和商事_経費一覧_修正版v2.csv",
                            "202606_仁和商事_税理士提出_修正版v2.zip");

            ArgumentCaptor<MonthlyTaxReport> captor = ArgumentCaptor.forClass(MonthlyTaxReport.class);
            verify(reportMapper).insert(captor.capture());
            assertThat(captor.getValue().getCorrectionReason()).isEqualTo("6/15の伝票金額修正のため");
            assertThat(captor.getValue().getStatus()).isEqualTo("CORRECTION_GENERATED");
        }

        @Test
        @DisplayName("会社設定があればファイル名の社名に使う")
        void companyNameFromSettings() {
            when(companySettingsMapper.selectList(null)).thenReturn(List.of(
                    CompanySettings.builder().companyName("テスト商事").build()));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, null, "大王");
            assertThat(res.getFiles()).extracting(FileInfo::getFileName)
                    .contains("202606_テスト商事_仕入記録.csv");
        }

        @Test
        @DisplayName("同時生成の競合（UNIQUE衝突）は409相当のIllegalStateへ変換し、ファイル行は保存しない")
        void concurrentGenerateMapsToConflict() {
            when(reportMapper.insert(any(MonthlyTaxReport.class)))
                    .thenThrow(new org.springframework.dao.DuplicateKeyException(
                            "uk_tax_report_month_version"));

            assertThatThrownBy(() -> service.generate(2026, 6, false, null, "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("同月のレポートが同時に生成されました");
            // レポート行の挿入が失敗した時点で終了 — ファイル行は1件も永続化しない
            // （本番は @Transactional によりロールバックで担保）
            verify(fileMapper, never()).insert(any(MonthlyTaxReportFile.class));
        }

        @Test
        @DisplayName("翌年に作成された正当な翌年同月データが存在しても過去月の再生成は成功する")
        void regenerateOldMonthWithLegitimateNextYearData() {
            // 2027年6月の正当データ（2027年作成）— 旧実装ではこれがERRORとなり
            // 2026年6月の修正版生成を永久にブロックしていた
            Slip legitSlip = purchaseSlip(50, 2, "吉田", 1000);
            legitSlip.setTransactionDate(LocalDateTime.of(2027, 6, 2, 10, 0));
            legitSlip.setCreatedAt(LocalDateTime.of(2027, 6, 2, 10, 0));
            when(slipMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(legitSlip));
            Shipment legitShipment = Shipment.builder().id(60L).status("confirmed")
                    .customerName("富山繫")
                    .shipmentDate(LocalDateTime.of(2027, 6, 3, 9, 0))
                    .createdAt(LocalDateTime.of(2027, 6, 3, 9, 0)).build();
            when(shipmentMapper.findFutureYearAnomalies(2026, 6)).thenReturn(List.of(legitShipment));

            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(1, "SENT"));
            stubReportInsertAssignsId();

            GenerateResponse res = service.generate(2026, 6, false, "翌年データ混在時の修正版", "大王");
            assertThat(res.getVersion()).isEqualTo(2);
            assertThat(res.getStatus()).isEqualTo("CORRECTION_GENERATED");
        }
    }

    // ================================================================
    // 送付済みマーク
    // ================================================================

    @Nested
    @DisplayName("送付済みマーク（mark-sent）")
    class MarkSentTests {

        private final byte[] purchaseBytes = TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 0);
        private final byte[] salesBytes = TaxReportCsvGenerator.generateSalesCsv(List.of());
        private final byte[] expenseBytes = TaxReportCsvGenerator.generateExpenseCsv(
                0, List.of(), TaxReportCsvGenerator.ExpenseArtifacts.production());
        private final byte[] zipBytes = TaxReportService.buildZip(java.util.Map.of(
                "purchase.csv", purchaseBytes, "sales.csv", salesBytes, "expense.csv", expenseBytes));

        private MonthlyTaxReport reviewedReport(int version, String status) {
            MonthlyTaxReport latest = report(version, status);
            latest.setSourceSnapshotHash(service.computeSnapshotHash(service.loadMonthData(2026, 6)));
            latest.setReviewedAt(LocalDateTime.of(2026, 7, 1, 10, 0));
            latest.setReviewedBy("大王");
            latest.setReviewedZipSha256(Sha256.hex(zipBytes));
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(latest);
            when(fileMapper.findByReportIdAndType(10L, "ZIP")).thenReturn(
                    MonthlyTaxReportFile.builder().fileType("ZIP").fileName("report.zip")
                            .content(zipBytes).build());
            when(fileMapper.findByReportIdAndType(10L, "PURCHASE")).thenReturn(
                    MonthlyTaxReportFile.builder().fileType("PURCHASE").fileName("purchase.csv")
                            .content(purchaseBytes).build());
            when(fileMapper.findByReportIdAndType(10L, "SALES")).thenReturn(
                    MonthlyTaxReportFile.builder().fileType("SALES").fileName("sales.csv")
                            .content(salesBytes).build());
            when(fileMapper.findByReportIdAndType(10L, "EXPENSE")).thenReturn(
                    MonthlyTaxReportFile.builder().fileType("EXPENSE").fileName("expense.csv")
                            .content(expenseBytes).build());
            return latest;
        }

        @Test
        @DisplayName("GENERATED から SENT へ遷移し sentAt を返す")
        void markSentFromGenerated() {
            MonthlyTaxReport latest = reviewedReport(1, "GENERATED");

            LocalDateTime sentAt = service.markSent(2026, 6, 1, Sha256.hex(zipBytes), "大王");

            assertThat(sentAt).isNotNull();
            assertThat(latest.getStatus()).isEqualTo("SENT");
            assertThat(latest.getSentAt()).isEqualTo(sentAt);
            verify(reportMapper).updateById(latest);
        }

        @Test
        @DisplayName("CORRECTION_GENERATED からも SENT にできる")
        void markSentFromCorrectionGenerated() {
            MonthlyTaxReport latest = reviewedReport(2, "CORRECTION_GENERATED");
            assertThat(service.markSent(2026, 6, 2, Sha256.hex(zipBytes), "大王")).isNotNull();
            assertThat(latest.getStatus()).isEqualTo("SENT");
        }

        @Test
        @DisplayName("未生成・SENT・CHANGED_AFTER_SENT からは 409（IllegalState）")
        void markSentGuards() {
            assertThatThrownBy(() -> service.markSent(2026, 6, 1, Sha256.hex(zipBytes), "大王"))
                    .isInstanceOf(IllegalStateException.class);

            for (String status : List.of("SENT", "CHANGED_AFTER_SENT")) {
                reviewedReport(1, status);
                assertThatThrownBy(() -> service.markSent(
                        2026, 6, 1, Sha256.hex(zipBytes), "大王"))
                        .as("status=" + status)
                        .isInstanceOf(IllegalStateException.class)
                        .hasMessageContaining("ステータス");
            }
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("レビュー済み旧版でも売上欠落があれば送付済みにできない")
        void markSentRejectsMissingSaleInReport() {
            Slip missingSale = Slip.builder().id(71L).slipNo(38071).status("LEDGER_CONFIRMED")
                    .slipType("SALE").transactionDate(LocalDateTime.of(2026, 6, 7, 9, 0))
                    .totalAmount(new BigDecimal("40000")).build();
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(missingSale));
            reviewedReport(1, "GENERATED");

            assertThatThrownBy(() -> service.markSent(
                    2026, 6, 1, Sha256.hex(zipBytes), "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("38071")
                    .hasMessageContaining("派生出荷");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }
    }

    // ================================================================
    // ファイルダウンロード
    // ================================================================

    @Nested
    @DisplayName("ファイルダウンロード")
    class FileTests {

        @Test
        @DisplayName("最新版のファイルを返す（ZIP判定込み）")
        void latestFile() {
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(2, "GENERATED"));
            when(fileMapper.findByReportIdAndType(10L, "ZIP")).thenReturn(
                    MonthlyTaxReportFile.builder().fileName("202606_仁和商事_税理士提出.zip")
                            .content(new byte[]{1, 2}).fileType("ZIP").build());

            TaxReportService.FileDownload dl = service.getFile(2026, 6, "ZIP", null);
            assertThat(dl.fileName()).endsWith(".zip");
            assertThat(dl.zip()).isTrue();
            assertThat(dl.content()).containsExactly(1, 2);
        }

        @Test
        @DisplayName("?version= 指定はそのバージョン厳守、存在しなければ404")
        void versionSpecific() {
            when(reportMapper.findByYearMonthAndVersion("2026-06", 1)).thenReturn(report(1, "SENT"));
            when(fileMapper.findByReportIdAndType(10L, "SALES")).thenReturn(
                    MonthlyTaxReportFile.builder().fileName("202606_仁和商事_売上記録.csv")
                            .content(new byte[]{9}).fileType("SALES").build());

            assertThat(service.getFile(2026, 6, "SALES", 1).zip()).isFalse();

            assertThatThrownBy(() -> service.getFile(2026, 6, "SALES", 3))
                    .isInstanceOf(ResourceNotFoundException.class);
        }

        @Test
        @DisplayName("未生成の月・不正な種別はエラー")
        void fileGuards() {
            assertThatThrownBy(() -> service.getFile(2026, 6, "SALES", null))
                    .isInstanceOf(ResourceNotFoundException.class);
            assertThatThrownBy(() -> service.getFile(2026, 6, "HACK", null))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    // ================================================================
    // メール草稿・履歴
    // ================================================================

    @Nested
    @DisplayName("メール草稿と履歴")
    class MailAndHistoryTests {

        @Test
        @DisplayName("件名は「{Y}年{M}月 {社名} 月次資料」、宛先は税理士提出資料の専用設定")
        void mailDraft() {
            when(notificationSettingsMapper.selectFirst()).thenReturn(
                    NotificationSettings.builder().taxReportEmailTo("tax@example.com").build());

            MailDraft draft = service.mailDraft(2026, 6);

            assertThat(draft.getSubject()).isEqualTo("2026年6月 仁和商事 月次資料");
            assertThat(draft.getTo()).isEqualTo("tax@example.com");
            assertThat(draft.getCc()).isEmpty();
            // 未生成（latest=null）はマーカー無しの想定名を出す
            assertThat(draft.getBody())
                    .contains("2026年6月分")
                    .contains("202606_仁和商事_仕入記録.csv")
                    .contains("202606_仁和商事_売上記録.csv")
                    .contains("202606_仁和商事_経費一覧.csv");
        }

        @Test
        @DisplayName("設定なしでも空宛先で草稿を返す（フロントで入力可能）")
        void mailDraftWithoutSettings() {
            MailDraft draft = service.mailDraft(2026, 6);
            assertThat(draft.getTo()).isEmpty();
            assertThat(draft.getCc()).isEmpty();
        }

        @Test
        @DisplayName("生成済みならメール本文はZIPの中身（仕入/売上/経費のみ）を列挙する — 付随CSVは載せない")
        void mailDraftListsPersistedFiles() {
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(2, "CORRECTION_GENERATED"));
            when(fileMapper.findMetaByReportId(10L)).thenReturn(List.of(
                    MonthlyTaxReportFile.builder().fileType("PURCHASE")
                            .fileName("202606_仁和商事_仕入記録_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("SALES")
                            .fileName("202606_仁和商事_売上記録_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("EXPENSE")
                            .fileName("202606_仁和商事_経費一覧_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("ZIP")
                            .fileName("202606_仁和商事_税理士提出_修正版v2.zip").build(),
                    MonthlyTaxReportFile.builder().fileType("PENDING_OUTBOUND")
                            .fileName("202606_仁和商事_待確認出荷一覧_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("VOIDED_PURCHASE")
                            .fileName("202606_仁和商事_作廃仕入一覧_修正版v2.csv").build()));

            MailDraft draft = service.mailDraft(2026, 6);
            // 本文は **DB の実ファイル名をそのまま**列挙する（ZIP エントリ名と同一文字列）。
            // version から組み立て直さない — その方式は status との食い違いで事故る（下のテスト）
            assertThat(draft.getBody())
                    .contains("202606_仁和商事_仕入記録_修正版v2.csv")
                    .contains("202606_仁和商事_売上記録_修正版v2.csv")
                    .contains("202606_仁和商事_経費一覧_修正版v2.csv");
            assertThat(draft.getBody()).doesNotContain(".zip");
            assertThat(draft.getBody()).doesNotContain("待確認出荷一覧");
            assertThat(draft.getBody()).doesNotContain("作廃仕入一覧");
        }

        @Test
        @DisplayName("未送付のまま再生成した月（version=2 だが status=GENERATED）は『修正版』と偽らない")
        void mailDraftDoesNotFakeCorrectionForUnsentRegeneration() {
            // プリフライトの指摘を直して生成し直す = 日常運用。status は GENERATED のまま version だけ 2 になる。
            // このとき generate 側はマーカーを付けないので、ZIP も DB のファイル名もマーカー無し。
            // 本文だけ version>1 から「_修正版v2」を組み立てていた時期があり、
            // 「初回提出なのに修正版と読める」「本文の名前のファイルが ZIP に無い」の二重事故になっていた
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(report(2, "GENERATED"));
            when(fileMapper.findMetaByReportId(10L)).thenReturn(List.of(
                    MonthlyTaxReportFile.builder().fileType("PURCHASE")
                            .fileName("202606_仁和商事_仕入記録.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("SALES")
                            .fileName("202606_仁和商事_売上記録.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("EXPENSE")
                            .fileName("202606_仁和商事_経費一覧.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("ZIP")
                            .fileName("202606_仁和商事_税理士提出.zip").build()));

            MailDraft draft = service.mailDraft(2026, 6);

            assertThat(draft.getBody()).contains("202606_仁和商事_仕入記録.csv");
            assertThat(draft.getBody()).doesNotContain("修正版");
        }

        @Test
        @DisplayName("履歴はマッパー結果をDTOへ写像する")
        void history() {
            when(reportMapper.findHistory(24)).thenReturn(List.of(
                    report(2, "CORRECTION_GENERATED"), report(1, "SENT")));

            List<HistoryItem> items = service.history(24);
            assertThat(items).hasSize(2);
            assertThat(items.get(0).getVersion()).isEqualTo(2);
            assertThat(items.get(0).getStatus()).isEqualTo("CORRECTION_GENERATED");
            assertThat(items.get(1).getStatus()).isEqualTo("SENT");
        }
    }

    // ================================================================
    // 本番データマッピング
    // ================================================================

    @Nested
    @DisplayName("本番データマッピング（行モデル構築）")
    class MappingTests {

        @ParameterizedTest
        @CsvSource({
                "2026-09-01, UNCLASSIFIED, UNVERIFIED, 要確認:材質未分類",
                "2026-09-01, UNCLASSIFIED, VERIFIED_NOT_FOUND, 要確認:材質未分類",
                "2026-09-01, UNCLASSIFIED, VERIFIED_REGISTERED, 要確認:材質未分類",
                "2026-09-01, , UNVERIFIED, 要確認:材質未分類",
                "2026-08-31, UNCLASSIFIED, UNVERIFIED, 対象外:制度開始前",
                "2026-09-01, OTHER_METAL, UNVERIFIED, 対象外:銅主体分類ではない",
                "2026-09-01, NOT_APPLICABLE, UNVERIFIED, 対象外:銅主体分類ではない",
                "2026-09-01, COPPER_BASED, VERIFIED_REGISTERED, 対象外:登録済仕入先",
                "2026-09-01, COPPER_BASED, UNVERIFIED, 要確認:銅主体・登録未確認"
        })
        @DisplayName("未分類・欠落した材質を非銅として対象外にせず、根拠資料で確認待ちと明示する")
        void purchaseTaxEvidenceKeepsUnknownMaterialsPending(String date, String classification,
                                                             String registrationStatus, String expectedBasis) {
            LocalDate transactionDate = LocalDate.parse(date);
            Slip slip = purchaseSlip(1, 1, "確認用取引先", 1000);
            slip.setCustomerId(7L);
            slip.setTransactionDate(transactionDate.atStartOfDay());
            SlipItem item = SlipItem.builder().slipId(1L).lineNo(1).productName("確認用商品")
                    .netWeight(BigDecimal.ONE).unit("kg").amount(new BigDecimal("1000"))
                    .taxMaterialClassification(classification)
                    .taxMaterialClassificationSource("PRODUCT_DEFAULT").build();
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(item));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).invoiceRegistrationStatus(registrationStatus).build()));

            var rows = service.buildPurchaseTaxEvidenceRows(
                    service.loadMonthData(transactionDate.getYear(), transactionDate.getMonthValue()));

            assertThat(rows).singleElement().satisfies(row ->
                    assertThat(row.specialTreatmentBasis()).isEqualTo(expectedBasis));
        }

        @Test
        @DisplayName("🔴 仕入税額根拠の住所は台帳の凍結値が先・空なら主档（T5）。凍結値が主档と違う月だけ指紋が変わる")
        void purchaseTaxEvidenceAddressPrefersFrozenLedger() {
            Slip frozen = purchaseSlip(1, 1, "山田商店", 1000);
            Slip fallback = purchaseSlip(2, 2, "山田商店", 2000);
            Slip same = purchaseSlip(3, 3, "山田商店", 3000);
            for (Slip s : List.of(frozen, fallback, same)) {
                s.setCustomerId(7L);
                s.setTransactionDate(LocalDateTime.of(2026, 9, 1, 9, 0));
            }
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(frozen, fallback, same));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(
                    SlipItem.builder().slipId(1L).lineNo(1).productName("銅A").amount(new BigDecimal("1000")).build(),
                    SlipItem.builder().slipId(2L).lineNo(1).productName("銅A").amount(new BigDecimal("2000")).build(),
                    SlipItem.builder().slipId(3L).lineNo(1).productName("銅A").amount(new BigDecimal("3000")).build()));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).address("今の主档の住所").build()));
            when(legalLedgerService.snapshotsForSlips(anyList())).thenReturn(java.util.Map.of(
                    1L, new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot(null, "取引時の住所", null, null, null),
                    2L, new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot(null, "  ", null, null, null),
                    3L, new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot(null, "今の主档の住所", null, null, null)));

            var data = service.loadMonthData(2026, 9);
            assertThat(service.buildPurchaseTaxEvidenceRows(data))
                    .extracting(r -> r.customerAddress())
                    .containsExactly("取引時の住所", "今の主档の住所", "今の主档の住所");

            String source = service.snapshotSource(data, true);
            assertThat(source).contains("LA|1|取引時の住所\n");
            assertThat(source).as("主档と同じなら行を足さない（出力が変わらない月を stale にしない）")
                    .doesNotContain("LA|2|").doesNotContain("LA|3|");
            assertThat(service.snapshotSource(data, false)).as("旧 3 ファイル版の指紋は触らない").doesNotContain("LA|");

            when(legalLedgerService.snapshotsForSlips(anyList())).thenReturn(java.util.Map.of());
            assertThat(service.snapshotSource(service.loadMonthData(2026, 9), true)).as("台帳が引けない便は主档のまま").doesNotContain("LA|");
        }

        @Test
        @DisplayName("🔴 仕入記録の 7 欄と屋号が変わると指紋が変わる（台帳の凍結値・主档の現在値のどちらから来ても）")
        void purchaseRowColumnsAreInFingerprint() {
            Slip slip = purchaseSlip(1, 1, "山田商店", 1000);
            slip.setCustomerId(7L);
            slip.setTransactionDate(LocalDateTime.of(2026, 9, 1, 9, 0));
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            Customer customer = Customer.builder().id(7L).build();
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(customer));
            when(legalLedgerService.snapshotsForSlips(anyList())).thenReturn(java.util.Map.of());
            java.util.function.Supplier<String> hash =
                    () -> service.computeSnapshotHash(service.loadMonthData(2026, 9));
            java.util.function.Consumer<com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot> ledger =
                    row -> when(legalLedgerService.snapshotsForSlips(anyList())).thenReturn(java.util.Map.of(1L, row));

            String base = hash.get();
            assertThat(hash.get()).as("何も変えなければ同じ").isEqualTo(base);

            customer.setPhone("090-1111-2222");
            String masterPhone = hash.get();
            assertThat(masterPhone).as("主档の電話（台帳が空なら CSV に出る）").isNotEqualTo(base);
            customer.setPostalCode("341-0000");
            String masterPostal = hash.get();
            assertThat(masterPostal).as("主档の郵便番号（台帳に欄が無い）").isNotEqualTo(masterPhone);

            ledger.accept(new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot("山田", null, null, null, null));
            String ledgerName = hash.get();
            assertThat(ledgerName).as("台帳の氏名").isNotEqualTo(masterPostal);
            ledger.accept(new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot("山田", null, "会社員", null, null));
            String ledgerOccupation = hash.get();
            assertThat(ledgerOccupation).as("台帳の職業").isNotEqualTo(ledgerName);
            ledger.accept(new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot("山田", null, "会社員", "03-0000-0000", null));
            String ledgerPhone = hash.get();
            assertThat(ledgerPhone).as("台帳の電話").isNotEqualTo(ledgerOccupation);

            slip.setPrintedTradeName("山田屋");
            assertThat(hash.get()).as("紙の宛名の屋号").isNotEqualTo(ledgerPhone);
        }

        @Test
        @DisplayName("🔴 旧い式の指紋の版も、その月に振込手数料が出たら古い（第 5 本が無い・裁定 275）")
        void oldFormulaReportsGoStaleWhenTransferFeesAppear() {
            TaxReportService.MonthData before = service.loadMonthData(2026, 6);
            for (String oldFormula : List.of(service.computePreRowSnapshotHash(before), service.computeLegacySnapshotHash(before))) {
                when(paymentAllocationMapper.findTransferFeesByPaymentDate(any(), any())).thenReturn(List.of());
                MonthlyTaxReport sent = report(1, "SENT");
                sent.setSourceSnapshotHash(oldFormula);
                when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(sent);
                assertThat(service.getStatus(2026, 6).isContentStale()).as("手数料が無ければ旧い式のまま最新").isFalse();

                when(paymentAllocationMapper.findTransferFeesByPaymentDate(any(), any())).thenReturn(List.of(
                        com.scrapmetalrecycling.dto.TransferFeeExpenseRow.builder().paymentDate(java.time.LocalDate.of(2026, 6, 5))
                                .amount(new BigDecimal("660")).paymentId(7L).allocationId(1L).slipNo(100201).buyerName("大和金属").build()));
                StatusResponse res = service.getStatus(2026, 6);
                assertThat(res.getStatus()).isEqualTo("CHANGED_AFTER_SENT");
                assertThat(res.isContentStale()).isTrue();
            }
        }

        @Test
        @DisplayName("🔴 仕入記録の行を指紋へ入れる前の版は、古い式で一致すれば古いと言わない。新しい版は同じ変更で古くなる")
        void reportsBeforeRowFingerprintStayCurrent() {
            Slip slip = purchaseSlip(1, 1, "山田商店", 1000);
            slip.setCustomerId(7L);
            slip.setTransactionDate(LocalDateTime.of(2026, 6, 1, 9, 0));
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            Customer customer = Customer.builder().id(7L).build();
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(customer));
            TaxReportService.MonthData before = service.loadMonthData(2026, 6);
            String oldFormula = service.computePreRowSnapshotHash(before);
            String newFormula = service.computeSnapshotHash(before);
            assertThat(newFormula).as("2 つの式は別の値").isNotEqualTo(oldFormula);

            customer.setPhone("090-1111-2222");

            MonthlyTaxReport oldVersion = report(1, "SENT");
            oldVersion.setSourceSnapshotHash(oldFormula);
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(oldVersion);
            StatusResponse oldStatus = service.getStatus(2026, 6);
            assertThat(oldStatus.getStatus()).isEqualTo("SENT");
            assertThat(oldStatus.isContentStale()).isFalse();
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));

            MonthlyTaxReport newVersion = report(2, "SENT");
            newVersion.setSourceSnapshotHash(newFormula);
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(newVersion);
            StatusResponse newStatus = service.getStatus(2026, 6);
            assertThat(newStatus.getStatus()).isEqualTo("CHANGED_AFTER_SENT");
            assertThat(newStatus.isContentStale()).isTrue();
        }

        @Test
        @DisplayName("仕入税額根拠は顧客確認情報と行別材質スナップショットを結び、制度対象判断を明記する")
        void purchaseTaxEvidenceMapsTransactionSnapshot() {
            Slip slip = purchaseSlip(1, 1, "山田商店", 120000);
            slip.setCustomerId(7L);
            slip.setTransactionDate(LocalDateTime.of(2026, 9, 1, 9, 0));
            SlipItem item = SlipItem.builder().slipId(1L).lineNo(1).productName("銅A")
                    .netWeight(new BigDecimal("120.5")).unit("kg").amount(new BigDecimal("120000"))
                    .taxMaterialClassification("COPPER_BASED")
                    .taxMaterialClassificationSource("MANUAL_OVERRIDE")
                    .taxMaterialOriginalClassification("OTHER_METAL")
                    .taxMaterialOverrideReason("分析結果で銅が重量の半分以上")
                    .taxMaterialOverriddenBy("operator")
                    .taxMaterialOverriddenAt(LocalDateTime.of(2026, 9, 1, 10, 30)).build();
            Customer customer = Customer.builder().id(7L).address("埼玉県三郷市1-2-3")
                    .defaultPaymentMethod("MONTHLY").closingDay(31).paymentDay(31)
                    .invoiceRegistrationStatus("VERIFIED_NOT_FOUND")
                    .invoiceRegistrationVerifiedAt(LocalDateTime.of(2026, 9, 1, 10, 20))
                    .invoiceRegistrationVerificationSource("MANUAL").build();
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(item));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(customer));

            var rows = service.buildPurchaseTaxEvidenceRows(service.loadMonthData(2026, 9));

            assertThat(rows).singleElement().satisfies(row -> {
                assertThat(row.customerAddress()).isEqualTo("埼玉県三郷市1-2-3");
                assertThat(row.paymentTerms()).isEqualTo("MONTHLY / 締日31 / 支払日31");
                assertThat(row.invoiceRegistrationStatus()).isEqualTo("VERIFIED_NOT_FOUND");
                assertThat(row.materialClassification()).isEqualTo("COPPER_BASED");
                assertThat(row.overrideReason()).isEqualTo("分析結果で銅が重量の半分以上");
                assertThat(row.specialTreatmentBasis()).isEqualTo("要確認:銅主体・登録なし確認済");
            });
        }

        @Test
        @DisplayName("仕入フラグ: MONTHLY→月结T / インボイス登録顧客→T / その他→空")
        void purchaseFlags() {
            Slip monthly = purchaseSlip(1, 1, "ケイテック", 100);
            monthly.setPaymentMethod("MONTHLY");
            monthly.setCustomerId(7L);
            Slip invoice = purchaseSlip(2, 1, "アークライフ", 200);
            invoice.setCustomerId(8L);
            Slip cash = purchaseSlip(3, 1, "吉田", 300);

            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(monthly, invoice, cash));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).invoiceRegistration("T6021001069224").build(),
                    Customer.builder().id(8L).invoiceRegistration("T6010901045574").build()));

            var rows = service.buildPurchaseRows(service.loadMonthData(2026, 6));
            assertThat(rows).extracting(TaxReportCsvGenerator.PurchaseRow::flag)
                    .containsExactly("月締T", "T", "");
            assertThat(rows.get(2).supplierPart()).isEqualTo("吉田 ");
        }

        @Test
        @DisplayName("🔴 屋号の伝票は仕入先が屋号・個人名義／番号違いの伝票は登録客でも T を付けず状況に理由（V192〔仮番〕・大王 2026-10-30）")
        void tradeNameAndSuppressedSlips() {
            Slip trade = purchaseSlip(1, 1, "渡辺 太郎", 100);
            trade.setCustomerId(7L);
            trade.setPrintedTradeName("渡辺製作所");
            Slip personal = purchaseSlip(2, 1, "渡辺 太郎", 200);
            personal.setCustomerId(7L);
            personal.setInvoiceNumberSuppressed("PERSONAL");
            Slip denied = purchaseSlip(3, 1, "渡辺 太郎", 300);
            denied.setCustomerId(7L);
            denied.setInvoiceNumberSuppressed("CUSTOMER_DENIED");

            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(trade, personal, denied));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).invoiceRegistration("T2810754663577").customerKind("SOLE_PROPRIETOR")
                            .invoiceRegistrationStatus("UNVERIFIED").build()));

            var rows = service.buildPurchaseRows(service.loadMonthData(2026, 6));
            assertThat(rows).extracting(TaxReportCsvGenerator.PurchaseRow::flag).containsExactly("T", "", "");
            assertThat(rows.get(0).supplierPart()).as("紙と同じ屋号").isEqualTo("渡辺製作所 ");
            assertThat(rows.get(1).supplierPart()).isEqualTo("渡辺 太郎 ");
            assertThat(rows.get(0).invoiceRegistrationStatus()).isEqualTo("UNVERIFIED");
            assertThat(rows.get(1).invoiceRegistrationStatus()).startsWith("UNVERIFIED").contains("個人名義");
            assertThat(rows.get(2).invoiceRegistrationStatus()).contains("番号違い");
            assertThat(rows.get(1).invoiceRegistrationNumber()).as("番号の列は残す").isEqualTo("T2810754663577");
        }

        @Test
        @DisplayName("🔴 国税庁で登録なしと確かめた番号（VERIFIED_NOT_FOUND）は T を付けない。番号と登録確認状況は残し「番号照会不可」と書く（大王 2026-10-23）")
        void verifiedNotFoundGetsNoTFlag() {
            Slip notFound = purchaseSlip(1, 1, "ＶＡＸＡＬ", 100);
            notFound.setCustomerId(7L);
            Slip unverified = purchaseSlip(2, 1, "エクセル客", 200);
            unverified.setCustomerId(8L);
            Slip registered = purchaseSlip(3, 1, "トヨタ", 300);
            registered.setCustomerId(9L);

            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(notFound, unverified, registered));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).invoiceRegistration("T2020001162686")
                            .invoiceRegistrationStatus("VERIFIED_NOT_FOUND").build(),
                    Customer.builder().id(8L).invoiceRegistration("T6010901045574")
                            .invoiceRegistrationStatus("UNVERIFIED").build(),
                    Customer.builder().id(9L).invoiceRegistration("T1180301018771")
                            .invoiceRegistrationStatus("VERIFIED_REGISTERED").build()));

            var rows = service.buildPurchaseRows(service.loadMonthData(2026, 6));
            assertThat(rows).extracting(TaxReportCsvGenerator.PurchaseRow::flag)
                    .containsExactly("", "T", "T");
            // 番号は消さない（Q-07: 客の申告として残す）。状況の列は符号を残したまま理由を添える
            assertThat(rows.get(0).invoiceRegistrationNumber()).isEqualTo("T2020001162686");
            assertThat(rows.get(0).invoiceRegistrationStatus())
                    .startsWith("VERIFIED_NOT_FOUND").contains("番号照会不可");
            assertThat(rows.get(1).invoiceRegistrationStatus()).isEqualTo("UNVERIFIED");
            assertThat(rows.get(2).invoiceRegistrationStatus()).isEqualTo("VERIFIED_REGISTERED");
        }

        @Test
        @DisplayName("🔴 個人事業主（区分を明示）は VERIFIED_NOT_FOUND でも T を付け、状況の列で見分けられる（裁定 158〔仮番〕・大王 2026-10-30）")
        void soleProprietorNotFoundKeepsTFlag() {
            Slip sole = purchaseSlip(1, 1, "渡辺製作所", 100);
            sole.setCustomerId(7L);
            Slip corp = purchaseSlip(2, 1, "ＶＡＸＡＬ", 200);
            corp.setCustomerId(8L);

            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(sole, corp));
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(
                    Customer.builder().id(7L).invoiceRegistration("T2810754663577").customerKind("SOLE_PROPRIETOR")
                            .invoiceRegistrationStatus("VERIFIED_NOT_FOUND").build(),
                    Customer.builder().id(8L).invoiceRegistration("T2020001162686").customerKind("CORPORATE")
                            .invoiceRegistrationStatus("VERIFIED_NOT_FOUND").build()));

            var rows = service.buildPurchaseRows(service.loadMonthData(2026, 6));
            assertThat(rows).extracting(TaxReportCsvGenerator.PurchaseRow::flag).containsExactly("T", "");
            assertThat(rows.get(0).invoiceRegistrationStatus()).startsWith("VERIFIED_NOT_FOUND").contains("個人事業主");
            assertThat(rows.get(1).invoiceRegistrationStatus()).contains("番号照会不可");
        }

        /**
         * 仕入記録CSV は <b>下書き(SAVED) を行にしない</b>。
         *
         * <p>この業界は「計量 → 査定 → 伝票を印刷 → その場で現金を渡す」が一組で、
         * <b>印刷した時点で金が出ている</b>（オーナー確認 2026-08-11）。
         * 裏返すと <b>SAVED は一円も動いていない下書き</b>であり、
         * 仕入として申告すれば<b>実在しない経費の水増し</b>になる。</p>
         *
         * <p>2026-08-11 の実測: 本番相当ミラーに下書きが 28 枚、うち 1 枚が
         * テスト入力の <b>¥314,996,500</b>（タイヤ 89,999kg）。この 1 枚のせいで
         * 2026-08 の仕入合計が <b>¥349,403,325</b>（真値 ¥34,406,825 の 10.2 倍）になっていた。
         * 2026-06 の月次報告(v1〜v4)にも下書き ¥22,148 が実際に混入した。</p>
         *
         * <p><b>プリフライト検査は逆に下書きを見なければならない</b>ので、
         * {@code MonthData} は用途で2つに分けてある —
         * CSV/件数は {@code settledPurchases()}、検査は {@code activePurchases()}。
         * 片方に寄せると、検査6「未記帳の仕入伝票」が
         * <b>定義上かならず未記帳である下書き</b>を見失う。</p>
         */
        @Test
        @DisplayName("仕入記録CSV: 下書き(SAVED)を行にしない — 印刷前は金が動いていないので仕入ではない")
        void purchaseRowsExcludeDrafts() {
            Slip printed = purchaseSlip(1, 1, "吉田", 1000);
            printed.setStatus("PRINTED");                       // 印刷済＝その場で現金を渡した
            Slip confirmed = purchaseSlip(2, 2, "田口", 2000);   // 既定で LEDGER_CONFIRMED
            Slip draft = purchaseSlip(3, 3, "山口", 314996500L); // 本番に居たテスト伝票と同じ形
            draft.setStatus("SAVED");
            Slip voided = purchaseSlip(4, 4, "作廃分", 5000);
            voided.setStatus("VOID");

            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(printed, confirmed, draft, voided));

            var rows = service.buildPurchaseRows(service.loadMonthData(2026, 6));

            assertThat(rows)
                    .as("下書きと作廃が仕入記録に載っている — 申告額が水増しされる")
                    .extracting(TaxReportCsvGenerator.PurchaseRow::amount)
                    .containsExactly(1000L, 2000L);
        }

        /**
         * 売上記録CSV は <b>母伝票が下書き(SAVED) の派生出荷を行にしない</b>。
         *
         * <p>{@code purchaseRowsExcludeDrafts} の売り側。仕入側で確定している
         * 「SAVED は一円も動いていない下書き」を売りへ向ければ
         * <b>実在しない売上＝売上の水増し</b>であり、結論は同じ。</p>
         *
         * <p><b>2026-08-14 に本番で実測</b>: 伝票 90015（SALE・SAVED・東光金属・
         * <b>¥11,519,274</b>）が保存の瞬間に awaiting_payment の派生出荷を生み、
         * 8月の対象出荷 7 件のうち 1 件として売上記録CSVに載っていた。
         * 同時に売掛金の未収（7件 ¥44,195,682）にも混ざっていた。</p>
         */
        @Test
        @DisplayName("売上記録CSV: 母伝票が未計上の派生出荷を行にしない — 本番の伝票90015と同じ形")
        void salesRowsExcludeDraftDerivedShipments() {
            Shipment fromConfirmed = shipmentWithSlip(1L, 100L, "富山繫");
            Shipment fromDraft = shipmentWithSlip(2L, 200L, "東光金属");

            when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(fromConfirmed, fromDraft));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(
                    salesItem(1L), salesItem(2L)));
            // V48: 計上済みの印は sale_confirmed_at。status ではない
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    Slip.builder().id(100L).slipNo(47550).status("PRINTED")
                            .saleConfirmedAt(LocalDateTime.of(2026, 6, 10, 9, 0)).build(),
                    Slip.builder().id(200L).slipNo(90015).status("SAVED").build()));

            var rows = service.buildSalesRows(service.loadMonthData(2026, 6));

            assertThat(rows)
                    .as("未計上の売鉄が売上記録に載っている — 申告売上が水増しされる")
                    .extracting(TaxReportCsvGenerator.SalesRow::customerName)
                    .containsExactly("富山繫");
        }

        /**
         * <b>印刷しただけでは売上にしない</b>（V48・2026-08-18）。
         *
         * <p>大王の裁定で、売りにも「紙だけ出して計上はしない」を選べるようにした
         * （「我可能只想打印，而不再次记账」）。そのため <b>PRINTED = 計上済み ではない</b>。
         * この 1 本が無いと、判定を status へ戻す改変が緑のまま通ってしまう —
         * 上のテストは「SAVED を落とす」しか見ていないため。</p>
         */
        @Test
        @DisplayName("売上記録CSV: 印刷済みでも未計上なら行にしない（PRINTED ≠ 計上済み）")
        void salesRowsExcludePrintedButUnconfirmed() {
            Shipment fromPrintedOnly = shipmentWithSlip(1L, 100L, "印刷しただけ");

            when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(fromPrintedOnly));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(salesItem(1L)));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    Slip.builder().id(100L).slipNo(47551).status("PRINTED").build()));  // 計上せず

            var rows = service.buildSalesRows(service.loadMonthData(2026, 6));

            assertThat(rows)
                    .as("印刷しただけの売鉄が売上に載っている — 計上の選択が無視されている")
                    .isEmpty();
        }

        /**
         * 母伝票が引けない出荷は<b>落とさない</b>。
         *
         * <p>間違える方向を選ぶ問題で、二つの誤りは重さが違う —
         * 幻の売上を載せるのは過大計上（払い過ぎ）だが、実在する売上を落とすのは
         * <b>過少計上</b>。判定できないものを黙って落とす方が重い。</p>
         *
         * <p>伝票を持たない手動作成の出荷（{@code slip_id IS NULL}）も同じ理由で残す。
         * 本番実測 0 件だが、将来こちらの都合で消してはいけない。</p>
         */
        @Test
        @DisplayName("売上記録CSV: 母伝票が引けない/伝票を持たない出荷は落とさない（過少計上を避ける）")
        void salesRowsKeepShipmentsWhoseParentIsUnknown() {
            Shipment orphan = shipmentWithSlip(1L, 999L, "母伝票が引けない");
            Shipment standalone = shipmentWithSlip(2L, null, "伝票を持たない手動作成");

            when(shipmentMapper.findInRangeForTaxReport(any(), any()))
                    .thenReturn(List.of(orphan, standalone));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(
                    salesItem(1L), salesItem(2L)));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of());  // 引けない

            var rows = service.buildSalesRows(service.loadMonthData(2026, 6));

            assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::customerName)
                    .containsExactly("母伝票が引けない", "伝票を持たない手動作成");
        }

        /**
         * <b>黙って消すのは今より悪い。</b> CSV から外した分は預検が件数と金額で名指しする。
         *
         * <p>既存の預検12（SALE_NOT_IN_REPORT）は「派生出荷が<b>無い</b>売鉄」を見るので、
         * 「派生出荷は<b>ある</b>が母伝票が下書き」は拾えない。そこが DRAFT_SALE_EXCLUDED の担当。</p>
         */
        @Test
        @DisplayName("預検: CSVから外した下書き売上を DRAFT_SALE_EXCLUDED が件数と金額で名指しする")
        void preflightNamesExcludedDraftSales() {
            Shipment fromDraft = shipmentWithSlip(2L, 200L, "東光金属");
            fromDraft.setFinalAmount(new BigDecimal("11519274"));

            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(fromDraft));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(salesItem(2L)));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(
                    Slip.builder().id(200L).slipNo(90015).status("SAVED").build()));

            var checks = service.runChecks(service.loadMonthData(2026, 6));
            var drafted = checks.stream()
                    .filter(c -> "DRAFT_SALE_EXCLUDED".equals(c.getCode())).findFirst();

            assertThat(drafted).as("CSVから外した売上を知らせる検査が無い").isPresent();
            assertThat(drafted.get().getCount()).isEqualTo(1);
            assertThat(drafted.get().getMessage()).contains("11519274");
            assertThat(drafted.get().getSampleSlipNos())
                    .as("どの伝票かを名指しできていない").containsExactly(90015);
        }

        private Shipment shipmentWithSlip(Long id, Long slipId, String customer) {
            return Shipment.builder().id(id).slipId(slipId).status("awaiting_payment")
                    .customerName(customer)
                    .shipmentDate(LocalDateTime.of(2026, 6, 1, 8, 0)).build();
        }

        private ShipmentItem salesItem(Long shipmentId) {
            return ShipmentItem.builder()
                    .shipmentId(shipmentId).lineNo(1).productName("鉄くず")
                    .grossWeight(new BigDecimal("22220"))
                    .tareWeight(new BigDecimal("15470"))
                    .netWeight(new BigDecimal("6680"))
                    .agreedUnitPrice(new BigDecimal("49"))
                    .build();
        }

        @Test
        @DisplayName("売上行: 重量=総-空車 / ダスト=重量-正味 / 税込単価=税抜×1.10(2桁) / 金額=正味×税込")
        void salesRowComputation() {
            Shipment shipment = Shipment.builder().id(1L).status("confirmed")
                    .customerName("富山繫")
                    .shipmentDate(LocalDateTime.of(2026, 6, 1, 8, 0)).build();
            ShipmentItem item = ShipmentItem.builder()
                    .shipmentId(1L).lineNo(1).productName("鉄くず")
                    .grossWeight(new BigDecimal("22220"))
                    .tareWeight(new BigDecimal("15470"))
                    .netWeight(new BigDecimal("6680"))
                    .agreedUnitPrice(new BigDecimal("49"))
                    .build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));

            var rows = service.buildSalesRows(service.loadMonthData(2026, 6));
            assertThat(rows).hasSize(1);
            var r = rows.get(0);
            assertThat(r.emptyWeightKg()).isEqualTo(15470L);
            assertThat(r.grossWeightKg()).isEqualTo(22220L);
            assertThat(r.weightKg()).isEqualTo(6750L);
            assertThat(r.dustKg()).isEqualTo(70L);
            assertThat(r.netWeightKg()).isEqualTo(6680L);
            assertThat(r.unitPriceExcl()).isEqualTo(49L);
            assertThat(r.unitPriceIncl()).isEqualByComparingTo("53.90");
            assertThat(r.totalAmount()).isEqualTo(360052L);
            assertThat(r.col1Mark()).isEmpty();  // 本番は列1空
            assertThat(r.customerName()).isEqualTo("富山繫");
            assertThat(r.unit()).isEqualTo("kg");
        }

        @Test
        @DisplayName("売上: 元伝票の車号・空車重量を後から直すと、ソース指紋が変わる（CSV が変わるのに「内容変更」が響かない、を防ぐ）。何も無ければ増えない")
        void sourceSlipPlateAndEmptyWeightAreInTheSnapshotHash() {
            Shipment shipment = shipmentWithSlip(1L, 200L, "東京金属");
            ShipmentItem shipmentItem = salesItem(1L);
            shipmentItem.setTareWeight(new BigDecimal("15470"));
            Slip source = Slip.builder().id(200L).slipNo(90050).status("PRINTED").plateNo(null)
                    .saleConfirmedAt(LocalDateTime.of(2026, 6, 1, 9, 0)).build();
            SlipItem sourceItem = SlipItem.builder().slipId(200L).lineNo(1).productName("鉄くず").unit("kg")
                    .emptyWeight(new BigDecimal("15470")).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(shipmentItem));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(source));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(sourceItem));
            String base = service.computeSnapshotHash(service.loadMonthData(2026, 6));
            assertThat(service.computeSnapshotHash(service.loadMonthData(2026, 6))).as("何も変えなければ指紋は同じ（決定的）").isEqualTo(base);

            assertThat(service.snapshotSource(service.loadMonthData(2026, 6), true)).as("車号なし・空車が同じ → 行は増えない")
                    .doesNotContain("SPL|").doesNotContain("SET|");
            source.setPlateNo("1234");
            assertThat(service.snapshotSource(service.loadMonthData(2026, 6), true)).contains("SPL|1|1234");
            String withPlate = service.computeSnapshotHash(service.loadMonthData(2026, 6));
            assertThat(withPlate).as("車号が付いた").isNotEqualTo(base);
            source.setPlateNo("9999");
            assertThat(service.computeSnapshotHash(service.loadMonthData(2026, 6))).isNotEqualTo(withPlate);

            source.setPlateNo(null);
            sourceItem.setEmptyWeight(new BigDecimal("15000"));    // 元伝票の空車だけ直した
            assertThat(service.snapshotSource(service.loadMonthData(2026, 6), true)).contains("SET|1|1|15000").doesNotContain("SPL|");
            assertThat(service.snapshotSource(service.loadMonthData(2026, 6), false)).as("旧 3 ファイル版の指紋には触らない")
                    .doesNotContain("SET|").doesNotContain("SPL|");
            String changedTare = service.computeSnapshotHash(service.loadMonthData(2026, 6));
            assertThat(changedTare).as("元伝票の空車だけ直した").isNotEqualTo(base);
            sourceItem.setEmptyWeight(new BigDecimal("15470"));
            assertThat(service.computeSnapshotHash(service.loadMonthData(2026, 6))).as("戻せば元の指紋に戻る").isEqualTo(base);
        }

        @Test
        @DisplayName("売上記録 CSV の第13列（車両番号）: 売り伝票の車号が出る。手動出荷・車号なしは空。（第13列を空に戻す変異で赤）")
        void salesCsvThirteenthColumnIsThePlateNumber() {
            Shipment derived = shipmentWithSlip(1L, 200L, "東京金属");
            ShipmentItem item = salesItem(1L);
            Slip source = Slip.builder().id(200L).slipNo(90060).status("PRINTED").plateNo("1234")
                    .saleConfirmedAt(LocalDateTime.of(2026, 6, 1, 9, 0)).build();
            Shipment manual = Shipment.builder().id(2L).status("awaiting_payment").customerName("手動客")
                    .shipmentDate(LocalDateTime.of(2026, 6, 2, 8, 0)).build();
            ShipmentItem manualItem = salesItem(2L);
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(derived, manual));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item, manualItem));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(source));

            var rows = service.buildSalesRows(service.loadMonthData(2026, 6));
            assertThat(rows).hasSize(2);
            assertThat(rows.get(0).note()).isEqualTo("1234");
            assertThat(rows.get(1).note()).as("手動出荷には車号が無い").isEmpty();
            String csv = new String(TaxReportCsvGenerator.generateSalesCsv(rows), java.nio.charset.StandardCharsets.UTF_8);
            String[] lines = csv.split("\r\n");
            assertThat(lines[1].split(",", -1)).hasSize(13);
            assertThat(lines[1].split(",", -1)[12]).isEqualTo("1234");
            assertThat(lines[2].split(",", -1)[12]).isEmpty();
        }

        @Test
        @DisplayName("売上: 車号に読点・改行が混じっても CSV の列を壊さない（sanitize）")
        void salePlateNoIsSanitized() {
            Shipment derived = shipmentWithSlip(1L, 200L, "東京金属");
            Slip source = Slip.builder().id(200L).plateNo("12,34\n").build();
            assertThat(TaxReportService.salePlateNo(derived, java.util.Map.of(200L, source))).isEqualTo("12、34");
        }

        @Test
        @DisplayName("売上行: 第13列は車両番号（元伝票の車号）。手動出荷・元伝票なし・車号なしは空")
        void salesRowCarriesThePlateNumber() {
            Shipment derived = shipmentWithSlip(1L, 200L, "東京金属");
            Slip source = Slip.builder().id(200L).slipNo(90040).plateNo(" 1234 ").build();
            assertThat(TaxReportService.salePlateNo(derived, java.util.Map.of(200L, source))).isEqualTo("1234");
            assertThat(TaxReportService.salePlateNo(derived, java.util.Map.of())).isEmpty();
            assertThat(TaxReportService.salePlateNo(derived, java.util.Map.of(200L, Slip.builder().id(200L).build()))).isEmpty();
            assertThat(TaxReportService.salePlateNo(Shipment.builder().id(2L).build(), java.util.Map.of(200L, source))).isEmpty();
        }

        @Test
        @DisplayName("売上行: 派生SALEの空車重量は元伝票の明細から読む（出荷側は tare=0 で写されていた・審査 G1）")
        void derivedSalesRowReadsTareFromTheSourceSlipItem() {
            Shipment shipment = shipmentWithSlip(1L, 200L, "東京金属");
            ShipmentItem shipmentItem = salesItem(1L);
            shipmentItem.setTareWeight(BigDecimal.ZERO);   // 旧 insertItemsFromSlip が作っていた形
            Slip source = Slip.builder().id(200L).slipNo(90030).status("PRINTED")
                    .saleConfirmedAt(LocalDateTime.of(2026, 6, 1, 9, 0)).build();
            SlipItem sourceItem = SlipItem.builder().slipId(200L).lineNo(1).productName("鉄くず").unit("kg")
                    .grossWeight(new BigDecimal("22220")).emptyWeight(new BigDecimal("15470"))
                    .netWeight(new BigDecimal("6680")).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(shipmentItem));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(source));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(sourceItem));

            var row = service.buildSalesRows(service.loadMonthData(2026, 6)).get(0);

            assertThat(row.emptyWeightKg()).isEqualTo(15470L);
            assertThat(row.grossWeightKg()).isEqualTo(22220L);
            assertThat(row.weightKg()).as("重量 = 総重量 − 空車").isEqualTo(6750L);
            assertThat(row.dustKg()).as("ダスト引き = 重量 − 正味").isEqualTo(70L);
            assertThat(row.netWeightKg()).isEqualTo(6680L);
        }

        @Test
        @DisplayName("派生SALEは元伝票の記録時単位を行番号と商品IDで引き継ぐ")
        void salesRowUsesRecordedSlipUnit() {
            Shipment shipment = shipmentWithSlip(1L, 200L, "東京金属");
            ShipmentItem shipmentItem = salesItem(1L);
            shipmentItem.setProductId(77L);
            Slip source = Slip.builder().id(200L).slipNo(90020).status("SAVED")
                    .saleConfirmedAt(LocalDateTime.of(2026, 6, 1, 9, 0)).build();
            SlipItem sourceItem = SlipItem.builder().slipId(200L).lineNo(1).productId(77L)
                    .productName("タイヤ").unit("本").build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(shipmentItem));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(source));
            when(slipItemMapper.findBySlipIds(anyList())).thenReturn(List.of(sourceItem));

            var data = service.loadMonthData(2026, 6);
            var row = service.buildSalesRows(data).get(0);

            assertThat(row.unit()).isEqualTo("本");
        }

        @Test
        @DisplayName("派生SALEの単位が空／追跡不能でも「単位不明」にせず kg（品名にタイヤは 本）— 大王 2026-10-09")
        void unresolvedSalesUnitFallsBackToKgOrHon() {
            Shipment shipment = shipmentWithSlip(1L, 200L, "東京金属");
            ShipmentItem shipmentItem = salesItem(1L);
            Slip source = Slip.builder().id(200L).slipNo(90021).status("SAVED")
                    .saleConfirmedAt(LocalDateTime.of(2026, 6, 1, 9, 0)).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(shipmentItem));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(source));

            var data = service.loadMonthData(2026, 6);

            assertThat(service.buildSalesRows(data).get(0).unit()).isEqualTo("kg");
            assertThat(service.runChecks(data)).extracting(CheckItem::getCode).doesNotContain("SALES_UNIT_UNKNOWN");
            assertThat(TaxReportService.resolveSalesUnit(shipment, ShipmentItem.builder().lineNo(1).productName("廃タイヤ").build(),
                    java.util.Map.of())).isEqualTo("本");
        }

        @Test
        @DisplayName("売上行: final_* があれば agreed_* より優先（確定金額口径）")
        void salesFinalOverridesAgreed() {
            Shipment shipment = Shipment.builder().id(1L).status("settled")
                    .customerName("神田商事")
                    .shipmentDate(LocalDateTime.of(2026, 6, 30, 8, 0)).build();
            ShipmentItem item = ShipmentItem.builder()
                    .shipmentId(1L).lineNo(1).productName("長尺")
                    .netWeight(new BigDecimal("9990"))
                    .finalWeight(new BigDecimal("9500"))
                    .agreedUnitPrice(new BigDecimal("50"))
                    .finalUnitPrice(new BigDecimal("51"))
                    .build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));

            var r = service.buildSalesRows(service.loadMonthData(2026, 6)).get(0);
            assertThat(r.netWeightKg()).isEqualTo(9500L);
            assertThat(r.unitPriceExcl()).isEqualTo(51L);
            assertThat(r.unitPriceIncl()).isEqualByComparingTo("56.10");
            assertThat(r.totalAmount()).isEqualTo(532950L);
            // gross/tare 未記録 → 重量=正味で代替・ダスト0（近似）
            assertThat(r.emptyWeightKg()).isNull();
            assertThat(r.weightKg()).isEqualTo(9500L);
            assertThat(r.dustKg()).isZero();
        }

        @Test
        @DisplayName("V25以前の派生SALEは保存済み税込単価・金額を使い、税を二重加算しない")
        void legacyDerivedSaleDoesNotAddTaxTwice() {
            Shipment shipment = shipmentWithSlip(1L, 100L, "旧内税の販売先");
            ShipmentItem item = ShipmentItem.builder()
                    .shipmentId(1L).lineNo(1).productName("鉄くず")
                    .netWeight(new BigDecimal("6680"))
                    .finalUnitPrice(new BigDecimal("49"))
                    .lineAmount(new BigDecimal("327320"))
                    .build();
            Slip parent = Slip.builder().id(100L).slipNo(47550).slipType("SALE")
                    .status("PRINTED").saleConfirmedAt(LocalDateTime.of(2026, 7, 1, 9, 0))
                    .taxRate(null).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
            when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));
            when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(parent));

            var row = service.buildSalesRows(service.loadMonthData(2026, 7)).get(0);

            assertThat(row.unitPriceExcl()).isEqualTo(45L);
            assertThat(row.unitPriceIncl()).isEqualByComparingTo("49.00");
            assertThat(row.totalAmount()).isEqualTo(327320L);
        }

        @Test
        @DisplayName("経費行: 摘要の科目名は通行の勘定科目名で出る（配送・運搬費→運賃）。確信の無い名前はそのまま")
        void expenseRowsUseCommonAccountNames() {
            when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    CashExpense.builder().id(1L).expenseDate(LocalDate.of(2026, 6, 2))
                            .expenseTime(LocalDateTime.of(2026, 6, 2, 9, 0)).categoryName("配送・運搬費").amount(new BigDecimal("1000")).build(),
                    CashExpense.builder().id(2L).expenseDate(LocalDate.of(2026, 6, 3))
                            .expenseTime(LocalDateTime.of(2026, 6, 3, 9, 0)).categoryName("飲料代").amount(new BigDecimal("200")).build()));
            var rows = service.buildExpenseRows(service.loadMonthData(2026, 6));
            assertThat(rows).extracting(r -> r.summary()).containsExactly("運賃", "飲料代");
        }

        @Test
        @DisplayName("経費繰越: Excel 9 月末残高などの起点（V142）があれば 起点＋積み上げ。マイナス可。無ければ従来どおり")
        void expenseOpeningUsesTheAnchorWhenPresent() {
            when(expenseLedgerOpeningMapper.findLatestOnOrBefore(LocalDate.of(2026, 10, 1)))
                    .thenReturn(com.scrapmetalrecycling.entity.ExpenseLedgerOpening.builder()
                            .asOfDate(LocalDate.of(2026, 10, 1)).amount(new BigDecimal("-8290")).build());
            when(cashDepositMapper.sumExpenseLedgerBetween(LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 1)))
                    .thenReturn(BigDecimal.ZERO);
            when(cashExpenseMapper.sumBetween(LocalDate.of(2026, 10, 1), LocalDate.of(2026, 10, 1)))
                    .thenReturn(BigDecimal.ZERO);
            assertThat(service.computeExpenseOpeningBalance(2026, 10)).isEqualTo(-8290L);

            // 11 月: 起点（10/1）から 10 月末までの 入金 5,000 − 経費 2,000 を積む
            when(expenseLedgerOpeningMapper.findLatestOnOrBefore(LocalDate.of(2026, 11, 1)))
                    .thenReturn(com.scrapmetalrecycling.entity.ExpenseLedgerOpening.builder()
                            .asOfDate(LocalDate.of(2026, 10, 1)).amount(new BigDecimal("-8290")).build());
            when(cashDepositMapper.sumExpenseLedgerBetween(LocalDate.of(2026, 10, 1), LocalDate.of(2026, 11, 1)))
                    .thenReturn(new BigDecimal("5000"));
            when(cashExpenseMapper.sumBetween(LocalDate.of(2026, 10, 1), LocalDate.of(2026, 11, 1)))
                    .thenReturn(new BigDecimal("2000"));
            assertThat(service.computeExpenseOpeningBalance(2026, 11)).isEqualTo(-5290L);

            // 起点が無い月（起点より前）は従来の「データ開始から累計」
            when(cashDepositMapper.sumExpenseLedgerBeforeDate(LocalDate.of(2026, 9, 1))).thenReturn(new BigDecimal("1000"));
            when(cashExpenseMapper.sumBeforeDate(LocalDate.of(2026, 9, 1))).thenReturn(new BigDecimal("400"));
            assertThat(service.computeExpenseOpeningBalance(2026, 9)).isEqualTo(600L);
        }

        @Test
        @DisplayName("起点のプレビュー: 何も書かず、起点＋入金−経費＝繰越と CSV の繰越行を返す。月より後の起点は効かない")
        void expenseOpeningPreviewWritesNothing() {
            LocalDate from = LocalDate.of(2026, 9, 1);
            LocalDate first = LocalDate.of(2026, 10, 1);
            when(cashDepositMapper.sumExpenseLedgerBetween(from, first)).thenReturn(new BigDecimal("300000"));
            when(cashDepositMapper.countExpenseLedgerBetween(from, first)).thenReturn(1L);
            when(cashExpenseMapper.sumBetween(from, first)).thenReturn(new BigDecimal("285120"));
            when(cashExpenseMapper.countBetween(from, first)).thenReturn(20L);

            when(cashDepositMapper.countExpenseLedgerBetween(from, from.plusDays(1))).thenReturn(2L);

            var p = service.previewExpenseOpening(2026, 10, from, new BigDecimal("-8290"));

            assertThat(p.asOfDayDepositsCount()).as("起点の日の入金は別に数えて知らせる").isEqualTo(2L);
            assertThat(p.applies()).isTrue();
            assertThat(p.carryover()).isEqualTo(6590L);   // −8,290 + 300,000 − 285,120
            assertThat(p.depositsTotal()).isEqualTo(300000L);
            assertThat(p.depositsCount()).isEqualTo(1L);
            assertThat(p.expensesTotal()).isEqualTo(285120L);
            assertThat(p.expensesCount()).isEqualTo(20L);
            assertThat(p.csvLine()).isEqualTo(",,,繰　越　,,,6590,,,,,,,,,");
            verify(expenseLedgerOpeningMapper, never()).insert(any(com.scrapmetalrecycling.entity.ExpenseLedgerOpening.class));

            var later = service.previewExpenseOpening(2026, 10, LocalDate.of(2026, 10, 15), new BigDecimal("1"));
            assertThat(later.applies()).as("対象月の 1 日より後の起点は、その月には効かない").isFalse();
        }

        @Test
        @DisplayName("経費繰越の起点: 上限（1 兆円未満）を超えたら 400 相当で拒否する（NUMERIC(14,0) の 500 にしない）")
        void expenseOpeningRejectsTooLargeAmounts() {
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                    () -> service.setExpenseOpening(LocalDate.of(2026, 10, 1), new BigDecimal("100000000000000"), null, "大王"));
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                    () -> service.setExpenseOpening(LocalDate.of(2026, 10, 1), new BigDecimal("-100000000000000"), null, "大王"));
            verify(expenseLedgerOpeningMapper, never()).insert(any(com.scrapmetalrecycling.entity.ExpenseLedgerOpening.class));
            assertThat(service.setExpenseOpening(LocalDate.of(2026, 10, 1), new BigDecimal("99999999999999"), null, "大王").getAmount())
                    .isEqualByComparingTo("99999999999999");
        }

        @Test
        @DisplayName("経費繰越の起点: 金額は整数円・日付は今日以前・必須（不正は拒否して何も書かない）")
        void expenseOpeningInputIsValidated() {
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                    () -> service.setExpenseOpening(null, new BigDecimal("1"), null, "大王"));
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                    () -> service.setExpenseOpening(LocalDate.of(2026, 10, 1), new BigDecimal("1.5"), null, "大王"));
            org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                    () -> service.setExpenseOpening(LocalDate.of(2999, 1, 1), new BigDecimal("1"), null, "大王"));
            verify(expenseLedgerOpeningMapper, never()).insert(any(com.scrapmetalrecycling.entity.ExpenseLedgerOpening.class));
            var saved = service.setExpenseOpening(LocalDate.of(2026, 10, 1), new BigDecimal("-8290"), "  Excel 9 月末  ", "大王");
            assertThat(saved.getAmount()).isEqualByComparingTo("-8290");
            assertThat(saved.getNote()).isEqualTo("Excel 9 月末");
            assertThat(saved.getSetBy()).isEqualTo("大王");
            verify(expenseLedgerOpeningMapper).insert(any(com.scrapmetalrecycling.entity.ExpenseLedgerOpening.class));
        }

        @Test
        @DisplayName("経費行: 期首=経費帳自走残高(P0-7) / 入金=摘要空+借方 / 経費=カテゴリ+貸方 / 時系列順")
        void expenseRows() {
            // P0-7: 期首は経費帳の自走残高 = 過去の入金(経費帳対象) − 過去の経費。
            // 実物サンプルの繰越 −8,290 円は「立替が入金を上回った経費帳」でしか説明できない
            //（点鈔実盤は定義上 0 未満にならない）。1000 − 9290 = −8290 で実物値を再現する。
            when(cashDepositMapper.sumExpenseLedgerBeforeDate(LocalDate.of(2026, 6, 1)))
                    .thenReturn(new BigDecimal("1000"));
            when(cashExpenseMapper.sumBeforeDate(LocalDate.of(2026, 6, 1)))
                    .thenReturn(new BigDecimal("9290"));
            when(cashDepositMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    // 経費用に入れた現金だけが借方に並ぶ（実物帳簿の月1件の入金に相当）
                    CashDeposit.builder().id(1L).depositDate(LocalDate.of(2026, 6, 1))
                            .depositTime(LocalDateTime.of(2026, 6, 1, 8, 0))
                            .depositType("EXPENSE_FUND")
                            .amount(new BigDecimal("300000")).build(),
                    // 朝の準備金も日中の追加補充も、どちらも仕入用の現金なので載らない
                    //（オーナー確認 2026-08-02:「追加入金は今日収貨の金」）
                    CashDeposit.builder().id(9L).depositDate(LocalDate.of(2026, 6, 1))
                            .depositTime(LocalDateTime.of(2026, 6, 1, 7, 30))
                            .depositType("OPENING")
                            .amount(new BigDecimal("3190000")).build(),
                    CashDeposit.builder().id(10L).depositDate(LocalDate.of(2026, 6, 1))
                            .depositTime(LocalDateTime.of(2026, 6, 1, 11, 0))
                            .depositType("ADDITIONAL")
                            .amount(new BigDecimal("1000000")).build()));
            when(cashExpenseMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    CashExpense.builder().id(2L).expenseDate(LocalDate.of(2026, 6, 2))
                            .expenseTime(LocalDateTime.of(2026, 6, 2, 15, 0))
                            .categoryName("工場用品").amount(new BigDecimal("10407")).build(),
                    CashExpense.builder().id(3L).expenseDate(LocalDate.of(2026, 6, 1))
                            .expenseTime(LocalDateTime.of(2026, 6, 1, 17, 0))
                            .categoryName("手数料").amount(new BigDecimal("440")).build()));

            assertThat(service.computeExpenseOpeningBalance(2026, 6)).isEqualTo(-8290L);

            var rows = service.buildExpenseRows(service.loadMonthData(2026, 6));
            assertThat(rows)
                    .as("仕入用の現金補充（朝319万・追加100万）が借方に並ばないこと"
                            + "— 同じ現金は仕入記録CSVで既に計上済みで、並べると月9,000万規模の二重計上")
                    .hasSize(3);
            // 6/1 入金(朝) → 6/1 経費(夕) → 6/2 経費 の時系列順
            assertThat(rows.get(0).summary()).isEmpty();
            assertThat(rows.get(0).debit()).isEqualTo(300000L);
            assertThat(rows.get(0).credit()).isNull();
            assertThat(rows.get(1).summary()).isEqualTo("手数料");
            assertThat(rows.get(1).credit()).isEqualTo(440L);
            assertThat(rows.get(2).summary()).isEqualTo("工場用品");
            assertThat(rows.get(2).warekiYear()).isEqualTo(8);
        }

        @Test
        @DisplayName("付随CSV: 待確認出荷一覧・作廃仕入一覧はUTF-8 BOM CSVで内容を列挙する")
        void auxiliaryCsvs() {
            Slip voided = purchaseSlip(1, 2, "杉山", 5000);
            voided.setStatus("VOID");
            voided.setCancelledBy("大王");
            voided.setCancelReason("重複入力");
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(voided));
            Shipment pending = Shipment.builder().id(2L).status("pending_confirm")
                    .shipmentNo("S-001").customerName("北村金属")
                    .shipmentDate(LocalDateTime.of(2026, 6, 27, 9, 0)).build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(pending));

            var data = service.loadMonthData(2026, 6);
            String pendingCsv = new String(service.buildPendingShipmentCsv(data), StandardCharsets.UTF_8);
            String voidedCsv = new String(service.buildVoidedPurchaseCsv(data), StandardCharsets.UTF_8);
            assertThat(pendingCsv).contains("S-001").contains("北村金属").contains("pending_confirm");
            assertThat(voidedCsv).contains("杉山").contains("重複入力").contains("5000");
        }

        @Test
        @DisplayName("付随CSV: 自由記述のカンマ/改行/引用符は出力時に無害化され、行数・列数が崩れない")
        void auxiliaryCsvSanitization() {
            // 備考にカンマ+CRLF+引用符を混入した待確認出荷
            Shipment pending = Shipment.builder().id(2L).status("pending_confirm")
                    .shipmentNo("S-002").customerName("北村金属")
                    .shipmentDate(LocalDateTime.of(2026, 6, 27, 9, 0))
                    .notes("急ぎ,\r\n要確認\"高値\"").build();
            when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(pending));
            // 作廃理由に改行+カンマを混入したVOID仕入
            Slip voided = purchaseSlip(1, 2, "杉山", 5000);
            voided.setStatus("VOID");
            voided.setCancelReason("金額誤り,\n再発行済み");
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(voided));

            var data = service.loadMonthData(2026, 6);

            String pendingCsv = new String(service.buildPendingShipmentCsv(data), StandardCharsets.UTF_8);
            String[] pendingLines = pendingCsv.substring(1).split("\n", -1);  // BOM除去
            assertThat(pendingLines).hasSize(3);  // ヘッダー + 1行 + 末尾LF後の空
            assertThat(pendingLines[1].split(",", -1)).hasSize(7);  // 列ずれなし
            assertThat(pendingLines[1]).contains("急ぎ、 要確認高値");

            String voidedCsv = new String(service.buildVoidedPurchaseCsv(data), StandardCharsets.UTF_8);
            String[] voidedLines = voidedCsv.substring(1).split("\n", -1);
            assertThat(voidedLines).hasSize(3);  // 行分裂なし
            assertThat(voidedLines[1].split(",", -1)).hasSize(7);
            assertThat(voidedLines[1]).contains("金額誤り、 再発行済み");
        }
    }

    // ====================================================================
    //  V23: 経費一覧に載る入金の口径
    // ====================================================================

    @Nested
    @DisplayName("V23: 経費一覧の借方に載るのは EXPENSE_FUND だけ")
    class ExpenseLedgerDepositScope {

        @Test
        @DisplayName("経費のために入れた現金だけが借方 — 仕入用の補充2種は載らない")
        void onlyExpenseFundCounts() {
            assertThat(TaxReportService.isExpenseLedgerDeposit(
                    CashDeposit.builder().depositType("EXPENSE_FUND").build())).isTrue();

            for (String purchaseFloat : new String[]{"OPENING", "ADDITIONAL"}) {
                assertThat(TaxReportService.isExpenseLedgerDeposit(
                        CashDeposit.builder().depositType(purchaseFloat).build()))
                        .as("%s は仕入代金を払うための現金（オーナー確認 2026-08-02:"
                                + "「追加入金は今日収貨の金」）。同じ現金は仕入記録CSVで計上済みなので"
                                + "経費一覧に並べると月9,000万規模の二重計上になる", purchaseFloat)
                        .isFalse();
            }

            assertThat(TaxReportService.isExpenseLedgerDeposit(
                    CashDeposit.builder().depositType(null).build()))
                    .as("種別未設定の旧データは仕入用として扱う（載せない側に倒す）")
                    .isFalse();
        }
    }

    @Nested
    @DisplayName("売上記録CSVの行計算（V25 外税・税率可変）")
    class SalesLineTests {

        private ShipmentItem item(String unitPrice, String netWeight) {
            ShipmentItem it = new ShipmentItem();
            it.setAgreedUnitPrice(new BigDecimal(unitPrice));
            it.setNetWeight(new BigDecimal(netWeight));
            return it;
        }

        @Test
        @DisplayName("税込単価の掛け元は丸めない生値 — 丸めると申告売上が伝票からずれる")
        void priceInclUsesRawExclPrice() {
            // 単価(税抜き)列は「{整数}.0円」書式なので表示上は 13.0円 に丸まるが、
            // その 13 を掛け元にすると 14.30円 → 金額計 14,300 となり、
            // 伝票・請求書の 13,970（税抜 12,700 + 税 1,270）と 330 円ずれる。
            // 金額計の合計が申告売上なので、揃える相手は表示列ではなく実際の金額。
            ShipmentItem it = item("12.70", "1000");

            assertThat(TaxReportService.computeSalesPriceIncl(it, new BigDecimal("10.00")))
                    .isEqualByComparingTo("13.97");
            assertThat(TaxReportService.computeSalesLineAmount(it, new BigDecimal("10.00")))
                    .isEqualTo(13970L);
        }

        @Test
        @DisplayName("整数単価は従来どおり（税理士へ提出済みの過去月が動かない）")
        void integerPriceUnchanged() {
            ShipmentItem it = item("49", "6680");
            assertThat(TaxReportService.computeSalesPriceIncl(it, new BigDecimal("10.00")))
                    .isEqualByComparingTo("53.90");
            assertThat(TaxReportService.computeSalesLineAmount(it, new BigDecimal("10.00")))
                    .isEqualTo(360052L);
        }

        @Test
        @DisplayName("税率8%の伝票はその率で税込単価を作る（会社既定で塗り替えない）")
        void reducedRate() {
            ShipmentItem it = item("49", "1000");
            assertThat(TaxReportService.computeSalesPriceIncl(it, new BigDecimal("8.00")))
                    .isEqualByComparingTo("52.92");
            assertThat(TaxReportService.computeSalesLineAmount(it, new BigDecimal("8.00")))
                    .isEqualTo(52920L);
        }

        @Test
        @DisplayName("税率 NULL（V25 以前の伝票・手動出荷）は 10% 扱い")
        void legacyNullRateIsTen() {
            ShipmentItem it = item("49", "1000");
            assertThat(TaxReportService.computeSalesPriceIncl(it, null))
                    .isEqualByComparingTo("53.90");
        }
    }

    // ====================================================================
    //  派生出荷の補完（預検12の実行体）
    // ====================================================================

    @Nested
    @DisplayName("backfillMissingShipments: 預検12と同じ口径で冪等に補完する")
    class BackfillMissingShipmentsTests {

        private Slip saleSlip(long id, int slipNo, String customer, long amount, String payment) {
            return Slip.builder()
                    .id(id).slipNo(slipNo)
                    .transactionDate(LocalDateTime.of(2026, 7, 10, 10, 0))
                    .customerName(customer)
                    .totalAmount(BigDecimal.valueOf(amount))
                    .slipType("SALE").status("SAVED")
                    .paymentMethod(payment)
                    .build();
        }

        @Test
        @DisplayName("dryRun=true は列挙のみ — createFromSaleSlip を一度も呼ばない（書き込みゼロの担保）")
        void dryRunNeverWrites() {
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(
                    saleSlip(1L, 47550, "西田金属", 308000, "CASH"),
                    saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY")));

            var result = service.backfillMissingShipments(2026, 7, true, null);

            assertThat(result.dryRun()).isTrue();
            assertThat(result.count()).isEqualTo(2);
            assertThat(result.totalAmount()).isEqualByComparingTo("753270");
            assertThat(result.rows()).extracting(TaxReportService.BackfillShipmentRow::result)
                    .containsOnly("対象");
            // 支払方法は確認ダイアログの判断材料（現金売りは補完後に消込が要る）— 必ず載る
            assertThat(result.rows()).extracting(TaxReportService.BackfillShipmentRow::paymentMethod)
                    .containsExactly("CASH", "MONTHLY");
            verify(shipmentService, never()).createFromSaleSlip(any());
        }

        @Test
        @DisplayName("実行時は対象ごとに createFromSaleSlip（冪等）を呼び、出荷番号を結果に返す")
        void executeCreatesPerSlip() {
            Slip a = saleSlip(1L, 47550, "西田金属", 308000, "CASH");
            Slip b = saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(a, b));
            when(shipmentService.createFromSaleSlip(a))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-001").build());
            when(shipmentService.createFromSaleSlip(b))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-002").build());

            var result = service.backfillMissingShipments(2026, 7, false, null);

            assertThat(result.dryRun()).isFalse();
            assertThat(result.rows()).extracting(TaxReportService.BackfillShipmentRow::result)
                    .containsExactly("S-20260710-001", "S-20260710-002");
            verify(shipmentService, times(2)).createFromSaleSlip(any());
        }

        @Test
        @DisplayName("1 件の作成が例外で落ちても他は続行し、その 1 件は「作成失敗」（手動対応）として返す")
        void oneFailureDoesNotAbortTheRest() {
            // createFromSaleSlip は savepoint（NESTED）。ここで握らないと外側の取引が丸ごと巻き戻り、
            // 成功済みの分まで消える（REQUIRES_NEW だった頃は 1 件ずつ別コミットで残っていた）。
            Slip a = saleSlip(1L, 47550, "西田金属", 308000, "CASH");
            Slip b = saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(a, b));
            when(shipmentService.createFromSaleSlip(a))
                    .thenThrow(new org.springframework.dao.DuplicateKeyException("uk_shipment_no"));
            when(shipmentService.createFromSaleSlip(b))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-002").build());

            var result = service.backfillMissingShipments(2026, 7, false, null);

            assertThat(result.rows()).extracting(TaxReportService.BackfillShipmentRow::result)
                    .containsExactly("作成失敗", "S-20260710-002");
            assertThat(result.count()).as("成功は 1 件だけ").isEqualTo(1);
            assertThat(result.totalAmount()).isEqualByComparingTo("445270");
            verify(shipmentService, times(2)).createFromSaleSlip(any());
        }

        @Test
        @DisplayName("対象ゼロの月は空結果（実行しても何も書かない）")
        void emptyMonth() {
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of());

            var result = service.backfillMissingShipments(2026, 6, false, null);

            assertThat(result.count()).isZero();
            assertThat(result.totalAmount()).isEqualByComparingTo("0");
            verify(shipmentService, never()).createFromSaleSlip(any());
        }

        @Test
        @DisplayName("不正な年月は拒否（validateYearMonth と同じ門）")
        void invalidMonthRejected() {
            assertThatThrownBy(() -> service.backfillMissingShipments(2026, 13, true, null))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        // ---- 作廃済み派生出荷: 「補完したつもり」を出さない（偽成功ループの遮断） ----
        //
        // 検出側 findSaleSlipsWithoutShipment は status='voided' の出荷を「無い」と数えるので、
        // 作廃済み派生出荷しか持たない伝票が対象に現れる。ところが修復側 createFromSaleSlip の
        // 冪等チェックは status を見ないので作廃行を「既存」として返し、部分ユニーク索引
        // uk_shipment_slip_derived（V6・status 条件なし）も再作成を拒む。
        // 何度押しても「N件補完しました」だけが出て何も変わらない — それをここで止める。

        @Test
        @DisplayName("dryRun: 作廃済み派生出荷を持つ伝票は「要手動対応」として分離し、補完件数に数えない")
        void dryRunSeparatesVoidedDerivedShipment() {
            Slip ok = saleSlip(1L, 47550, "西田金属", 308000, "MONTHLY");
            Slip voided = saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(ok, voided));
            when(shipmentService.findDerivedBySlipId(2L))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-009").status("voided").build());

            var result = service.backfillMissingShipments(2026, 7, true, null);

            assertThat(result.count()).isEqualTo(1);
            assertThat(result.totalAmount()).isEqualByComparingTo("308000");
            assertThat(result.blockedCount()).isEqualTo(1);
            assertThat(result.blockedAmount()).isEqualByComparingTo("445270");
            assertThat(result.rows()).extracting(TaxReportService.BackfillShipmentRow::blocked)
                    .containsExactly(false, true);
            assertThat(result.rows().get(1).result()).contains("作廃").contains("手動");
        }

        @Test
        @DisplayName("実行: 作廃済み派生出荷の伝票へは createFromSaleSlip を呼ばず、成功件数からも外す")
        void executeExcludesVoidedDerivedShipment() {
            Slip ok = saleSlip(1L, 47550, "西田金属", 308000, "MONTHLY");
            Slip voided = saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(ok, voided));
            when(shipmentService.findDerivedBySlipId(2L))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-009").status("voided").build());
            when(shipmentService.createFromSaleSlip(ok))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-001").status("awaiting_payment").build());

            var result = service.backfillMissingShipments(2026, 7, false, null);

            assertThat(result.count()).isEqualTo(1);
            assertThat(result.blockedCount()).isEqualTo(1);
            assertThat(result.rows().get(0).result()).isEqualTo("S-20260710-001");
            assertThat(result.rows().get(1).blocked()).isTrue();
            verify(shipmentService).createFromSaleSlip(ok);
            verify(shipmentService, never()).createFromSaleSlip(voided);
        }

        @Test
        @DisplayName("実行: 冪等チェックをすり抜けて作廃行が返っても成功に数えない（競合時の保険）")
        void executeTreatsVoidedReturnAsBlocked() {
            Slip s = saleSlip(1L, 47550, "西田金属", 308000, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(s));
            when(shipmentService.createFromSaleSlip(s))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-009").status("voided").build());

            var result = service.backfillMissingShipments(2026, 7, false, null);

            assertThat(result.count()).isZero();
            assertThat(result.blockedCount()).isEqualTo(1);
            assertThat(result.rows().get(0).blocked()).isTrue();
        }

        // ---- 確認した集合と実行時の集合が変わっていたら 409 ----
        //
        // 画面は dryRun で見せた一覧の slipId を実行時に添える。後端は毎回引き直すので、
        // 別窓の作業や月切替の取り違えで集合が変わっていると「誰も見ていない伝票」が
        // まとめて売掛金台帳に載る。集合が変わったら 1 件も書かずに人へ返す。

        @Test
        @DisplayName("実行: 確認済み slipId 集合と現在の対象がずれていれば 409 で1件も作らない")
        void executeRejectsWhenConfirmedSetChanged() {
            Slip a = saleSlip(1L, 47550, "西田金属", 308000, "MONTHLY");
            Slip b = saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(a, b));

            assertThatThrownBy(() -> service.backfillMissingShipments(2026, 7, false, List.of(1L)))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("変わ");

            verify(shipmentService, never()).createFromSaleSlip(any());
        }

        @Test
        @DisplayName("実行: 確認済み集合が一致すれば実行する（順序は問わない）")
        void executeProceedsWhenConfirmedSetMatches() {
            Slip a = saleSlip(1L, 47550, "西田金属", 308000, "MONTHLY");
            Slip b = saleSlip(2L, 49086, "東光金属", 445270, "MONTHLY");
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(a, b));
            when(shipmentService.createFromSaleSlip(any()))
                    .thenReturn(Shipment.builder().shipmentNo("S-20260710-001").build());

            var result = service.backfillMissingShipments(2026, 7, false, List.of(2L, 1L));

            assertThat(result.count()).isEqualTo(2);
            verify(shipmentService, times(2)).createFromSaleSlip(any());
        }

        @Test
        @DisplayName("dryRun は読み取りだけなので確認済み集合のずれでは落とさない")
        void dryRunIgnoresConfirmedSet() {
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any()))
                    .thenReturn(List.of(saleSlip(1L, 47550, "西田金属", 308000, "MONTHLY")));

            var result = service.backfillMissingShipments(2026, 7, true, List.of(99L));

            assertThat(result.count()).isEqualTo(1);
        }
    }

    @Test
    void inclusiveCsvDoesNotApplyTaxTwiceAndKeepsFloorAmount() {
        ShipmentItem item = ShipmentItem.builder().agreedUnitPrice(new BigDecimal("550"))
                .priceTaxMode("INCL").netWeight(BigDecimal.ONE).lineAmount(new BigDecimal("550")).build();
        assertThat(TaxReportService.computeSalesPriceIncl(item, new BigDecimal("10"))).isEqualByComparingTo("550");
        assertThat(TaxReportService.computeSalesLineAmount(item, new BigDecimal("10"), false)).isEqualTo(550);
        item.setFinalUnitPrice(new BigDecimal("594")); item.setLineAmount(new BigDecimal("594"));
        assertThat(TaxReportService.computeSalesPriceIncl(item, new BigDecimal("8"))).isEqualByComparingTo("594");
        assertThat(TaxReportService.computeSalesLineAmount(item, new BigDecimal("8"), false)).isEqualTo(594);
    }


    @Test
    void inclusiveSalesCsvUsesRawInclusiveAndConvertedExclusiveAndModeChangesSourceHash() {
        Shipment shipment = Shipment.builder().id(12L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト買主").build();
        ShipmentItem item = ShipmentItem.builder().shipmentId(12L).lineNo(1).productName("テスト")
                .agreedUnitPrice(new BigDecimal("550")).priceTaxMode("INCL").netWeight(BigDecimal.ONE)
                .lineAmount(new BigDecimal("550")).build();
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));
        var data = service.loadMonthData(2026,6);
        var row = service.buildSalesRows(data).get(0);
        assertThat(row.unitPriceExcl()).isEqualTo(500);
        assertThat(row.unitPriceIncl()).isEqualByComparingTo("550");
        assertThat(row.totalAmount()).isEqualTo(550);
        String inclusive = service.computeSnapshotHash(data);
        item.setPriceTaxMode(null);
        String legacy = service.computeSnapshotHash(data);
        item.setPriceTaxMode("EXCL");
        assertThat(service.computeSnapshotHash(data)).isEqualTo(legacy).isNotEqualTo(inclusive);
    }


    /*
     * 2026-10-06 独立検証: 純税抜の販売は「金額計 = 整数kg × 税込単価(2位)」で出ていて、伝票合計（小数kgの
     * floor を足して合計に 1 回だけ税）と合わなかった。税理士に渡す数字なので出荷の合計と一致させる。
     */
    private List<TaxReportCsvGenerator.SalesRow> exclOnlySalesRows(long id, String[][] lines) {
        Shipment shipment = Shipment.builder().id(id).status("confirmed").taxRate(BigDecimal.TEN)
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト抜").build();
        java.util.List<ShipmentItem> items = new java.util.ArrayList<>();
        for (int i = 0; i < lines.length; i++) {
            items.add(ShipmentItem.builder().id(id * 10 + i).shipmentId(id).lineNo(i + 1).productName("テスト" + i)
                    .agreedUnitPrice(new BigDecimal(lines[i][1])).netWeight(new BigDecimal(lines[i][0]))
                    .priceTaxMode("EXCL").build());
        }
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(items);
        return service.buildSalesRows(service.loadMonthData(2026, 6));
    }

    @Test
    @DisplayName("純税抜・小数kg 1 行: 33.3kg×¥777 は伝票合計 28,461（税抜 25,874＋税 2,587）に一致する")
    void exclOnlySingleFractionalLineMatchesSlipTotal() {
        var rows = exclOnlySalesRows(61L, new String[][]{{"33.3", "777"}});
        assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(28461L);
    }

    @Test
    @DisplayName("純税抜 3 行（小数kg）: 行の金額計の合計が伝票合計 1,694,647 に一致する")
    void exclOnlyThreeLinesSumToSlipTotal() {
        var rows = exclOnlySalesRows(62L, new String[][]{{"1162.8", "1234"}, {"87.3", "999"}, {"55.5", "333"}});
        assertThat(rows.stream().mapToLong(TaxReportCsvGenerator.SalesRow::totalAmount).sum()).isEqualTo(1694647L);
    }

    @Test
    @DisplayName("純税抜でも分摊は 1 出荷の中だけ: 2 枚の出荷が互いの端数を持ち越さない")
    void exclOnlyAllocationStaysInsideEachShipment() {
        Shipment one = Shipment.builder().id(71L).status("confirmed").taxRate(BigDecimal.TEN)
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト一").build();
        Shipment two = Shipment.builder().id(72L).status("confirmed").taxRate(BigDecimal.TEN)
                .shipmentDate(LocalDateTime.of(2026,6,1,10,1)).customerName("テスト二").build();
        java.util.List<ShipmentItem> items = new java.util.ArrayList<>();
        for (long id : new long[]{71L, 72L}) {
            items.add(ShipmentItem.builder().id(id * 10).shipmentId(id).lineNo(1).productName("テスト")
                    .agreedUnitPrice(new BigDecimal("777")).netWeight(new BigDecimal("33.3")).priceTaxMode("EXCL").build());
        }
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(one, two));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(items);
        var rows = service.buildSalesRows(service.loadMonthData(2026, 6));
        assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(28461L, 28461L);
    }

    @Test
    @DisplayName("純税抜・整数単価（税理士へ提出済みの形）は変わらない: 49円×6,680kg=360,052、12.70円×1,000kg=13,970")
    void exclOnlyIntegerWeightsStayAsBefore() {
        assertThat(exclOnlySalesRows(63L, new String[][]{{"6680", "49"}}))
                .extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(360052L);
        assertThat(exclOnlySalesRows(64L, new String[][]{{"1000", "12.70"}}))
                .extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(13970L);
    }

    @Test
    @DisplayName("純税抜でも出荷に記録された税率を使う: 税率 8% の 49円×1,000kg は 49,000＋税 3,920 ＝ 52,920（A の査読 #575）")
    void exclOnlyUsesShipmentRecordedTaxRate() {
        Shipment shipment = Shipment.builder().id(66L).status("confirmed").taxRate(new BigDecimal("8"))
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト八").build();
        ShipmentItem item = ShipmentItem.builder().id(660L).shipmentId(66L).lineNo(1).productName("テスト")
                .agreedUnitPrice(new BigDecimal("49")).netWeight(new BigDecimal("1000")).priceTaxMode("EXCL").build();
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));
        var rows = service.buildSalesRows(service.loadMonthData(2026, 6));
        assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(52920L);
    }

    @Test
    @DisplayName("V25 以前の旧内税（伝票の税率が NULL）は従来どおり保存済みの行金額を使う")
    void legacyInclusiveKeepsStoredLineAmount() {
        Shipment shipment = Shipment.builder().id(65L).slipId(650L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト旧").build();
        ShipmentItem item = ShipmentItem.builder().id(651L).shipmentId(65L).lineNo(1).productName("テスト")
                .agreedUnitPrice(new BigDecimal("110")).netWeight(new BigDecimal("33.3")).priceTaxMode("EXCL")
                .lineAmount(new BigDecimal("3663")).build();
        Slip parent = Slip.builder().id(650L).slipType("SALE").status("PRINTED")
                .saleConfirmedAt(LocalDateTime.of(2026,6,1,10,5)).build();
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(item));
        when(slipMapper.selectBatchIds(any())).thenReturn(List.of(parent));
        var rows = service.buildSalesRows(service.loadMonthData(2026, 6));
        assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(3663L);
    }

    @Test
    void mixedCsvRemainderUsesStableLineOrderAndCurrentPriceAndWeight() {
        var a = ShipmentItem.builder().id(11L).lineNo(1).agreedUnitPrice(new BigDecimal("5"))
                .netWeight(BigDecimal.ONE).priceTaxMode("EXCL").lineAmount(new BigDecimal("99999")).build();
        var b = ShipmentItem.builder().id(12L).lineNo(2).agreedUnitPrice(new BigDecimal("5"))
                .netWeight(BigDecimal.ONE).priceTaxMode("EXCL").build();
        var c = ShipmentItem.builder().id(13L).lineNo(3).agreedUnitPrice(new BigDecimal("550"))
                .netWeight(BigDecimal.ONE).priceTaxMode("INCL").build();
        assertThat(TaxReportService.allocateModeAwareSalesRows(List.of(a,b,c), new BigDecimal("10")))
                .containsExactly(new BigDecimal("6"),new BigDecimal("5"),new BigDecimal("550"));
        assertThat(TaxReportService.allocateModeAwareSalesRows(List.of(b,c,a), new BigDecimal("10")))
                .containsExactly(new BigDecimal("5"),new BigDecimal("550"),new BigDecimal("6"));
        c.setFinalWeight(new BigDecimal("2.5")); c.setFinalUnitPrice(new BigDecimal("108"));
        assertThat(TaxReportService.allocateModeAwareSalesRows(List.of(a,b,c), new BigDecimal("8")))
                .containsExactly(new BigDecimal("6"),new BigDecimal("5"),new BigDecimal("270"));
    }


    @Test
    void mixedCsvAllocationIsPerShipmentAndNeverSpreadsTaxAcrossGroups() {
        Shipment one = Shipment.builder().id(41L).status("confirmed").taxRate(BigDecimal.TEN)
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト一").build();
        Shipment two = Shipment.builder().id(42L).status("confirmed").taxRate(BigDecimal.TEN)
                .shipmentDate(LocalDateTime.of(2026,6,1,10,1)).customerName("テスト二").build();
        java.util.List<ShipmentItem> items = new java.util.ArrayList<>();
        for (long id : new long[]{41L,42L}) {
            items.add(ShipmentItem.builder().shipmentId(id).lineNo(1).productName("テスト抜")
                    .agreedUnitPrice(new BigDecimal("5")).netWeight(BigDecimal.ONE).priceTaxMode("EXCL").build());
            items.add(ShipmentItem.builder().shipmentId(id).lineNo(2).productName("テスト込")
                    .agreedUnitPrice(new BigDecimal("550")).netWeight(BigDecimal.ONE).priceTaxMode("INCL").build());
        }
        when(shipmentMapper.findInRangeForTaxReport(any(),any())).thenReturn(List.of(one,two));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(items);
        var rows = service.buildSalesRows(service.loadMonthData(2026,6));
        assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(6L,550L,6L,550L);
    }

    @Test
    void mixedCsvKeepsExistingFreightOutsideGoodsRows() {
        // 商品: 44,000 税抜 + 550 税込。運賃100税抜は出荷の合計に入り、既存CSVの商品行には入らない。
        var totals = com.scrapmetalrecycling.util.SlipTaxCalculator.mixedSale(new BigDecimal("44100"),new BigDecimal("550"),BigDecimal.TEN);
        Shipment shipment = Shipment.builder().id(54L).status("confirmed").taxRate(BigDecimal.TEN)
                .shipmentDate(LocalDateTime.of(2026,6,1,10,0)).customerName("テスト運賃")
                .freightAmount(new BigDecimal("100")).totalInclTax(totals.totalAmount()).taxAmount(totals.taxAmount()).build();
        var excl = ShipmentItem.builder().shipmentId(54L).lineNo(1).productName("テスト抜")
                .agreedUnitPrice(new BigDecimal("44")).netWeight(new BigDecimal("1000")).priceTaxMode("EXCL").build();
        var incl = ShipmentItem.builder().shipmentId(54L).lineNo(2).productName("テスト込")
                .agreedUnitPrice(new BigDecimal("550")).netWeight(BigDecimal.ONE).priceTaxMode("INCL").build();
        when(shipmentMapper.findInRangeForTaxReport(any(),any())).thenReturn(List.of(shipment));
        when(shipmentItemMapper.findByShipmentIds(anyList())).thenReturn(List.of(excl,incl));
        var rows = service.buildSalesRows(service.loadMonthData(2026,6));
        assertThat(totals.totalAmount()).isEqualByComparingTo("49060");
        assertThat(totals.taxAmount()).isEqualByComparingTo("4460");
        assertThat(rows).extracting(TaxReportCsvGenerator.SalesRow::totalAmount).containsExactly(48400L,550L);
        assertThat(rows.stream().mapToLong(TaxReportCsvGenerator.SalesRow::totalAmount).sum()).isEqualTo(48950L);
    }

}
