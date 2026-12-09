package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.RetentionAlertLog;
import com.scrapmetalrecycling.mapper.RetentionAlertLogMapper;
import com.scrapmetalrecycling.service.RetentionService.AbsentCustomer;
import com.scrapmetalrecycling.service.RetentionService.Overview;
import com.scrapmetalrecycling.service.RetentionService.ProductGap;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.RetentionMath;
import com.scrapmetalrecycling.util.RetentionNames;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.math.RoundingMode;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 朝の価格差の知らせ（裁定 306〔仮番〕卡答 5・D 稿 ⑤ 2026-11-21 大王点頭）。
 *
 * <p>重点品目のどれかが新栄より <b>¥20/kg 以上</b>安い日だけ、#経営日報（非公開）へ 1 日 1 通。
 * 新栄の取得（09:30）の後の 09:40 に見て、取得が遅れた・送れなかった日のために 10:40・11:40 にも見る。
 * 送れた日は {@code retention_alert_log} に行が入り、その日はもう送らない。</p>
 * <ul>
 *   <li>新栄の価格が今日 1 行も無い → 11 時までは待つ。11:40 には「今日は新栄の価格が取れませんでした」を送る
 *       （送らないと「今日は差が無い」と見分けがつかない・D 稿）</li>
 *   <li>本文は平文（{@code *} の mrkdwn なし・環境名なし＝裁定 97）・メールは出さない（裁定 95）</li>
 *   <li>客は「姓＋様」と日数だけ。電話・車号・全名は載せない（大王 11-21 卡答）。名簿は画面の link で開く</li>
 * </ul>
 * <p>毎回の実行の初めに「一覧に入った日」を記録する（効果の「拉回」の起点）。知らせを止めても記録は続ける。</p>
 */
@Service
@Slf4j
public class RetentionAlertService {

    static final int MAX_CUSTOMERS = 10;
    private static final DateTimeFormatter MD = DateTimeFormatter.ofPattern("M/d");
    /** 曜日は自前の表（Locale の版で「(金)」「金」が揺れる） */
    private static final String[] WEEKDAY = {"日", "月", "火", "水", "木", "金", "土"};

    private final RetentionService retention;
    private final RetentionAlertLogMapper alertLogMapper;
    private final NotificationService notificationService;

    @Value("${app.retention.alert-enabled:true}")
    boolean enabled = true;
    /** この時より前は、新栄の価格が無くても「取れなかった」とは言わずに次の回を待つ */
    @Value("${app.retention.fetch-give-up-hour:11}")
    int fetchGiveUpHour = 11;
    @Value("${app.retention.page-url:https://app.recycle-navi.co.jp/customer-follow}")
    String pageUrl = "https://app.recycle-navi.co.jp/customer-follow";

    public RetentionAlertService(RetentionService retention, RetentionAlertLogMapper alertLogMapper,
                                 NotificationService notificationService) {
        this.retention = retention;
        this.alertLogMapper = alertLogMapper;
        this.notificationService = notificationService;
    }

    @Scheduled(cron = "${app.retention.alert-cron:0 40 9,10,11 * * *}", zone = "Asia/Tokyo")
    public void scheduledAlert() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("価格差の知らせ")) return;
        try {
            Overview o = retention.overview();
            try {
                retention.recordEpisodes(o);
            } catch (Exception e) {
                log.error("引き留め: 一覧に入った日の記録に失敗 {}", e.toString());
            }
            if (enabled) sendIfNeeded(o, JstBusinessDate.now().toLocalTime());
        } catch (Exception e) {
            log.error("価格差の知らせに失敗 {}", e.toString());
        }
    }

    /** @return 送ったら true（送らなかった理由はログ） */
    boolean sendIfNeeded(Overview o, LocalTime now) {
        LocalDate today = o.today();
        if (alertLogMapper.selectById(today) != null) return false;
        List<ProductGap> over = o.gaps().stream().filter(ProductGap::overThreshold).toList();
        boolean fetchFailed = !o.officialFetchedToday();
        if (fetchFailed && now.getHour() < fetchGiveUpHour) {
            log.info("引き留め: 今日の{}の価格がまだ無い。{} 時の回まで待つ", competitorName(o.competitorCode()), fetchGiveUpHour);
            return false;
        }
        if (!fetchFailed && over.isEmpty()) return false;
        String text = buildMessage(o, over, pageUrl);
        if (!notificationService.sendSlackReportOnly(text)) return false;
        alertLogMapper.insert(RetentionAlertLog.builder()
                .alertDate(today).sentAt(JstBusinessDate.now())
                .summary(fetchFailed ? truncate("FETCH_FAILED " + summaryOf(over)) : summaryOf(over)).build());
        return true;
    }

    static String buildMessage(Overview o, List<ProductGap> over, String pageUrl) {
        NumberFormat yen = NumberFormat.getIntegerInstance(Locale.JAPAN);
        String them = competitorName(o.competitorCode());
        StringBuilder sb = new StringBuilder();
        LocalDate d = o.today();
        sb.append(d.getMonthValue()).append("月").append(d.getDayOfMonth()).append("日（")
                .append(WEEKDAY[d.getDayOfWeek().getValue() % 7]).append("）").append(them).append("より安い品目\n");
        if (!o.officialFetchedToday()) {
            sb.append("今日は").append(them).append("の価格が取れませんでした\n");
        }
        for (ProductGap g : over) {
            sb.append("・").append(g.productName()).append(" −¥").append(yen.format(g.gap()))
                    .append("（").append(them).append(" ").append(yen.format(g.competitorPrice()))
                    .append(" / 当社 ").append(yen.format(g.ourPrice())).append("）");
            if ("REPORTED".equals(g.competitorSource())) sb.append("・客の話 ").append(MD.format(g.competitorDay()));
            sb.append("\n");
        }
        String rest = otherProducts(o, them);
        if (!rest.isEmpty()) sb.append(rest).append("\n");

        if (!over.isEmpty()) {
            List<AbsentCustomer> watched = o.absent().stream().filter(AbsentCustomer::watched).toList();
            sb.append("\n");
            if (watched.isEmpty()) {
                sb.append("離れそうな「価格に敏感」なお客様はいません\n");
            } else {
                sb.append("離れそうな「価格に敏感」なお客様 ").append(watched.size()).append(" 人\n");
                watched.stream().limit(MAX_CUSTOMERS).forEach(a -> sb.append("・")
                        .append(RetentionNames.salutation(a.name())).append("　ふだん ")
                        .append(Math.round(a.medianGapDays())).append("日おき・")
                        .append(a.daysAbsent()).append("日来ていない\n"));
                if (watched.size() > MAX_CUSTOMERS) sb.append("ほか ").append(watched.size() - MAX_CUSTOMERS).append(" 人\n");
            }
        }
        if (o.candidateCount() > 0) {
            sb.append("\n確認待ちの候補がほかに ").append(o.candidateCount()).append(" 人います。\n");
        }
        sb.append("\nお客様フォローを開く ").append(pageUrl);
        return sb.toString();
    }

    /** 閾値に届かない品目の一行: 「銅A・銅B は同額以上。真鍮B は差 ¥20 未満。砲金は新栄に価格なし。」 */
    static String otherProducts(Overview o, String them) {
        List<String> same = new ArrayList<>();
        List<String> small = new ArrayList<>();
        for (ProductGap g : o.gaps()) {
            if (g.overThreshold()) continue;
            if (!RetentionMath.isCheaper(g.gap())) same.add(g.productName());   // 0.4 円の差も画面と同じく「同額以上」
            else small.add(g.productName());
        }
        StringBuilder sb = new StringBuilder();
        if (!same.isEmpty()) sb.append(String.join("・", same)).append(" は同額以上。");
        if (!small.isEmpty()) {
            sb.append(String.join("・", small)).append(" は差 ¥")
                    .append(o.alertThreshold().setScale(0, RoundingMode.DOWN).toPlainString()).append(" 未満。");
        }
        if (!o.noPriceProducts().isEmpty()) {
            sb.append(String.join("・", o.noPriceProducts())).append(" は").append(them).append("に価格なし。");
        }
        return sb.toString();
    }

    static String summaryOf(List<ProductGap> over) {
        StringBuilder sb = new StringBuilder();
        for (ProductGap g : over) {
            if (sb.length() > 0) sb.append(", ");
            sb.append(g.productId()).append(":").append(g.gap().setScale(0, RoundingMode.DOWN));
        }
        return truncate(sb.toString());
    }

    private static String truncate(String s) {
        String t = s.strip();
        return t.length() > 500 ? t.substring(0, 500) : t;
    }

    static String competitorName(String code) {
        return "SHINEI".equals(code) ? "新栄" : code;
    }
}
