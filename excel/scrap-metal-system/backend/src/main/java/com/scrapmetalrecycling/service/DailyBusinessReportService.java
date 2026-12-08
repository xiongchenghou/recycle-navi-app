package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.DailyReportMapper;
import com.scrapmetalrecycling.util.DailyReportEmail;
import com.scrapmetalrecycling.util.DailyReportSlackCard;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

/**
 * 営業日報を #経営日報（とメール）へ送る（大王 2026-10-18 草稿 v2・問答卡「日结关账后立刻发；没关账的话 19:00 照发并标未締め」）。
 *
 * <ul>
 *   <li>日結を締めた直後に「締め済」の版を 1 通（{@link #onDayClosed}）。締め直しでは送り直さない。</li>
 *   <li>19:00 にその日がまだ締まっていなければ「未締め」の版を 1 通（{@link #sendUnclosedIfNeeded}）。
 *       その後で締めれば「締め済」の版がもう 1 通出る（最終の数字は締め済の方）。</li>
 * </ul>
 *
 * <p>送信の失敗も集計の失敗も日結を止めない（全 @Scheduled 共通の形・「宁可错也不能挡营业」）。
 * 一つの集計が落ちてもその欄だけ空にして残りは送る。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class DailyBusinessReportService {

    private final DailyReportMapper mapper;
    private final NotificationService notificationService;
    private final CashSpentService cashSpentService;
    private final LegalLedgerPdfService legalLedger;

    /** 日結を締めた直後に呼ぶ。例外は投げない。 */
    public void onDayClosed(LocalDate date) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("営業日報（締め済）")) return;
        try {
            LocalDateTime at = now();
            notificationService.notifyDailyReport(build(date, true, at), extras(date, at));
        } catch (Exception e) {
            log.error("営業日報（締め済）を送れませんでした date={} {}", date, e.toString());
        }
    }

    /** 毎日 19:00（JST）: 今日がまだ締まっていなければ未締めの版を送る。 */
    @Scheduled(cron = "${app.daily-report.unclosed-cron:0 0 19 * * *}", zone = "Asia/Tokyo")
    public void sendUnclosedIfNeeded() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("営業日報（未締め）")) return;
        LocalDate today = JstBusinessDate.today();
        try {
            if (isClosed(closingRow(today))) return;
            LocalDateTime at = now();
            notificationService.notifyDailyReport(build(today, false, at), extras(today, at));
        } catch (Exception e) {
            // 通知がスケジュールジョブを落とすことは絶対にしない（全 @Scheduled 共通の形）
            log.error("営業日報（未締め）を送れませんでした date={} {}", today, e.toString());
        }
    }

    /**
     * 補償（10 分ごと）: 今日・昨日が締まっているのに「締め済」の営業日報の送信記録が 1 本も無ければ送る。
     * 日結の直後の送信は非同期で持続化されていないので、その間に再起動されると永久に送られない（19:00 は締め済なら何もしない）。
     * 送信は {@link NotificationService#notifyDailyReport} の台帳で 1 回だけ（重ねて呼んでも二重に送らない）。
     * 締めてから 5 分は日結の直後の送信に任せる。
     */
    @Scheduled(cron = "${app.daily-report.reconcile-cron:0 */10 * * * *}", zone = "Asia/Tokyo")
    public void reconcileClosedReports() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("営業日報の補償")) return;
        try {
            if (!notificationService.hasDailyReportChannel()) return;
        } catch (Exception e) {
            log.warn("営業日報の補償: 通知設定が読めません {}", e.toString());
            return;
        }
        LocalDate today = JstBusinessDate.today();
        for (LocalDate d : List.of(today.minusDays(1), today)) {
            try {
                Map<String, Object> c = closingRow(d);
                if (!isClosed(c)) continue;
                Object at = c.get("closed_at");
                LocalDateTime closedAt = at instanceof java.sql.Timestamp ts ? ts.toLocalDateTime()
                        : at instanceof LocalDateTime l ? l : null;
                if (closedAt != null && closedAt.isAfter(now().minusMinutes(5))) continue;
                if (mapper.deliveryCount(NotificationService.dailyReportEventKey(d, true)) > 0) continue;
                log.warn("営業日報（締め済）の送信記録が無いので補って送ります date={}", d);
                onDayClosed(d);
            } catch (Exception e) {
                log.error("営業日報の補償に失敗 date={} {}", d, e.toString());
            }
        }
    }

    private static LocalDateTime now() {
        return LocalDateTime.now(JstBusinessDate.ZONE);
    }

    DailyReportSlackCard.Report build(LocalDate date, boolean closed, LocalDateTime asOfNow) {
        LocalDateTime from = date.atStartOfDay();
        LocalDateTime to = from.plusDays(1);
        // 過去の日を後から締めたときは、その日の終わりまでを数える
        LocalDateTime asOf = asOfNow.isBefore(to) ? asOfNow : to.minusNanos(1);

        DailyReportSlackCard.Side purchase = null, sale = null;
        BigDecimal purchaseWeight = null;
        Map<String, Map<String, Object>> sides = sides(from, to, asOf);
        if (sides != null) {
            purchase = side(sides.get("PURCHASE"));
            sale = side(sides.get("SALE"));
            purchaseWeight = dec(sides.get("PURCHASE"), "weight");
        }
        BigDecimal purchaseLastWeek = null, saleLastWeek = null;
        Map<String, Map<String, Object>> lw = sides(from.minusDays(7), to.minusDays(7), asOf.minusDays(7));
        if (lw != null) {
            purchaseLastWeek = dec(lw.get("PURCHASE"), "amount");
            saleLastWeek = dec(lw.get("SALE"), "amount");
        }
        // 今月累計と先月同期（先月の同じ日・同じ時刻まで。先月に無い日付＝31 日などは先月末まで）
        BigDecimal month = null, lastMonth = null;
        Map<String, Map<String, Object>> m = sides(date.withDayOfMonth(1).atStartOfDay(), to, asOf);
        if (m != null) month = dec(m.get("PURCHASE"), "amount");
        LocalDate prevSameDay = date.minusMonths(1);
        Map<String, Map<String, Object>> pm = sides(prevSameDay.withDayOfMonth(1).atStartOfDay(),
                prevSameDay.plusDays(1).atStartOfDay(), asOf.minusMonths(1));
        if (pm != null) lastMonth = dec(pm.get("PURCHASE"), "amount");

        List<DailyReportSlackCard.Category> cats = null;
        BigDecimal nonFerrous = null;
        try {
            cats = new ArrayList<>();
            nonFerrous = BigDecimal.ZERO;
            for (Map<String, Object> row : mapper.purchaseCategories(from, to, asOf)) {
                String name = String.valueOf(row.get("category"));
                BigDecimal w = dec(row, "weight");
                cats.add(new DailyReportSlackCard.Category(name, dec(row, "amount"), w));
                if (!isFerrous(name) && w != null) nonFerrous = nonFerrous.add(w);
            }
        } catch (Exception e) {
            log.warn("営業日報: 品目別が取れません {}", e.toString());
            cats = null;
            nonFerrous = null;
        }

        Integer visitors = null, newVisitors = null, individual = null, corporate = null, other = null, unregistered = null;
        List<DailyReportSlackCard.TopCustomer> top = null;
        try {
            List<Map<String, Object>> rows = mapper.customers(from, to, asOf);
            int v = 0, n = 0, ind = 0, corp = 0, oth = 0, unreg = 0;
            List<DailyReportSlackCard.TopCustomer> buyers = new ArrayList<>();
            for (Map<String, Object> row : rows) {
                v++;
                if (Boolean.TRUE.equals(row.get("is_new"))) n++;
                if (row.get("customer_id") == null) {
                    unreg++;
                } else {
                    String kind = row.get("kind") == null ? null : String.valueOf(row.get("kind"));
                    if ("CORPORATE".equals(kind)) corp++;
                    else if ("SOLE_PROPRIETOR".equals(kind)) oth++;
                    else ind++;   // 区分が記録されていない個人客は個人へ
                    BigDecimal buy = dec(row, "buy_amount");
                    if (buy != null && buy.signum() > 0) {
                        buyers.add(new DailyReportSlackCard.TopCustomer(String.valueOf(row.get("name")).strip(), buy));
                    }
                }
            }
            buyers.sort(Comparator.comparing(DailyReportSlackCard.TopCustomer::amount).reversed());
            visitors = v;
            newVisitors = n;
            individual = ind;
            corporate = corp;
            other = oth;
            unregistered = unreg;
            top = buyers.subList(0, Math.min(2, buyers.size()));
        } catch (Exception e) {
            log.warn("営業日報: 客の集計が取れません {}", e.toString());
        }

        DailyReportSlackCard.Side cash = null, otherPaid = null;
        try {
            // 現金は日結と同じ口径＝実付額（出納帳の金額 − 束ごとの印紙控除・CashSpentService が唯一の出どころ）
            List<CashSpentService.Row> spent = cashSpentService.rows(date, date);
            BigDecimal net = BigDecimal.ZERO;
            for (CashSpentService.Row r : spent) net = net.add(nz(r.amount()));
            cash = new DailyReportSlackCard.Side(spent.size(), net);
        } catch (Exception e) {
            log.warn("営業日報: 現金の実付額が取れません {}", e.toString());
        }
        try {
            int oc = 0;
            BigDecimal oa = BigDecimal.ZERO;
            for (Map<String, Object> row : mapper.purchasePayments(from, to, asOf)) {
                if ("CASH".equals(row.get("method"))) continue;
                oc += intOf(row.get("cnt"));
                oa = oa.add(nz(dec(row, "amount")));
            }
            otherPaid = new DailyReportSlackCard.Side(oc, oa);
        } catch (Exception e) {
            log.warn("営業日報: 支払方法別が取れません {}", e.toString());
        }

        DailyReportSlackCard.Closing closing = null;
        try {
            Map<String, Object> c = closingRow(date);
            closing = isClosed(c)
                    ? new DailyReportSlackCard.Closing(true, dec(c, "difference"),
                            c.get("closed_by") == null ? null : String.valueOf(c.get("closed_by")))
                    : new DailyReportSlackCard.Closing(false, null, null);
        } catch (Exception e) {
            log.warn("営業日報: 日結が読めません {}", e.toString());
        }

        DailyReportSlackCard.Side payLater = null;
        try {
            Map<String, Object> p = mapper.payLaterOpen();
            if (p != null) payLater = new DailyReportSlackCard.Side(intOf(p.get("cnt")), dec(p, "amount"));
        } catch (Exception e) {
            log.warn("営業日報: 後日払いの残りが取れません {}", e.toString());
        }

        int[] hourly = null;
        try {
            hourly = new int[24];
            for (Map<String, Object> row : mapper.hourly(from, to, asOf)) {
                int h = intOf(row.get("h"));
                if (h >= 0 && h < 24) hourly[h] = intOf(row.get("cnt"));
            }
        } catch (Exception e) {
            log.warn("営業日報: 時間帯が取れません {}", e.toString());
            hourly = null;
        }

        Integer forced = null, voided = null, saved = null, sent = null, total = null;
        try {
            Map<String, Object> a = mapper.attention(from, to);
            if (a != null) {
                forced = intOf(a.get("forced"));
                voided = intOf(a.get("voided"));
                saved = intOf(a.get("saved"));
                total = intOf(a.get("printed"));
                sent = intOf(a.get("notified"));
            }
        } catch (Exception e) {
            log.warn("営業日報: 気をつける所が取れません {}", e.toString());
        }

        DailyReportSlackCard.IdCheck idCheck = null;
        try {
            LegalLedgerPdfService.DailyIdCheck c = legalLedger.dailyIdCheck(date);
            if (c != null) idCheck = new DailyReportSlackCard.IdCheck(c.applicable(), c.actionNeeded());
        } catch (Exception e) {
            log.warn("営業日報: 本人確認の件数が取れません {}", e.toString());
        }

        return new DailyReportSlackCard.Report(date, closed, asOf, purchase, sale, purchaseLastWeek, saleLastWeek,
                purchaseWeight, nonFerrous, month, lastMonth, cats,
                visitors, newVisitors, individual, corporate, other, unregistered, top,
                cash, otherPaid, closing, payLater, hourly, forced, voided, saved, sent, total,
                market(date, from, to, asOf), idCheck);
    }

    /**
     * メールだけが使う数字（{@link DailyReportEmail.Extras}）。Slack カードの口径（{@link #build}）とは別に取り、
     * 取れなかった項目は null のまま（メールはその欄を出さない・0 と偽らない）。
     */
    DailyReportEmail.Extras extras(LocalDate date, LocalDateTime asOfNow) {
        LocalDateTime from = date.atStartOfDay();
        LocalDateTime to = from.plusDays(1);
        LocalDateTime asOf = asOfNow.isBefore(to) ? asOfNow : to.minusNanos(1);
        LocalDateTime monthFrom = date.withDayOfMonth(1).atStartOfDay();

        BigDecimal weightLw = null;
        Integer slipsLw = null;
        Map<String, Map<String, Object>> lw = sides(from.minusDays(7), to.minusDays(7), asOf.minusDays(7));
        if (lw != null) {
            weightLw = dec(lw.get("PURCHASE"), "weight");
            slipsLw = intOf(lw.get("PURCHASE").get("cnt")) + intOf(lw.get("SALE").get("cnt"));
        }
        BigDecimal target = null;
        try {
            target = mapper.monthTarget(date.withDayOfMonth(1));
        } catch (Exception e) {
            log.warn("営業日報: 今月の仕入目標が取れません {}", e.toString());
        }
        Integer days = null, daysLastMonth = null;
        try {
            days = mapper.activeDays(monthFrom, to, asOf);
            LocalDateTime prevFrom = monthFrom.minusMonths(1);
            daysLastMonth = mapper.activeDays(prevFrom, monthFrom, monthFrom.minusNanos(1));
        } catch (Exception e) {
            log.warn("営業日報: 営業日数が取れません {}", e.toString());
            days = null;
            daysLastMonth = null;
        }
        Integer newThisMonth = null;
        try {
            int n = 0;
            for (Map<String, Object> row : mapper.customers(monthFrom, to, asOf)) {
                if (Boolean.TRUE.equals(row.get("is_new"))) n++;
            }
            newThisMonth = n;
        } catch (Exception e) {
            log.warn("営業日報: 今月の新規客が取れません {}", e.toString());
        }
        DailyReportSlackCard.Side receipts = null, overdue = null;
        try {
            receipts = side(mapper.saleReceipts(date));
        } catch (Exception e) {
            log.warn("営業日報: 販売の入金が取れません {}", e.toString());
        }
        try {
            overdue = side(mapper.payLaterOverdue(JstBusinessDate.today()));
        } catch (Exception e) {
            log.warn("営業日報: 後日払いの期限超過が取れません {}", e.toString());
        }
        List<DailyReportEmail.VoidedSlip> voided = null;
        try {
            voided = new ArrayList<>();
            for (Map<String, Object> row : mapper.voidedSlips(from, to)) {
                Object no = row.get("slip_no");
                voided.add(new DailyReportEmail.VoidedSlip(no instanceof Number n ? n.intValue() : null,
                        dec(row, "total_amount"), row.get("cancel_reason") == null ? null : String.valueOf(row.get("cancel_reason"))));
            }
        } catch (Exception e) {
            log.warn("営業日報: 作廃の一覧が取れません {}", e.toString());
            voided = null;
        }
        return new DailyReportEmail.Extras(weightLw, slipsLw, target, days, daysLastMonth, newThisMonth,
                receipts, overdue, voided);
    }

    /**
     * 相場と単価（大王 2026-10-18 問答卡 ①）: 分類ごとに平均買値（金額 ÷ 正味重量）、その分類の金属の自社建値、
     * LME の前日比（直近 2 回）。建値・LME の無い金属は null のまま（カードは「—」）。取れなければ null。
     */
    List<DailyReportSlackCard.MarketLine> market(LocalDate date, LocalDateTime from, LocalDateTime to, LocalDateTime asOf) {
        try {
            Map<String, BigDecimal> tatene = new java.util.HashMap<>();
            for (Map<String, Object> row : mapper.selfQuotedAsOf(date)) {
                tatene.put(String.valueOf(row.get("metal_type")), dec(row, "domestic_price"));
            }
            Map<String, BigDecimal[]> lme = new java.util.HashMap<>();
            for (Map<String, Object> row : mapper.lmeLatestTwo(date)) {
                int rn = intOf(row.get("rn"));
                if (rn < 1 || rn > 2) continue;
                lme.computeIfAbsent(String.valueOf(row.get("metal_type")), k -> new BigDecimal[2])[rn - 1] = dec(row, "price");
            }
            List<DailyReportSlackCard.MarketLine> out = new ArrayList<>();
            for (Map<String, Object> row : mapper.categoryUnitPrices(from, to, asOf)) {
                BigDecimal amount = dec(row, "priced_amount"), weight = dec(row, "priced_weight");
                if (amount == null || weight == null || weight.signum() <= 0) continue;
                String metal = row.get("metal") == null ? null : String.valueOf(row.get("metal"));
                BigDecimal change = null;
                BigDecimal[] two = metal == null ? null : lme.get(metal);
                if (two != null && two[0] != null && two[1] != null && two[1].signum() > 0) {
                    change = two[0].subtract(two[1]).multiply(BigDecimal.valueOf(100))
                            .divide(two[1], 4, java.math.RoundingMode.HALF_UP);
                }
                out.add(new DailyReportSlackCard.MarketLine(String.valueOf(row.get("category")),
                        amount.divide(weight, 0, java.math.RoundingMode.HALF_UP), metal,
                        metal == null ? null : tatene.get(metal), change));
            }
            return out;
        } catch (Exception e) {
            log.warn("営業日報: 相場と単価が取れません {}", e.toString());
            return null;
        }
    }

    /** 鉄類（分類名が「鉄」で始まる）以外を非鉄として数える。 */
    static boolean isFerrous(String category) {
        return category != null && category.startsWith("鉄");
    }

    private Map<String, Object> closingRow(LocalDate date) {
        return mapper.closing(date);
    }

    private static boolean isClosed(Map<String, Object> row) {
        return row != null && row.get("closed_at") != null;
    }

    /** 区分 → 行。取れなければ null。区分に伝票が無ければその区分は 0 件。 */
    private Map<String, Map<String, Object>> sides(LocalDateTime from, LocalDateTime to, LocalDateTime asOf) {
        try {
            Map<String, Map<String, Object>> out = new java.util.HashMap<>();
            out.put("PURCHASE", Map.of("cnt", 0L, "amount", BigDecimal.ZERO, "weight", BigDecimal.ZERO));
            out.put("SALE", Map.of("cnt", 0L, "amount", BigDecimal.ZERO, "weight", BigDecimal.ZERO));
            for (Map<String, Object> row : mapper.sideTotals(from, to, asOf)) {
                out.put(String.valueOf(row.get("slip_type")), row);
            }
            return out;
        } catch (Exception e) {
            log.warn("営業日報: 件数・金額が取れません {}..{} {}", from, to, e.toString());
            return null;
        }
    }

    private static DailyReportSlackCard.Side side(Map<String, Object> row) {
        if (row == null) return null;
        return new DailyReportSlackCard.Side(intOf(row.get("cnt")), dec(row, "amount"));
    }

    private static int intOf(Object o) { return o instanceof Number n ? n.intValue() : 0; }

    private static BigDecimal nz(BigDecimal v) { return v == null ? BigDecimal.ZERO : v; }

    private static BigDecimal dec(Map<String, Object> row, String key) {
        if (row == null) return null;
        Object o = row.get(key);
        if (o instanceof BigDecimal b) return b;
        if (o instanceof Number n) return new BigDecimal(n.toString());
        return null;
    }
}
