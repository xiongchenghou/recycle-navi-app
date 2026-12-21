package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * 大秤履歴の保存期限・範囲削除・夜の突き合わせ（裁定 229〔仮番〕）。
 *
 * <p>消せるのは日付の範囲だけで、1 件ずつの書き換えはできない。消した記録（誰が・いつ・範囲・何件）は残す。
 * 秤の横の機械（代理）の手元は、次の便の返事で同じ範囲が消える（{@link ScaleHistoryIngestService}）。</p>
 */
@Service
public class ScaleHistoryAdminService {
    private static final Logger log = LoggerFactory.getLogger(ScaleHistoryAdminService.class);
    /** 営業時間内に続けてこれ以上繋がっていなければ、その場で知らせる（1 日 1 通まで・裁定 247） */
    static final int ALERT_GAP_MINUTES = 30;
    static final int CURVE_YEARS = 1;
    /** 昼の知らせが届かなかったとき、次に試すまで */
    static final Duration ALERT_RETRY = Duration.ofMinutes(10);
    private static final LocalTime OPEN = LocalTime.of(8, 0);
    private static final LocalTime CLOSE = LocalTime.of(17, 0);
    private static final DateTimeFormatter HM = DateTimeFormatter.ofPattern("HH:mm");

    public record Settings(Integer retentionMonths) {}
    public record PurgeLog(long id, String kind, LocalDate fromDay, LocalDate toDay, int events, int spans, String actor,
                           LocalDateTime purgedAt, String note) {}
    public record PurgeResult(int events, int spans) {}

    private final JdbcTemplate jdbc;
    private final ScaleReadingHub hub;
    private final ScaleHistoryQueryService query;
    private final NotificationService notifications;
    private volatile LocalDateTime alertRetryAt;

    public ScaleHistoryAdminService(JdbcTemplate jdbc, ScaleReadingHub hub, ScaleHistoryQueryService query, NotificationService notifications) {
        this.jdbc = jdbc;
        this.hub = hub;
        this.query = query;
        this.notifications = notifications;
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(hub.now(), JstBusinessDate.ZONE);
    }

    public Settings settings() {
        Integer m = jdbc.queryForObject("SELECT retention_months FROM scale_history_settings WHERE id = 1", Integer.class);
        return new Settings(m);
    }

    public int count(LocalDate from, LocalDate to) {
        Integer n = from == null
                ? jdbc.queryForObject("SELECT count(*) FROM scale_history_events WHERE started_at < ?", Integer.class, Timestamp.valueOf(to.plusDays(1).atStartOfDay()))
                : jdbc.queryForObject("SELECT count(*) FROM scale_history_events WHERE started_at >= ? AND started_at < ?", Integer.class,
                        Timestamp.valueOf(from.atStartOfDay()), Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
        return n == null ? 0 : n;
    }

    /** 期限 months で今消える件数 */
    public int countOverRetention(Integer months) {
        return months == null ? 0 : count(null, cutoff(months));
    }

    private LocalDate cutoff(int months) {
        return now().toLocalDate().minusMonths(months).minusDays(1);
    }

    /**
     * 範囲を消す。{@code expected}＝人が確かめた件数。確かめた後に記録が増減していたら 1 件も消さずに 409
     * （取り消せない操作なので、見ていない記録まで巻き込まない）。
     */
    public PurgeResult purge(LocalDate from, LocalDate to, int expected, String actor) {
        return inTransaction(() -> {
            PurgeResult done = doPurge("MANUAL", from, to, actor);
            if (done.events() != expected) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "件数が変わりました。もう一度確かめてください");
            }
            return done;
        });
    }

    private <T> T inTransaction(Supplier<T> work) {
        return new TransactionTemplate(new DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource()))).execute(s -> work.get());
    }

    private PurgeResult doPurge(String kind, LocalDate from, LocalDate to, String actor) {
        LocalDateTime at = now();
        Timestamp end = Timestamp.valueOf(to.plusDays(1).atStartOfDay());
        int events;
        int spans;
        if (from == null) {
            events = jdbc.update("DELETE FROM scale_history_events WHERE started_at < ?", end);
            spans = jdbc.update("DELETE FROM scale_history_spans WHERE started_at < ?", end);
            jdbc.update("DELETE FROM scale_history_curves WHERE trip_started_at < ?", end);
            jdbc.update("DELETE FROM scale_history_agent_counts WHERE day <= ?", java.sql.Date.valueOf(to));
        } else {
            Timestamp start = Timestamp.valueOf(from.atStartOfDay());
            events = jdbc.update("DELETE FROM scale_history_events WHERE started_at >= ? AND started_at < ?", start, end);
            spans = jdbc.update("DELETE FROM scale_history_spans WHERE started_at >= ? AND started_at < ?", start, end);
            jdbc.update("DELETE FROM scale_history_curves WHERE trip_started_at >= ? AND trip_started_at < ?", start, end);
            jdbc.update("DELETE FROM scale_history_agent_counts WHERE day >= ? AND day <= ?", java.sql.Date.valueOf(from), java.sql.Date.valueOf(to));
        }
        jdbc.update("INSERT INTO scale_history_purges (kind, from_day, to_day, events, spans, actor, purged_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                kind, from == null ? null : java.sql.Date.valueOf(from), java.sql.Date.valueOf(to), events, spans, cut(actor), Timestamp.valueOf(at));
        log.info("秤の記録を削除: kind={} {}〜{} events={} spans={} actor={}", kind, from, to, events, spans, actor);
        return new PurgeResult(events, spans);
    }

    @Transactional
    public Settings setRetention(Integer months, String actor) {
        LocalDateTime at = now();
        jdbc.update("UPDATE scale_history_settings SET retention_months = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                months, Timestamp.valueOf(at), cut(actor));
        jdbc.update("INSERT INTO scale_history_purges (kind, to_day, events, spans, actor, purged_at, note) VALUES ('SETTING', ?, 0, 0, ?, ?, ?)",
                java.sql.Date.valueOf(at.toLocalDate()), cut(actor), Timestamp.valueOf(at), months == null ? "forever" : String.valueOf(months));
        return new Settings(months);
    }

    public List<PurgeLog> logs() {
        return jdbc.query("SELECT id, kind, from_day, to_day, events, spans, actor, purged_at, note FROM scale_history_purges ORDER BY id DESC LIMIT 100",
                (rs, i) -> new PurgeLog(rs.getLong("id"), rs.getString("kind"), rs.getObject("from_day", LocalDate.class), rs.getObject("to_day", LocalDate.class),
                        rs.getInt("events"), rs.getInt("spans"), rs.getString("actor"), rs.getTimestamp("purged_at").toLocalDateTime(), rs.getString("note")));
    }

    /** 毎晩: 期限を過ぎた分を消し、今日の分を突き合わせる。 */
    @Scheduled(cron = "${app.scale-history.nightly-cron:0 30 21 * * *}", zone = "Asia/Tokyo")
    public void nightly() {
        try {
            applyRetention();
        } catch (RuntimeException e) {
            log.warn("秤の記録の保存期限の処理に失敗: {}", e.getMessage());
        }
        try {
            expireCurves();
        } catch (RuntimeException e) {
            log.warn("重さの動きの保存期限の処理に失敗: {}", e.getMessage());
        }
        try {
            reconcile();
        } catch (RuntimeException e) {
            log.warn("秤の記録の突き合わせに失敗: {}", e.getMessage());
        }
    }

    /** 営業時間中の見回り。起動直後は秤の横の機械がまだ送ってきていないので少し待つ */
    @Scheduled(fixedDelay = 60_000, initialDelay = 180_000)
    public void watchDisconnect() {
        try {
            LocalDateTime now = now();
            if (alertRetryAt != null && now.isBefore(alertRetryAt)) return;
            String msg = disconnectMessage();
            alertRetryAt = msg == null || sendOncePerDay(now.toLocalDate(), msg) ? null : now.plus(ALERT_RETRY);
        } catch (RuntimeException e) {
            alertRetryAt = now().plus(ALERT_RETRY);
            log.warn("秤の切断の見回りに失敗: {}", e.getMessage());
        }
    }

    /**
     * 今、営業時間内で {@link #ALERT_GAP_MINUTES} 分以上続けて繋がっていなければ文面、なければ null。
     * 開店後の繋がりも伝票も無い日は休み、記録が一度も無い店は秤を使っていないので言わない。
     */
    String disconnectMessage() {
        LocalDateTime now = now();
        LocalDate today = now.toLocalDate();
        LocalDateTime open = today.atTime(OPEN);
        if (now.isBefore(open.plusMinutes(ALERT_GAP_MINUTES)) || now.isAfter(today.atTime(CLOSE))) return null;
        ScaleReadingHub.Reading live = hub.current("truck");

        LocalDateTime last = jdbc.queryForObject("SELECT max(ended_at) FROM scale_history_spans WHERE source = 'truck'", LocalDateTime.class);
        if (live != null) {
            LocalDateTime beat = LocalDateTime.ofInstant(live.beatAt(), JstBusinessDate.ZONE);
            if (last == null || beat.isAfter(last)) last = beat;
        }
        boolean contactToday = last != null && !last.isBefore(open);
        if (!contactToday && !(everRecorded() && slipOn(today))) return null;
        LocalDateTime from = contactToday ? last : open;
        if (Duration.between(from, now).toMinutes() < ALERT_GAP_MINUTES) return null;
        return "大秤と " + ALERT_GAP_MINUTES + " 分以上つながっていません（" + from.format(HM) + " から）。"
                + "秤の電源と、秤のそばのパソコンの線を確かめてください。伝票の重量は手入力できます。";
    }

    private boolean everRecorded() {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM scale_history_events WHERE source = 'truck') "
                + "OR EXISTS (SELECT 1 FROM scale_history_spans WHERE source = 'truck')", Boolean.class));
    }

    private boolean slipOn(LocalDate day) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM slips WHERE status <> 'VOID' AND COALESCE(is_test, FALSE) = FALSE "
                + "AND transaction_date >= ? AND transaction_date < ?)", Boolean.class,
                Timestamp.valueOf(day.atStartOfDay()), Timestamp.valueOf(day.plusDays(1).atStartOfDay())));
    }

    /** 重さの動きだけを 1 年で消す（大王 2026-12-21）。重量の記録は残るので、消した記録には載せない */
    void expireCurves() {
        int n = jdbc.update("DELETE FROM scale_history_curves WHERE trip_started_at < ?",
                Timestamp.valueOf(now().toLocalDate().minusYears(CURVE_YEARS).atStartOfDay()));
        if (n > 0) log.info("重さの動きを期限で削除: {} 件", n);
    }

    void applyRetention() {
        Integer months = settings().retentionMonths();
        if (months == null) return;
        LocalDate to = cutoff(months);
        // 自分のメソッドを呼ぶと @Transactional が効かない。消したのに監査の行が無い、を作らない
        if (count(null, to) > 0) {
            inTransaction(() -> doPurge("RETENTION", null, to, "system"));
        }
    }

    /** 問題があれば文面、なければ null（画面に常に出ている事実を、夜に 1 回だけ Slack へ） */
    String reconcileMessage(LocalDate day) {
        ScaleHistoryQueryService.Trust trust = query.trust(1);
        if (trust.days().isEmpty()) return null;
        ScaleHistoryQueryService.TrustDay d = trust.days().get(0);
        StringBuilder msg = new StringBuilder();
        if (d.agentCount() != null && d.agentCount() != d.agentRows() && !d.purged()) {
            msg.append("大秤の記録が合いません: 記録機 ").append(d.agentCount()).append(" 件・サーバー ").append(d.agentRows()).append(" 件（").append(day).append("）\n");
        }
        int minutes = longestOpenGapMinutes(d);
        if (minutes >= ALERT_GAP_MINUTES) {
            msg.append("大秤の記録機が営業時間内に続けて ").append(minutes).append(" 分繋がっていませんでした（").append(day).append("）\n");
        }
        if (msg.isEmpty()) return null;
        return msg.append("大秤履歴の画面で確かめてください。").toString();
    }

    private static int longestOpenGapMinutes(ScaleHistoryQueryService.TrustDay d) {
        int longest = 0;
        for (ScaleHistoryQueryService.Gap g : d.gaps()) {
            LocalTime a = g.from().toLocalTime().isBefore(OPEN) ? OPEN : g.from().toLocalTime();
            LocalTime b = g.to().toLocalTime().isAfter(CLOSE) ? CLOSE : g.to().toLocalTime();
            if (a.isBefore(b)) longest = Math.max(longest, (int) Math.ceil(Duration.between(a, b).toSeconds() / 60.0));
        }
        return longest;
    }

    void reconcile() {
        LocalDate today = now().toLocalDate();
        String msg = reconcileMessage(today);
        if (msg != null) sendOncePerDay(today, msg);
    }

    /**
     * 秤の知らせは昼の切断・夜の突き合わせを合わせて 1 日 1 通まで。届かなければ今日の分を元へ戻し false
     * （送れなかった 1 通で、後の知らせまで黙らせない）。もう送ってある日は true。
     */
    private boolean sendOncePerDay(LocalDate today, String msg) {
        java.sql.Date before = jdbc.queryForObject("SELECT last_alert_day FROM scale_history_settings WHERE id = 1", java.sql.Date.class);
        int claimed = jdbc.update("UPDATE scale_history_settings SET last_alert_day = ? WHERE id = 1 AND (last_alert_day IS NULL OR last_alert_day < ?)",
                java.sql.Date.valueOf(today), java.sql.Date.valueOf(today));
        if (claimed == 0) return true; // 今日はもう送った（何度動いても 1 通）
        boolean sent = false;
        try {
            sent = notifications.sendSlackMessage(msg);
        } finally {
            if (!sent) jdbc.update("UPDATE scale_history_settings SET last_alert_day = ? WHERE id = 1 AND last_alert_day = ?", before, java.sql.Date.valueOf(today));
        }
        return sent;
    }

    private static String cut(String s) {
        return s == null || s.isBlank() ? "?" : s.substring(0, Math.min(64, s.length()));
    }
}
