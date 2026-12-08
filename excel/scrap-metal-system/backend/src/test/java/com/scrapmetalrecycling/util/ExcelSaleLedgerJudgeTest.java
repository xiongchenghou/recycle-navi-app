package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.Kind;
import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.Row;
import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.SlipLine;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** 契約 §3（並びずれと人の修正の見分け）・§5（日 × 買主の照合）の純関数。買主名はすべて架空 */
class ExcelSaleLedgerJudgeTest {

    static final LocalDate D = LocalDate.of(2026, 11, 20);

    static Row row(String id, String product, String gross, String net, String exTax) {
        return new Row(id, 10, D, product, null, bd(gross), bd(net), bd("0"), bd(net), bd(exTax),
                exTax == null ? null : bd(exTax).multiply(new BigDecimal("1.1")), null, "架空メタル商会", null);
    }

    static BigDecimal bd(String s) { return s == null ? null : new BigDecimal(s); }

    @Nested
    class Classify {
        // 契約 §3 の例: a・b は同じ日・同じ会社・同じ品名。テーブル5 だけ並べ替えて中身が入れ替わった
        final Row a = row("a", "ヘビー", "15230", "6100", "52");
        final Row b = row("b", "ヘビー", "14900", "5800", "52");

        @Test
        void swappedBySortIsContentMismatchForBoth() {
            Row aNow = row("a", "ヘビー", "14900", "5800", "52");
            Row bNow = row("b", "ヘビー", "15230", "6100", "52");
            Map<String, Kind> k = ExcelSaleLedgerJudge.classify(List.of(aNow, bNow), Map.of("a", a, "b", b));
            assertThat(k).containsEntry("a", Kind.CONTENT_MISMATCH).containsEntry("b", Kind.CONTENT_MISMATCH);
        }

        @Test
        void newNumberNobodyHadIsChanged() {
            Row aNow = row("a", "ヘビー", "15230", "6150", "52");
            Map<String, Kind> k = ExcelSaleLedgerJudge.classify(List.of(aNow, b), Map.of("a", a, "b", b));
            assertThat(k).containsEntry("a", Kind.CHANGED).containsEntry("b", Kind.UNCHANGED);
        }

        @Test
        void productRenamedIsIdentityChanged() {
            Row aNow = row("a", "新断", "15230", "6150", "52");
            assertThat(ExcelSaleLedgerJudge.classify(List.of(aNow), Map.of("a", a))).containsEntry("a", Kind.IDENTITY_CHANGED);
        }

        @Test
        void firstSendIsAddedEvenIfItLooksLikeAnotherRow() {
            Row c = row("c", "ヘビー", "15230", "6100", "52");
            assertThat(ExcelSaleLedgerJudge.classify(List.of(c), Map.of("a", a))).containsEntry("c", Kind.ADDED);
        }

        @Test
        void sameNumbersWrittenDifferentlyAreUnchanged() {
            Row aNow = row("a", "ヘビー", "15230.00", "6100.0", "52.000");
            assertThat(ExcelSaleLedgerJudge.classify(List.of(aNow), Map.of("a", a))).containsEntry("a", Kind.UNCHANGED);
        }

        @Test
        void bracketWidthAndSpacesDoNotMakeIdentityChange() {
            Row old = new Row("x", 1, D, "ヘビー", null, null, bd("1"), null, bd("1"), bd("1"), null, null, "(株)架空 メタル", null);
            Row now = new Row("x", 1, D, "ヘビー", null, null, bd("2"), null, bd("2"), bd("1"), null, null, "（株）架空メタル", null);
            assertThat(ExcelSaleLedgerJudge.classify(List.of(now), Map.of("x", old))).containsEntry("x", Kind.CHANGED);
        }
    }

    @Nested
    class Compare {
        SlipLine line(long slipId, long itemId, String product, String net, String unit) {
            return new SlipLine(slipId, itemId, product, bd(net), bd(unit), "EXCL", 0);
        }

        @Test
        void sameWeightsAreMatched() {
            var r = ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", "6100", "52")),
                    List.of(line(1, 11, "ヘビー", "6100", "52")));
            assertThat(r.status()).isEqualTo("MATCHED");
            assertThat(r.pairs()).hasSize(1);
        }

        @Test
        void differentWeightIsWeightDiffWithSignedKg() {
            var r = ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", "6150", "52")),
                    List.of(line(1, 11, "ヘビー", "6100", "52")));
            assertThat(r.status()).isEqualTo("WEIGHT_DIFF");
            assertThat(r.weightDiffKg()).isEqualByComparingTo("50");
        }

        @Test
        void noSlipLinesIsNoSlip() {
            assertThat(ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", "1", "1")), List.of()).status()).isEqualTo("NO_SLIP");
        }

        @Test
        void productOnlyOnOneSide() {
            var r = ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", "1", "1"), row("b", "新断", "1", "1", "1")),
                    List.of(line(1, 11, "ヘビー", "1", "1")));
            assertThat(r.status()).isEqualTo("EXCEL_ONLY_PRODUCT");
            assertThat(ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", "1", "1")),
                    List.of(line(1, 11, "ヘビー", "1", "1"), line(1, 12, "新断", "1", "1"))).status()).isEqualTo("SYSTEM_ONLY_PRODUCT");
        }

        @Test
        void unknownWeightIsNotZeroAndBlocksTotal() {
            var r = ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", null, "52"), row("b", "新断", "1", "100", "40")),
                    List.of(line(1, 11, "ヘビー", "6100", "52"), line(1, 12, "新断", "100", "40")));
            assertThat(r.status()).isEqualTo("WEIGHT_UNKNOWN");
            assertThat(r.unknownWeightRows()).isEqualTo(1);
            assertThat(r.excelNetTotal()).isNull();
        }

        @Test
        void twoRowsOfSameProductAreComparedBySumButNotPaired() {
            var r = ExcelSaleLedgerJudge.compare(List.of(row("a", "ヘビー", "1", "100", "52"), row("b", "ヘビー", "1", "200", "52")),
                    List.of(line(1, 11, "ヘビー", "200", "52"), line(2, 21, "ヘビー", "100", "52")));
            assertThat(r.status()).isEqualTo("MATCHED");
            assertThat(r.pairs()).isEmpty();
            assertThat(r.ambiguous()).isTrue();
        }

        @Test
        void handEditedAmountIsANoticeOnly() {
            Row a = new Row("a", 1, D, "ヘビー", null, null, bd("100"), null, bd("100"), bd("50"), bd("55"), bd("5400"), "架空メタル商会", null);
            var r = ExcelSaleLedgerJudge.compare(List.of(a), List.of(line(1, 11, "ヘビー", "100", "50")));
            assertThat(r.status()).isEqualTo("MATCHED");
            assertThat(r.amountDiffRows()).isEqualTo(1);
        }
    }

    @Test
    void statementTotalIsFloorPerLineThenTaxOnce() {
        // 100.5kg × 33 = 3316.5 → 3316 ／ 10kg × 7.7 = 77 → 合計 3393 ・税 round(339.3)=339 → 3732
        Row a = new Row("a", 1, D, "銅", null, null, null, null, bd("100.5"), bd("33"), null, null, "架空", null);
        Row b = new Row("b", 1, D, "真鍮", null, null, null, null, bd("10"), bd("7.7"), null, null, "架空", null);
        assertThat(ExcelSaleLedgerJudge.statementTotal(List.of(a, b), bd("10"))).isEqualByComparingTo("3732");
    }

    @Test
    void contentHashIgnoresExcelRowNumber() {
        Row a = row("a", "ヘビー", "1", "2", "3");
        Row moved = new Row("a", 999, a.date(), a.productName(), a.emptyWeight(), a.grossWeight(), a.weight(), a.dustDeduction(),
                a.netWeight(), a.unitPriceExTax(), a.unitPriceInTax(), a.amount(), a.companyName(), a.plateNo());
        assertThat(ExcelSaleLedgerJudge.hash(moved)).isEqualTo(ExcelSaleLedgerJudge.hash(a));
    }
}
