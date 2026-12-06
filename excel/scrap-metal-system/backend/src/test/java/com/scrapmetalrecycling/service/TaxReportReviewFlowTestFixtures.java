package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.MonthlyTaxReport;
import com.scrapmetalrecycling.entity.MonthlyTaxReportFile;
import com.scrapmetalrecycling.mapper.MonthlyTaxReportFileMapper;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseArtifacts;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.SalesRow;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.mockito.Mockito.when;

/**
 * {@code loadValidatedReviewedBundle} を通る最小のファイル束（3 CSV + 同じバイトの ZIP）。
 *
 * <p>元は {@code TaxReportReviewFlowTest} の private ヘルパーで、レポート id を 20L に
 * 直書きしていた。凍結月のテストが別の id で同じ束を要るので、{@code report.getId()} で
 * 組み立てる形へ抜き出した（あちらは呼び先をここへ向けただけで中身は同じ）。</p>
 */
final class TaxReportReviewFlowTestFixtures {

    private TaxReportReviewFlowTestFixtures() {
    }

    /** 3 CSV と ZIP を {@code fileMapper} へ仕込み、ZIP の行を返す */
    static MonthlyTaxReportFile stubMinimalBundle(MonthlyTaxReportFileMapper fileMapper,
                                                  MonthlyTaxReport report) {
        long reportId = report.getId();
        MonthlyTaxReportFile purchaseFile = file(reportId, "PURCHASE", purchaseCsv());
        MonthlyTaxReportFile salesFile = file(reportId, "SALES", salesCsv());
        MonthlyTaxReportFile expenseFile = file(reportId, "EXPENSE", expenseCsv());
        when(fileMapper.findByReportIdAndType(reportId, "PURCHASE")).thenReturn(purchaseFile);
        when(fileMapper.findByReportIdAndType(reportId, "SALES")).thenReturn(salesFile);
        when(fileMapper.findByReportIdAndType(reportId, "EXPENSE")).thenReturn(expenseFile);

        MonthlyTaxReportFile zip = file(reportId, "ZIP", TaxReportService.buildZip(Map.of(
                purchaseFile.getFileName(), purchaseFile.getContent(),
                salesFile.getFileName(), salesFile.getContent(),
                expenseFile.getFileName(), expenseFile.getContent())));
        zip.setFileName(zipFileName(report.getYearMonth()));
        when(fileMapper.findByReportIdAndType(reportId, "ZIP")).thenReturn(zip);
        return zip;
    }

    static byte[] purchaseCsv() {
        return TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                new PurchaseRow(8, 6, 3, "山田商店 ", List.of("鉄くず"), 1234L, "T")), 0);
    }

    static byte[] salesCsv() {
        return TaxReportCsvGenerator.generateSalesCsv(List.of(
                new SalesRow(2026, 6, 3, "鉄", 100L, 500L, 400L, 0L, 400L,
                        50L, new BigDecimal("55.00"), 22000L, "", "東京金属", ""),
                new SalesRow(2026, 6, 3, "銅", 100L, 300L, 200L, 0L, 200L,
                        100L, new BigDecimal("110.00"), 22000L, "", "東京金属", "")));
    }

    static byte[] expenseCsv() {
        return TaxReportCsvGenerator.generateExpenseCsv(0, List.of(), ExpenseArtifacts.production());
    }

    static MonthlyTaxReportFile file(long reportId, String type, byte[] content) {
        return MonthlyTaxReportFile.builder().reportId(reportId).fileType(type)
                .fileName(type.toLowerCase() + ".csv").content(content).build();
    }

    /** 例: 2026-06 → 202606_仁和商事_税理士提出.zip（束の検証には効かないが、実物と同じ形にしておく） */
    private static String zipFileName(String yearMonth) {
        return yearMonth.replace("-", "") + "_仁和商事_税理士提出.zip";
    }
}
