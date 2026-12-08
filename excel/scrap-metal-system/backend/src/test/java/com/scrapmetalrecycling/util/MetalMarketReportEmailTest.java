package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.MetalMarketReport.Flash;
import com.scrapmetalrecycling.util.MetalMarketReport.FlashReport;
import com.scrapmetalrecycling.util.MetalMarketReport.Inputs;
import com.scrapmetalrecycling.util.MetalMarketReport.Point;
import com.scrapmetalrecycling.util.MetalMarketReport.Series;
import com.scrapmetalrecycling.util.MetalMarketReport.Weekly;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static com.scrapmetalrecycling.util.MetalMarketReportTest.AS_OF;
import static com.scrapmetalrecycling.util.MetalMarketReportTest.buys;
import static com.scrapmetalrecycling.util.MetalMarketReportTest.d;
import static com.scrapmetalrecycling.util.MetalMarketReportTest.flat;
import static com.scrapmetalrecycling.util.MetalMarketReportTest.inputs;
import static org.assertj.core.api.Assertions.assertThat;

/** 周报・快报の HTML（大王 2026-10-31 草稿「照这版开发」）。 */
@DisplayName("MetalMarketReportEmail 周报・快报の HTML")
class MetalMarketReportEmailTest {

    static Series jxDropTo(String to) {
        List<Point> pts = new ArrayList<>(flat(AS_OF.minusDays(120), AS_OF.minusDays(1), "2380"));
        pts.add(new Point(AS_OF, d(to)));
        return new Series(pts);
    }

    static Weekly weekly(Series jx, String productName, String master) {
        return MetalMarketReport.weekly(inputs(jx, Map.of(productName, d(master)), buys(productName, "銅類", "80", jx, "0.887")));
    }

    @Test
    @DisplayName("品名は必ずエスケープ（客が打った品名が HTML を壊さない）")
    void escapesProductName() {
        Weekly w = weekly(MetalMarketReportTest.jx2380(), "<b>銅&A</b>", "2110");
        String html = MetalMarketReportEmail.weeklyHtml(w, "https://app.example", "見本商事");
        assertThat(html).contains("&lt;b&gt;銅&amp;A&lt;/b&gt;").doesNotContain("<b>銅");
    }

    @Test
    @DisplayName("見出しの名前は渡された会社の短い名前（コードに店の名前を書かない・V237〔仮番〕）")
    void brandComesFromSettings() {
        Weekly w = weekly(MetalMarketReportTest.jx2380(), "銅A", "2110");
        assertThat(MetalMarketReportEmail.weeklyHtml(w, null, "仁和商事")).contains("仁和商事 · 金属行情周报 · ");
        assertThat(MetalMarketReportEmail.weeklyHtml(w, null, "デモ金属")).contains("デモ金属 · 金属行情周报 · ")
                .doesNotContain("仁和");
    }

    @Test
    @DisplayName("全文中国語の節が揃い、null を出さない")
    void sectionsAndNoNull() {
        String html = MetalMarketReportEmail.weeklyHtml(weekly(MetalMarketReportTest.jx2380(), "銅A", "2110"), null, "見本商事");
        assertThat(html).contains("金属行情周报", "我们厂收的货", "核心行情", "收货价建议", "市场分析", "库存与出货", "美元/日元")
                .doesNotContain("null").doesNotContain("NaN");
        assertThat(MetalMarketReportEmail.weeklyPlain(weekly(MetalMarketReportTest.jx2380(), "銅A", "2110"))).doesNotContain("null");
    }

    @Test
    @DisplayName("行情が 1 本も無い週でも描けて、数字の欄は「—」")
    void emptyMarketRenders() {
        Inputs in = new Inputs(AS_OF, Series.empty(), Series.empty(), Series.empty(), Series.empty(), Series.empty(),
                Series.empty(), List.of(), List.of(), new HashMap<>());
        String html = MetalMarketReportEmail.weeklyHtml(MetalMarketReport.weekly(in), null, "見本商事");
        assertThat(html).contains("—").doesNotContain("null");
    }

    @Test
    @DisplayName("改价の釦は調整があるときだけ・/products へ")
    void buttonOnlyWhenAdjusting() {
        String hold = MetalMarketReportEmail.weeklyHtml(weekly(MetalMarketReportTest.jx2380(), "銅A", "2110"), "https://app.example/", "見本商事");
        assertThat(hold).doesNotContain("打开商品管理改价");
        String down = MetalMarketReportEmail.weeklyHtml(weekly(jxDropTo("2280"), "銅A", "2110"), "https://app.example/", "見本商事");
        assertThat(down).contains("打开商品管理改价").contains("href=\"https://app.example/products\"");
    }

    @Test
    @DisplayName("下調は緑・▼（涨红跌绿）")
    void downIsGreen() {
        String html = MetalMarketReportEmail.weeklyHtml(weekly(jxDropTo("2280"), "銅A", "2110"), null, "見本商事");
        assertThat(html).contains("color:" + MetalMarketReportEmail.DOWN + ";white-space:nowrap;\">▼ ¥2,020");
    }

    @Test
    @DisplayName("快报: 件名が結論・建議の表・押す先あり")
    void flash() {
        Series jx = jxDropTo("2280");
        Inputs in = inputs(jx, Map.of("銅A", d("2110")), buys("銅A", "銅類", "80", jx, "0.887"));
        Flash f = MetalMarketReport.detectFlashes(AS_OF, jx, in.cuYen(), in.alYen(), in.fx()).get(0);
        FlashReport r = MetalMarketReport.flashReport(f, in);
        String html = MetalMarketReportEmail.flashHtml(r, LocalDateTime.of(2026, 11, 1, 9, 5), "https://app.example", "見本商事");
        assertThat(html).contains("建议今天这样调", "銅A", "打开商品管理改价").doesNotContain("null");
        assertThat(MetalMarketReportEmail.flashPlain(r)).startsWith(r.subject()).doesNotContain("null");
    }

    @Test
    @DisplayName("金額・単位の書き方")
    void formats() {
        assertThat(MetalMarketReportEmail.perTon(new BigDecimal("13.08"))).isEqualTo("13,080");
        assertThat(MetalMarketReportEmail.wan(new BigDecimal("122000000"))).isEqualTo("¥1.22 亿");
        assertThat(MetalMarketReportEmail.wan(new BigDecimal("174000"))).isEqualTo("¥17.4 万");
        assertThat(MetalMarketReportEmail.wan(new BigDecimal("8600"))).isEqualTo("¥8,600");
        assertThat(MetalMarketReportEmail.wan(null)).isEqualTo("—");
    }
}
