package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.MetalTrend.ChangeRow;
import com.scrapmetalrecycling.util.MetalTrend.Group;
import com.scrapmetalrecycling.util.MetalTrend.Item;
import com.scrapmetalrecycling.util.MetalTrend.LastChange;
import com.scrapmetalrecycling.util.MetalTrend.Point;
import com.scrapmetalrecycling.util.MetalTrend.ProductRow;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.sql.Date;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** お客様に見せる「相場のうごき」頁の組み立て（大王 2026-11-19 問答卡）。 */
@DisplayName("MetalTrend 客向けの相場頁の組み立て")
class MetalTrendTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 19);

    private static BigDecimal bd(String s) {
        return new BigDecimal(s);
    }

    private static ProductRow product(long id, String name, String category, String price) {
        return new ProductRow(id, name, null, null, category, "kg", price == null ? null : bd(price),
                "reference", null, null);
    }

    private static ChangeRow change(long productId, String oldPrice, String newPrice, String at) {
        return new ChangeRow(productId, bd(oldPrice), bd(newPrice), LocalDateTime.parse(at));
    }

    private static Map<String, Object> row(Object date, Object price) {
        Map<String, Object> m = new HashMap<>();
        m.put("price_date", date);
        m.put("domestic_price", price);
        return m;
    }

    @Nested
    @DisplayName("相場の線")
    class Series {

        @Test
        @DisplayName("日付と円/kg だけの点になる（java.sql.Date も LocalDate も読む）")
        void rowsBecomePoints() {
            List<Point> ps = MetalTrend.points(List.of(
                    row(Date.valueOf("2026-11-17"), bd("1868.0")),
                    row(LocalDate.of(2026, 11, 18), 1870)));

            assertThat(ps).containsExactly(new Point("2026-11-17", bd("1868.0")), new Point("2026-11-18", bd("1870")));
        }

        @Test
        @DisplayName("日付なし・値なし・0 以下の行は捨てる（線を 0 へ落とさない）")
        void brokenRowsAreDropped() {
            List<Point> ps = MetalTrend.points(List.of(
                    row(null, bd("1868")),
                    row(LocalDate.of(2026, 11, 17), null),
                    row(LocalDate.of(2026, 11, 18), bd("0")),
                    row(LocalDate.of(2026, 11, 19), bd("1870"))));

            assertThat(ps).extracting(Point::d).containsExactly("2026-11-19");
        }

        @Test
        @DisplayName("🔴 銅は自社建値が 2 点あればそれだけを使い、LME 換算と混ぜない")
        void copperPrefersOwnQuoteWithoutMixing() {
            List<Point> jx = List.of(new Point("2026-11-17", bd("2010")), new Point("2026-11-18", bd("2020")));
            List<Point> lme = List.of(new Point("2026-11-16", bd("1800")), new Point("2026-11-19", bd("1810")));

            assertThat(MetalTrend.preferFirst(jx, lme)).isSameAs(jx);
        }

        @Test
        @DisplayName("自社建値が 2 点に満たないときだけ LME 換算で代える")
        void copperFallsBackWhenOwnQuoteIsTooShort() {
            List<Point> lme = List.of(new Point("2026-11-16", bd("1800")), new Point("2026-11-19", bd("1810")));

            assertThat(MetalTrend.preferFirst(List.of(new Point("2026-11-18", bd("2020"))), lme)).isSameAs(lme);
            assertThat(MetalTrend.preferFirst(List.of(), null)).isEmpty();
        }

        @Test
        @DisplayName("🔴 建値は次の改定まで同じ値が続く（改定の前日に前の値・最後は今日の点を足す）")
        void quoteHoldsUntilNextRevision() {
            List<Point> jx = List.of(new Point("2026-11-04", bd("2000")), new Point("2026-11-10", bd("2060")),
                    new Point("2026-11-11", bd("2040")));

            List<Point> held = MetalTrend.hold(jx, LocalDate.of(2026, 11, 19));

            assertThat(held).containsExactly(
                    new Point("2026-11-04", bd("2000")),
                    new Point("2026-11-09", bd("2000")),
                    new Point("2026-11-10", bd("2060")),
                    new Point("2026-11-11", bd("2040")),
                    new Point("2026-11-19", bd("2040")));
        }

        @Test
        @DisplayName("最後の改定が今日なら点を足さない")
        void quoteRevisedTodayAddsNothing() {
            List<Point> jx = List.of(new Point("2026-11-18", bd("2000")), new Point("2026-11-19", bd("2060")));

            assertThat(MetalTrend.hold(jx, LocalDate.of(2026, 11, 19))).isEqualTo(jx);
            assertThat(MetalTrend.hold(List.of(), LocalDate.of(2026, 11, 19))).isEmpty();
        }

        @Test
        @DisplayName("🔴 31 日を超えて行が無いときは続いていると言わない（古い値を今日の値として見せない）")
        void quoteDoesNotHoldAcrossLongSilence() {
            List<Point> jx = List.of(new Point("2026-08-01", bd("1900")), new Point("2026-10-19", bd("2000")));

            // 08-01 → 10-19 は 79 日あき（前日の点を足さない）・10-19 → 11-19 はちょうど 31 日（足す）
            assertThat(MetalTrend.hold(jx, LocalDate.of(2026, 11, 19))).containsExactly(
                    new Point("2026-08-01", bd("1900")),
                    new Point("2026-10-19", bd("2000")),
                    new Point("2026-11-19", bd("2000")));
            // 32 日目は足さない
            assertThat(MetalTrend.hold(jx, LocalDate.of(2026, 11, 20))).isEqualTo(jx);
        }

        @Test
        @DisplayName("asOf は全系統でいちばん新しい日・何も無ければ null")
        void asOfIsTheNewestDay() {
            Map<String, List<Point>> metals = new LinkedHashMap<>();
            metals.put("COPPER", List.of(new Point("2026-11-18", bd("2020"))));
            metals.put("ALUMINUM", List.of(new Point("2026-11-17", bd("400")), new Point("2026-11-19", bd("410"))));
            metals.put("NICKEL", List.of());

            assertThat(MetalTrend.asOf(metals)).isEqualTo("2026-11-19");
            assertThat(MetalTrend.asOf(Map.of("COPPER", List.of()))).isNull();
        }
    }

    @Nested
    @DisplayName("客が売る物の組")
    class Groups {

        @Test
        @DisplayName("組は 銅・真鍮・アルミ・ステンレス・電線 の順で、相場は 真鍮と電線＝銅 / ステンレス＝ニッケル")
        void groupOrderAndMetal() {
            List<Group> gs = MetalTrend.groups(List.of(), List.of(), TODAY);

            assertThat(gs).extracting(Group::id).containsExactly("copper", "brass", "aluminum", "stainless", "wire");
            assertThat(gs).extracting(Group::metal)
                    .containsExactly("COPPER", "COPPER", "ALUMINUM", "NICKEL", "COPPER");
        }

        @Test
        @DisplayName("品目は分類で組へ入る（砲金は真鍮の組）・鉄や雑品はどの組にも出ない")
        void productsLandInTheirGroup() {
            List<Group> gs = MetalTrend.groups(List.of(
                    product(1, "ピカ線", "銅類", "1700"),
                    product(2, "真鍮", "真鍮類", "1000"),
                    product(3, "砲金", "砲金類", "1200"),
                    product(4, "アルミサッシ", "アルミ", "300"),
                    product(5, "ステンレス304", "ステンレス", "150"),
                    product(6, "雑線", "線類", "500"),
                    product(7, "H2", "鉄類", "40"),
                    product(8, "雑品", "雑品類", "20")), List.of(), TODAY);

            assertThat(gs.get(0).products()).extracting(Item::name).containsExactly("ピカ線");
            assertThat(gs.get(1).products()).extracting(Item::name).containsExactly("真鍮", "砲金");
            assertThat(gs.get(2).products()).extracting(Item::name).containsExactly("アルミサッシ");
            assertThat(gs.get(3).products()).extracting(Item::name).containsExactly("ステンレス304");
            assertThat(gs.get(4).products()).extracting(Item::name).containsExactly("雑線");
        }

        @Test
        @DisplayName("🔴 本番の分類名「真鍮・砲金」（10-06 の分類統合で生まれた名前）も真鍮の組へ入る")
        void mergedBrassCategoryLandsInBrass() {
            // 2026-11-19 本番の写しで実測: 公開中の 砲金・真鍮A は category='真鍮・砲金'。
            // 種子（DataInitializer）の 真鍮類／砲金類 だけを見ていて、真鍮の組が空で出た（CopperGate が 11-06 に踏んだのと同じ穴）
            List<Group> gs = MetalTrend.groups(List.of(
                    product(1, "砲金", "真鍮・砲金", "1550"),
                    product(2, "真鍮A（付物無）", "真鍮・砲金", "1400")), List.of(), TODAY);

            assertThat(gs.get(1).products()).extracting(Item::name).containsExactly("砲金", "真鍮A（付物無）");
        }

        @Test
        @DisplayName("品目の順は渡された順（＝官网の並び）のまま・1 組は 12 件まで")
        void orderIsKeptAndCapped() {
            List<ProductRow> many = new java.util.ArrayList<>();
            for (int i = 1; i <= 15; i++) {
                many.add(product(i, "銅" + i, "銅類", "1000"));
            }

            List<Item> items = MetalTrend.groups(many, List.of(), TODAY).get(0).products();

            assertThat(items).hasSize(MetalTrend.MAX_ITEMS_PER_GROUP);
            assertThat(items.get(0).name()).isEqualTo("銅1");
            assertThat(items.get(11).name()).isEqualTo("銅12");
        }
    }

    @Nested
    @DisplayName("品目の見せ方は官网と同じ")
    class DisplayMode {

        @Test
        @DisplayName("reference は単価を出す")
        void referenceIsPlainPrice() {
            Item it = MetalTrend.item(new ProductRow(1, "ピカ線", "Bare bright", "光亮铜", "銅類", "kg",
                    bd("1700"), "reference", null, null), List.of(), TODAY);

            assertThat(it.mode()).isEqualTo("price");
            assertThat(it.price()).isEqualByComparingTo("1700");
            assertThat(it.nameEn()).isEqualTo("Bare bright");
            assertThat(it.nameZh()).isEqualTo("光亮铜");
        }

        @Test
        @DisplayName("🔴 highest は「最高」のまま渡す（官网は「最高 ¥X」。ただの単価に化けさせない・Codex P2 #1758）")
        void highestKeepsItsQualifier() {
            Item it = MetalTrend.item(new ProductRow(1, "上銅", null, null, "銅類", "kg",
                    bd("1800"), "highest", null, null), List.of(change(1, "1780", "1800", "2026-11-17T10:00:00")),
                    TODAY);

            assertThat(it.mode()).isEqualTo("highest");
            assertThat(it.price()).isEqualByComparingTo("1800");
            // 上限の値が動いたことは、単価と同じく言える
            assertThat(it.changeDiff()).isEqualByComparingTo("20");
            assertThat(it.changeDate()).isEqualTo("2026-11-17");
        }

        @Test
        @DisplayName("highest でも値が無い・0 なら値段を出さない")
        void highestWithoutPriceAsks() {
            assertThat(MetalTrend.item(new ProductRow(1, "上銅", null, null, "銅類", "kg",
                    null, "highest", null, null), List.of(), TODAY).mode()).isEqualTo("ask");
            assertThat(MetalTrend.item(new ProductRow(1, "上銅", null, null, "銅類", "kg",
                    bd("0"), "highest", null, null), List.of(), TODAY).mode()).isEqualTo("ask");
        }

        @Test
        @DisplayName("range は幅だけを出し、単価は出さない")
        void rangeMode() {
            Item it = MetalTrend.item(new ProductRow(1, "雑線", null, null, "線類", "kg",
                    bd("480"), "range", bd("300"), bd("600")), List.of(change(1, "500", "480", "2026-11-17T10:00:00")),
                    TODAY);

            assertThat(it.mode()).isEqualTo("range");
            assertThat(it.priceLow()).isEqualByComparingTo("300");
            assertThat(it.priceHigh()).isEqualByComparingTo("600");
            assertThat(it.price()).isNull();
            assertThat(it.changeDiff()).isNull();
        }

        @Test
        @DisplayName("🔴 quote（官网で値段を出していない物）は、この頁でも値段も差額も出さない")
        void quoteModeHidesPrice() {
            Item it = MetalTrend.item(new ProductRow(1, "基板", null, null, "銅類", "kg",
                    bd("900"), "quote", null, null), List.of(change(1, "950", "900", "2026-11-17T10:00:00")), TODAY);

            assertThat(it.mode()).isEqualTo("ask");
            assertThat(it.price()).isNull();
            assertThat(it.changeDiff()).isNull();
            assertThat(it.changeDate()).isNull();
        }

        @Test
        @DisplayName("単価が無い・0 の物は「店頭で」（¥0 と書かない）")
        void missingPriceBecomesAsk() {
            assertThat(MetalTrend.item(product(1, "銅A", "銅類", null), List.of(), TODAY).mode()).isEqualTo("ask");
            assertThat(MetalTrend.item(product(1, "銅A", "銅類", "0"), List.of(), TODAY).mode()).isEqualTo("ask");
        }

        @Test
        @DisplayName("単位が空なら kg")
        void unitDefaultsToKg() {
            Item it = MetalTrend.item(new ProductRow(1, "銅A", null, null, "銅類", " ", bd("1"), "reference",
                    null, null), List.of(), TODAY);

            assertThat(it.unit()).isEqualTo("kg");
        }
    }

    @Nested
    @DisplayName("前回より")
    class Change {

        @Test
        @DisplayName("直近の改定の差額と日付が出る（値下げは負）")
        void latestChange() {
            LastChange lc = MetalTrend.lastChange(bd("1700"), List.of(
                    change(1, "1790", "1760", "2026-11-10T09:00:00"),
                    change(1, "1760", "1700", "2026-11-17T09:30:00")), TODAY);

            assertThat(lc.diff()).isEqualByComparingTo("-60");
            assertThat(lc.date()).isEqualTo(LocalDate.of(2026, 11, 17));
        }

        @Test
        @DisplayName("値上げは正")
        void raiseIsPositive() {
            LastChange lc = MetalTrend.lastChange(bd("1700"),
                    List.of(change(1, "1650", "1700", "2026-11-18T09:30:00")), TODAY);

            assertThat(lc.diff()).isEqualByComparingTo("50");
        }

        @Test
        @DisplayName("同じ日に打ち直した分は差し引きで見る（1,760→176→1,700 は −60）")
        void sameDayCorrectionsNetOut() {
            LastChange lc = MetalTrend.lastChange(bd("1700"), List.of(
                    change(1, "1760", "176", "2026-11-17T09:30:00"),
                    change(1, "176", "1700", "2026-11-17T09:31:00")), TODAY);

            assertThat(lc.diff()).isEqualByComparingTo("-60");
        }

        @Test
        @DisplayName("同じ日に元へ戻したなら「変更なし」（▲1,584 円と書かない）")
        void sameDayRevertIsNoChange() {
            assertThat(MetalTrend.lastChange(bd("1760"), List.of(
                    change(1, "1760", "176", "2026-11-17T09:30:00"),
                    change(1, "176", "1760", "2026-11-17T09:31:00")), TODAY)).isNull();
        }

        @Test
        @DisplayName("30 日より前の改定は出さない・境の日（ちょうど 30 日前）は出す")
        void windowBoundary() {
            assertThat(MetalTrend.lastChange(bd("1700"),
                    List.of(change(1, "1760", "1700", "2026-10-19T23:59:00")), TODAY)).isNull();
            assertThat(MetalTrend.lastChange(bd("1700"),
                    List.of(change(1, "1760", "1700", "2026-10-20T00:00:00")), TODAY)).isNotNull();
        }

        @Test
        @DisplayName("履歴の最後がいまの単価と合わないなら出さない（何円動いたか言えない）")
        void inconsistentHistoryIsSilent() {
            assertThat(MetalTrend.lastChange(bd("1680"),
                    List.of(change(1, "1760", "1700", "2026-11-17T09:30:00")), TODAY)).isNull();
        }

        @Test
        @DisplayName("履歴が無ければ出さない")
        void noHistory() {
            assertThat(MetalTrend.lastChange(bd("1700"), List.of(), TODAY)).isNull();
            assertThat(MetalTrend.lastChange(bd("1700"), null, TODAY)).isNull();
        }

        @Test
        @DisplayName("組み立てた品目へ差額と日付が載る・他の品目の履歴は混ざらない")
        void changeIsAttachedPerProduct() {
            List<Group> gs = MetalTrend.groups(List.of(
                    product(1, "ピカ線", "銅類", "1700"),
                    product(2, "上銅", "銅類", "1600")),
                    List.of(change(1, "1760", "1700", "2026-11-17T09:30:00")), TODAY);

            Item pika = gs.get(0).products().get(0);
            Item jodo = gs.get(0).products().get(1);
            assertThat(pika.changeDiff()).isEqualByComparingTo("-60");
            assertThat(pika.changeDate()).isEqualTo("2026-11-17");
            assertThat(jodo.changeDiff()).isNull();
            assertThat(jodo.changeDate()).isNull();
        }
    }

    @Nested
    @DisplayName("DB の行を読む")
    class Rows {

        @Test
        @DisplayName("公開品目の行（官网の列名）を読む")
        void productRows() {
            Map<String, Object> r = new HashMap<>();
            r.put("id", 7L);
            r.put("name", "ピカ線");
            r.put("name_en", "Bare bright");
            r.put("name_zh", " ");
            r.put("category", "銅類");
            r.put("unit", "kg");
            r.put("unit_price", bd("1700.00"));
            r.put("website_display_mode", "range");
            r.put("website_price_low", 1500L);
            r.put("website_price_high", 1800L);

            ProductRow p = MetalTrend.productRows(List.of(r)).get(0);

            assertThat(p.id()).isEqualTo(7L);
            assertThat(p.nameZh()).isNull();
            assertThat(p.priceLow()).isEqualByComparingTo("1500");
            assertThat(p.priceHigh()).isEqualByComparingTo("1800");
            assertThat(p.displayMode()).isEqualTo("range");
        }

        @Test
        @DisplayName("履歴の行（java.sql.Timestamp）を読む・時刻の無い行は捨てる")
        void changeRows() {
            Map<String, Object> ok = new HashMap<>();
            ok.put("product_id", 7);
            ok.put("old_price", bd("1760"));
            ok.put("new_price", bd("1700"));
            ok.put("created_at", java.sql.Timestamp.valueOf("2026-11-17 09:30:00"));
            Map<String, Object> noTime = new HashMap<>(ok);
            noTime.put("created_at", null);

            List<ChangeRow> rows = MetalTrend.changeRows(List.of(ok, noTime));

            assertThat(rows).hasSize(1);
            assertThat(rows.get(0).at()).isEqualTo(LocalDateTime.of(2026, 11, 17, 9, 30));
        }
    }
}
