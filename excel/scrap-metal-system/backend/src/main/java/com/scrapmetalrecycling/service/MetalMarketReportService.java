package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.MetalMarketReportMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.MetalMarketReport;
import com.scrapmetalrecycling.util.MetalMarketReport.CategoryTotal;
import com.scrapmetalrecycling.util.MetalMarketReport.Flash;
import com.scrapmetalrecycling.util.MetalMarketReport.FlashReport;
import com.scrapmetalrecycling.util.MetalMarketReport.Inputs;
import com.scrapmetalrecycling.util.MetalMarketReport.Point;
import com.scrapmetalrecycling.util.MetalMarketReport.ProductDay;
import com.scrapmetalrecycling.util.MetalMarketReport.Series;
import com.scrapmetalrecycling.util.MetalMarketReport.Weekly;
import com.scrapmetalrecycling.util.MetalMarketReportEmail;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.sql.Date;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.IsoFields;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * 金属行情の周报・快报をメールで送る（大王 2026-10-31 問答卡 4 問・草稿 7asd8Ak7d6UrRz6xnqD77m「照这版开发」）。
 *
 * <ul>
 *   <li>周报: 毎週月曜 07:30（JST）・前週（月〜日）の分。</li>
 *   <li>快报: metals-api の取得（07:30）と JX 建値の取得（9・12・15 時）の 5〜15 分後に条件を見る。
 *       JX 建値が一度に ¥80 以上／LME 铜・铝が一周で 4% 以上／美元兑日元が一周で 3 円以上。</li>
 *   <li>送信は {@link NotificationService#notifyMetalMarketEmail}（メールだけ・event ごとに 1 回）。</li>
 * </ul>
 *
 * <p>失敗はスケジュールジョブを落とさない（全 @Scheduled 共通の形）。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class MetalMarketReportService {

    static final String JX_SOURCE = "JX金属";
    static final String WEEKLY_EVENT = "METAL_WEEKLY_REPORT";
    static final String FLASH_EVENT = "METAL_FLASH";

    private final MetalMarketReportMapper mapper;
    private final NotificationService notificationService;
    private final com.scrapmetalrecycling.mapper.CompanySettingsMapper companySettingsMapper;

    /**
     * 見出しの短い名前。<b>店の名前をコードに書かない</b>（V237〔仮番〕・演示套件）。
     * 本番の既存行は V237 が {@code report_brand_name} に今までの文字列を入れてあるので見出しは不変。
     */
    String brand() {
        var list = companySettingsMapper == null ? null : companySettingsMapper.selectList(null);
        var s = list == null || list.isEmpty() ? null : list.get(0);
        return com.scrapmetalrecycling.util.CompanyLines.brandName(
                s == null ? null : s.getReportBrandName(), s == null ? null : s.getCompanyName());
    }

    @Value("${app.metal-report.app-url:https://app.recycle-navi.co.jp}")
    private String appUrl;

    /** 毎週月曜 07:30: 前週の周报。 */
    @Scheduled(cron = "${app.metal-report.weekly-cron:0 30 7 * * MON}", zone = "Asia/Tokyo")
    public void sendWeekly() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("金属周報")) return;
        LocalDate asOf = JstBusinessDate.today().minusDays(1);
        try {
            Weekly w = MetalMarketReport.weekly(inputs(asOf));
            String key = "METAL_WEEKLY:" + asOf.get(IsoFields.WEEK_BASED_YEAR) + "-W" + asOf.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR);
            notificationService.notifyMetalMarketEmail(key, WEEKLY_EVENT, w.subject(),
                    MetalMarketReportEmail.weeklyPlain(w), MetalMarketReportEmail.weeklyHtml(w, appUrl, brand()));
        } catch (Exception e) {
            log.error("金属周报を送れませんでした asOf={} {}", asOf, e.toString());
        }
    }

    /** 快报の条件を見る（metals-api の取得後・JX 建値の取得後）。 */
    @Scheduled(cron = "${app.metal-report.flash-lme-cron:0 45 7 * * MON-SAT}", zone = "Asia/Tokyo")
    @Scheduled(cron = "${app.metal-report.flash-jx-cron:0 5 9,12,15 * * MON-FRI}", zone = "Asia/Tokyo")
    public void checkFlash() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("金属快報")) return;
        LocalDate today = JstBusinessDate.today();
        try {
            Inputs in = inputs(today);
            for (Flash f : MetalMarketReport.detectFlashes(today, in.jx(), in.cuYen(), in.alYen(), in.fx())) {
                try {
                    FlashReport r = MetalMarketReport.flashReport(f, in);
                    notificationService.notifyMetalMarketEmail(f.eventKey(), FLASH_EVENT, r.subject(),
                            MetalMarketReportEmail.flashPlain(r), MetalMarketReportEmail.flashHtml(r, now(), appUrl, brand()));
                } catch (Exception e) {
                    log.error("金属快报を送れませんでした {} {}", f.eventKey(), e.toString());
                }
            }
        } catch (Exception e) {
            log.error("金属快报の判定に失敗 {}", e.toString());
        }
    }

    /** 管理者の見本（送らない）: その日までの周报の HTML。 */
    public String previewWeeklyHtml(LocalDate asOf) {
        return MetalMarketReportEmail.weeklyHtml(MetalMarketReport.weekly(inputs(asOf)), appUrl, brand());
    }

    /** 管理者の見本（送らない）: 今日の時点で鳴る快报。無ければ空。 */
    public List<String> previewFlashHtml(LocalDate today) {
        Inputs in = inputs(today);
        List<String> out = new ArrayList<>();
        for (Flash f : MetalMarketReport.detectFlashes(today, in.jx(), in.cuYen(), in.alYen(), in.fx())) {
            out.add(MetalMarketReportEmail.flashHtml(MetalMarketReport.flashReport(f, in), now(), appUrl, brand()));
        }
        return out;
    }

    /**
     * 管理者の試し送り: 前週の周报を今すぐ 1 通（台帳の鍵は送るたびに別＝何度でも送れる）。
     * @return 送れたか
     */
    public boolean sendWeeklyTest(LocalDate asOf) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("金属周報（テスト）")) return false;
        Weekly w = MetalMarketReport.weekly(inputs(asOf));
        return notificationService.notifyMetalMarketEmail("METAL_WEEKLY_TEST:" + now(), WEEKLY_EVENT, "[测试] " + w.subject(),
                MetalMarketReportEmail.weeklyPlain(w), MetalMarketReportEmail.weeklyHtml(w, appUrl, brand()));
    }

    Inputs inputs(LocalDate asOf) {
        // 走势 9 周＋比率 8 周の前の値（階段の起点）まで取る
        LocalDate from = asOf.minusDays(MetalMarketReport.VOLUME_DAYS + 21);
        List<Map<String, Object>> cu = mapper.series("COPPER", MetalsApiService.METALS_API_SOURCE, from, asOf);
        List<Map<String, Object>> al = mapper.series("ALUMINUM", MetalsApiService.METALS_API_SOURCE, from, asOf);
        Series jx = series(mapper.series("COPPER", JX_SOURCE, from, asOf), "domestic_price");
        LocalDateTime toExclusive = asOf.plusDays(1).atStartOfDay();
        List<CategoryTotal> mix = new ArrayList<>();
        for (Map<String, Object> r : mapper.purchaseMix(asOf.minusDays(89).atStartOfDay(), toExclusive)) {
            mix.add(new CategoryTotal(str(r.get("category")), dec(r.get("weight")), dec(r.get("amount"))));
        }
        List<ProductDay> days = new ArrayList<>();
        for (Map<String, Object> r : mapper.productDays(asOf.minusDays(MetalMarketReport.VOLUME_DAYS - 1).atStartOfDay(), toExclusive)) {
            LocalDate d = date(r.get("day"));
            if (d == null) continue;
            days.add(new ProductDay(str(r.get("product_name")), str(r.get("category")), d, dec(r.get("weight")), dec(r.get("amount"))));
        }
        Map<String, BigDecimal> master = new HashMap<>();
        for (Map<String, Object> r : mapper.masterPrices()) {
            String name = str(r.get("name"));
            BigDecimal price = dec(r.get("unit_price"));
            if (name != null && price != null) master.put(name, price);
        }
        return new Inputs(asOf, jx, series(cu, "domestic_price"), series(cu, "lme_price_usd"),
                series(al, "domestic_price"), series(al, "lme_price_usd"), series(cu, "exchange_rate"),
                mix, days, master);
    }

    static Series series(List<Map<String, Object>> rows, String column) {
        Function<Map<String, Object>, Point> f = r -> {
            LocalDate d = date(r.get("price_date"));
            BigDecimal v = dec(r.get(column));
            return d == null || v == null ? null : new Point(d, v);
        };
        List<Point> pts = new ArrayList<>();
        for (Map<String, Object> r : rows) pts.add(f.apply(r));
        return new Series(pts);
    }

    static LocalDate date(Object o) {
        if (o instanceof LocalDate d) return d;
        if (o instanceof Date d) return d.toLocalDate();
        if (o instanceof java.sql.Timestamp t) return t.toLocalDateTime().toLocalDate();
        if (o instanceof LocalDateTime t) return t.toLocalDate();
        return null;
    }

    static BigDecimal dec(Object o) {
        if (o == null) return null;
        if (o instanceof BigDecimal b) return b;
        if (o instanceof Number n) return new BigDecimal(n.toString());
        return null;
    }

    static String str(Object o) { return o == null ? null : o.toString(); }

    private static LocalDateTime now() { return LocalDateTime.now(JstBusinessDate.ZONE); }
}
