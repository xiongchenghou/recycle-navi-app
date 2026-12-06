package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.IsoFields;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 金属行情の周报・快报の中身（大王 2026-10-31 草稿 7asd8Ak7d6UrRz6xnqD77m・問答卡 4 問）。読むだけの純関数。
 *
 * <ul>
 *   <li>周报は毎週月曜 07:30・前週（月〜日）の分。快报は大きく動いたときだけ（{@link #detectFlashes}）。</li>
 *   <li>収货价の建議は「近 8 周の実際の収货金額 ÷（重量 × その日の行情）」の比率を今の行情に掛ける（大王卡②）。
 *       建議と現在の主档価格の差が {@value #ADJUST_STEP_YEN} 円未満なら「维持」。改価はしない（人が商品管理で直す）。</li>
 *   <li>取れない数字は null のまま —— 画面は「—」か、その文を出さない。0 と偽らない（裁定 98 と同じ考え）。</li>
 *   <li>文章は持っている数字だけから組む（大王卡④：AI・ニュースは使わない）。</li>
 * </ul>
 */
public final class MetalMarketReport {

    private MetalMarketReport() {}

    /** 建議の差がこれ未満なら「维持」。表示は 10 円単位に丸める。 */
    public static final int ADJUST_STEP_YEN = 10;
    /** 比率を取る期間（近 8 周）。 */
    public static final int RATIO_DAYS = 56;
    /** 「每周收货」を平均する期間（近 13 周）。 */
    public static final int VOLUME_DAYS = 91;
    /** 比率を信じるのに要る最低重量（8 周で）。これ未満は建議を出さない。 */
    static final BigDecimal MIN_RATIO_KG = new BigDecimal("30");
    /** 建議表に載せる行情連動品目の数（＋鉄の 1 行）。 */
    public static final int SUGGESTION_ROWS = 7;
    /** 走势の柱の本数（各週末の値）。 */
    public static final int SPARK_WEEKS = 9;

    /** 快报の条件（大王卡①）。 */
    public static final BigDecimal FLASH_JX_YEN = new BigDecimal("80");
    public static final BigDecimal FLASH_LME_PCT = new BigDecimal("4");
    public static final BigDecimal FLASH_FX_YEN = new BigDecimal("3");
    /** 快报はこの日数より古い値動きでは出さない（止まった系列で毎日鳴らない）。 */
    static final int FLASH_FRESH_DAYS = 3;

    // ───────────── 入力 ─────────────

    public record Point(LocalDate date, BigDecimal value) {}

    /** 日付昇順の系列。{@link #at} は「その日以前で最新の値」（建値は階段状に効くため）。 */
    public static final class Series {
        private final List<Point> points;

        public Series(List<Point> points) {
            List<Point> copy = new ArrayList<>();
            for (Point p : points) {
                if (p != null && p.date() != null && p.value() != null && p.value().signum() > 0) copy.add(p);
            }
            copy.sort(Comparator.comparing(Point::date));
            this.points = List.copyOf(copy);
        }

        public static Series empty() { return new Series(List.of()); }

        public List<Point> points() { return points; }

        public Point pointAt(LocalDate d) {
            Point found = null;
            for (Point p : points) {
                if (p.date().isAfter(d)) break;
                found = p;
            }
            return found;
        }

        public BigDecimal at(LocalDate d) {
            Point p = pointAt(d);
            return p == null ? null : p.value();
        }

        public Point latest() { return points.isEmpty() ? null : points.get(points.size() - 1); }

        /** (from, to] の間で値が変わった点（直前の値と違う点だけ）。 */
        public List<Point> changesBetween(LocalDate fromExclusive, LocalDate toInclusive) {
            List<Point> out = new ArrayList<>();
            BigDecimal prev = at(fromExclusive);
            for (Point p : points) {
                if (!p.date().isAfter(fromExclusive) || p.date().isAfter(toInclusive)) continue;
                if (prev == null || p.value().compareTo(prev) != 0) out.add(p);
                prev = p.value();
            }
            return out;
        }

        public BigDecimal min(LocalDate from, LocalDate to) {
            return points.stream().filter(p -> !p.date().isBefore(from) && !p.date().isAfter(to))
                    .map(Point::value).min(BigDecimal::compareTo).orElse(null);
        }

        public BigDecimal max(LocalDate from, LocalDate to) {
            return points.stream().filter(p -> !p.date().isBefore(from) && !p.date().isAfter(to))
                    .map(Point::value).max(BigDecimal::compareTo).orElse(null);
        }
    }

    /** 品目 × 取引日の買取集計（作廃・保存だけ・テストを除く）。 */
    public record ProductDay(String productName, String category, LocalDate date, BigDecimal kg, BigDecimal amount) {}

    /** 品目分類ごとの買取金額（近 90 天）。 */
    public record CategoryTotal(String category, BigDecimal kg, BigDecimal amount) {}

    /**
     * @param jx      JX金属の銅建値（¥/kg）
     * @param cuYen   metals-api 銅の日元換算（¥/kg）
     * @param cuUsd   metals-api 銅の美元価（USD/kg）
     * @param alYen   metals-api 铝の日元換算（¥/kg）
     * @param alUsd   metals-api 铝の美元価（USD/kg）
     * @param fx      美元兑日元
     * @param mix     近 90 天の分類別買取
     * @param days    近 91 天の品目×日の買取
     * @param master  商品主档の買値（品名 → ¥/kg・稼働中だけ）
     */
    public record Inputs(LocalDate asOf, Series jx, Series cuYen, Series cuUsd, Series alYen, Series alUsd, Series fx,
                         List<CategoryTotal> mix, List<ProductDay> days, Map<String, BigDecimal> master) {}

    // ───────────── 分類 ─────────────

    /** 建議が何の行情に連動するか。 */
    public enum Ref { JX, ALU, NONE }

    /** 铜系＝銅・電線・真鍮・砲金・銅管（モーターは銅率がばらつくので連動させない）。 */
    static final Set<String> JX_CATEGORIES = Set.of("銅類", "線類", "真鍮・砲金", "真鍮類", "砲金類", "パイプ管類");
    static final Set<String> ALU_CATEGORIES = Set.of("アルミ");
    static final Set<String> IRON_CATEGORIES = Set.of("鉄類");

    public static Ref refOf(String category) {
        if (category == null) return Ref.NONE;
        if (JX_CATEGORIES.contains(category)) return Ref.JX;
        if (ALU_CATEGORIES.contains(category)) return Ref.ALU;
        return Ref.NONE;
    }

    /** 收货结构の 5 つの塊（金額の内訳の帯）。 */
    public enum Group {
        COPPER("铜系（铜・电线・黄铜・马达）"), MIXED("杂品（热水器等）"), IRON("铁"), ALU("铝"), OTHER("不锈钢・电池・其他");
        public final String label;
        Group(String label) { this.label = label; }
    }

    static Group groupOf(String category) {
        if (category == null) return Group.OTHER;
        if (JX_CATEGORIES.contains(category) || "モーター".equals(category)) return Group.COPPER;
        if ("雑品類".equals(category)) return Group.MIXED;
        if (IRON_CATEGORIES.contains(category)) return Group.IRON;
        if (ALU_CATEGORIES.contains(category)) return Group.ALU;
        return Group.OTHER;
    }

    public record GroupShare(Group group, BigDecimal amount, BigDecimal kg, BigDecimal pct) {}

    public static List<GroupShare> mixShares(List<CategoryTotal> mix) {
        Map<Group, BigDecimal[]> acc = new LinkedHashMap<>();
        for (Group g : Group.values()) acc.put(g, new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO});
        BigDecimal total = BigDecimal.ZERO;
        for (CategoryTotal c : mix) {
            if (c.amount() == null || c.amount().signum() <= 0) continue;
            BigDecimal[] a = acc.get(groupOf(c.category()));
            a[0] = a[0].add(c.amount());
            a[1] = a[1].add(c.kg() == null ? BigDecimal.ZERO : c.kg());
            total = total.add(c.amount());
        }
        List<GroupShare> out = new ArrayList<>();
        if (total.signum() == 0) return out;
        for (Map.Entry<Group, BigDecimal[]> e : acc.entrySet()) {
            BigDecimal pct = e.getValue()[0].multiply(BigDecimal.valueOf(100)).divide(total, 1, RoundingMode.HALF_UP);
            out.add(new GroupShare(e.getKey(), e.getValue()[0], e.getValue()[1], pct));
        }
        return out;
    }

    // ───────────── 収货价の建議 ─────────────

    public enum Action { UP, DOWN, HOLD, NO_SOURCE, NO_HISTORY }

    /**
     * @param ratio        近 8 周の「実際の買値 ÷ 行情」（NO_SOURCE / NO_HISTORY は null）
     * @param suggested    10 円単位に丸めた建議（同上 null）
     * @param weeklyKg     近 13 周の平均・毎周の買取重量
     * @param weeklyImpact (現在 − 建議) × 毎周重量。正＝今のままだと多く払っている
     */
    public record Suggestion(String productName, Ref ref, BigDecimal current, BigDecimal ratio,
                             BigDecimal suggested, Action action, BigDecimal weeklyKg, BigDecimal weeklyImpact) {}

    /** 建議表の行を選ぶ（行情連動の上位 {@value #SUGGESTION_ROWS} 品目＋鉄の最大の 1 品目）。 */
    static List<String[]> pickRows(List<ProductDay> days, LocalDate asOf) {
        return pickRows(days, asOf, java.util.EnumSet.of(Ref.JX, Ref.ALU), true);
    }

    /**
     * {@code refs} の行情に連動する品目だけから上位を選ぶ。快报は<b>先に金属で絞ってから</b>上限を当てる
     * （全体の上位 7 が全部銅だと、後から铝で絞っても空になり「不用动」と誤って書く）。
     */
    static List<String[]> pickRows(List<ProductDay> days, LocalDate asOf, java.util.Set<Ref> refs, boolean withIron) {
        Map<String, BigDecimal> amount = new LinkedHashMap<>();
        Map<String, String> category = new LinkedHashMap<>();
        LocalDate from = asOf.minusDays(VOLUME_DAYS - 1);
        for (ProductDay d : days) {
            if (d.productName() == null || d.date().isBefore(from) || d.date().isAfter(asOf)) continue;
            amount.merge(d.productName(), nz(d.amount()), BigDecimal::add);
            category.putIfAbsent(d.productName(), d.category());
        }
        List<Map.Entry<String, BigDecimal>> sorted = new ArrayList<>(amount.entrySet());
        sorted.sort(Map.Entry.<String, BigDecimal>comparingByValue().reversed());
        List<String[]> linked = new ArrayList<>();
        String[] iron = null;
        for (Map.Entry<String, BigDecimal> e : sorted) {
            String cat = category.get(e.getKey());
            if (refOf(cat) != Ref.NONE) {
                if (refs.contains(refOf(cat)) && linked.size() < SUGGESTION_ROWS) linked.add(new String[]{e.getKey(), cat});
            } else if (withIron && iron == null && IRON_CATEGORIES.contains(cat)) {
                iron = new String[]{e.getKey(), cat};
            }
        }
        if (iron != null) linked.add(iron);
        return linked;
    }

    /**
     * 建議を組む。{@code refNow} は「いまの行情」（快报では跌后の建値や推定建値を渡す）。
     */
    public static List<Suggestion> suggestions(Inputs in, BigDecimal jxNow, BigDecimal alNow) {
        return suggestions(in, jxNow, alNow, pickRows(in.days(), in.asOf()));
    }

    static List<Suggestion> suggestions(Inputs in, BigDecimal jxNow, BigDecimal alNow, List<String[]> rows) {
        List<Suggestion> out = new ArrayList<>();
        for (String[] row : rows) {
            String name = row[0];
            Ref ref = refOf(row[1]);
            BigDecimal current = in.master().get(name);
            BigDecimal weeklyKg = weeklyKg(in.days(), name, in.asOf());
            if (current == null) continue;
            if (ref == Ref.NONE) {
                out.add(new Suggestion(name, ref, current, null, null, Action.NO_SOURCE, weeklyKg, null));
                continue;
            }
            Series s = ref == Ref.JX ? in.jx() : in.alYen();
            BigDecimal now = ref == Ref.JX ? jxNow : alNow;
            BigDecimal ratio = ratio(in.days(), name, s, in.asOf());
            if (ratio == null || now == null) {
                out.add(new Suggestion(name, ref, current, null, null, Action.NO_HISTORY, weeklyKg, null));
                continue;
            }
            BigDecimal raw = now.multiply(ratio);
            BigDecimal diff = raw.subtract(current);
            Action action = diff.abs().compareTo(BigDecimal.valueOf(ADJUST_STEP_YEN)) < 0 ? Action.HOLD
                    : diff.signum() > 0 ? Action.UP : Action.DOWN;
            BigDecimal suggested = action == Action.HOLD ? current : roundTo10(raw);
            BigDecimal impact = weeklyKg == null ? null
                    : current.subtract(suggested).multiply(weeklyKg).setScale(0, RoundingMode.HALF_UP);
            out.add(new Suggestion(name, ref, current, ratio, suggested, action, weeklyKg, impact));
        }
        return out;
    }

    /** Σ金額 ÷ Σ(重量 × その日の行情)。重量が {@link #MIN_RATIO_KG} 未満なら null。 */
    static BigDecimal ratio(List<ProductDay> days, String name, Series ref, LocalDate asOf) {
        LocalDate from = asOf.minusDays(RATIO_DAYS - 1);
        BigDecimal amount = BigDecimal.ZERO, base = BigDecimal.ZERO, kg = BigDecimal.ZERO;
        for (ProductDay d : days) {
            if (!name.equals(d.productName()) || d.date().isBefore(from) || d.date().isAfter(asOf)) continue;
            BigDecimal r = ref.at(d.date());
            if (r == null || d.kg() == null || d.kg().signum() <= 0 || d.amount() == null) continue;
            amount = amount.add(d.amount());
            base = base.add(d.kg().multiply(r));
            kg = kg.add(d.kg());
        }
        if (kg.compareTo(MIN_RATIO_KG) < 0 || base.signum() <= 0) return null;
        return amount.divide(base, 4, RoundingMode.HALF_UP);
    }

    static BigDecimal weeklyKg(List<ProductDay> days, String name, LocalDate asOf) {
        LocalDate from = asOf.minusDays(VOLUME_DAYS - 1);
        BigDecimal kg = BigDecimal.ZERO;
        for (ProductDay d : days) {
            if (name.equals(d.productName()) && !d.date().isBefore(from) && !d.date().isAfter(asOf)) kg = kg.add(nz(d.kg()));
        }
        return kg.multiply(BigDecimal.valueOf(7)).divide(BigDecimal.valueOf(VOLUME_DAYS), 0, RoundingMode.HALF_UP);
    }

    static BigDecimal roundTo10(BigDecimal v) {
        return v.divide(BigDecimal.TEN, 0, RoundingMode.HALF_UP).multiply(BigDecimal.TEN);
    }

    // ───────────── 周报 ─────────────

    /** 1 つの金属の「今週」：今・1 週前・8 周前と、走势の柱。 */
    public record Move(BigDecimal now, BigDecimal weekAgo, BigDecimal weeksAgo8, List<Point> spark) {
        public BigDecimal weekPct() { return pct(now, weekAgo); }
        public BigDecimal weeks8Pct() { return pct(now, weeksAgo8); }
        public BigDecimal weekDiff() { return now == null || weekAgo == null ? null : now.subtract(weekAgo); }
    }

    public record Weekly(LocalDate asOf, LocalDate weekStart,
                         Move jx, List<Point> jxChanges, BigDecimal jxMin8, BigDecimal jxMax8, BigDecimal jxAvg8,
                         Move cuYen, Move cuUsd, Move alYen, Move alUsd, Move fx, BigDecimal fxMin8, BigDecimal fxMax8,
                         BigDecimal premiumPct, BigDecimal purchaseTotal90, List<GroupShare> mix,
                         List<Suggestion> suggestions, List<String> analysis, String inventory,
                         String title, String verdict, String subject) {
        public long adjustCount() {
            return suggestions.stream().filter(s -> s.action() == Action.UP || s.action() == Action.DOWN).count();
        }
    }

    static Move move(Series s, LocalDate asOf) {
        List<Point> spark = new ArrayList<>();
        for (int i = SPARK_WEEKS - 1; i >= 0; i--) {
            Point p = s.pointAt(asOf.minusWeeks(i));
            if (p != null) spark.add(p);
        }
        return new Move(s.at(asOf), s.at(asOf.minusDays(7)), s.at(asOf.minusDays(RATIO_DAYS)), spark);
    }

    public static Weekly weekly(Inputs in) {
        LocalDate asOf = in.asOf();
        LocalDate weekStart = asOf.minusDays(6);
        LocalDate from8 = asOf.minusDays(RATIO_DAYS);
        Move jx = move(in.jx(), asOf), cuYen = move(in.cuYen(), asOf), cuUsd = move(in.cuUsd(), asOf);
        Move alYen = move(in.alYen(), asOf), alUsd = move(in.alUsd(), asOf), fx = move(in.fx(), asOf);
        List<Point> jxChanges = in.jx().changesBetween(asOf.minusDays(7), asOf);
        BigDecimal jxAvg8 = average(jx.spark().subList(Math.max(0, jx.spark().size() - 8), jx.spark().size()));
        BigDecimal premium = jx.now() == null || cuYen.now() == null ? null
                : pct(jx.now(), cuYen.now());
        List<GroupShare> mix = mixShares(in.mix());
        BigDecimal total = mix.stream().map(GroupShare::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        List<Suggestion> sug = suggestions(in, jx.now(), alYen.now());

        List<String> analysis = analysis(jx, jxChanges, in.jx().min(from8, asOf), in.jx().max(from8, asOf),
                cuUsd, cuYen, alYen, fx, sug);
        String inventory = inventory(jx.now(), jxAvg8);
        long adjust = sug.stream().filter(s -> s.action() == Action.UP || s.action() == Action.DOWN).count();
        String copperState = copperState(jx);
        String priceState = adjust == 0 ? "收货价不用动" : "有 " + adjust + " 个品目建议调价";
        String title = "本周" + copperState + "，" + priceState;
        String verdict = verdict(jx, jxChanges, cuUsd, fx, alYen, adjust);
        String subject = subject(weekStart, asOf, jx, alYen, fx, priceState);
        return new Weekly(asOf, weekStart, jx, jxChanges, in.jx().min(from8, asOf), in.jx().max(from8, asOf), jxAvg8,
                cuYen, cuUsd, alYen, alUsd, fx, in.fx().min(from8, asOf), in.fx().max(from8, asOf),
                premium, total.signum() == 0 ? null : total, mix, sug, analysis, inventory, title, verdict, subject);
    }

    static String copperState(Move jx) {
        BigDecimal p = jx.weekPct();
        if (p == null) return "铜价数据不足";
        if (p.abs().compareTo(BigDecimal.ONE) < 0) return "铜横盘";
        return (p.signum() > 0 ? "铜上涨 " : "铜下跌 ") + p.abs().setScale(1, RoundingMode.HALF_UP) + "%";
    }

    static String verdict(Move jx, List<Point> jxChanges, Move cuUsd, Move fx, Move alYen, long adjust) {
        StringBuilder sb = new StringBuilder();
        if (jx.now() != null) {
            if (jxChanges.isEmpty()) {
                sb.append("铜建値本周没有变动，仍是 ").append(yen(jx.now())).append("。");
            } else {
                sb.append("铜建値本周调整 ").append(jxChanges.size()).append(" 次，现在 ").append(yen(jx.now()));
                if (jx.weekDiff() != null) sb.append("（比上周 ").append(signedYen(jx.weekDiff())).append("）");
                sb.append("。");
            }
        }
        String driver = copperDriver(cuUsd, fx);
        if (driver != null) sb.append(driver);
        BigDecimal al8 = alYen.weeks8Pct(), alW = alYen.weekPct();
        if (alW != null) {
            sb.append("铝价本周 ").append(arrowPct(alW));
            if (al8 != null) sb.append("，近 8 周 ").append(arrowPct(al8));
            sb.append("。");
        }
        sb.append(adjust == 0 ? "这周不需要调整任何收货价。" : "有 " + adjust + " 个品目建议调整收货价，见下表。");
        return sb.toString();
    }

    /**
     * 美元兑日元の変化率を日元の強弱で言う。0.0% に丸まるなら「汇率持平」——
     * 「日元走弱 0.0%」と書くと持平と食い違う（2026-10-31 見本で実測）。
     */
    static String yenWord(BigDecimal fxPct) {
        BigDecimal r = fxPct.setScale(1, RoundingMode.HALF_UP);
        if (r.signum() == 0) return "汇率持平";
        return (r.signum() > 0 ? "日元走弱 " : "日元走强 ") + r.abs() + "%";
    }

    /** 銅の日元価の動きは美元価と汇率のどちらから来たか。 */
    static String copperDriver(Move cuUsd, Move fx) {
        BigDecimal u = cuUsd.weekPct(), f = fx.weekPct();
        if (u == null || f == null) return null;
        String base = "LME 铜美元价本周 " + arrowPct(u) + "，" + yenWord(f);
        if (u.abs().compareTo(f.abs()) < 0) return base + "，铜的日元价变化主要来自汇率。";
        return base + "，铜的日元价变化主要来自美元价。";
    }

    static List<String> analysis(Move jx, List<Point> jxChanges, BigDecimal jxMin8, BigDecimal jxMax8,
                                 Move cuUsd, Move cuYen, Move alYen, Move fx, List<Suggestion> sug) {
        List<String> out = new ArrayList<>();
        String driver = copperDriver(cuUsd, fx);
        if (driver != null && cuYen.weekPct() != null) {
            out.add("铜：" + driver.replace("。", "") + "，合计日元价 " + arrowPct(cuYen.weekPct()) + "。");
        }
        if (jx.now() != null) {
            StringBuilder sb = new StringBuilder("建値：");
            if (jxChanges.isEmpty()) {
                sb.append("本周没有调整。");
            } else {
                BigDecimal prev = jx.weekAgo();
                for (Point p : jxChanges) {
                    sb.append(md(p.date())).append(" ");
                    if (prev != null) sb.append(p.value().compareTo(prev) > 0 ? "上调 " : "下调 ")
                            .append(yen(p.value().subtract(prev).abs())).append(" 到 ");
                    sb.append(yen(p.value())).append("；");
                    prev = p.value();
                }
                sb.setLength(sb.length() - 1);
                sb.append("。");
            }
            if (jxMin8 != null && jxMax8 != null) {
                sb.append("近 8 周建値在 ").append(yen(jxMin8)).append("～").append(yen(jxMax8)).append(" 之间。");
            }
            out.add(sb.toString());
        }
        if (alYen.now() != null && alYen.weekPct() != null) {
            StringBuilder sb = new StringBuilder("铝：本周 ").append(arrowPct(alYen.weekPct()))
                    .append("，现在 ").append(yen(alYen.now())).append("/kg");
            if (alYen.weeks8Pct() != null) {
                sb.append("；近 8 周 ").append(arrowPct(alYen.weeks8Pct()))
                        .append("（").append(yen(alYen.weeksAgo8())).append(" → ").append(yen(alYen.now())).append("）");
            }
            out.add(sb.append("。").toString());
        }
        // 汇率の感応度: 美元 1 円 ＝ 銅の美元価(USD/kg) 円/kg。量の一番多い铜系品目で毎周いくらか
        if (cuUsd.now() != null) {
            Suggestion top = sug.stream().filter(s -> s.ref() == Ref.JX && s.weeklyKg() != null)
                    .findFirst().orElse(null);
            StringBuilder sb = new StringBuilder("汇率风险：美元每涨跌 1 日元，铜的日元价约变动 ")
                    .append(yen(cuUsd.now().setScale(0, RoundingMode.HALF_UP))).append("/kg");
            if (top != null && top.weeklyKg().signum() > 0) {
                BigDecimal w = cuUsd.now().multiply(top.weeklyKg()).setScale(-2, RoundingMode.HALF_UP);
                sb.append("，对 ").append(top.productName()).append(" 来说相当于每周 ").append(yen(w)).append(" 的进货成本差");
            }
            out.add(sb.append("。").toString());
        }
        return out;
    }

    /** 库存与出货（大王卡③）。実時の在庫は持たないので行情だけで言う。 */
    static String inventory(BigDecimal jxNow, BigDecimal jxAvg8) {
        if (jxNow == null || jxAvg8 == null) return "铜建値数据不足，本周不给出货建议。";
        BigDecimal p = pct(jxNow, jxAvg8);
        String head = "铜建値 " + yen(jxNow) + "，近 8 周平均 " + yen(jxAvg8) + "（" + arrowPct(p) + "）。";
        if (p.compareTo(new BigDecimal("2")) >= 0) return head + "价格偏高，手里铜类库存多的话，本周是较好的出货时机。";
        if (p.compareTo(new BigDecimal("-2")) <= 0) return head + "价格偏低，不急着出货，可以等回升。";
        return head + "处在中间，手里库存多的话本周出货不算好也不算差。";
    }

    static String subject(LocalDate from, LocalDate to, Move jx, Move alYen, Move fx, String priceState) {
        StringBuilder sb = new StringBuilder("金属周报 ").append(md(from)).append("–").append(md(to)).append("｜");
        if (jx.now() != null) {
            sb.append("铜建値 ").append(yen(jx.now()));
            if (jx.weekDiff() != null) {
                sb.append(jx.weekDiff().signum() == 0 ? "（本周持平）" : "（本周 " + signedYen(jx.weekDiff()) + "）");
            }
            sb.append("・");
        }
        if (alYen.weekPct() != null) sb.append("铝 ").append(arrowPct(alYen.weekPct())).append("・");
        if (fx.now() != null) sb.append("美元 ¥").append(fx.now().setScale(1, RoundingMode.HALF_UP));
        return sb.append("｜").append(priceState).toString();
    }

    // ───────────── 快报 ─────────────

    public enum FlashKind { JX, LME_COPPER, LME_ALU, FX }

    /**
     * @param eventKey 送信台帳の鍵（同じ値動きで二度送らない）。JX は変動 1 回ごと、LME・汇率は「週 × 方向」ごと
     */
    public record Flash(FlashKind kind, LocalDate date, LocalDate fromDate, BigDecimal from, BigDecimal to,
                        BigDecimal pct, String eventKey) {
        public boolean down() { return to.compareTo(from) < 0; }
        public BigDecimal diff() { return to.subtract(from); }
    }

    /** 今日の時点で鳴らすべき快报（大王卡①の 3 条件）。 */
    public static List<Flash> detectFlashes(LocalDate today, Series jx, Series cuYen, Series alYen, Series fx) {
        List<Flash> out = new ArrayList<>();
        Point last = jx.latest();
        if (last != null && fresh(last.date(), today)) {
            BigDecimal prev = jx.at(last.date().minusDays(1));
            if (prev != null && last.value().subtract(prev).abs().compareTo(FLASH_JX_YEN) >= 0) {
                Point prevPoint = jx.pointAt(last.date().minusDays(1));
                out.add(new Flash(FlashKind.JX, last.date(), prevPoint.date(), prev, last.value(), pct(last.value(), prev),
                        "METAL_FLASH:JX:" + last.date() + ":" + plain(prev) + "->" + plain(last.value())));
            }
        }
        weeklyMove(FlashKind.LME_COPPER, cuYen, today, true, FLASH_LME_PCT).ifPresent(out::add);
        weeklyMove(FlashKind.LME_ALU, alYen, today, true, FLASH_LME_PCT).ifPresent(out::add);
        weeklyMove(FlashKind.FX, fx, today, false, FLASH_FX_YEN).ifPresent(out::add);
        return out;
    }

    private static java.util.Optional<Flash> weeklyMove(FlashKind kind, Series s, LocalDate today,
                                                        boolean percent, BigDecimal threshold) {
        Point last = s.latest();
        if (last == null || !fresh(last.date(), today)) return java.util.Optional.empty();
        Point base = s.pointAt(last.date().minusDays(7));
        if (base == null) return java.util.Optional.empty();
        BigDecimal p = pct(last.value(), base.value());
        BigDecimal size = percent ? p.abs() : last.value().subtract(base.value()).abs();
        if (size.compareTo(threshold) < 0) return java.util.Optional.empty();
        String dir = last.value().compareTo(base.value()) < 0 ? "DOWN" : "UP";
        String week = last.date().get(IsoFields.WEEK_BASED_YEAR) + "-W" + last.date().get(IsoFields.WEEK_OF_WEEK_BASED_YEAR);
        return java.util.Optional.of(new Flash(kind, last.date(), base.date(), base.value(), last.value(), p,
                "METAL_FLASH:" + kind + ":" + week + ":" + dir));
    }

    private static boolean fresh(LocalDate d, LocalDate today) {
        return !d.isBefore(today.minusDays(FLASH_FRESH_DAYS)) && !d.isAfter(today);
    }

    /** 建議の向き。行情が跌でも、今の買値が比例より低ければ建議は上調になる —— 結論は行情でなく建議から決める。 */
    public enum Direction { DOWN, UP, MIXED, NONE }

    /** 快报 1 通の中身。 */
    public record FlashReport(Flash flash, String subject, String headline, String fromLabel, List<String> pills,
                              List<String> reasons, List<Suggestion> suggestions, BigDecimal impact,
                              String impactLabel, boolean estimated, String estimateNote, Direction direction) {}

    public static FlashReport flashReport(Flash f, Inputs in) {
        LocalDate d = f.date();
        BigDecimal jxNow = in.jx().at(d), alNow = in.alYen().at(d);
        boolean estimated = false;
        String estimateNote = null;
        if (f.kind() == FlashKind.LME_COPPER || f.kind() == FlashKind.FX) {
            // 建値はまだ動いていないことが多い。近 8 周の「建値 ÷ LME 日元価」で建値を推定して建議を出す
            BigDecimal prem = premiumRatio(in.jx(), in.cuYen(), d);
            BigDecimal cu = in.cuYen().at(d);
            if (prem != null && cu != null) {
                BigDecimal implied = roundTo10(cu.multiply(prem));
                if (jxNow == null || implied.compareTo(jxNow) != 0) {
                    estimated = true;
                    estimateNote = "JX 建値还没跟着动（现在 " + (jxNow == null ? "—" : yen(jxNow)) + "）。按近 8 周建値比 LME 高 "
                            + prem.subtract(BigDecimal.ONE).multiply(BigDecimal.valueOf(100)).setScale(1, RoundingMode.HALF_UP)
                            + "% 推算，建値可能变成约 " + yen(implied) + "，下表按这个预估价算。";
                    jxNow = implied;
                }
            }
        }
        java.util.Set<Ref> refs = f.kind() == FlashKind.LME_ALU ? java.util.EnumSet.of(Ref.ALU)
                : f.kind() == FlashKind.FX ? java.util.EnumSet.of(Ref.JX, Ref.ALU) : java.util.EnumSet.of(Ref.JX);
        List<Suggestion> moved = new ArrayList<>();
        for (Suggestion s : suggestions(in, jxNow, alNow, pickRows(in.days(), in.asOf(), refs, false))) {
            if (s.action() == Action.UP || s.action() == Action.DOWN) moved.add(s);
        }
        long ups = moved.stream().filter(s -> s.action() == Action.UP).count();
        long downs = moved.size() - ups;
        Direction dir = moved.isEmpty() ? Direction.NONE : ups == 0 ? Direction.DOWN : downs == 0 ? Direction.UP : Direction.MIXED;
        moved.sort(Comparator.comparing((Suggestion s) -> s.weeklyImpact() == null ? BigDecimal.ZERO : s.weeklyImpact().abs()).reversed());
        BigDecimal impact = moved.stream().map(Suggestion::weeklyImpact).filter(java.util.Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);  // 正＝今のままだと多く払っている（Suggestion#weeklyImpact）

        String what = switch (f.kind()) {
            case JX -> "铜建値";
            case LME_COPPER -> "LME 铜";
            case LME_ALU -> "铝价";
            case FX -> "美元兑日元";
        };
        String verb = f.down() ? "急跌" : "急涨";
        String size = f.kind() == FlashKind.JX ? yen(f.diff().abs()) + "（" + signedPct(f.pct()) + "）"
                : f.kind() == FlashKind.FX ? f.diff().abs().setScale(2, RoundingMode.HALF_UP) + " 日元"
                : f.pct().abs().setScale(1, RoundingMode.HALF_UP) + "%";
        String span = f.kind() == FlashKind.JX ? "一次" : "一周";
        String advice;
        if (f.kind() == FlashKind.FX) {
            advice = f.down() ? "日元走强，铜铝的日元价会跟着跌" : "日元走弱，铜铝的日元价会跟着涨";
        } else {
            String cat = f.kind() == FlashKind.LME_ALU ? "铝类" : "铜类";
            advice = switch (dir) {
                case NONE -> "收货价暂时不用动";
                case DOWN -> "建议今天下调" + cat + "收货价";
                case UP -> "可以考虑上调" + cat + "收货价";
                case MIXED -> cat + "收货价有的该降、有的该升，看明细";
            };
        }
        String subject = "【快报】" + what + span + verb + " " + size + "｜" + advice;
        String headline = what + span + (f.down() ? "下跌 " : "上涨 ") + size;
        String unit = f.kind() == FlashKind.FX ? "" : "/kg";
        String fromLabel = unit + "　" + (f.kind() == FlashKind.JX ? "之前 " : md(f.fromDate()) + " ")
                + num(f.from(), f.kind()) + "　" + (f.down() ? "▼" : "▲") + f.pct().abs().setScale(1, RoundingMode.HALF_UP) + "%";

        List<String> pills = new ArrayList<>();
        List<String> reasons = new ArrayList<>();
        LocalDate from = f.kind() == FlashKind.JX ? f.fromDate() : d.minusDays(7);
        BigDecimal usdP = pct(cuUsdAt(in, d), cuUsdAt(in, from));
        BigDecimal fxP = pct(in.fx().at(d), in.fx().at(from));
        if (usdP != null) pills.add("LME 铜美元价 " + arrowPct(usdP));
        if (fxP != null) pills.add(yenWord(fxP));
        if (usdP != null && fxP != null) {
            int fxSign = fxP.setScale(1, RoundingMode.HALF_UP).signum();
            reasons.add(md(from) + " 以来 LME 铜美元价 " + arrowPct(usdP) + "，美元兑日元 " + arrowPct(fxP)
                    + (fxSign > 0 ? "（日元走弱）" : fxSign < 0 ? "（日元走强）" : "") + "，两者合起来决定铜的日元价。");
        }
        if (f.kind() == FlashKind.JX) {
            long bigMoves = bigJxMoves(in.jx(), d.minusDays(60), d);
            reasons.add("近 2 个月建値单次变动 ¥" + FLASH_JX_YEN.toPlainString() + " 以上共 " + bigMoves + " 次（含这次）。");
        }
        String impactLabel = switch (dir) {
            case UP -> "按比例上调后，每周多付给客人";
            case MIXED -> impact.signum() >= 0 ? "按现价继续收，每周净多付" : "按建议调整后，每周净多付给客人";
            default -> "按现价继续收，每周多付";
        };
        return new FlashReport(f, subject, headline, fromLabel, pills, reasons, moved,
                moved.isEmpty() ? null : impact.abs(), impactLabel, estimated, estimateNote, dir);
    }

    private static BigDecimal cuUsdAt(Inputs in, LocalDate d) { return in.cuUsd().at(d); }

    static long bigJxMoves(Series jx, LocalDate from, LocalDate to) {
        long n = 0;
        BigDecimal prev = jx.at(from);
        for (Point p : jx.points()) {
            if (!p.date().isAfter(from) || p.date().isAfter(to)) continue;
            if (prev != null && p.value().subtract(prev).abs().compareTo(FLASH_JX_YEN) >= 0) n++;
            prev = p.value();
        }
        return n;
    }

    /** 近 8 周の 建値 ÷ LME 日元価 の平均（LME の各日について）。 */
    static BigDecimal premiumRatio(Series jx, Series cuYen, LocalDate asOf) {
        LocalDate from = asOf.minusDays(RATIO_DAYS - 1);
        BigDecimal sum = BigDecimal.ZERO;
        int n = 0;
        for (Point p : cuYen.points()) {
            if (p.date().isBefore(from) || p.date().isAfter(asOf)) continue;
            BigDecimal j = jx.at(p.date());
            if (j == null) continue;
            sum = sum.add(j.divide(p.value(), 6, RoundingMode.HALF_UP));
            n++;
        }
        return n == 0 ? null : sum.divide(BigDecimal.valueOf(n), 4, RoundingMode.HALF_UP);
    }

    // ───────────── 書式 ─────────────

    static BigDecimal nz(BigDecimal v) { return v == null ? BigDecimal.ZERO : v; }

    /** (a ÷ b − 1) × 100。どちらか無ければ null。 */
    public static BigDecimal pct(BigDecimal a, BigDecimal b) {
        if (a == null || b == null || b.signum() == 0) return null;
        return a.subtract(b).multiply(BigDecimal.valueOf(100)).divide(b, 2, RoundingMode.HALF_UP);
    }

    static BigDecimal average(List<Point> pts) {
        if (pts.isEmpty()) return null;
        BigDecimal sum = pts.stream().map(Point::value).reduce(BigDecimal.ZERO, BigDecimal::add);
        return sum.divide(BigDecimal.valueOf(pts.size()), 0, RoundingMode.HALF_UP);
    }

    public static String yen(BigDecimal v) {
        if (v == null) return "—";
        return "¥" + String.format("%,d", v.setScale(0, RoundingMode.HALF_UP).longValueExact());
    }

    static String signedYen(BigDecimal v) {
        return (v.signum() > 0 ? "+" : v.signum() < 0 ? "-" : "±") + yen(v.abs());
    }

    /** ▲0.6% / ▼8.2% / 0.0%（中国の習慣：涨は赤・跌は緑は描画側）。 */
    public static String arrowPct(BigDecimal p) {
        if (p == null) return "—";
        BigDecimal r = p.setScale(1, RoundingMode.HALF_UP);
        if (r.signum() == 0) return "持平";
        return (r.signum() > 0 ? "▲" : "▼") + r.abs() + "%";
    }

    static String signedPct(BigDecimal p) {
        BigDecimal r = p.setScale(1, RoundingMode.HALF_UP);
        return (r.signum() > 0 ? "+" : "") + r + "%";
    }

    public static String md(LocalDate d) { return d.getMonthValue() + "/" + d.getDayOfMonth(); }

    static String plain(BigDecimal v) { return v.stripTrailingZeros().toPlainString(); }

    static String num(BigDecimal v, FlashKind kind) {
        return kind == FlashKind.FX ? v.setScale(2, RoundingMode.HALF_UP).toPlainString() : yen(v);
    }
}
