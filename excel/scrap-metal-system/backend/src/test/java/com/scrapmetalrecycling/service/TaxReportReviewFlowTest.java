package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.TaxReportDTO.FileRowsResponse;
import com.scrapmetalrecycling.dto.TaxReportDTO.MailDraft;
import com.scrapmetalrecycling.dto.TaxReportDTO.ReviewResponse;
import com.scrapmetalrecycling.entity.MonthlyTaxReport;
import com.scrapmetalrecycling.entity.MonthlyTaxReportFile;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseArtifacts;
import com.scrapmetalrecycling.util.Sha256;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDateTime;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("税理士CSVレビュー確認フロー")
class TaxReportReviewFlowTest {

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
    @Mock private NotificationSettingsMapper notificationSettingsMapper;
    @Mock private MonthlyTaxReportMapper reportMapper;
    @Mock private MonthlyTaxReportFileMapper fileMapper;
    @Mock private NotificationService notificationService;
    @Mock private ShipmentService shipmentService;
    @Mock private ArchiveSchemaRegistry archiveSchemaRegistry;
    @Spy private TaxReportFrozenFileReviewService frozenFileReviewService =
            new TaxReportFrozenFileReviewService();

    @Mock private com.scrapmetalrecycling.mapper.ProductMapper productMapper;
    @Mock private com.scrapmetalrecycling.mapper.PaymentAllocationMapper paymentAllocationMapper;
    @InjectMocks private TaxReportService service;

    private byte[] currentZip;
    private byte[] currentPurchase;
    private byte[] currentSales;
    private byte[] currentExpense;
    private MonthlyTaxReport current;

    @BeforeEach
    void setUp() {
        current = report(20L, "2026-06", 2);
        current.setSourceSnapshotHash(currentSourceHash(2026, 6));
    }

    private MonthlyTaxReport report(long id, String yearMonth, int version) {
        return MonthlyTaxReport.builder()
                .id(id).yearMonth(yearMonth).version(version).status("GENERATED")
                .generatedAt(LocalDateTime.of(2026, 7, 1, 9, 0))
                .checkResultJson("[]")
                .build();
    }

    private String currentSourceHash(int year, int month) {
        return service.computeSnapshotHash(service.loadMonthData(year, month));
    }

    private MonthlyTaxReportFile file(long reportId, String type, byte[] content) {
        return MonthlyTaxReportFile.builder().reportId(reportId).fileType(type)
                .fileName(type.toLowerCase() + ".csv").content(content).build();
    }

    private void stubCurrentFiles() {
        // 束の組み立ては TaxReportReviewFlowTestFixtures が持つ（凍結月のテストと共用）。
        // ここで持ち回る 3 CSV は同じ純関数から引き直しているのでバイトも同一。
        currentPurchase = TaxReportReviewFlowTestFixtures.purchaseCsv();
        currentSales = TaxReportReviewFlowTestFixtures.salesCsv();
        currentExpense = TaxReportReviewFlowTestFixtures.expenseCsv();
        currentZip = TaxReportReviewFlowTestFixtures.stubMinimalBundle(fileMapper, current).getContent();
    }

    private void replacePurchaseBundle(byte[] purchase) {
        currentPurchase = purchase;
        when(fileMapper.findByReportIdAndType(20L, "PURCHASE"))
                .thenReturn(file(20L, "PURCHASE", currentPurchase));
        currentZip = TaxReportService.buildZip(Map.of(
                "purchase.csv", currentPurchase,
                "sales.csv", currentSales,
                "expense.csv", currentExpense));
        MonthlyTaxReportFile zip = file(20L, "ZIP", currentZip);
        zip.setFileName("202606_仁和商事_税理士提出.zip");
        when(fileMapper.findByReportIdAndType(20L, "ZIP")).thenReturn(zip);
    }

    private MonthlyTaxReport stubPreviousBundle(byte[] standalonePurchase, byte[] zippedPurchase) {
        MonthlyTaxReport previous = report(19L, "2026-05", 1);
        when(reportMapper.findLatestByYearMonth("2026-05")).thenReturn(previous);
        byte[] sales = TaxReportCsvGenerator.generateSalesCsv(List.of());
        byte[] expense = TaxReportCsvGenerator.generateExpenseCsv(
                0, List.of(), ExpenseArtifacts.production());
        MonthlyTaxReportFile purchaseFile = file(19L, "PURCHASE", standalonePurchase);
        MonthlyTaxReportFile salesFile = file(19L, "SALES", sales);
        MonthlyTaxReportFile expenseFile = file(19L, "EXPENSE", expense);
        when(fileMapper.findByReportIdAndType(19L, "PURCHASE")).thenReturn(purchaseFile);
        when(fileMapper.findByReportIdAndType(19L, "SALES")).thenReturn(salesFile);
        when(fileMapper.findByReportIdAndType(19L, "EXPENSE")).thenReturn(expenseFile);
        MonthlyTaxReportFile previousZip = file(19L, "ZIP", TaxReportService.buildZip(Map.of(
                purchaseFile.getFileName(), zippedPurchase,
                salesFile.getFileName(), sales,
                expenseFile.getFileName(), expense)));
        previousZip.setFileName("previous.zip");
        when(fileMapper.findByReportIdAndType(19L, "ZIP")).thenReturn(previousZip);
        return previous;
    }

    private MailDraft versionBoundMailDraft(Integer version, String attachmentSha256) {
        return service.mailDraft(2026, 6, version, attachmentSha256);
    }

    @Nested
    @DisplayName("凍結ファイルレビュー")
    class ReviewTests {

        @Test
        @DisplayName("🔴 確認画面の「古い」も一覧と同じ判定（行を指紋へ入れる前の版を古いと言わない・新しい版は客の欄の変更で古くなる）")
        void reviewStaleMatchesStatusForReportsBeforeRowFingerprint() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);
            com.scrapmetalrecycling.entity.Slip slip = com.scrapmetalrecycling.entity.Slip.builder()
                    .id(1L).slipNo(1001).customerId(7L).customerName("山田商店")
                    .transactionDate(java.time.LocalDateTime.of(2026, 6, 1, 9, 0))
                    .totalAmount(new java.math.BigDecimal("1000"))
                    .slipType("PURCHASE").status("LEDGER_CONFIRMED").paymentMethod("CASH").build();
            when(slipMapper.findPurchaseInRangeForTaxReport(any(), any())).thenReturn(List.of(slip));
            com.scrapmetalrecycling.entity.Customer customer =
                    com.scrapmetalrecycling.entity.Customer.builder().id(7L).build();
            when(customerMapper.findByIdList(anyList())).thenReturn(List.of(customer));
            TaxReportService.MonthData before = service.loadMonthData(2026, 6);
            String oldFormula = service.computePreRowSnapshotHash(before);
            String newFormula = service.computeSnapshotHash(before);

            customer.setPhone("090-1111-2222");

            current.setSourceSnapshotHash(oldFormula);
            assertThat(service.getReview(2026, 6, 2).isContentStale()).as("前の式の版").isFalse();
            current.setSourceSnapshotHash(newFormula);
            assertThat(service.getReview(2026, 6, 2).isContentStale()).as("新しい式の版").isTrue();
        }

        @Test
        @DisplayName("指定版のBLOBを集計し、ZIP実摘要・非0警告・前月参考を返す")
        void reviewUsesPersistedFilesAndPreviousMonthReference() {
            stubCurrentFiles();
            current.setCheckResultJson("[{\"code\":\"ZERO\",\"severity\":\"WARNING\",\"message\":\"無視\",\"count\":0,\"sampleSlipNos\":[]},"
                    + "{\"code\":\"OPEN\",\"severity\":\"WARNING\",\"message\":\"要確認\",\"count\":2,\"sampleSlipNos\":[38123]}]");
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            byte[] previousPurchase = TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                    new PurchaseRow(8, 5, 3, "前月商店 ", List.of("銅"), 1000L, "")), 0);
            stubPreviousBundle(previousPurchase, previousPurchase);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getVersion()).isEqualTo(2);
            assertThat(review.getAttachmentSha256()).isEqualTo(Sha256.hex(currentZip));
            assertThat(review.isContentStale()).isFalse();
            assertThat(review.getSummaries()).extracting("fileType", "rowCount", "totalAmount")
                    .contains(tuple("PURCHASE", 1, 1234L));
            assertThat(review.getPreviousMonthSummaries()).isNotNull();
            assertThat(review.getPreviousMonthSummaries()).extracting("fileType", "rowCount", "totalAmount")
                    .contains(tuple("PURCHASE", 1, 1000L));
            assertThat(review.getWarnings()).singleElement().satisfies(w -> {
                assertThat(w.getCode()).isEqualTo("OPEN");
                assertThat(w.getCount()).isEqualTo(2);
            });
        }

        @Test
        @DisplayName("前月レポートが無ければ前月参考は absent")
        void previousMonthReferenceIsAbsent() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getPreviousMonthSummaries()).isNull();
        }

        @Test
        @DisplayName("前月ZIPが欠落していても当月レビューと摘要は返す")
        void missingPreviousBundleIsIgnored() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);
            when(reportMapper.findLatestByYearMonth("2026-05"))
                    .thenReturn(report(19L, "2026-05", 1));

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getAttachmentSha256()).isEqualTo(Sha256.hex(currentZip));
            assertThat(review.getSummaries()).hasSize(3);
            assertThat(review.getPreviousMonthSummaries()).isNull();
        }

        @Test
        @DisplayName("前月CSVが改行で壊れていても当月レビューは返す")
        void malformedPreviousBundleIsIgnored() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);
            byte[] valid = TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                    new PurchaseRow(8, 5, 3, "前月商店 ", List.of("銅"), 1000L, "")), 0);
            byte[] malformed = new String(valid, java.nio.charset.StandardCharsets.UTF_8)
                    .replace("前月商店 銅仕入", "前月\n商店 銅仕入")
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8);
            stubPreviousBundle(malformed, malformed);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getAttachmentSha256()).isEqualTo(Sha256.hex(currentZip));
            assertThat(review.getPreviousMonthSummaries()).isNull();
        }

        @Test
        @DisplayName("前月ZIPと単体BLOBが乖離していても当月レビューは返す")
        void divergentPreviousBundleIsIgnored() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);
            byte[] standalone = TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                    new PurchaseRow(8, 5, 3, "前月商店 ", List.of("銅"), 1000L, "")), 0);
            byte[] zipped = TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                    new PurchaseRow(8, 5, 3, "改竄 ", List.of("銅"), 9999L, "")), 0);
            stubPreviousBundle(standalone, zipped);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getAttachmentSha256()).isEqualTo(Sha256.hex(currentZip));
            assertThat(review.getPreviousMonthSummaries()).isNull();
        }

        @Test
        @DisplayName("ファイル行APIはBLOBを日文検索し、ページサイズを200に制限する")
        void reviewFileRowsAreSearchableAndCapped() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            FileRowsResponse rows = service.getReviewFile(2026, 6, "PURCHASE", 2, 0, 500, "山田");

            assertThat(rows.getSize()).isEqualTo(200);
            assertThat(rows.getTotalElements()).isEqualTo(1);
            assertThat(rows.getRows()).singleElement().satisfies(row -> assertThat(row).contains("山田商店 鉄くず仕入"));
        }

        @Test
        @DisplayName("保存済みメタデータの出荷件数とCSV明細行数を別フィールドで返す")
        void salesSummarySeparatesShipmentAndDetailCounts() {
            stubCurrentFiles();
            current.setCheckResultJson("{\"checks\":[],\"salesShipmentCount\":1}");
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getSummaries()).filteredOn(s -> "SALES".equals(s.fileType()))
                    .singleElement().satisfies(summary -> {
                        assertThat(summary.shipmentCount()).isEqualTo(1);
                        assertThat(summary.detailRowCount()).isEqualTo(2);
                    });
        }

        @Test
        @DisplayName("従来の配列形check_result_jsonも読み込み、出荷件数は推測しない")
        void legacyCheckListLeavesShipmentCountUnknown() {
            stubCurrentFiles();
            current.setCheckResultJson("[]");
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getSummaries()).filteredOn(s -> "SALES".equals(s.fileType()))
                    .singleElement().satisfies(summary -> {
                        assertThat(summary.shipmentCount()).isNull();
                        assertThat(summary.detailRowCount()).isEqualTo(2);
                    });
        }

        @Test
        @DisplayName("ZIP内CSVと単体BLOBが不一致ならレビューを拒否する")
        void reviewRejectsStandaloneZipDivergence() {
            stubCurrentFiles();
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);
            when(fileMapper.findByReportIdAndType(20L, "PURCHASE")).thenReturn(file(
                    20L, "PURCHASE", TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                            new PurchaseRow(8, 6, 3, "改竄 ", List.of("銅"), 9999L, "")), 0)));

            assertThatThrownBy(() -> service.getReview(2026, 6, 2))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("ZIP").hasMessageContaining("単体");
        }

        @Test
        @DisplayName("新しい仕入税額根拠CSVもZIPと単体BLOBの一致を確認し、既存3帳票の集計を保つ")
        void reviewValidatesOptionalPurchaseTaxEvidence() {
            stubCurrentFiles();
            byte[] evidence = "\ufeff伝票番号,取引日\n38001,2026-09-01\n"
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8);
            MonthlyTaxReportFile evidenceFile = file(20L, "PURCHASE_TAX_BASIS", evidence);
            when(fileMapper.findByReportIdAndType(20L, "PURCHASE_TAX_BASIS")).thenReturn(evidenceFile);
            currentZip = TaxReportService.buildZip(Map.of(
                    "purchase.csv", currentPurchase,
                    "sales.csv", currentSales,
                    "expense.csv", currentExpense,
                    "purchase_tax_basis.csv", evidence));
            MonthlyTaxReportFile zip = file(20L, "ZIP", currentZip);
            zip.setFileName("202606_仁和商事_税理士提出.zip");
            when(fileMapper.findByReportIdAndType(20L, "ZIP")).thenReturn(zip);
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            ReviewResponse review = service.getReview(2026, 6, 2);

            assertThat(review.getSummaries()).extracting("fileType")
                    .containsExactlyInAnyOrder("PURCHASE", "SALES", "EXPENSE");
        }

        @Test
        @DisplayName("旧ZIPに提出対象外の追加ファイルがあればレビューを拒否する")
        void reviewRejectsUnexpectedZipEntry() {
            stubCurrentFiles();
            currentZip = TaxReportService.buildZip(Map.of(
                    "purchase.csv", currentPurchase,
                    "sales.csv", currentSales,
                    "expense.csv", currentExpense,
                    "確認事項.txt", "旧形式".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            MonthlyTaxReportFile zip = file(20L, "ZIP", currentZip);
            zip.setFileName("202606_仁和商事_税理士提出.zip");
            when(fileMapper.findByReportIdAndType(20L, "ZIP")).thenReturn(zip);
            when(reportMapper.findByYearMonthAndVersion("2026-06", 2)).thenReturn(current);

            assertThatThrownBy(() -> service.getReview(2026, 6, 2))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("ZIP").hasMessageContaining("ファイル構成");
        }
    }

    @Nested
    @DisplayName("レビュー確認")
    class ConfirmationTests {

        @Test
        @DisplayName("最新版・ZIP摘要・源快照をロック下で再確認して確認者を保存する")
        void confirmationRecordsReviewerAfterAtomicChecks() {
            stubCurrentFiles();
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

            var confirmed = service.confirmReview(2026, 6, 2, Sha256.hex(currentZip), "大王");

            assertThat(confirmed.getVersion()).isEqualTo(2);
            assertThat(confirmed.getReviewedBy()).isEqualTo("大王");
            assertThat(confirmed.getReviewedAt()).isNotNull();
            assertThat(current.getReviewedZipSha256()).isEqualTo(Sha256.hex(currentZip));
            verify(reportMapper).lockYearMonth("2026-06");
            verify(reportMapper).updateById(current);
        }

        @Test
        @DisplayName("同時再生成で requested version が最新版でなくなったら409で保存しない")
        void confirmationRejectsNewerVersion() {
            stubCurrentFiles();
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

            assertThatThrownBy(() -> service.confirmReview(2026, 6, 1, Sha256.hex(currentZip), "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("最新版");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("確認画面後にZIPバイトが変わったら409で保存しない")
        void confirmationRejectsZipChange() {
            stubCurrentFiles();
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

            assertThatThrownBy(() -> service.confirmReview(2026, 6, 2, "0".repeat(64), "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("ZIP");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("生成後に源データが変わったら409で保存しない")
        void confirmationRejectsStaleSource() {
            stubCurrentFiles();
            current.setSourceSnapshotHash("stale");
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

            assertThatThrownBy(() -> service.confirmReview(2026, 6, 2, Sha256.hex(currentZip), "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("元データ");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("生成済みの旧版でも売上欠落があればレビュー確認を固定しない")
        void confirmationRejectsMissingSaleInReport() {
            stubCurrentFiles();
            Slip missingSale = Slip.builder().id(71L).slipNo(38071).status("LEDGER_CONFIRMED")
                    .slipType("SALE").transactionDate(LocalDateTime.of(2026, 6, 7, 9, 0))
                    .totalAmount(new BigDecimal("40000")).build();
            when(slipMapper.findSaleSlipsWithoutShipment(any(), any())).thenReturn(List.of(missingSale));
            current.setSourceSnapshotHash(currentSourceHash(2026, 6));
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

            assertThatThrownBy(() -> service.confirmReview(
                    2026, 6, 2, Sha256.hex(currentZip), "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("38071")
                    .hasMessageContaining("派生出荷");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("ZIP内CSVと単体BLOBが不一致なら確認を保存しない")
        void confirmationRejectsStandaloneZipDivergence() {
            stubCurrentFiles();
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);
            when(fileMapper.findByReportIdAndType(20L, "PURCHASE")).thenReturn(file(
                    20L, "PURCHASE", TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 0)));

            assertThatThrownBy(() -> service.confirmReview(
                    2026, 6, 2, Sha256.hex(currentZip), "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("ZIP").hasMessageContaining("単体");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("列ずれした凍結CSVを含むZIPは確認保存しない")
        void confirmationRejectsMalformedFrozenCsv() {
            stubCurrentFiles();
            String malformed = new String(currentPurchase, java.nio.charset.StandardCharsets.UTF_8)
                    .replace("山田商店 鉄くず仕入", "山田,商店 鉄くず仕入");
            replacePurchaseBundle(malformed.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

            assertThatThrownBy(() -> service.confirmReview(
                    2026, 6, 2, Sha256.hex(currentZip), "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("CSV構造");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }
    }

    @Test
    @DisplayName("status は確認済み時刻・確認者・鮮度と送信可否を返す")
    void statusIncludesReviewAndSendability() {
        stubCurrentFiles();
        current.setReviewedAt(LocalDateTime.of(2026, 7, 1, 10, 0));
        current.setReviewedBy("大王");
        current.setReviewedZipSha256(Sha256.hex(currentZip));
        when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(current);

        var status = service.getStatus(2026, 6);

        assertThat(status.getReviewedAt()).isEqualTo(LocalDateTime.of(2026, 7, 1, 10, 0));
        assertThat(status.getReviewedBy()).isEqualTo("大王");
        assertThat(status.isContentStale()).isFalse();
        assertThat(status.isCanSend()).isTrue();
    }

    @Test
    @DisplayName("status はレビュー後にZIPと単体BLOBが乖離したら送信不可と返す")
    void statusDisablesSendForDivergentReviewedBundle() {
        stubCurrentFiles();
        current.setReviewedAt(LocalDateTime.of(2026, 7, 1, 10, 0));
        current.setReviewedBy("大王");
        current.setReviewedZipSha256(Sha256.hex(currentZip));
        when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(current);
        when(fileMapper.findByReportIdAndType(20L, "PURCHASE")).thenReturn(file(
                20L, "PURCHASE", TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 0)));

        assertThat(service.getStatus(2026, 6).isCanSend()).isFalse();
    }

    @Test
    @DisplayName("レビュー後の派生元売上伝票の計上確定は stale・送信不可としメールを送らない")
    void saleParentTransitionMakesReviewedReportStaleAndBlocksSend() {
        Shipment shipment = Shipment.builder().id(2L).slipId(9L).status("confirmed")
                .shipmentDate(LocalDateTime.of(2026, 6, 3, 9, 0)).build();
        Slip parent = Slip.builder().id(9L).status("SAVED").taxRate(new BigDecimal("10.0")).build();
        when(shipmentMapper.findInRangeForTaxReport(any(), any())).thenReturn(List.of(shipment));
        when(slipMapper.selectBatchIds(anyList())).thenReturn(List.of(parent));
        current.setSourceSnapshotHash(currentSourceHash(2026, 6));
        stubCurrentFiles();
        current.setReviewedAt(LocalDateTime.of(2026, 7, 1, 10, 0));
        current.setReviewedBy("大王");
        current.setReviewedZipSha256(Sha256.hex(currentZip));
        when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(current);
        when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);

        parent.setSaleConfirmedAt(LocalDateTime.of(2026, 6, 3, 10, 0));

        var status = service.getStatus(2026, 6);
        assertThat(status.isContentStale()).isTrue();
        assertThat(status.isCanSend()).isFalse();
        assertThatThrownBy(() -> service.sendMail(
                2026, 6, 2, Sha256.hex(currentZip), "owner@example.com", "大王"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("元データ");
        verifyNoInteractions(notificationService);
    }

    @Nested
    @DisplayName("版固定メール送信")
    class SendTests {

        @BeforeEach
        void reviewed() {
            stubCurrentFiles();
            current.setReviewedAt(LocalDateTime.of(2026, 7, 1, 10, 0));
            current.setReviewedBy("大王");
            current.setReviewedZipSha256(Sha256.hex(currentZip));
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(current);
            when(fileMapper.findMetaByReportId(20L)).thenReturn(List.of());
        }

        @Test
        @DisplayName("テスト送信も最新版・摘要に固定するがSENTにはしない")
        void testSendUsesLockedReviewedBytesWithoutMarkingSent() {
            Map<String, Object> result = service.sendMail(
                    2026, 6, 2, Sha256.hex(currentZip), "owner@example.com", "大王");

            assertThat(result.get("test")).isEqualTo(true);
            verify(notificationService).sendEmailWithAttachment(any(), any(), any(), any(), eq(currentZip));
            assertThat(current.getStatus()).isEqualTo("GENERATED");
            verify(reportMapper, never()).updateById(any(MonthlyTaxReport.class));
        }

        @Test
        @DisplayName("摘要不一致は409でメールを一切送らない")
        void digestMismatchSendsNoMail() {
            assertThatThrownBy(() -> service.sendMail(
                    2026, 6, 2, "f".repeat(64), "owner@example.com", "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("ZIP");
            verifyNoInteractions(notificationService);
        }

        @Test
        @DisplayName("同時再生成で requested version が古くなったら409でメールを一切送らない")
        void newerVersionSendsNoMail() {
            assertThatThrownBy(() -> service.sendMail(
                    2026, 6, 1, Sha256.hex(currentZip), "owner@example.com", "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("最新版");
            verifyNoInteractions(notificationService);
        }

        @Test
        @DisplayName("源データが陳腐化したら409でメールを一切送らない")
        void staleSourceSendsNoMail() {
            current.setSourceSnapshotHash("stale");

            assertThatThrownBy(() -> service.sendMail(
                    2026, 6, 2, Sha256.hex(currentZip), "owner@example.com", "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("元データ");
            verifyNoInteractions(notificationService);
        }

        @Test
        @DisplayName("送信直前にZIP内CSVと単体BLOBが不一致ならメールを送らない")
        void divergentBundleSendsNoMail() {
            when(fileMapper.findByReportIdAndType(20L, "PURCHASE")).thenReturn(file(
                    20L, "PURCHASE", TaxReportCsvGenerator.generatePurchaseCsv(List.of(), 0)));

            assertThatThrownBy(() -> service.sendMail(
                    2026, 6, 2, Sha256.hex(currentZip), "owner@example.com", "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("ZIP").hasMessageContaining("単体");
            verifyNoInteractions(notificationService);
        }

        @Test
        @DisplayName("改行分裂した凍結CSVを含むZIPは送信しない")
        void malformedFrozenCsvSendsNoMail() {
            String malformed = new String(currentPurchase, java.nio.charset.StandardCharsets.UTF_8)
                    .replace("山田商店 鉄くず仕入", "山田\n商店 鉄くず仕入");
            replacePurchaseBundle(malformed.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            current.setReviewedZipSha256(Sha256.hex(currentZip));

            assertThatThrownBy(() -> service.sendMail(
                    2026, 6, 2, Sha256.hex(currentZip), "owner@example.com", "大王"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("CSV構造");
            verifyNoInteractions(notificationService);
        }
    }

    @Nested
    @DisplayName("版固定メール草稿")
    class VersionBoundMailDraftTests {

        @BeforeEach
        void reviewed() {
            stubCurrentFiles();
            current.setReviewedAt(LocalDateTime.of(2026, 7, 1, 10, 0));
            current.setReviewedBy("大王");
            current.setReviewedZipSha256(Sha256.hex(currentZip));
            when(reportMapper.findLatestByYearMonthForUpdate("2026-06")).thenReturn(current);
            when(fileMapper.findMetaByReportId(20L)).thenReturn(List.of(
                    MonthlyTaxReportFile.builder().fileType("PURCHASE")
                            .fileName("202606_仁和商事_仕入記録_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("SALES")
                            .fileName("202606_仁和商事_売上記録_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("EXPENSE")
                            .fileName("202606_仁和商事_経費一覧_修正版v2.csv").build()));
        }

        @Test
        @DisplayName("確認済み最新版と摘要が一致すると、その版の実ファイル名だけで草稿を作る")
        void exactReviewedAttachmentBuildsDraftFromLockedReport() {
            MonthlyTaxReport unrelated = report(21L, "2026-06", 3);
            when(reportMapper.findLatestByYearMonth("2026-06")).thenReturn(unrelated);
            when(fileMapper.findMetaByReportId(21L)).thenReturn(List.of(
                    MonthlyTaxReportFile.builder().fileType("PURCHASE")
                            .fileName("wrong-latest.csv").build()));

            MailDraft draft = versionBoundMailDraft(2, Sha256.hex(currentZip));

            assertThat(draft.getBody())
                    .contains("202606_仁和商事_仕入記録_修正版v2.csv")
                    .contains("202606_仁和商事_売上記録_修正版v2.csv")
                    .contains("202606_仁和商事_経費一覧_修正版v2.csv")
                    .doesNotContain("wrong-latest.csv");
        }

        @Test
        @DisplayName("振込手数料一覧（裁定 275）: 添付に在る版だけ本文に説明を 1 行足す・無い版は本文が変わらない")
        void transferFeeNoteOnlyWhenTheFileIsAttached() {
            MailDraft without = versionBoundMailDraft(2, Sha256.hex(currentZip));
            assertThat(without.getBody()).doesNotContain("振込手数料");

            when(fileMapper.findMetaByReportId(20L)).thenReturn(List.of(
                    MonthlyTaxReportFile.builder().fileType("EXPENSE")
                            .fileName("202606_仁和商事_経費一覧_修正版v2.csv").build(),
                    MonthlyTaxReportFile.builder().fileType("TRANSFER_FEE")
                            .fileName("202606_仁和商事_振込手数料一覧_修正版v2.csv").build()));
            MailDraft with = versionBoundMailDraft(2, Sha256.hex(currentZip));
            assertThat(with.getBody())
                    .contains("・202606_仁和商事_振込手数料一覧_修正版v2.csv")
                    .contains("・振込手数料一覧：売上代金の入金で相手が差し引いた振込手数料（支払手数料）。");
        }

        @Test
        @DisplayName("版または摘要が一致しない草稿要求は409相当で拒否する")
        void mismatchedVersionOrDigestIsRejected() {
            assertThatThrownBy(() -> versionBoundMailDraft(1, Sha256.hex(currentZip)))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("最新版");
            assertThatThrownBy(() -> versionBoundMailDraft(2, "f".repeat(64)))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("ZIP");
        }

        @Test
        @DisplayName("版と摘要は両方指定するか両方省略する")
        void partialBindingIsRejected() {
            assertThatThrownBy(() -> versionBoundMailDraft(2, null))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> versionBoundMailDraft(null, Sha256.hex(currentZip)))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }
}
