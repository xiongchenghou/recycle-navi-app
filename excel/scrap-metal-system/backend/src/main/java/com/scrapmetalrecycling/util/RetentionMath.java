package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

/**
 * 価格に敏感な客の引き留め（裁定 306〔仮番〕）の<b>純粋な計算</b>。DB も時計も見ない。
 *
 * <p>大王 2026-11-21 問答卡の口径:</p>
 * <ul>
 *   <li>候補 = 近 3 か月に重点品目（銅・真鍮・砲金）を 3 回以上売った客で、
 *       <b>当社が相手より安かった期間に</b>本人の普段の間隔（中央値）の 2 倍を超えて来ていない人（卡答 4）</li>
 *   <li>相手の価格 = 官网価（毎朝の取得）＋店員が客から聞いた店頭価格。<b>新しい方を優先</b>（卡答 6）</li>
 * </ul>
 * <p>間隔の中央値は 2026-11-21 の取証（本番只読）と同じ作り —— 全来場日の間隔を
 * {@code percentile_cont(0.5)} と同じ方法で取る（偶数個なら中 2 つの平均）。</p>
 */
public final class RetentionMath {

    /**
     * 当社が安いか（差＝相手 − 当社 を円に丸めて 1 以上）。単価は小数 2 桁まで持てるので、0.4 円の差は「同額」に数える。
     * 画面（前端 {@code customerFollow.ts} の {@code isCheaper}・JS {@code Math.round}）と同じ口径。0.5 は両端とも 1 へ丸まる。
     */
    public static boolean isCheaper(BigDecimal gap) {
        return gap != null && gap.setScale(0, RoundingMode.HALF_UP).signum() > 0;
    }

    private RetentionMath() {}

    /** 1 日 1 行の来場。keyItem はその日に重点品目を売ったか、keyAmount はその金額 */
    public record Visit(LocalDate day, boolean keyItem, BigDecimal keyAmount) {}

    /**
     * 客の来場の型。
     *
     * @param visits        来場日の数（重点品目以外の日も含む）
     * @param keyVisits     重点品目を売った日の数
     * @param medianGapDays 全来場日の間隔の中央値。来場が 1 日しか無ければ null（推測で埋めない）
     * @param lastVisit     最後に来た日（重点品目でなくても来たなら来た）
     * @param keyAmount     重点品目の金額の合計（並べ替えの重み）
     */
    public record Cadence(int visits, int keyVisits, Double medianGapDays, LocalDate lastVisit, BigDecimal keyAmount) {}

    /** 自社の買取単価の変更（price_history 1 行） */
    public record PriceChange(LocalDateTime at, BigDecimal oldPrice, BigDecimal newPrice) {}

    /** 相手の価格 1 点。source は OFFICIAL（官网価）／REPORTED（店員の補録） */
    public record CompetitorPoint(LocalDate day, BigDecimal price, String source) {}

    public static final String OFFICIAL = "OFFICIAL";
    public static final String REPORTED = "REPORTED";

    public static Cadence cadenceOf(List<Visit> visits) {
        TreeSet<LocalDate> days = new TreeSet<>();
        TreeSet<LocalDate> keyDays = new TreeSet<>();
        BigDecimal keyAmount = BigDecimal.ZERO;
        for (Visit v : visits) {
            days.add(v.day());
            if (v.keyItem()) {
                keyDays.add(v.day());
                if (v.keyAmount() != null) keyAmount = keyAmount.add(v.keyAmount());
            }
        }
        return new Cadence(days.size(), keyDays.size(), medianGap(new ArrayList<>(days)),
                days.isEmpty() ? null : days.last(), keyAmount);
    }

    /** 昇順の日付列の間隔の中央値。間隔が 1 つも無ければ null */
    static Double medianGap(List<LocalDate> sortedDays) {
        if (sortedDays.size() < 2) return null;
        List<Long> gaps = new ArrayList<>();
        for (int i = 1; i < sortedDays.size(); i++) {
            gaps.add(ChronoUnit.DAYS.between(sortedDays.get(i - 1), sortedDays.get(i)));
        }
        gaps.sort(Comparator.naturalOrder());
        int n = gaps.size();
        return n % 2 == 1 ? gaps.get(n / 2).doubleValue() : (gaps.get(n / 2 - 1) + gaps.get(n / 2)) / 2.0;
    }

    /** 来ていない日数 ÷ 本人の間隔。間隔が無い・0 なら null */
    public static Double absenceRatio(Cadence c, LocalDate today) {
        if (c.medianGapDays() == null || c.medianGapDays() <= 0 || c.lastVisit() == null) return null;
        return ChronoUnit.DAYS.between(c.lastVisit(), today) / c.medianGapDays();
    }

    /** 本人の間隔の multiplier 倍を<b>超えて</b>来ていない（ちょうどは数えない） */
    public static boolean isOverdue(Cadence c, LocalDate today, double multiplier) {
        Double ratio = absenceRatio(c, today);
        return ratio != null && ratio > multiplier;
    }

    /** 一覧に入る最初の日（{@link #isOverdue} が初めて真になる日）。間隔が無ければ null */
    public static LocalDate overdueSince(Cadence c, double multiplier) {
        if (c.medianGapDays() == null || c.medianGapDays() <= 0 || c.lastVisit() == null) return null;
        // days / median > multiplier の最小の整数 days
        long days = (long) Math.floor(multiplier * c.medianGapDays()) + 1;
        return c.lastVisit().plusDays(days);
    }

    /**
     * その日の自社の単価 = その日の終わりまでの最後の変更の値。
     * 最初の変更より前の日はその変更の「前の値」、記録が無ければ今の単価。
     *
     * @param changesAsc 時刻の昇順
     */
    public static BigDecimal ourPriceOn(LocalDate day, List<PriceChange> changesAsc, BigDecimal current) {
        LocalDateTime endOfDay = day.plusDays(1).atStartOfDay();
        PriceChange lastBefore = null;
        for (PriceChange ch : changesAsc) {
            if (ch.at().isBefore(endOfDay)) {
                if (ch.newPrice() != null) lastBefore = ch;
            } else {
                if (lastBefore == null && ch.oldPrice() != null) return ch.oldPrice();
                break;
            }
        }
        return lastBefore != null ? lastBefore.newPrice() : current;
    }

    /**
     * その日に効いている相手の価格。
     * <ul>
     *   <li>官网価はその日の行だけ（古い日の値で鳴らさない）</li>
     *   <li>補録は聞いた日から {@code reportValidDays} 日のあいだ（未来の日付は使わない）</li>
     *   <li>日付の新しい方を採る。同じ日なら補録（客が実際に聞いた店頭の値）。同じ日の補録が複数なら高い方</li>
     * </ul>
     */
    public static Optional<CompetitorPoint> competitorOn(LocalDate day, Map<LocalDate, BigDecimal> officialByDay,
                                                         List<CompetitorPoint> reports, int reportValidDays) {
        CompetitorPoint best = null;
        for (CompetitorPoint r : reports) {
            if (r.day().isAfter(day)) continue;
            if (ChronoUnit.DAYS.between(r.day(), day) > reportValidDays) continue;
            if (best == null || r.day().isAfter(best.day())
                    || (r.day().equals(best.day()) && r.price().compareTo(best.price()) > 0)) {
                best = r;
            }
        }
        BigDecimal official = officialByDay.get(day);
        if (official != null && (best == null || best.day().isBefore(day))) {
            return Optional.of(new CompetitorPoint(day, official, OFFICIAL));
        }
        return Optional.ofNullable(best);
    }

    /**
     * 開単の提示（第②便・D 稿 ④-E）だけが使う: 今日の官網価がまだ無い（9:30 の取得前・取れなかった日）なら、
     * いちばん近い過去の官網価で比べる。同じ日以降の補録があればそちらが勝つ（{@link #competitorOn} と同じ順位）。
     * 候補の判定・朝の知らせは {@link #competitorOn}（その日の値だけ）のまま —— 古い値で「安かった日」を作らない。
     */
    public static Optional<CompetitorPoint> competitorCarried(LocalDate day, Map<LocalDate, BigDecimal> officialByDay,
                                                              List<CompetitorPoint> reports, int reportValidDays) {
        Optional<CompetitorPoint> same = competitorOn(day, officialByDay, reports, reportValidDays);
        if (officialByDay.containsKey(day)) return same;
        LocalDate last = null;
        for (LocalDate d : officialByDay.keySet()) {
            if (d.isBefore(day) && (last == null || d.isAfter(last))) last = d;
        }
        if (last == null) return same;
        if (same.isPresent() && !same.get().day().isBefore(last)) return same;
        return Optional.of(new CompetitorPoint(last, officialByDay.get(last), OFFICIAL));
    }

    /**
     * 候補か（卡答 4）。
     *
     * @param lowerDays 当社が相手より安かった日（重点品目のどれか 1 つでも）
     */
    public static boolean isCandidate(Cadence c, LocalDate today, double multiplier, int minKeyVisits,
                                      Set<LocalDate> lowerDays) {
        if (c.keyVisits() < minKeyVisits) return false;
        if (!isOverdue(c, today, multiplier)) return false;
        LocalDate last = c.lastVisit();
        return lowerDays.stream().anyMatch(day -> day.isAfter(last) && !day.isAfter(today));
    }
}
