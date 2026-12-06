package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 第 3 便 C: 直した 1 回を「どの行の何を幾つから幾つへ」に翻す */
class SaleCorrectionDiffTest {

    private static final ObjectMapper OM = new ObjectMapper();

    private static BigDecimal d(String v) { return v == null ? null : new BigDecimal(v); }

    private static SaleCorrectionDiff.Line line(long id, int no, String name, String gross, String empty, String dust,
                                                String rate, String ded, String net, String price, Integer splitOf) {
        return new SaleCorrectionDiff.Line(id, no, name, d(gross), d(empty), d(dust), d(rate), d(ded), d(net), d(price), splitOf, null);
    }

    private static List<String> kinds(List<SaleCorrectionDiff.Change> cs) {
        return cs.stream().map(SaleCorrectionDiff.Change::kind).toList();
    }

    @Test
    void 同じなら何も出さない() {
        var a = line(1, 1, "アルミ缶", "2000", "0", "0", "0", "0", "2000", "210", null);
        assertThat(SaleCorrectionDiff.diff(List.of(a), List.of(a))).isEmpty();
    }

    @Test
    void 行を消したら品名と正味で書く() {
        var keep = line(1, 1, "アルミ缶", "2000", "0", "0", "0", "0", "2000", "210", null);
        var gone = line(2, 2, "アルミ缶B", "141", "0", "0", "0", "0", "141", "200", null);
        var cs = SaleCorrectionDiff.diff(List.of(keep, gone), List.of(keep));
        assertThat(cs).singleElement().satisfies(c -> {
            assertThat(c.kind()).isEqualTo("removed");
            assertThat(c.name()).isEqualTo("アルミ缶B");
            assertThat(c.kg()).isEqualByComparingTo("141");
            assertThat(c.line()).isNull();
        });
    }

    @Test
    void 総重量と単価は前と後を持つ() {
        var b = line(1, 1, "新断", "8420", "3000", "0", "0", "0", "5420", "48", null);
        var a = line(1, 1, "新断", "8380", "3000", "0", "0", "0", "5380", "50", null);
        var cs = SaleCorrectionDiff.diff(List.of(b), List.of(a));
        assertThat(kinds(cs)).containsExactly("gross", "price");
        assertThat(cs.get(0).from()).isEqualByComparingTo("8420");
        assertThat(cs.get(0).to()).isEqualByComparingTo("8380");
        assertThat(cs.get(1).to()).isEqualByComparingTo("50");
    }

    @Test
    void 重さを直しただけではダストを直したと書かない() {
        // 率 5% のまま総重量だけ直した → ダストの kg は動くが、人はダストを触っていない
        var b = line(1, 1, "H2", "1000", "0", "50", "5", "0", "950", "48", null);
        var a = line(1, 1, "H2", "1200", "0", "60", "5", "0", "1140", "48", null);
        assertThat(kinds(SaleCorrectionDiff.diff(List.of(b), List.of(a)))).containsExactly("gross");
    }

    @Test
    void ダスト率を変えたらダストの_kg_で書く() {
        var b = line(1, 1, "H2", "1000", "0", "50", "5", "0", "950", "48", null);
        var a = line(1, 1, "H2", "1000", "0", "100", "10", "0", "900", "48", null);
        var cs = SaleCorrectionDiff.diff(List.of(b), List.of(a));
        assertThat(kinds(cs)).containsExactly("dust");
        assertThat(cs.get(0).from()).isEqualByComparingTo("50");
        assertThat(cs.get(0).to()).isEqualByComparingTo("100");
    }

    @Test
    void うちを抜いても元の行の引きを直したとは書かない() {
        var b = line(1, 1, "H2", "1000", "0", "0", "0", "0", "1000", "48", null);
        // 元の行の引き 300 は「うち」へ抜いた分（SlipService#splitOutKg）
        var parent = line(1, 1, "H2", "1000", "0", "0", "0", "300", "700", "48", null);
        var child = line(9, 2, "H3", "300", "0", "0", "0", "0", "300", "40", 1);
        var cs = SaleCorrectionDiff.diff(List.of(b), List.of(parent, child));
        assertThat(cs).singleElement().satisfies(c -> {
            assertThat(c.kind()).isEqualTo("split");
            assertThat(c.name()).isEqualTo("H3");
            assertThat(c.parent()).isEqualTo("H2");
            assertThat(c.kg()).isEqualByComparingTo("300");
        });
    }

    @Test
    void 自分の引きを足したら抜いた分を除いて書く() {
        var parent0 = line(1, 1, "H2", "1000", "0", "0", "0", "300", "700", "48", null);
        var child = line(9, 2, "H3", "300", "0", "0", "0", "0", "300", "40", 1);
        var parent1 = line(1, 1, "H2", "1000", "0", "0", "0", "420", "580", "48", null);
        var cs = SaleCorrectionDiff.diff(List.of(parent0, child), List.of(parent1, child));
        assertThat(cs).singleElement().satisfies(c -> {
            assertThat(c.kind()).isEqualTo("deduction");
            assertThat(c.from()).isEqualByComparingTo("0");
            assertThat(c.to()).isEqualByComparingTo("120");
        });
    }

    @Test
    void 品名を変えたら前の名前を持つ() {
        var b = line(1, 1, "新断", "100", "0", "0", "0", "0", "100", "48", null);
        var a = line(1, 1, "プレス", "100", "0", "0", "0", "0", "100", "48", null);
        assertThat(SaleCorrectionDiff.diff(List.of(b), List.of(a))).singleElement().satisfies(c -> {
            assertThat(c.kind()).isEqualTo("rename");
            assertThat(c.fromName()).isEqualTo("新断");
            assertThat(c.name()).isEqualTo("プレス");
        });
    }

    @Test
    void 同じ品名が2行あれば行番号を添え_id_で対応を取る() {
        var b1 = line(1, 1, "アルミ缶", "500", "0", "0", "0", "0", "500", "210", null);
        var b2 = line(2, 2, "アルミ缶", "600", "0", "0", "0", "0", "600", "210", null);
        var a2 = line(2, 2, "アルミ缶", "600", "0", "0", "0", "0", "600", "212", null);
        var cs = SaleCorrectionDiff.diff(List.of(b1, b2), List.of(b1, a2));
        assertThat(cs).singleElement().satisfies(c -> {
            assertThat(c.kind()).isEqualTo("price");
            assertThat(c.line()).isEqualTo(2);
        });
    }

    @Test
    void 新しい行は足したと書く() {
        var b = line(1, 1, "アルミ缶", "500", "0", "0", "0", "0", "500", "210", null);
        var n = line(5, 2, "ステンレス", "80", "0", "0", "0", "0", "80", "150", null);
        assertThat(SaleCorrectionDiff.diff(List.of(b), List.of(b, n))).singleElement()
                .satisfies(c -> assertThat(c.kind()).isEqualTo("added"));
    }

    @Test
    void 写しは_itemId_監査は_id_で読み_写しの率は_kg_から引き戻す() throws Exception {
        var baseline = SaleCorrectionDiff.linesOf(OM.readTree(
                "[{\"itemId\":7,\"lineNo\":1,\"productName\":\"H2\",\"grossWeight\":1234.5,\"emptyWeight\":0,"
                        + "\"dustDeduction\":61.73,\"weightDeduction\":0,\"netWeight\":1172.77,\"unitPrice\":48}]"));
        var audit = SaleCorrectionDiff.linesOf(OM.readTree(
                "[{\"id\":7,\"lineNo\":1,\"productName\":\"H2\",\"grossWeight\":1234.5,\"emptyWeight\":0,\"dustRate\":5,"
                        + "\"dustDeduction\":61.73,\"weightDeduction\":0,\"netWeight\":1172.77,\"unitPrice\":48}]"));
        assertThat(baseline.get(0).itemId()).isEqualTo(7L);
        assertThat(baseline.get(0).dustRate()).isEqualByComparingTo("5.00");
        assertThat(SaleCorrectionDiff.diff(baseline, audit)).isEmpty();
    }

    @Test
    void 税抜と税込を切り替えただけでも書く_記録に無い側は比べない() throws Exception {
        String row = "[{\"id\":7,\"lineNo\":1,\"productName\":\"H2\",\"grossWeight\":1000,\"emptyWeight\":0,\"dustRate\":0,"
                + "\"dustDeduction\":0,\"weightDeduction\":0,\"netWeight\":1000,\"unitPrice\":48%s}]";
        var excl = SaleCorrectionDiff.linesOf(OM.readTree(row.formatted(",\"priceTaxMode\":\"EXCL\"")));
        var incl = SaleCorrectionDiff.linesOf(OM.readTree(row.formatted(",\"priceTaxMode\":\"INCL\"")));
        var none = SaleCorrectionDiff.linesOf(OM.readTree(row.formatted("")));
        assertThat(SaleCorrectionDiff.diff(excl, incl)).singleElement().satisfies(c -> {
            assertThat(c.kind()).isEqualTo("taxMode");
            assertThat(c.mode()).isEqualTo("INCL");
            assertThat(c.name()).isEqualTo("H2");
        });
        assertThat(SaleCorrectionDiff.diff(none, incl)).isEmpty();
        assertThat(SaleCorrectionDiff.diff(incl, incl)).isEmpty();
    }
}
