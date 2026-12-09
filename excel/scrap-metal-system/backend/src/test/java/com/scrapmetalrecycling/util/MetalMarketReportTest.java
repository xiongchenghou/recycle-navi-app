package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.MetalMarketReport.Action;
import com.scrapmetalrecycling.util.MetalMarketReport.CategoryTotal;
import com.scrapmetalrecycling.util.MetalMarketReport.Flash;
import com.scrapmetalrecycling.util.MetalMarketReport.FlashKind;
import com.scrapmetalrecycling.util.MetalMarketReport.FlashReport;
import com.scrapmetalrecycling.util.MetalMarketReport.GroupShare;
import com.scrapmetalrecycling.util.MetalMarketReport.Inputs;
import com.scrapmetalrecycling.util.MetalMarketReport.Point;
import com.scrapmetalrecycling.util.MetalMarketReport.ProductDay;
import com.scrapmetalrecycling.util.MetalMarketReport.Series;
import com.scrapmetalrecycling.util.MetalMarketReport.Suggestion;
import com.scrapmetalrecycling.util.MetalMarketReport.Weekly;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** 金属行情の周报・快报の中身（大王 2026-10-31 問答卡 4 問）。 */
@DisplayName("MetalMarketReport 周报・快报の計算")
class MetalMarketReportTest {

    static final LocalDate AS_OF = LocalDate.of(2026, 11, 1);   // 日曜

    static BigDecimal d(String s) { return new BigDecimal(s); }

    /** from から asOf まで毎日 value の系列。 */
    static List<Point> flat(LocalDate from, LocalDate to, String value) {
        List<Point> out = new ArrayList<>();
        for (LocalDate x = from; !x.isAfter(to); x = x.plusDays(1)) out.add(new Point(x, d(value)));
        return out;
    }

    /** 品目を毎日 kg ずつ、建値 × ratio の単価で買った 91 日分。 */
    static List<ProductDay> buys(String name, String category, String kg, Series ref, String ratio) {
        List<ProductDay> out = new ArrayList<>();
        for (int i = 0; i < MetalMarketReport.VOLUME_DAYS; i++) {
            LocalDate day = AS_OF.minusDays(i);
            BigDecimal r = ref.at(day);
            BigDecimal amount = r == null ? d("1000") : d(kg).multiply(r).multiply(d(ratio)).setScale(0, RoundingMode.FLOOR);
            out.add(new ProductDay(name, category, day, d(kg), amount));
        }
        return out;
    }

    static Inputs inputs(Series jx, Map<String, BigDecimal> master, List<ProductDay> days) {
        Series cuYen = new Series(flat(AS_OF.minusDays(120), AS_OF, "2061.2"));
        Series cuUsd = new Series(flat(AS_OF.minusDays(120), AS_OF, "13.08"));
        Series alYen = new Series(flat(AS_OF.minusDays(120), AS_OF, "482"));
        Series alUsd = new Series(flat(AS_OF.minusDays(120), AS_OF, "3.06"));
        Series fx = new Series(flat(AS_OF.minusDays(120), AS_OF, "157.58"));
        List<CategoryTotal> mix = List.of(
                new CategoryTotal("線類", d("100000"), d("41400000")),
                new CategoryTotal("銅類", d("12000"), d("26500000")),
                new CategoryTotal("雑品類", d("50000"), d("16000000")),
                new CategoryTotal("鉄類", d("345539"), d("15150000")),
                new CategoryTotal("アルミ", d("20000"), d("8430000")));
        return new Inputs(AS_OF, jx, cuYen, cuUsd, alYen, alUsd, fx, mix, days, master);
    }

    static Series jx2380() { return new Series(flat(AS_OF.minusDays(120), AS_OF, "2380")); }

    @Nested
    @DisplayName("系列")
    class SeriesTests {
        @Test
        @DisplayName("at は『その日以前で最新の値』（建値は階段で効く）・0 以下と null は捨てる")
        void stepwise() {
            Series s = new Series(List.of(new Point(LocalDate.of(2026, 10, 23), d("2320")),
                    new Point(LocalDate.of(2026, 10, 27), d("2380")), new Point(LocalDate.of(2026, 10, 28), d("0"))));
            assertThat(s.at(LocalDate.of(2026, 10, 22))).isNull();
            assertThat(s.at(LocalDate.of(2026, 10, 26))).isEqualByComparingTo("2320");
            assertThat(s.at(LocalDate.of(2026, 10, 30))).isEqualByComparingTo("2380");
            assertThat(s.changesBetween(LocalDate.of(2026, 10, 25), LocalDate.of(2026, 11, 1)))
                    .extracting(Point::value).containsExactly(d("2380"));
        }
    }

    @Nested
    @DisplayName("収货价の建議（近 8 周の比率・差 ¥10 以上だけ）")
    class SuggestionTests {
        @Test
        @DisplayName("比率は近 56 日だけで出す（直近 7 日だけでも 91 日全部でもない・A 意見 ratioDays7）")
        void ratioUsesLast56Days() {
            Series jx = jx2380();
            List<ProductDay> days = new ArrayList<>();
            for (ProductDay p : buys("銅A", "銅類", "100", jx, "0.5")) if (p.date().isBefore(AS_OF.minusDays(55))) days.add(p);
            for (ProductDay p : buys("銅A", "銅類", "100", jx, "0.8")) if (!p.date().isBefore(AS_OF.minusDays(55)) && p.date().isBefore(AS_OF.minusDays(6))) days.add(p);
            for (ProductDay p : buys("銅A", "銅類", "100", jx, "0.9")) if (!p.date().isBefore(AS_OF.minusDays(6))) days.add(p);
            // (7 日 × 0.9 + 49 日 × 0.8) ÷ 56 = 0.8125
            assertThat(MetalMarketReport.ratio(days, "銅A", jx, AS_OF)).isEqualByComparingTo("0.8125");
        }

        @Test
        @DisplayName("比率どおりの買値なら『维持』")
        void holdWhenOnRatio() {
            Series jx = jx2380();
            Inputs in = inputs(jx, Map.of("銅A", d("2110")), buys("銅A", "銅類", "80", jx, "0.887"));
            Suggestion s = MetalMarketReport.suggestions(in, d("2380"), d("482")).get(0);
            assertThat(s.action()).isEqualTo(Action.HOLD);
            assertThat(s.suggested()).isEqualByComparingTo("2110");
            assertThat(s.ratio()).isBetween(d("0.886"), d("0.888"));
            assertThat(s.weeklyKg()).isEqualByComparingTo("560");
        }

        @Test
        @DisplayName("建値が ¥100 下がれば比率分だけ下調・¥10 単位に丸め・毎周の差額を出す")
        void downWhenReferenceDrops() {
            Series jx = jx2380();
            Inputs in = inputs(jx, Map.of("銅A", d("2110")), buys("銅A", "銅類", "80", jx, "0.887"));
            Suggestion s = MetalMarketReport.suggestions(in, d("2280"), d("482")).get(0);
            assertThat(s.action()).isEqualTo(Action.DOWN);
            assertThat(s.suggested()).isEqualByComparingTo("2020");   // 2280 × 0.887 = 2022.4 → 2020
            assertThat(s.weeklyImpact()).isEqualByComparingTo("50400");   // (2110 − 2020) × 560
        }

        @Test
        @DisplayName("差が ¥10 未満なら丸めても『维持』（¥9 で上調にしない）")
        void belowStepIsHold() {
            Series jx = jx2380();
            Inputs in = inputs(jx, Map.of("銅A", d("2102")), buys("銅A", "銅類", "80", jx, "0.887"));
            assertThat(MetalMarketReport.suggestions(in, d("2380"), d("482")).get(0).action()).isEqualTo(Action.HOLD);
        }

        @Test
        @DisplayName("主档の買値が比率より ¥20 低ければ上調")
        void upWhenMasterLow() {
            Series jx = jx2380();
            Inputs in = inputs(jx, Map.of("銅A", d("2090")), buys("銅A", "銅類", "80", jx, "0.887"));
            Suggestion s = MetalMarketReport.suggestions(in, d("2380"), d("482")).get(0);
            assertThat(s.action()).isEqualTo(Action.UP);
            assertThat(s.suggested()).isEqualByComparingTo("2110");
        }

        @Test
        @DisplayName("鉄は行情が無いので建議なし・量の少ない品目は比率を出さない")
        void noSourceAndNoHistory() {
            Series jx = jx2380();
            List<ProductDay> days = new ArrayList<>(buys("鉄くず", "鉄類", "3500", jx, "0.02"));
            days.add(new ProductDay("基板B", "線類", AS_OF.minusDays(3), d("3"), d("6000")));
            Inputs in = inputs(jx, Map.of("鉄くず", d("45"), "基板B", d("2000")), days);
            List<Suggestion> list = MetalMarketReport.suggestions(in, d("2380"), d("482"));
            assertThat(list).extracting(Suggestion::productName).containsExactly("基板B", "鉄くず");
            assertThat(list.get(0).action()).isEqualTo(Action.NO_HISTORY);
            assertThat(list.get(0).suggested()).isNull();
            assertThat(list.get(1).action()).isEqualTo(Action.NO_SOURCE);
        }

        @Test
        @DisplayName("アルミは LME 折日元で比べる")
        void aluminiumUsesLmeYen() {
            Series al = new Series(flat(AS_OF.minusDays(120), AS_OF, "482"));
            Inputs in = inputs(jx2380(), Map.of("アルミサッシ", d("380")), buys("アルミサッシ", "アルミ", "150", al, "0.788"));
            Suggestion s = MetalMarketReport.suggestions(in, d("2380"), d("482")).get(0);
            assertThat(s.ref()).isEqualTo(MetalMarketReport.Ref.ALU);
            assertThat(s.action()).isEqualTo(Action.HOLD);
        }
    }

    @Nested
    @DisplayName("周报")
    class WeeklyTests {
        @Test
        @DisplayName("全部维持なら件名・見出しとも『收货价不用动』・建値の週内の変動を書く")
        void allHold() {
            List<Point> pts = new ArrayList<>(flat(AS_OF.minusDays(120), LocalDate.of(2026, 10, 22), "2410"));
            pts.add(new Point(LocalDate.of(2026, 10, 23), d("2320")));
            pts.add(new Point(LocalDate.of(2026, 10, 27), d("2380")));
            Series jx = new Series(pts);
            Weekly w = MetalMarketReport.weekly(inputs(jx, Map.of("銅A", d("2110")), buys("銅A", "銅類", "80", jx, "0.887")));
            assertThat(w.weekStart()).isEqualTo(LocalDate.of(2026, 10, 26));
            assertThat(w.subject()).startsWith("金属周报 10/26–11/1｜铜建値 ¥2,380（本周 +¥60）").endsWith("收货价不用动");
            assertThat(w.title()).endsWith("收货价不用动");
            assertThat(w.adjustCount()).isZero();
            assertThat(w.jxChanges()).extracting(Point::date).containsExactly(LocalDate.of(2026, 10, 27));
            assertThat(String.join("", w.analysis())).contains("10/27 上调 ¥60 到 ¥2,380").contains("汇率风险");
            assertThat(w.subject() + w.verdict() + w.inventory() + String.join("", w.analysis())).doesNotContain("null");
        }

        @Test
        @DisplayName("收货结构は 5 つの塊で 100%")
        void mixShares() {
            List<GroupShare> mix = MetalMarketReport.mixShares(inputs(jx2380(), Map.of(), List.of()).mix());
            BigDecimal sum = mix.stream().map(GroupShare::pct).reduce(BigDecimal.ZERO, BigDecimal::add);
            assertThat(sum).isBetween(d("99.9"), d("100.1"));
            assertThat(mix.get(0).group()).isEqualTo(MetalMarketReport.Group.COPPER);
            assertThat(mix.get(0).pct()).isEqualByComparingTo("63.2");
        }

        @Test
        @DisplayName("行情が 1 本も無くても落ちず、数字は作らない")
        void emptyMarket() {
            Inputs in = new Inputs(AS_OF, Series.empty(), Series.empty(), Series.empty(), Series.empty(), Series.empty(),
                    Series.empty(), List.of(), List.of(), new HashMap<>());
            Weekly w = MetalMarketReport.weekly(in);
            assertThat(w.jx().now()).isNull();
            assertThat(w.inventory()).contains("数据不足");
            assertThat(w.title()).contains("铜价数据不足");
            assertThat(w.subject()).doesNotContain("null");
        }

        @Test
        @DisplayName("汇率の言い方: 0.0% に丸まれば『汇率持平』（走弱/走强と言わない）")
        void yenWord() {
            assertThat(MetalMarketReport.yenWord(d("0.04"))).isEqualTo("汇率持平");
            assertThat(MetalMarketReport.yenWord(d("-0.04"))).isEqualTo("汇率持平");
            assertThat(MetalMarketReport.yenWord(d("0.5"))).isEqualTo("日元走弱 0.5%");
            assertThat(MetalMarketReport.yenWord(d("-1.26"))).isEqualTo("日元走强 1.3%");
        }

        @Test
        @DisplayName("库存与出货: 8 周平均より 2% 以上高い→出货时机・2% 以上低い→等")
        void inventory() {
            assertThat(MetalMarketReport.inventory(d("2440"), d("2380"))).contains("较好的出货时机");
            assertThat(MetalMarketReport.inventory(d("2320"), d("2380"))).contains("不急着出货");
            assertThat(MetalMarketReport.inventory(d("2380"), d("2358"))).contains("不算好也不算差");
        }
    }

    @Nested
    @DisplayName("快报の条件（大王卡①）")
    class FlashTests {
        static final LocalDate TODAY = LocalDate.of(2026, 11, 5);

        Series jxWithChange(String to, LocalDate on) {
            List<Point> pts = new ArrayList<>(flat(TODAY.minusDays(120), on.minusDays(1), "2380"));
            pts.add(new Point(on, d(to)));
            return new Series(pts);
        }

        @Test
        @DisplayName("JX 建値 一度に ¥80 以上で鳴る・¥60 では鳴らない")
        void jxThreshold() {
            Series flatSeries = new Series(flat(TODAY.minusDays(30), TODAY, "100"));
            List<Flash> big = MetalMarketReport.detectFlashes(TODAY, jxWithChange("2280", TODAY), flatSeries, flatSeries, flatSeries);
            assertThat(big).extracting(Flash::kind).containsExactly(FlashKind.JX);
            assertThat(big.get(0).eventKey()).isEqualTo("METAL_FLASH:JX:2026-11-05:2380->2280");
            assertThat(big.get(0).down()).isTrue();
            assertThat(MetalMarketReport.detectFlashes(TODAY, jxWithChange("2320", TODAY), flatSeries, flatSeries, flatSeries)).isEmpty();
            assertThat(MetalMarketReport.detectFlashes(TODAY, jxWithChange("2300", TODAY), flatSeries, flatSeries, flatSeries))
                    .as("ちょうど ¥80 も鳴る").hasSize(1);
        }

        @Test
        @DisplayName("古い値動き（4 日以上前）では鳴らさない")
        void stale() {
            Series flatSeries = new Series(flat(TODAY.minusDays(30), TODAY, "100"));
            assertThat(MetalMarketReport.detectFlashes(TODAY, jxWithChange("2280", TODAY.minusDays(4)), flatSeries, flatSeries, flatSeries)).isEmpty();
        }

        @Test
        @DisplayName("LME 铜 一周 4% 以上・汇率 一周 3 円以上で鳴る（鍵は週×方向）")
        void weeklyMoves() {
            List<Point> cu = new ArrayList<>(flat(TODAY.minusDays(30), TODAY.minusDays(1), "2000"));
            cu.add(new Point(TODAY, d("1915")));   // −4.25%
            List<Point> fx = new ArrayList<>(flat(TODAY.minusDays(30), TODAY.minusDays(1), "157.58"));
            fx.add(new Point(TODAY, d("154.40")));   // −3.18 円
            Series same = new Series(flat(TODAY.minusDays(30), TODAY, "482"));
            List<Flash> fl = MetalMarketReport.detectFlashes(TODAY, new Series(flat(TODAY.minusDays(30), TODAY, "2380")),
                    new Series(cu), same, new Series(fx));
            assertThat(fl).extracting(Flash::kind).containsExactly(FlashKind.LME_COPPER, FlashKind.FX);
            assertThat(fl.get(0).eventKey()).isEqualTo("METAL_FLASH:LME_COPPER:2026-W45:DOWN");
            assertThat(fl.get(1).eventKey()).isEqualTo("METAL_FLASH:FX:2026-W45:DOWN");
        }

        @Test
        @DisplayName("LME 3.9% では鳴らない")
        void lmeBelow() {
            List<Point> cu = new ArrayList<>(flat(TODAY.minusDays(30), TODAY.minusDays(1), "2000"));
            cu.add(new Point(TODAY, d("1922")));   // −3.9%
            Series same = new Series(flat(TODAY.minusDays(30), TODAY, "100"));
            assertThat(MetalMarketReport.detectFlashes(TODAY, same, new Series(cu), same, same)).isEmpty();
        }

        @Test
        @DisplayName("建値 ¥100 急跌の快报: 件名に結論・铜系の下調・不調価の毎周差額")
        void jxFlashReport() {
            Series jx = jxWithChange("2280", AS_OF);
            Inputs in = inputs(jx, Map.of("銅A", d("2110"), "アルミサッシ", d("380")),
                    concat(buys("銅A", "銅類", "80", jx, "0.887"),
                            buys("アルミサッシ", "アルミ", "150", new Series(flat(AS_OF.minusDays(120), AS_OF, "482")), "0.788")));
            Flash f = MetalMarketReport.detectFlashes(AS_OF, jx, in.cuYen(), in.alYen(), in.fx()).get(0);
            FlashReport r = MetalMarketReport.flashReport(f, in);
            assertThat(r.subject()).isEqualTo("【快报】铜建値一次急跌 ¥100（-4.2%）｜建议今天下调铜类收货价");
            assertThat(r.suggestions()).extracting(Suggestion::productName).containsExactly("銅A");
            assertThat(r.impact()).isPositive();
            assertThat(r.estimated()).isFalse();
        }

        @Test
        @DisplayName("LME 急跌で建値がまだ動いていなければ、8 周の溢价で建値を推定し『预估』と書く")
        void lmeFlashEstimates() {
            List<Point> cu = new ArrayList<>(flat(AS_OF.minusDays(120), AS_OF.minusDays(1), "2061.2"));
            cu.add(new Point(AS_OF, d("1960")));   // −4.9%
            Series jx = jx2380();
            Inputs base = inputs(jx, Map.of("銅A", d("2110")), buys("銅A", "銅類", "80", jx, "0.887"));
            Inputs in = new Inputs(AS_OF, jx, new Series(cu), base.cuUsd(), base.alYen(), base.alUsd(), base.fx(),
                    base.mix(), base.days(), base.master());
            Flash f = MetalMarketReport.detectFlashes(AS_OF, jx, in.cuYen(), in.alYen(), in.fx()).get(0);
            assertThat(f.kind()).isEqualTo(FlashKind.LME_COPPER);
            FlashReport r = MetalMarketReport.flashReport(f, in);
            assertThat(r.estimated()).isTrue();
            assertThat(r.estimateNote()).contains("预估").contains("JX 建値还没跟着动");
            assertThat(r.suggestions()).extracting(Suggestion::action).containsOnly(Action.DOWN);
        }

        @Test
        @DisplayName("建値が跌でも、今の買値が比例より低ければ結論は『上調』（行情の向きで書かない・PR #1238 codex）")
        void conclusionFollowsSuggestionNotMarket() {
            Series jx = jxWithChange("2280", AS_OF);
            Inputs in = inputs(jx, Map.of("銅A", d("1200")), buys("銅A", "銅類", "80", jx, "0.75"));
            FlashReport r = MetalMarketReport.flashReport(MetalMarketReport.detectFlashes(AS_OF, jx, in.cuYen(), in.alYen(), in.fx()).get(0), in);
            assertThat(r.direction()).isEqualTo(MetalMarketReport.Direction.UP);
            assertThat(r.subject()).isEqualTo("【快报】铜建値一次急跌 ¥100（-4.2%）｜可以考虑上调铜类收货价");
            assertThat(r.impactLabel()).isEqualTo("按比例上调后，每周多付给客人");
            assertThat(MetalMarketReportEmail.flashHtml(r, AS_OF.atTime(9, 5), null, "見本商事"))
                    .contains("调价的代价", "可以这样调").doesNotContain("建议今天这样调", "不调价会怎样");

            Inputs mixed = inputs(jx, Map.of("銅A", d("1200"), "銅B", d("2110")),
                    concat(buys("銅A", "銅類", "80", jx, "0.75"), buys("銅B", "銅類", "80", jx, "0.887")));
            FlashReport m = MetalMarketReport.flashReport(MetalMarketReport.detectFlashes(AS_OF, jx, mixed.cuYen(), mixed.alYen(), mixed.fx()).get(0), mixed);
            assertThat(m.direction()).isEqualTo(MetalMarketReport.Direction.MIXED);
            assertThat(m.subject()).endsWith("｜铜类收货价有的该降、有的该升，看明细");
            // 銅A は上げて 510 円多く、銅B は下げて 90 円少なく → 調整後は差し引きで多く払う（A 意見 mixedLabelSwap）
            assertThat(m.impact()).isPositive();
            assertThat(m.impactLabel()).isEqualTo("按建议调整后，每周净多付给客人");
        }

        @Test
        @DisplayName("铝快报は先に铝で絞ってから上位を取る（全体の上位 7 が全部铜でも铝の建議が出る・PR #1238 codex）")
        void aluFlashPicksAluBeforeLimit() {
            List<Point> al = new ArrayList<>(flat(AS_OF.minusDays(120), AS_OF.minusDays(1), "482"));
            al.add(new Point(AS_OF, d("433.8")));   // −10%
            Series alYen = new Series(al);
            Series jx = jx2380();
            Map<String, BigDecimal> master = new java.util.HashMap<>();
            List<ProductDay> days = new ArrayList<>();
            for (int i = 1; i <= MetalMarketReport.SUGGESTION_ROWS; i++) {
                master.put("銅" + i, d("2110"));
                days.addAll(buys("銅" + i, "銅類", "100", jx, "0.887"));
            }
            master.put("アルミ1", d("300"));
            days.addAll(buys("アルミ1", "アルミ", "10", alYen, "0.622"));
            Inputs base = inputs(jx, master, days);
            Inputs in = new Inputs(AS_OF, jx, base.cuYen(), base.cuUsd(), alYen, base.alUsd(), base.fx(), base.mix(), days, master);
            Flash f = MetalMarketReport.detectFlashes(AS_OF, jx, in.cuYen(), in.alYen(), in.fx()).get(0);
            assertThat(f.kind()).isEqualTo(FlashKind.LME_ALU);
            FlashReport r = MetalMarketReport.flashReport(f, in);
            assertThat(r.suggestions()).extracting(Suggestion::productName).containsExactly("アルミ1");
            assertThat(r.subject()).endsWith("｜建议今天下调铝类收货价");
        }

        @Test
        @DisplayName("汇率の快报は铜と铝の両方の品目を見る（A 意見 fxJxOnly）")
        void fxFlashLooksAtAlu() {
            List<Point> fx = new ArrayList<>(flat(AS_OF.minusDays(120), AS_OF.minusDays(1), "157.58"));
            fx.add(new Point(AS_OF, d("154.40")));   // −3.18 円
            Series jx = jx2380();
            Inputs base = inputs(jx, Map.of("アルミ1", d("400")), List.of());
            List<ProductDay> days = buys("アルミ1", "アルミ", "100", base.alYen(), "0.622");
            Inputs in = new Inputs(AS_OF, jx, base.cuYen(), base.cuUsd(), base.alYen(), base.alUsd(), new Series(fx), base.mix(), days, base.master());
            Flash f = MetalMarketReport.detectFlashes(AS_OF, jx, in.cuYen(), in.alYen(), in.fx()).get(0);
            assertThat(f.kind()).isEqualTo(FlashKind.FX);
            FlashReport r = MetalMarketReport.flashReport(f, in);
            assertThat(r.suggestions()).extracting(Suggestion::productName).containsExactly("アルミ1");
            assertThat(r.direction()).isEqualTo(MetalMarketReport.Direction.DOWN);
        }
    }

    @SafeVarargs
    static <T> List<T> concat(List<T>... lists) {
        List<T> out = new ArrayList<>();
        for (List<T> l : lists) out.addAll(l);
        return out;
    }
}
