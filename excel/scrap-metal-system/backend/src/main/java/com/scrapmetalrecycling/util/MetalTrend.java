package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * お客様に見せる「相場のうごき」頁（大王 2026-11-19 問答卡）の組み立て。純関数だけ（DB・時計を持たない）。
 *
 * <h2>大王が決めた口径（問答卡 3 問とも推荐）</h2>
 * <ul>
 *   <li>線に描くのは<b>市場の相場</b>（円/kg）。当店の買取価格の<b>履歴は描かない</b>（差益が読めてしまう）</li>
 *   <li>横に出すのは当店の<b>いまの買取価格</b>と「前回よりいくら動いたか」だけ</li>
 *   <li>客が売る物で分ける（銅・真鍮・アルミ・ステンレス・電線）。鉄は相場の出どころが無いので出さない</li>
 * </ul>
 *
 * <h2>この窓が決めた範囲（裁定ではない・変えられる）</h2>
 * <ul>
 *   <li>品目は<b>官网で公開済みの物だけ</b>・見せ方も官网と同じ（単価／幅／店頭で）—— この頁で新しく晒す値段を作らない</li>
 *   <li>「前回より」は直近 {@value #CHANGE_WINDOW_DAYS} 日に動いた物だけ。それより前は「変更なし」</li>
 *   <li>砲金は真鍮の組（どちらも銅の合金で、客の呼び分けに近い）</li>
 * </ul>
 */
public final class MetalTrend {

    private MetalTrend() {
    }

    /** 「前回より」を出すのは、この日数の内に動いた物だけ。 */
    public static final int CHANGE_WINDOW_DAYS = 30;

    /** 線に使う日数（1 年＋起点を拾う余白）。 */
    public static final int SERIES_DAYS = 400;

    /** 1 組に並べる品目の上限（携帯の 1 画面を埋め尽くさない）。 */
    public static final int MAX_ITEMS_PER_GROUP = 12;

    /** 建値が「次の改定まで続く」とみなす最大の日数（これを超える空白は取得停止を疑う）。 */
    public static final int HOLD_MAX_DAYS = 31;

    /** 客が売る物の組。並び＝画面の並び。metal は線に使う相場。 */
    public record GroupDef(String id, String metal, List<String> categories) {
    }

    /*
     * 🔴 分類名は本番に実在する値で書く。真鍮は 10-06 の分類統合で「真鍮・砲金」になっている（種子は今も 真鍮類／砲金類）——
     * 種子の名前だけを書いて、本番の写しで真鍮の組が空になった（2026-11-19 実測。CopperGate.COPPER_CATEGORIES と同じ穴）。
     */
    public static final List<GroupDef> GROUPS = List.of(
            new GroupDef("copper", "COPPER", List.of("銅類")),
            new GroupDef("brass", "COPPER", List.of("真鍮・砲金", "真鍮類", "砲金類")),
            new GroupDef("aluminum", "ALUMINUM", List.of("アルミ")),
            new GroupDef("stainless", "NICKEL", List.of("ステンレス")),
            new GroupDef("wire", "COPPER", List.of("線類")));

    /** 線の 1 点。d は yyyy-MM-dd、v は円/kg。 */
    public record Point(String d, BigDecimal v) {
    }

    /** 官网で公開している品目 1 件（DB の行そのまま）。 */
    public record ProductRow(long id, String name, String nameEn, String nameZh, String category, String unit,
                             BigDecimal unitPrice, String displayMode, BigDecimal priceLow, BigDecimal priceHigh) {
    }

    /** 買取単価が動いた履歴 1 行。 */
    public record ChangeRow(long productId, BigDecimal oldPrice, BigDecimal newPrice, LocalDateTime at) {
    }

    /**
     * 画面に出す品目 1 件。mode: {@code price}＝単価 / {@code highest}＝上限の値（「最高 ¥X」）/ {@code range}＝幅 / {@code ask}＝店頭で（値段を出さない）。
     * 🔴 公開の口へそのまま出る。内部の列（id・掛率・売価など）を足さない。
     */
    public record Item(String name, String nameEn, String nameZh, String unit, String mode,
                       BigDecimal price, BigDecimal priceLow, BigDecimal priceHigh,
                       BigDecimal changeDiff, String changeDate) {
    }

    public record Group(String id, String metal, List<Item> products) {
    }

    /** 応答の全体。asOf＝相場のいちばん新しい日（無ければ null）。 */
    public record Payload(String asOf, Map<String, List<Point>> metals, List<Group> groups) {
    }

    /** 空の応答（材料が取れなかったとき。画面は「準備中」を出す）。 */
    public static Payload empty() {
        return new Payload(null, Map.of(), List.of());
    }

    // ---------------------------------------------------------------- 相場の線

    /** DB の行（price_date・domestic_price）→ 線。日付か値が無い行・0 以下の値は捨てる。日付昇順はそのまま。 */
    public static List<Point> points(List<Map<String, Object>> rows) {
        List<Point> out = new ArrayList<>();
        if (rows == null) {
            return out;
        }
        for (Map<String, Object> r : rows) {
            LocalDate d = date(r.get("price_date"));
            BigDecimal v = dec(r.get("domestic_price"));
            if (d == null || v == null || v.signum() <= 0) {
                continue;
            }
            out.add(new Point(d.toString(), v));
        }
        return out;
    }

    /**
     * 銅の線は自社建値（JX 金属）を本命にし、点が 2 つに満たないときだけ LME 換算で代える。
     * 🔴 2 つを<b>混ぜない</b> —— 国内建値は LME 換算より 1 割ほど高く、継ぎ足すと在りもしない急落・急騰が描かれる。
     */
    public static List<Point> preferFirst(List<Point> first, List<Point> fallback) {
        return first != null && first.size() >= 2 ? first : (fallback == null ? List.of() : fallback);
    }

    /**
     * 建値は「改定した日」にしか行が無い（{@code CopperPriceScraperService} は公表日で保存する）。
     * 次の改定までは同じ値が続くので、<b>改定の前日に前の値の点</b>を、<b>最後は今日の点</b>を足して段の形にする
     * —— 足さないと、改定と改定のあいだが斜めの線になり、線の終わりも「前回の改定日」で止まる。
     *
     * <p>🔴 続いていると言い張るのは {@link #HOLD_MAX_DAYS} 日まで。それより長く行が無いのは
     * 「改定が無かった」より「取得が止まっていた」を疑うべきなので、点を足さない（古い値を今日の値として見せない）。</p>
     */
    public static List<Point> hold(List<Point> points, LocalDate today) {
        if (points == null || points.isEmpty()) {
            return List.of();
        }
        List<Point> out = new ArrayList<>();
        Point prev = null;
        for (Point p : points) {
            if (prev != null) {
                LocalDate prevDay = LocalDate.parse(prev.d());
                LocalDate dayBefore = LocalDate.parse(p.d()).minusDays(1);
                if (dayBefore.isAfter(prevDay) && !dayBefore.isAfter(prevDay.plusDays(HOLD_MAX_DAYS))) {
                    out.add(new Point(dayBefore.toString(), prev.v()));
                }
            }
            out.add(p);
            prev = p;
        }
        LocalDate last = LocalDate.parse(prev.d());
        if (today != null && today.isAfter(last) && !today.isAfter(last.plusDays(HOLD_MAX_DAYS))) {
            out.add(new Point(today.toString(), prev.v()));
        }
        return out;
    }

    /** 全系統でいちばん新しい日（yyyy-MM-dd は文字列の大小＝日付の大小）。 */
    public static String asOf(Map<String, List<Point>> metals) {
        String max = null;
        for (List<Point> ps : metals.values()) {
            if (!ps.isEmpty()) {
                String last = ps.get(ps.size() - 1).d();
                if (max == null || last.compareTo(max) > 0) {
                    max = last;
                }
            }
        }
        return max;
    }

    // ---------------------------------------------------------------- 当店の買取価格

    /** 公開品目と履歴から、組ごとの表示を作る。組の順は {@link #GROUPS}、品目の順は渡された順（＝官网の並び）。 */
    public static List<Group> groups(List<ProductRow> products, List<ChangeRow> changes, LocalDate today) {
        Map<Long, List<ChangeRow>> byProduct = new LinkedHashMap<>();
        if (changes != null) {
            for (ChangeRow c : changes) {
                byProduct.computeIfAbsent(c.productId(), k -> new ArrayList<>()).add(c);
            }
        }
        List<Group> out = new ArrayList<>();
        for (GroupDef def : GROUPS) {
            List<Item> items = new ArrayList<>();
            if (products != null) {
                for (ProductRow p : products) {
                    if (p.category() == null || !def.categories().contains(p.category().trim())) {
                        continue;
                    }
                    if (items.size() >= MAX_ITEMS_PER_GROUP) {
                        break;
                    }
                    items.add(item(p, byProduct.getOrDefault(p.id(), List.of()), today));
                }
            }
            out.add(new Group(def.id(), def.metal(), items));
        }
        return out;
    }

    /**
     * 品目 1 件の表示。見せ方は官网と同じ: quote＝値段を出さない / range＝幅 / highest＝「最高 ¥X」/ それ以外＝単価。
     *
     * <p>🔴 highest を price へ畳まない。官网（V67・{@code websitePreviewText}）は同じ品目を「最高 ¥X/kg」と出しており、
     * ここだけ「最高」を落とすと、客は上限の値をふつうの買取単価として読む（Codex P2 #1758）。</p>
     */
    static Item item(ProductRow p, List<ChangeRow> changes, LocalDate today) {
        String unit = p.unit() == null || p.unit().isBlank() ? "kg" : p.unit().trim();
        String mode = p.displayMode() == null ? "reference" : p.displayMode();
        if ("range".equals(mode) && p.priceLow() != null && p.priceHigh() != null) {
            return new Item(p.name(), p.nameEn(), p.nameZh(), unit, "range",
                    null, p.priceLow(), p.priceHigh(), null, null);
        }
        boolean priced = !"quote".equals(mode) && !"range".equals(mode)
                && p.unitPrice() != null && p.unitPrice().signum() > 0;
        if (!priced) {
            return new Item(p.name(), p.nameEn(), p.nameZh(), unit, "ask", null, null, null, null, null);
        }
        LastChange lc = lastChange(p.unitPrice(), changes, today);
        return new Item(p.name(), p.nameEn(), p.nameZh(), unit, "highest".equals(mode) ? "highest" : "price",
                p.unitPrice(), null, null,
                lc == null ? null : lc.diff(), lc == null ? null : lc.date().toString());
    }

    /** 「前回より」。diff＝いまの単価 − 直近の改定日の朝の単価。 */
    public record LastChange(BigDecimal diff, LocalDate date) {
    }

    /**
     * 直近 {@link #CHANGE_WINDOW_DAYS} 日でいちばん新しい改定<b>日</b>の、その日の最初の旧単価と、いまの単価を比べる。
     *
     * <p>行ごとではなく日ごとに見るのは、打ち間違いをすぐ直した日（1,800→180→1,800）を
     * 「▲1,620 円」と出さないため（差し引き 0 なら「変更なし」）。
     * 履歴の最後の新単価がいまの単価と合わないときも出さない —— 履歴を通らない経路で変わっており、
     * 何円動いたかをこの材料では言えない。</p>
     *
     * @param changes その品目の履歴（古い順）
     */
    static LastChange lastChange(BigDecimal current, List<ChangeRow> changes, LocalDate today) {
        if (current == null || changes == null || changes.isEmpty() || today == null) {
            return null;
        }
        LocalDate oldest = today.minusDays(CHANGE_WINDOW_DAYS);
        ChangeRow latest = null;
        for (ChangeRow c : changes) {
            if (c.at() == null || c.oldPrice() == null || c.newPrice() == null) {
                continue;
            }
            LocalDate d = c.at().toLocalDate();
            if (d.isBefore(oldest) || d.isAfter(today)) {
                continue;
            }
            if (latest == null || !c.at().isBefore(latest.at())) {
                latest = c;
            }
        }
        if (latest == null || latest.newPrice().compareTo(current) != 0) {
            return null;
        }
        LocalDate day = latest.at().toLocalDate();
        ChangeRow first = null;
        for (ChangeRow c : changes) {
            if (c.at() == null || c.oldPrice() == null || !c.at().toLocalDate().equals(day)) {
                continue;
            }
            if (first == null || c.at().isBefore(first.at())) {
                first = c;
            }
        }
        if (first == null) {
            return null;
        }
        BigDecimal diff = current.subtract(first.oldPrice());
        return diff.signum() == 0 ? null : new LastChange(diff, day);
    }

    // ---------------------------------------------------------------- DB の行 → 型

    /** 公開品目の行（{@code MetalTrendMapper#publicProducts}）。 */
    public static List<ProductRow> productRows(List<Map<String, Object>> rows) {
        List<ProductRow> out = new ArrayList<>();
        if (rows == null) {
            return out;
        }
        for (Map<String, Object> r : rows) {
            Object id = r.get("id");
            if (!(id instanceof Number n)) {
                continue;
            }
            out.add(new ProductRow(n.longValue(), str(r.get("name")), str(r.get("name_en")), str(r.get("name_zh")),
                    str(r.get("category")), str(r.get("unit")), dec(r.get("unit_price")),
                    str(r.get("website_display_mode")), dec(r.get("website_price_low")),
                    dec(r.get("website_price_high"))));
        }
        return out;
    }

    /** 履歴の行（{@code MetalTrendMapper#priceChanges}）。 */
    public static List<ChangeRow> changeRows(List<Map<String, Object>> rows) {
        List<ChangeRow> out = new ArrayList<>();
        if (rows == null) {
            return out;
        }
        for (Map<String, Object> r : rows) {
            Object id = r.get("product_id");
            LocalDateTime at = dateTime(r.get("created_at"));
            if (!(id instanceof Number n) || at == null) {
                continue;
            }
            out.add(new ChangeRow(n.longValue(), dec(r.get("old_price")), dec(r.get("new_price")), at));
        }
        return out;
    }

    static LocalDate date(Object o) {
        if (o instanceof LocalDate d) {
            return d;
        }
        if (o instanceof Date d) {
            return d.toLocalDate();
        }
        if (o instanceof LocalDateTime dt) {
            return dt.toLocalDate();
        }
        return null;
    }

    static LocalDateTime dateTime(Object o) {
        if (o instanceof LocalDateTime dt) {
            return dt;
        }
        if (o instanceof Timestamp ts) {
            return ts.toLocalDateTime();
        }
        return null;
    }

    static BigDecimal dec(Object o) {
        if (o instanceof BigDecimal b) {
            return b;
        }
        if (o instanceof Number n) {
            return new BigDecimal(n.toString());
        }
        return null;
    }

    static String str(Object o) {
        if (o == null) {
            return null;
        }
        String s = o.toString().trim();
        return s.isEmpty() ? null : s;
    }
}
