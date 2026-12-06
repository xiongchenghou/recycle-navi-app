package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseArtifacts;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.ExpenseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.PurchaseRow;
import com.scrapmetalrecycling.service.TaxReportCsvGenerator.SalesRow;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

@DisplayName("凍結済み税理士CSVレビュー")
class TaxReportFrozenFileReviewServiceTest {

    private final TaxReportFrozenFileReviewService service =
            new TaxReportFrozenFileReviewService();

    @Test
    @DisplayName("UTF-8 BOM と日本語を保った仕入CSVから業務件数・金額・残高を集計する")
    void parsesPurchaseBomJapaneseAndSummary() {
        byte[] csv = TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                new PurchaseRow(8, 6, 3, "山田商店 ", List.of("鉄くず", "銅A"), 1234L, "T")), 0);

        var parsed = service.parse("PURCHASE", csv);

        assertThat(parsed.headers()).startsWith("年", "月", "日", "摘　　　要");
        assertThat(parsed.rows()).hasSize(1);
        assertThat(parsed.rows().get(0)).contains("山田商店 鉄くず、銅A仕入", "1234 ", "-1234 ");
        assertThat(service.page(parsed, "", 0, 50).totalElements()).isEqualTo(1);
        assertThat(parsed.summary().rowCount()).isEqualTo(1);
        assertThat(parsed.summary().totalAmount()).isEqualTo(1234L);
        assertThat(parsed.summary().closingBalance()).isEqualTo(-1234L);
    }

    @Test
    @DisplayName("拡張13列の仕入CSVも凍結レビューでき、追加列を画面へ返す")
    void parsesExtendedPurchaseColumns() {
        byte[] csv = TaxReportCsvGenerator.generateExtendedPurchaseCsv(List.of(
                new PurchaseRow(8, 9, 3, "山田商店 ", List.of("銅A"), 1234L, "T",
                        "MONTHLY / 締日31 / 支払日31", "VERIFIED_REGISTERED", "T1234567890123",
                        "山田 太郎", "2200004", "神奈川県横浜市西区１-２-３", "045-111-2222",
                        "会社員", "個人", "申告済")));

        var parsed = service.parse("PURCHASE", csv);

        // 便6 E-3（裁定 11-1）: 13 → 20 列。先頭 13 列は一字も動かしていない
        assertThat(parsed.headers()).hasSize(20);
        assertThat(parsed.columns()).extracting("key", "label")
                .contains(tuple("paymentTerms", "支払条件"),
                        tuple("invoiceStatus", "登録確認状況"),
                        tuple("invoiceNumber", "登録番号"),
                        tuple("customerAddress", "住所又は所在地"),
                        tuple("customerOccupation", "職業"),
                        tuple("infoProvision", "情報提供状況"));
        assertThat(parsed.rows()).singleElement().satisfies(row -> {
            assertThat(row).hasSize(20);
            assertThat(row).contains("MONTHLY / 締日31 / 支払日31", "VERIFIED_REGISTERED", "T1234567890123",
                    "神奈川県横浜市西区１-２-３", "会社員", "申告済");
        });
        assertThat(parsed.summary().totalAmount()).isEqualTo(1234L);
    }

    @Test
    @DisplayName("🔴 便6 E-3 より前に凍結した 13 列のレポートも、今までどおり読める")
    void stillParsesPreE3ThirteenColumnFile() {
        /* 🔴 旧 10 列の定数（凍結済み・黄金サンプルが縛っている）から組む。
           <b>伸びる側の PURCHASE_EXTENDED_HEADER からは作らない</b> ——
           それで作ると「古い形も読める」を確かめたことにならない。 */
        String header = TaxReportCsvGenerator.PURCHASE_HEADER + ",支払条件,登録確認状況,登録番号";
        String opening = TaxReportCsvGenerator.PURCHASE_OPENING_LINE + ",,,";
        String row = "8,9,3,山田商店 銅A仕入,,1234 ,-1234 ,T,,,MONTHLY,VERIFIED_REGISTERED,T1234567890123";
        byte[] csv = (header + "\r\n" + opening + "\r\n" + row + "\r\n")
                .getBytes(java.nio.charset.StandardCharsets.UTF_8);

        var parsed = service.parse("PURCHASE", csv);

        assertThat(parsed.headers()).hasSize(13);
        assertThat(parsed.rows()).singleElement().satisfies(r -> assertThat(r).hasSize(13));
        assertThat(parsed.summary().totalAmount()).isEqualTo(1234L);
    }

    @Test
    @DisplayName("仕入CSVは標準残高シード行だけを隠し、日付欠落でも非空の異常行はレビューに残す")
    void keepsNonEmptyDatelessPurchaseAnomalyVisible() {
        byte[] csv = String.join("\n",
                "\ufeff年,月,日,摘　　　要,借方金額,貸方金額,差引残高,,,",
                ",,,,,,0 ,,,",
                ",,,日付欠落の仕入,,500 ,-500 ,T,,",
                "8,6,3,山田商店 鉄くず仕入,,1234 ,-1234 ,T,,",
                "").getBytes(StandardCharsets.UTF_8);

        var parsed = service.parse("PURCHASE", csv);

        assertThat(parsed.rows())
                .extracting(row -> row.get(3))
                .containsExactly("日付欠落の仕入", "山田商店 鉄くず仕入");
        assertThat(service.page(parsed, "", 0, 50).totalElements()).isEqualTo(2);
    }

    @Test
    @DisplayName("売上CSVは日文検索でき、正味重量と金額を合計してページングする")
    void searchesAndPagesSalesRows() {
        byte[] csv = TaxReportCsvGenerator.generateSalesCsv(List.of(
                new SalesRow(2026, 6, 1, "鉄くず", 100L, 500L, 400L, 10L, 390L,
                        50L, new BigDecimal("55.00"), 21450L, "", "東京金属", ""),
                new SalesRow(2026, 6, 2, "銅A", 100L, 300L, 200L, 0L, 200L,
                        100L, new BigDecimal("110.00"), 22000L, "", "大阪商事", ""),
                new SalesRow(2026, 6, 3, "アルミ", 50L, 150L, 100L, 0L, 100L,
                        80L, new BigDecimal("88.00"), 8800L, "", "東京金属", "")));

        var parsed = service.parse("SALES", csv);
        var page = service.page(parsed, "東京", 1, 1);

        assertThat(parsed.summary().rowCount()).isEqualTo(3);
        assertThat(parsed.summary().totalAmount()).isEqualTo(52250L);
        assertThat(parsed.summary().totalNetWeightKg()).isEqualByComparingTo("690.0");
        assertThat(parsed.summary().quantityBreakdown().getQuantities()).singleElement().satisfies(quantity -> {
            assertThat(quantity.getUnit()).isEqualTo("kg");
            assertThat(quantity.getQuantity()).isEqualByComparingTo("690.0");
        });
        assertThat(page.totalElements()).isEqualTo(2);
        assertThat(page.totalPages()).isEqualTo(2);
        assertThat(page.rows()).singleElement().satisfies(row -> assertThat(row).contains("アルミ", "東京金属"));
    }

    @Test
    @DisplayName("凍結売上CSVのkgと本を混ぜずに集計する")
    void groupsFrozenSalesQuantitiesByRecordedUnit() {
        byte[] csv = TaxReportCsvGenerator.generateSalesCsv(List.of(
                new SalesRow(2026, 6, 1, "鉄", null, 160, 160, 0, 160,
                        50L, new BigDecimal("55"), 8800L, "", "東京金属", "", "kg"),
                new SalesRow(2026, 6, 1, "タイヤ", null, 2, 2, 0, 2,
                        500L, new BigDecimal("550"), 1100L, "", "東京金属", "", "本")));

        var summary = service.parse("SALES", csv).summary();

        assertThat(summary.totalNetWeightKg()).isEqualByComparingTo("160");
        assertThat(summary.quantityBreakdown().getQuantities())
                .extracting(QuantityBreakdownDTO.Quantity::getUnit, QuantityBreakdownDTO.Quantity::getQuantity)
                .containsExactly(tuple("kg", new BigDecimal("160.0")), tuple("本", new BigDecimal("2.0")));
    }

    @Test
    @DisplayName("経費CSVは繰越を取引件数から除き、借方・貸方・終残高を集計する")
    void summarizesExpenseWithoutCountingCarryover() {
        byte[] csv = TaxReportCsvGenerator.generateExpenseCsv(500L, List.of(
                new ExpenseRow(8, 6, 1, "", 3000L, null),
                new ExpenseRow(8, 6, 2, "燃料費", null, 1200L)), ExpenseArtifacts.production());

        var parsed = service.parse("EXPENSE", csv);

        assertThat(parsed.rows()).hasSize(3);
        assertThat(parsed.summary().rowCount()).isEqualTo(2);
        assertThat(parsed.summary().totalDebit()).isEqualTo(3000L);
        assertThat(parsed.summary().totalCredit()).isEqualTo(1200L);
        assertThat(parsed.summary().openingBalance()).isEqualTo(500L);
        assertThat(parsed.summary().closingBalance()).isEqualTo(2300L);
    }

    @Test
    @DisplayName("空ファイルと BOM だけのファイルは空のレビューとして扱う")
    void handlesEmptyFiles() {
        for (byte[] content : List.of(new byte[0], new byte[]{(byte) 0xef, (byte) 0xbb, (byte) 0xbf})) {
            var parsed = service.parse("PURCHASE", content);
            assertThat(parsed.headers()).isEmpty();
            assertThat(parsed.rows()).isEmpty();
            assertThat(parsed.summary().rowCount()).isZero();
            assertThat(parsed.summary().totalAmount()).isZero();
        }
    }

    @Test
    @DisplayName("CRLF の既存CSVも読み、検索は大文字小文字を区別しない")
    void handlesCrLfAndCaseInsensitiveSearch() {
        byte[] generated = TaxReportCsvGenerator.generateSalesCsv(List.of(
                new SalesRow(2026, 6, 1, "Alpha", 100L, 500L, 400L, 10L, 390L,
                        50L, new BigDecimal("55.00"), 21450L, "", "Tokyo", ""),
                new SalesRow(2026, 6, 2, "beta", 100L, 300L, 200L, 0L, 200L,
                        100L, new BigDecimal("110.00"), 22000L, "", "Osaka", "")));
        byte[] csv = generated;   // 生成器は CRLF（2026-10-10〜）。LF で凍結された旧版も下で読める
        byte[] lf = new String(generated, StandardCharsets.UTF_8).replace("\r\n", "\n").getBytes(StandardCharsets.UTF_8);
        assertThat(service.parse("SALES", lf).rows()).hasSize(2);

        var parsed = service.parse("SALES", csv);
        var page = service.page(parsed, "ALPHA", 0, 50);

        assertThat(page.rows()).singleElement().satisfies(row -> assertThat(row).contains("Alpha"));
        assertThat(parsed.columns()).extracting("key", "label")
                .contains(tuple("customerName", "会社名"), tuple("note", "車両番号"));

        // 6 月分までの旧表頭（第 12・13 列が空）で出した凍結ファイルも、出した当時の紙として読める
        byte[] legacy = TaxReportCsvGenerator.generateSalesCsv(List.of(
                new SalesRow(2026, 6, 1, "Alpha", 100L, 500L, 400L, 10L, 390L,
                        50L, new BigDecimal("55.00"), 21450L, "", "Tokyo", "")), TaxReportCsvGenerator.SALES_HEADER_LEGACY);
        assertThat(service.parse("SALES", legacy).columns()).extracting("key", "label")
                .contains(tuple("customerName", "得意先"), tuple("note", "備考"));
    }

    @Test
    @DisplayName("非常に大きいページ番号でも整数オーバーフローせず空ページを返す")
    void hugePageNumberReturnsEmptyPage() {
        var parsed = service.parse("SALES", TaxReportCsvGenerator.generateSalesCsv(List.of(
                new SalesRow(2026, 6, 1, "Alpha", 100L, 500L, 400L, 10L, 390L,
                        50L, new BigDecimal("55.00"), 21450L, "", "Tokyo", ""))));

        var page = service.page(parsed, "", Integer.MAX_VALUE, 200);

        assertThat(page.rows()).isEmpty();
        assertThat(page.totalElements()).isEqualTo(1);
    }

    @Test
    @DisplayName("カンマ混入で列数が増えた凍結CSVはレビュー不能とする")
    void rejectsDelimiterBrokenRow() {
        byte[] valid = TaxReportCsvGenerator.generatePurchaseCsv(List.of(
                new PurchaseRow(8, 6, 3, "山田商店 ", List.of("鉄くず"), 1234L, "T")), 0);
        String broken = new String(valid, StandardCharsets.UTF_8)
                .replace("山田商店 鉄くず仕入", "山田,商店 鉄くず仕入");

        assertThatThrownBy(() -> service.parse("PURCHASE", broken.getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("CSV構造");
    }

    @Test
    @DisplayName("改行混入で行が分裂した凍結CSVはレビュー不能とする")
    void rejectsNewlineBrokenRow() {
        byte[] valid = TaxReportCsvGenerator.generateExpenseCsv(500L, List.of(
                new ExpenseRow(8, 6, 2, "燃料費", null, 1200L)), ExpenseArtifacts.production());
        String broken = new String(valid, StandardCharsets.UTF_8)
                .replace("燃料費", "燃料\n費");

        assertThatThrownBy(() -> service.parse("EXPENSE", broken.getBytes(StandardCharsets.UTF_8)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("CSV構造");
    }
}
