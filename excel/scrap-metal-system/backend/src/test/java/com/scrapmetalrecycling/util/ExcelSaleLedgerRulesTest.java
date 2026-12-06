package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.LedgerRow;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Result;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.RowInput;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.SheetInput;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Status;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("売鉄記録 Excel の取込規則（sheet の選び方・年の補正・要確認・重複）")
class ExcelSaleLedgerRulesTest {

    /** 旧い sheet の見出し（会社名の見出しが無く、「列1」の次の列が会社）。 */
    private static final List<String> OLD_HEADER = List.of("日付", "品名", "空車重量", "総重量", "重量", "ダスト引き",
            "正味重量", "単価(税抜き)", "単価(税込み)", "金額計", "列1", "");
    private static final List<String> NEW_HEADER = List.of("日付", "品名", "空車重量", "総重量", "重量", "ダスト引き",
            "正味重量", "単価(税抜き)", "単価(税込み)", "金額計", "列1", "会社名", "車両番号");

    private static String serial(LocalDate d) {
        return Long.toString(ChronoUnit.DAYS.between(LocalDate.of(1899, 12, 30), d));
    }

    /** 1 行。正味 1000kg・税込 55 円・金額 55000 円が既定。 */
    private static List<String> row(LocalDate date, String company, String net, String amount) {
        return Arrays.asList(date == null ? "" : serial(date), "鉄くず", "14000", "15100", "1100", "100",
                net, "50", "55.00000000000001", amount, "\\", company);
    }

    private static SheetInput sheet(String name, List<String> header, List<List<String>> data) {
        List<RowInput> rows = new ArrayList<>();
        rows.add(new RowInput(1, header));
        for (int i = 0; i < data.size(); i++) rows.add(new RowInput(i + 2, data.get(i)));
        return new SheetInput(name, rows);
    }

    private static List<List<String>> monthly(LocalDate from, int months, String company) {
        List<List<String>> out = new ArrayList<>();
        for (int i = 0; i < months; i++) out.add(row(from.plusMonths(i), company, "1000", "55000"));
        return out;
    }

    private static List<LedgerRow> of(Result r, Status s) {
        return r.rows().stream().filter(x -> x.status() == s).toList();
    }

    @Test
    @DisplayName("金額計は税込のまま円に丸めて数え、会社は「列1」の次の列から取る")
    void countsTaxIncludedAmountRounded() {
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録202408", OLD_HEADER, List.of(
                row(LocalDate.of(2023, 9, 1), "A社", "9760", "493856.00000000003"),
                row(LocalDate.of(2023, 10, 2), "B社", "1000", "55000")))));
        List<LedgerRow> counted = of(r, Status.COUNTED);
        assertThat(counted).hasSize(2);
        assertThat(counted.get(0).amount()).isEqualByComparingTo("493856");
        assertThat(counted.get(0).company()).isEqualTo("A社");
        assertThat(counted.get(0).transactionDate()).isEqualTo(LocalDate.of(2023, 9, 1));
        assertThat(counted.get(0).unitPriceInTax()).isEqualByComparingTo("55.00");
    }

    @Test
    @DisplayName("名前が「(数字)」で終わる sheet と、売鉄・売買記録でない sheet は読まない")
    void skipsCopySheets() {
        Result r = ExcelSaleLedgerRules.apply(List.of(
                sheet("売鉄記録 (2)", NEW_HEADER, monthly(LocalDate.of(2025, 9, 2), 3, "A社")),
                sheet("売鉄記録（3）", NEW_HEADER, monthly(LocalDate.of(2025, 9, 2), 3, "A社")),
                sheet("仕入記録", NEW_HEADER, monthly(LocalDate.of(2025, 9, 2), 3, "A社"))));
        assertThat(r.rows()).isEmpty();
        assertThat(r.sheets()).allSatisfy(s -> assertThat(s.read()).isFalse());
    }

    @Test
    @DisplayName("期間外の行は、年を替えると期間に入る年が 1 つだけのとき補正し、元の日付を残す（総司令 10-23「唯一落进期间才补正」）")
    void correctsYearWhenExactlyOneYearFits() {
        List<List<String>> data = monthly(LocalDate.of(2024, 9, 2), 12, "A社");   // 2024-09〜2025-08
        data.add(row(LocalDate.of(2024, 1, 15), "B社", "1000", "55000"));          // → 2025-01（+1）
        data.add(row(LocalDate.of(2020, 3, 1), "B社", "1000", "55000"));           // → 2025-03（+5 の打ち間違い）
        data.add(row(LocalDate.of(2024, 2, 29), "B社", "1000", "55000"));          // 2025-02-29 は無い → 除外
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録202409-202508", OLD_HEADER, data)));

        List<LedgerRow> fixed = r.rows().stream().filter(LedgerRow::yearCorrected).toList();
        assertThat(fixed).extracting(LedgerRow::transactionDate)
                .containsExactly(LocalDate.of(2025, 1, 15), LocalDate.of(2025, 3, 1));
        assertThat(fixed).extracting(LedgerRow::originalDate)
                .containsExactly(LocalDate.of(2024, 1, 15), LocalDate.of(2020, 3, 1));
        assertThat(fixed).allSatisfy(x -> {
            assertThat(x.status()).isEqualTo(Status.COUNTED);
            assertThat(x.reason()).isEqualTo("日付の年を補正");
        });
        LedgerRow leap = r.rows().stream().filter(x -> x.originalDate().getDayOfMonth() == 29).findFirst().orElseThrow();
        assertThat(leap.status()).isEqualTo(Status.EXCLUDED);
        assertThat(leap.reason()).contains("期間外");
        assertThat(of(r, Status.COUNTED)).hasSize(14);
    }

    @Test
    @DisplayName("期間が 12 か月を超え、替えた年の候補が 2 つある行は補正せず除外する")
    void twoCandidateYearsAreExcluded() {
        List<List<String>> data = monthly(LocalDate.of(2025, 9, 2), 14, "A社");   // 2025-09〜2026-10
        data.add(row(LocalDate.of(2021, 1, 22), "B社", "1000", "55000"));          // → 2026-01 だけ
        data.add(row(LocalDate.of(2024, 9, 5), "B社", "1000", "55000"));           // 2025-09 と 2026-09 の 2 つ
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", NEW_HEADER, data)));

        assertThat(r.rows().stream().filter(LedgerRow::yearCorrected)).singleElement()
                .satisfies(x -> assertThat(x.transactionDate()).isEqualTo(LocalDate.of(2026, 1, 22)));
        LedgerRow two = r.rows().stream().filter(x -> x.originalDate().equals(LocalDate.of(2024, 9, 5))).findFirst().orElseThrow();
        assertThat(two.status()).isEqualTo(Status.EXCLUDED);
        assertThat(two.reason()).contains("年が 1 つに決まらない");
    }

    @Test
    @DisplayName("sheet の期間は名前ではなく、日付のある月の最も長い連続")
    void rangeIsLongestConsecutiveRun() {
        List<List<String>> data = monthly(LocalDate.of(2023, 9, 1), 12, "A社");    // 2023-09〜2024-08
        data.add(row(LocalDate.of(2026, 10, 1), "B社", "1000", "55000"));          // 孤立した 1 か月
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録202408", OLD_HEADER, data)));
        var s = r.sheets().get(0);
        assertThat(s.rangeFrom()).isEqualTo(java.time.YearMonth.of(2023, 9));
        assertThat(s.rangeTo()).isEqualTo(java.time.YearMonth.of(2024, 8));
        // 孤立した 2026-10 は期間外。年を替えると 2023-10 だけが入るので補正される
        assertThat(r.rows().stream().filter(LedgerRow::yearCorrected)).singleElement()
                .satisfies(x -> assertThat(x.transactionDate()).isEqualTo(LocalDate.of(2023, 10, 1)));
    }

    @Test
    @DisplayName("同じ月が複数の sheet にあれば主表「売鉄記録」を採り、他は写しとして読まず差を出す")
    void mainSheetWinsAndCopyDiffIsReported() {
        List<List<String>> copy = monthly(LocalDate.of(2025, 9, 2), 3, "A社");
        copy.add(row(LocalDate.of(2025, 10, 20), "B社", "400", "22637"));          // 写しにだけある 1 行
        Result r = ExcelSaleLedgerRules.apply(List.of(
                sheet("売買記録202509-11", OLD_HEADER, copy),
                sheet("売鉄記録", NEW_HEADER, monthly(LocalDate.of(2025, 9, 2), 14, "A社"))));

        assertThat(of(r, Status.COUNTED)).hasSize(14).allSatisfy(x -> assertThat(x.sheet()).isEqualTo("売鉄記録"));
        assertThat(r.copyDiffs()).singleElement().satisfies(d -> {
            assertThat(d.month()).isEqualTo(java.time.YearMonth.of(2025, 10));
            assertThat(d.sheet()).isEqualTo("売買記録202509-11");
            assertThat(d.chosenSheet()).isEqualTo("売鉄記録");
            assertThat(d.rowDiff()).isEqualTo(1);
            assertThat(d.amountDiff()).isEqualByComparingTo("22637");
        });
        assertThat(of(r, Status.EXCLUDED)).hasSize(4).allSatisfy(x -> assertThat(x.reason()).contains("写し"));
    }

    @Test
    @DisplayName("主表に無い月は、その月の行が最も多い sheet を採る")
    void mostRowsWinsWithoutMain() {
        List<List<String>> many = monthly(LocalDate.of(2026, 7, 1), 1, "A社");
        many.add(row(LocalDate.of(2026, 7, 2), "A社", "1000", "55000"));
        Result r = ExcelSaleLedgerRules.apply(List.of(
                sheet("売鉄記録202607", NEW_HEADER, monthly(LocalDate.of(2026, 7, 1), 1, "A社")),
                sheet("売鉄記録202607-2", NEW_HEADER, many)));
        assertThat(of(r, Status.COUNTED)).hasSize(2).allSatisfy(x -> assertThat(x.sheet()).isEqualTo("売鉄記録202607-2"));
    }

    @Test
    @DisplayName("正味か金額が 0 以下・数字でない行は要確認で数えない")
    void nonPositiveIsNeedsReview() {
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", NEW_HEADER, List.of(
                row(LocalDate.of(2026, 10, 22), "A社", "0", "0"),
                row(LocalDate.of(2026, 10, 22), "A社", "1000", "-5"),
                row(LocalDate.of(2026, 10, 22), "A社", "abc", "55000"),
                row(LocalDate.of(2026, 10, 22), "A社", "1000", "55000")))));
        assertThat(of(r, Status.NEEDS_REVIEW)).hasSize(3);
        assertThat(of(r, Status.COUNTED)).hasSize(1);
    }

    @Test
    @DisplayName("日付・会社・品名・総重量・空車重量・正味・金額が全部同じ行は 1 本目だけ数え、2 本目以降は要確認に出す（黙って落とさない）")
    void duplicateIsReviewedNotDropped() {
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", NEW_HEADER, List.of(
                row(LocalDate.of(2026, 9, 30), "A社", "1000", "55000"),
                row(LocalDate.of(2026, 9, 30), "A社", "1000", "55000"),
                row(LocalDate.of(2026, 9, 30), "B社", "1000", "55000")))));
        assertThat(of(r, Status.COUNTED)).hasSize(2);
        assertThat(of(r, Status.NEEDS_REVIEW)).singleElement().satisfies(x -> {
            assertThat(x.rowNumber()).isEqualTo(3);
            assertThat(x.reason()).contains("同じ行").contains("2 行目");
        });
    }

    @Test
    @DisplayName("正味と金額が同じでも総重量・空車重量が違えば別の車（重複にしない・202409-202508 の 118/119 行の形）")
    void sameNetButDifferentScaleReadingsAreTwoTrucks() {
        List<String> first = row(LocalDate.of(2024, 10, 15), "A社", "4560", "181077");
        List<String> second = new ArrayList<>(first);
        second.set(2, "16480");   // 空車重量
        second.set(3, "21040");   // 総重量
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", NEW_HEADER, List.of(first, second))));
        assertThat(of(r, Status.COUNTED)).hasSize(2);
        assertThat(of(r, Status.NEEDS_REVIEW)).isEmpty();
    }

    @Test
    @DisplayName("日付が空で金額も空か 0 の行は数えず一覧にも出さない。日付が空で金額だけある行は要確認")
    void blankRowsAreIgnored() {
        List<String> blank = Arrays.asList("", "", "", "", "", "", "", "", "", "", "", "");
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", NEW_HEADER, List.of(
                row(LocalDate.of(2026, 10, 1), "A社", "1000", "55000"),
                blank,
                row(null, "", "0", "0"),                                      // 数式だけ残った行（金額 0）
                row(null, "A社", "1000", "55000")))));
        assertThat(r.blankRows()).isEqualTo(2);
        assertThat(r.rows()).hasSize(2);
        assertThat(of(r, Status.NEEDS_REVIEW)).singleElement().satisfies(x -> assertThat(x.reason()).contains("日付"));
    }

    @Test
    @DisplayName("2023-09 より前の行は範囲外として除外する")
    void beforeFloorIsExcluded() {
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録202408", OLD_HEADER,
                monthly(LocalDate.of(2023, 7, 1), 4, "A社"))));
        assertThat(of(r, Status.COUNTED)).hasSize(2);
        assertThat(of(r, Status.EXCLUDED)).hasSize(2).allSatisfy(x -> assertThat(x.reason()).contains("2023-09"));
    }

    @Test
    @DisplayName("日付・品名・正味重量・金額計の見出しが無い sheet は読まず理由を出す")
    void missingHeaderSkipsSheet() {
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", List.of("日付", "品名"),
                monthly(LocalDate.of(2026, 10, 1), 1, "A社"))));
        assertThat(r.rows()).isEmpty();
        assertThat(r.sheets().get(0).read()).isFalse();
        assertThat(r.sheets().get(0).note()).contains("見出し");
    }

    @Test
    @DisplayName("文字の日付（2026/10/01）も読む")
    void textDate() {
        List<String> r1 = new ArrayList<>(row(LocalDate.of(2026, 10, 1), "A社", "1000", "55000"));
        r1.set(0, "2026/10/01");
        Result r = ExcelSaleLedgerRules.apply(List.of(sheet("売鉄記録", NEW_HEADER, List.of(r1))));
        assertThat(of(r, Status.COUNTED)).singleElement()
                .satisfies(x -> assertThat(x.transactionDate()).isEqualTo(LocalDate.of(2026, 10, 1)));
    }
}
