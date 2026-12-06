package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.DailyReportMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * ホーム上段の 3 つの答え（今日・今月・伝票の残と日結）。首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv（大王 11-06 全推荐・11-10 开工）。
 *
 * <ul>
 *   <li>口径は営業日報と同じ（{@link DailyReportMapper#sideTotals}: テスト・作廃・保存だけを除き、印刷時刻で切る）。
 *       比べる相手は「先週の同じ曜日の同じ時刻」。昨日の終日とは比べない（朝は必ず大きく下がって見えたため）。</li>
 *   <li>8:00 前は昨日の結果を出す（開店前に 0 が並ぶのを避ける）。そのときの比べる相手は先週同曜の終日。</li>
 *   <li>今月は 1 日〜今の時刻まで。先月同日の同じ時刻まで・月目標（裁定 118：無ければ null で画面は先月同日だけ）。</li>
 *   <li>欄ごとに取れなければその欄だけ null。0 と偽らない（画面は「読み込めませんでした」）。</li>
 * </ul>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class HomeSummaryService {

    /** この時刻より前は「昨日の結果」を出す。 */
    static final int OPEN_HOUR = 8;
    /** 取引日がこの日数以上前の「保存のまま」を残りとして数える（今日を 0 日目として 2 日前以前）。 */
    static final int STALE_DAYS = 2;

    private final DailyReportMapper mapper;

    public record Day(LocalDate date, boolean yesterday, boolean fullDay,
                      int purchaseCount, BigDecimal purchaseAmount,
                      /** 単位が kg の明細だけの正味重量（タイヤの本は除く）。取れなければ null */
                      BigDecimal purchaseWeight,
                      int saleCount, BigDecimal saleAmount,
                      /** 先週同曜（同じ時刻まで／終日）の買取金額。取れなければ null */
                      BigDecimal comparePurchaseAmount, LocalDate compareDate) {}

    public record Month(LocalDate monthStart, int dayOfMonth, BigDecimal purchaseAmount,
                        /** 先月 1 日〜先月同日の同じ時刻まで。取れなければ null */
                        BigDecimal lastMonthPurchaseAmount,
                        /** 設定画面の月の仕入目標。未設定なら null */
                        BigDecimal target, int daysInMonth) {}

    public record StaleSaved(int purchase, int sale, LocalDate before) {}

    /** closed=false でも difference は null。activity＝その日に印刷済みの伝票があったか（無ければ未締めでも知らせない）。 */
    public record CashClose(LocalDate date, boolean today, boolean closed, BigDecimal difference, boolean activity) {}

    public record Summary(LocalDateTime asOf, Day day, Month month, StaleSaved staleSaved, CashClose cashClose) {}

    public Summary build() {
        return build(LocalDateTime.now(JstBusinessDate.ZONE));
    }

    Summary build(LocalDateTime now) {
        return new Summary(now, day(now), month(now), staleSaved(now), cashClose(now));
    }

    Day day(LocalDateTime now) {
        boolean early = now.getHour() < OPEN_HOUR;
        LocalDate date = early ? now.toLocalDate().minusDays(1) : now.toLocalDate();
        LocalDateTime from = date.atStartOfDay();
        LocalDateTime to = from.plusDays(1);
        LocalDateTime asOf = early ? to.minusNanos(1) : now;
        Map<String, Map<String, Object>> cur = sides(from, to, asOf);
        if (cur == null) return null;
        Map<String, Map<String, Object>> lw = sides(from.minusDays(7), to.minusDays(7), asOf.minusDays(7));
        Map<String, Object> p = cur.get("PURCHASE"), s = cur.get("SALE");
        return new Day(date, early, early,
                intOf(p.get("cnt")), dec(p, "amount"), kgWeight(from, to, asOf),
                intOf(s.get("cnt")), dec(s, "amount"),
                lw == null ? null : dec(lw.get("PURCHASE"), "amount"), date.minusDays(7));
    }

    Month month(LocalDateTime now) {
        // 8 時前でも今月は「今まで」（月初 1 日の早朝は 0 で正しい）
        LocalDate today = now.toLocalDate();
        LocalDate first = today.withDayOfMonth(1);
        Map<String, Map<String, Object>> m = sides(first.atStartOfDay(), today.plusDays(1).atStartOfDay(), now);
        if (m == null) return null;
        LocalDate prevSameDay = today.minusMonths(1);   // 3/31 → 2/28（先月に無い日は先月末まで）
        Map<String, Map<String, Object>> pm = sides(prevSameDay.withDayOfMonth(1).atStartOfDay(),
                prevSameDay.plusDays(1).atStartOfDay(), now.minusMonths(1));
        BigDecimal target = null;
        try {
            target = mapper.monthTarget(first);
        } catch (Exception e) {
            log.warn("ホーム: 月目標が取れません {}", e.toString());
        }
        return new Month(first, today.getDayOfMonth(), dec(m.get("PURCHASE"), "amount"),
                pm == null ? null : dec(pm.get("PURCHASE"), "amount"), target, today.lengthOfMonth());
    }

    StaleSaved staleSaved(LocalDateTime now) {
        LocalDate before = now.toLocalDate().minusDays(STALE_DAYS - 1L);   // 取引日 < 昨日 0 時 ＝ 2 日前以前
        try {
            int purchase = 0, sale = 0;
            for (Map<String, Object> row : mapper.staleSaved(before.atStartOfDay())) {
                if ("SALE".equals(String.valueOf(row.get("slip_type")))) sale += intOf(row.get("cnt"));
                else purchase += intOf(row.get("cnt"));
            }
            return new StaleSaved(purchase, sale, before);
        } catch (Exception e) {
            log.warn("ホーム: 保存のままの伝票が数えられません {}", e.toString());
            return null;
        }
    }

    /** 今日を締めていれば今日、まだなら昨日（開店前・営業中は昨日の日結を見せる）。 */
    CashClose cashClose(LocalDateTime now) {
        LocalDate today = now.toLocalDate();
        try {
            Map<String, Object> t = mapper.closing(today);
            if (t != null && t.get("closed_at") != null) {
                return new CashClose(today, true, true, dec(t, "difference"), true);
            }
            LocalDate y = today.minusDays(1);
            Map<String, Object> c = mapper.closing(y);
            boolean closed = c != null && c.get("closed_at") != null;
            boolean activity = closed;
            if (!closed) {
                LocalDateTime from = y.atStartOfDay();
                Integer days = mapper.activeDays(from, from.plusDays(1), from.plusDays(1).minusNanos(1));
                activity = days != null && days > 0;
            }
            return new CashClose(y, false, closed, closed ? dec(c, "difference") : null, activity);
        } catch (Exception e) {
            log.warn("ホーム: 日結が取れません {}", e.toString());
            return null;
        }
    }

    /** 買取の kg 明細だけの正味重量（本を混ぜない）。取れなければ null（画面は「—」・0 と偽らない）。 */
    private BigDecimal kgWeight(LocalDateTime from, LocalDateTime to, LocalDateTime asOf) {
        try {
            BigDecimal w = mapper.purchaseKgWeight(from, to, asOf);
            return w == null ? BigDecimal.ZERO : w;
        } catch (Exception e) {
            log.warn("ホーム: 買取の kg が取れません {}..{} {}", from, to, e.toString());
            return null;
        }
    }

    private Map<String, Map<String, Object>> sides(LocalDateTime from, LocalDateTime to, LocalDateTime asOf) {
        try {
            Map<String, Map<String, Object>> out = new HashMap<>();
            Map<String, Object> zero = Map.of("cnt", 0L, "amount", BigDecimal.ZERO, "weight", BigDecimal.ZERO);
            out.put("PURCHASE", zero);
            out.put("SALE", zero);
            List<Map<String, Object>> rows = mapper.sideTotals(from, to, asOf);
            for (Map<String, Object> row : rows) out.put(String.valueOf(row.get("slip_type")), row);
            return out;
        } catch (Exception e) {
            log.warn("ホーム: 件数・金額が取れません {}..{} {}", from, to, e.toString());
            return null;
        }
    }

    private static int intOf(Object o) { return o instanceof Number n ? n.intValue() : 0; }

    private static BigDecimal dec(Map<String, Object> row, String key) {
        if (row == null) return BigDecimal.ZERO;
        Object o = row.get(key);
        if (o instanceof BigDecimal b) return b;
        if (o instanceof Number n) return new BigDecimal(n.toString());
        return BigDecimal.ZERO;
    }
}
