package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 大秤履歴の検索（実 DB）。時計は 2026-10-24 10:00 JST */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("大秤履歴の検索（実 DB）")
class ScaleHistoryQueryServiceTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("scale_query").withUsername("test").withPassword("test");

    private static final LocalDate DAY = LocalDate.parse("2026-10-24");
    private static JdbcTemplate jdbc;
    private ScaleHistoryQueryService svc;
    private ScaleReadingHub hub;
    private ScaleHistoryAdminService admin;
    private NotificationService notifications;
    private ScaleTestClock clock;
    private int nextSeq = 1;
    private int nextSlip = 100001;

    @BeforeAll
    static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void fresh() {
        for (String t : List.of("scale_takes", "scale_history_plates", "scale_history_events", "scale_history_curves", "scale_history_spans", "scale_history_agents",
                "scale_history_agent_counts", "scale_history_purges", "slip_items", "slips")) {
            jdbc.update("DELETE FROM " + t);
        }
        jdbc.update("UPDATE scale_history_settings SET retention_months = NULL, last_alert_day = NULL");
        clock = new ScaleTestClock();
        ScaleReadingHub hub = new ScaleReadingHub(clock);
        this.hub = hub;
        svc = new ScaleHistoryQueryService(jdbc, hub);
        notifications = Mockito.mock(NotificationService.class);
        Mockito.doReturn(true).when(notifications).sendSlackMessage(Mockito.any());
        admin = new ScaleHistoryAdminService(jdbc, hub, svc, notifications);
    }

    private static LocalDateTime at(String hhmmss) {
        return LocalDateTime.parse("2026-10-24T" + hhmmss);
    }

    private long event(String kind, String value, LocalDateTime trip, LocalDateTime started, LocalDateTime ended) {
        return jdbc.queryForObject("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, agent_id) "
                        + "VALUES ('truck', ?, ?, ?, ?, ?, 'office') RETURNING id", Long.class,
                kind, new BigDecimal(value), Timestamp.valueOf(trip), Timestamp.valueOf(started), ended == null ? null : Timestamp.valueOf(ended));
    }

    private long stable(String value, String hhmmss) {
        LocalDateTime t = at(hhmmss);
        return event("STABLE", value, t, t, t.plusSeconds(30));
    }

    private long slip(String plate, String status, LocalDateTime when, String gross, String tare) {
        long id = jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, total_net_weight, total_amount, "
                        + "tax_amount, slip_type, status, payment_method, created_at) VALUES (?, ?, '架空', ?, '架空', 0, 0, 0, 'PURCHASE', ?, 'CASH', ?) RETURNING id",
                Long.class, nextSlip++, Timestamp.valueOf(when), plate, status, Timestamp.valueOf(when));
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, gross_weight, empty_weight, net_weight, unit_price, amount) "
                + "VALUES (?, 1, '架空', '架空', ?, ?, 0, 0, 0)", id, new BigDecimal(gross), new BigDecimal(tare));
        return id;
    }

    private void take(String raw, String taken, String field, Long slipId, LocalDateTime when) {
        jdbc.update("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, unit, channel, taken_by, taken_at, "
                        + "target_ref, target_slip_id, target_row, target_field) VALUES ('truck', 'b', ?, ?, ?, 10, false, true, 'kg', 'PC', '架空', ?, 'tab', ?, 0, ?)",
                nextSeq++, new BigDecimal(raw), new BigDecimal(taken), Timestamp.valueOf(when), slipId, field);
    }

    private ScaleHistoryQueryService.SearchResult all() {
        return svc.search(new ScaleHistoryQueryService.Query(DAY, DAY, null, null, null, null, null, null, 200, 0));
    }

    private ScaleHistoryQueryService.Row only(long id) {
        return all().rows().stream().filter(r -> r.id() == id).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("取り入れて伝票の値が同じなら USED・伝票番号と車番が付く")
    void used() {
        long ev = stable("5620", "09:00:00");
        long s = slip("1234", "SAVED", at("09:05:00"), "5620", "0");
        take("5620", "5620", "gross", s, at("09:00:10"));
        var r = only(ev);
        assertThat(r.status()).isEqualTo("USED");
        assertThat(r.plate()).isEqualTo("1234");
        assertThat(r.field()).isEqualTo("gross");
        assertThat(r.slipNo()).isNotNull();
    }

    @Test
    @DisplayName("入れた後で手で変えたら EDITED・秤の値と今の値の両方を返す")
    void edited() {
        long ev = stable("5620", "09:00:00");
        long s = slip("1234", "SAVED", at("09:05:00"), "5600", "0");
        take("5620", "5620", "gross", s, at("09:00:10"));
        var r = only(ev);
        assertThat(r.status()).isEqualTo("EDITED");
        assertThat(r.value()).isEqualByComparingTo("5620");
        assertThat(r.slipValue()).isEqualByComparingTo("5600");
    }

    @Test
    @DisplayName("取り入れて保存していなければ TAKEN_UNSAVED")
    void takenUnsaved() {
        long ev = stable("5620", "09:00:00");
        take("5620", "5620", "gross", null, at("09:00:10"));
        assertThat(only(ev).status()).isEqualTo("TAKEN_UNSAVED");
    }

    @Test
    @DisplayName("取り消した取り入れは数えない")
    void discardedTake() {
        long ev = stable("5620", "09:00:00");
        take("5620", "5620", "gross", null, at("09:00:10"));
        jdbc.update("UPDATE scale_takes SET discarded_at = ?, discarded_by = 'x'", Timestamp.valueOf(at("09:00:20")));
        assertThat(only(ev).status()).isEqualTo("UNUSED");
    }

    @Test
    @DisplayName("取り入れがなく同じ日の手打ちと同じ値なら GUESS・作廃の伝票は候補にしない")
    void guess() {
        long ev = stable("5620", "09:00:00");
        long other = stable("7770", "09:10:00");
        slip("1234", "SAVED", at("09:05:00"), "5620", "0");
        slip("9999", "VOID", at("09:05:00"), "7770", "0");
        var r = only(ev);
        assertThat(r.status()).isEqualTo("GUESS");
        assertThat(r.plate()).isEqualTo("1234");
        assertThat(only(other).status()).isEqualTo("UNUSED");
    }

    @Test
    @DisplayName("同じ回の別の値が使われたら SAME_TRIP、数の未使用に入らない")
    void sameTrip() {
        LocalDateTime trip = at("09:00:00");
        long a = event("STABLE", "5620", trip, trip, trip.plusSeconds(20));
        long b = event("STABLE", "5630", trip, trip.plusSeconds(20), trip.plusSeconds(40));
        take("5620", "5620", "gross", null, trip.plusSeconds(5));
        var res = all();
        assertThat(only(b).status()).isEqualTo("SAME_TRIP");
        assertThat(only(a).status()).isEqualTo("TAKEN_UNSAVED");
        assertThat(res.unused()).isZero();
    }

    @Test
    @DisplayName("止まらず降りたら PEAK・很轻的读数也不隐藏")
    void peakAndLight() {
        LocalDateTime t = at("09:00:00");
        long p = event("PEAK", "3210", t, t, t.plusSeconds(9));
        long light = stable("30", "09:20:00");
        var res = all();
        assertThat(only(p).status()).isEqualTo("PEAK");
        assertThat(only(light).status()).isEqualTo("UNUSED");
        assertThat(res.peak()).isEqualTo(1);
        assertThat(res.total()).isEqualTo(2);
    }

    @Test
    @DisplayName("重さ: ぴったりと ±50kg を分けて返す。範囲の外の日は数だけ（0 件の出口）")
    void exactAndNear() {
        stable("5620", "09:00:00");
        stable("5650", "09:10:00");
        stable("5700", "09:20:00");
        LocalDateTime old = LocalDateTime.parse("2026-10-20T09:00:00");
        event("STABLE", "5620", old, old, old.plusSeconds(30));
        var res = svc.search(new ScaleHistoryQueryService.Query(DAY, DAY, null, null, new BigDecimal("5620"), null, null, null, 200, 0));
        assertThat(res.rows()).extracting(r -> r.value().intValue()).containsExactly(5620);
        assertThat(res.nearRows()).extracting(r -> r.value().intValue()).containsExactly(5650);
        assertThat(res.byDay()).hasSize(2);
        assertThat(res.total()).isEqualTo(1);
        assertThat(res.nearTotal()).isEqualTo(1);
    }

    @Test
    @DisplayName("重さの範囲・時間帯・未使用の絞り込み。伸ばしても次のページへ続く")
    void filters() {
        stable("1000", "08:00:00");
        stable("5000", "09:00:00");
        stable("5999", "10:30:00");
        var range = svc.search(new ScaleHistoryQueryService.Query(DAY, DAY, new BigDecimal("5000"), new BigDecimal("5999"), null, 9, 9, "unused", 200, 0));
        assertThat(range.rows()).extracting(r -> r.value().intValue()).containsExactly(5000);
        var page2 = svc.search(new ScaleHistoryQueryService.Query(DAY, DAY, null, null, null, null, null, null, 2, 2));
        assertThat(page2.rows()).extracting(r -> r.value().intValue()).containsExactly(1000);
        assertThat(page2.total()).isEqualTo(3);
    }

    @Test
    @DisplayName("車番 → その車の伝票の総重量と皮重。秤どおり／手打ち／推定を言い分ける")
    void byPlate() {
        stable("5620", "09:00:00");
        stable("2000", "09:30:00");
        long s = slip("1234", "SAVED", at("09:40:00"), "5620", "2000");
        take("5620", "5620", "gross", s, at("09:00:10"));
        slip("1234", "SAVED", at("08:00:00"), "9000", "1111");
        slip("7777", "SAVED", at("08:00:00"), "4000", "1000");
        var res = svc.byPlate("1234", DAY, DAY, 200);
        assertThat(res.total()).isEqualTo(2);
        var first = res.lines().get(0);
        assertThat(first.gross().how()).isEqualTo("SCALE");
        assertThat(first.tare().how()).isEqualTo("GUESS");
        assertThat(res.lines().get(1).gross().how()).isEqualTo("TYPED");
        assertThat(res.days()).containsOnly(DAY);
    }

    @Test
    @DisplayName("6 桁の番号でその伝票の日と読数が分かる。無い番号は found=false")
    void bySlip() {
        long ev = stable("5620", "09:00:00");
        long s = slip("1234", "SAVED", at("09:05:00"), "5620", "0");
        take("5620", "5620", "gross", s, at("09:00:10"));
        int no = jdbc.queryForObject("SELECT slip_no FROM slips WHERE id = ?", Integer.class, s);
        var res = svc.bySlipNo(no);
        assertThat(res.found()).isTrue();
        assertThat(res.day()).isEqualTo(DAY);
        assertThat(res.readings()).extracting(ScaleHistoryQueryService.Row::id).containsExactly(ev);
        assertThat(svc.bySlipNo(999999).found()).isFalse();
    }

    @Test
    @DisplayName("繋がりの切れ目は 60 秒以上だけ、その日の中だけ")
    void gaps() {
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?), ('truck', ?, ?), ('truck', ?, ?)",
                Timestamp.valueOf(at("08:00:00")), Timestamp.valueOf(at("09:00:00")),
                Timestamp.valueOf(at("09:00:30")), Timestamp.valueOf(at("09:30:00")),
                Timestamp.valueOf(at("09:54:01")), Timestamp.valueOf(at("10:00:00")));
        var gaps = svc.gaps(DAY, DAY).get(DAY);
        assertThat(gaps).hasSize(1);
        assertThat(gaps.get(0).minutes()).isEqualTo(25);
    }

    @Test
    @DisplayName("確かさ: 同期の古さ・未送信・時計のずれを返す。記録機がなければ agentKnown=false")
    void trust() {
        assertThat(svc.trust(7).agentKnown()).isFalse();
        jdbc.update("INSERT INTO scale_history_agents (agent_uuid, agent_id, last_seen_at, last_skew_ms, pending_count) VALUES ('a', 'office', ?, 12000, 3)",
                Timestamp.valueOf(at("09:50:00")));
        var t = svc.trust(7);
        assertThat(t.syncStale()).isTrue();
        assertThat(t.skewMs()).isEqualTo(12000);
        assertThat(t.pending()).isEqualTo(3);
        assertThat(t.days()).hasSize(7);
        assertThat(t.days().get(0).day()).isEqualTo(DAY);
    }

    @Test
    @DisplayName("日付の範囲で消す: 範囲だけ消え、記録が残り、伝票は無傷")
    void purge() {
        stable("5620", "09:00:00");
        LocalDateTime old = LocalDateTime.parse("2026-10-20T09:00:00");
        event("STABLE", "5000", old, old, old.plusSeconds(30));
        long s = slip("1234", "SAVED", at("09:05:00"), "5620", "0");
        var res = admin.purge(LocalDate.parse("2026-10-20"), LocalDate.parse("2026-10-20"), 1, "admin");
        assertThat(res.events()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id = ?", Integer.class, s)).isEqualTo(1);
        var log = admin.logs().get(0);
        assertThat(log.actor()).isEqualTo("admin");
        assertThat(log.events()).isEqualTo(1);
        assertThat(log.kind()).isEqualTo("MANUAL");
        // 7 日より前に消した日でも「消された」と言える（「記録が無い」と嘘をつかない）
        assertThat(svc.trust(7).purgedRanges()).containsExactly(
                new ScaleHistoryQueryService.PurgedRange(LocalDate.parse("2026-10-20"), LocalDate.parse("2026-10-20")));
    }

    @Test
    @DisplayName("確かめた後に記録が増えていたら 1 件も消さず 409。消した記録も残さない")
    void purgeRejectsChangedCount() {
        stable("5620", "09:00:00");
        span("08:00:00", "10:00:00");
        int confirmed = admin.count(DAY, DAY);
        stable("6000", "09:10:00");
        assertThatThrownBy(() -> admin.purge(DAY, DAY, confirmed, "admin"))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThat(admin.count(DAY, DAY)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_spans", Integer.class)).isEqualTo(1);
        assertThat(admin.logs()).isEmpty();
        // 画面を通さず件数なしで呼んでも消せない
        var api = new com.scrapmetalrecycling.controller.ScaleHistoryController(svc, admin, null, null);
        assertThatThrownBy(() -> api.purge(new com.scrapmetalrecycling.controller.ScaleHistoryController.PurgeRequest(DAY, DAY, null), null))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        assertThat(admin.purge(DAY, DAY, 2, "admin").events()).isEqualTo(2);
    }

    @Test
    @DisplayName("保存期限: 永久なら消えない・期限を過ぎた分だけ消える・変更が記録に残る")
    void retention() {
        LocalDateTime old = LocalDateTime.parse("2026-07-01T09:00:00");
        event("STABLE", "5000", old, old, old.plusSeconds(30));
        stable("5620", "09:00:00");
        admin.applyRetention();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isEqualTo(2);
        assertThat(admin.countOverRetention(3)).isEqualTo(1);
        admin.setRetention(3, "admin");
        admin.applyRetention();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isEqualTo(1);
        assertThat(admin.logs()).extracting(ScaleHistoryAdminService.PurgeLog::kind).containsExactly("RETENTION", "SETTING");
        assertThat(admin.logs().get(0).actor()).isEqualTo("system");
    }

    @Test
    @DisplayName("夜の突き合わせ: 合っていれば静か、違えば 1 日 1 通だけ")
    void reconcile() {
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
        jdbc.update("INSERT INTO scale_history_agent_counts (agent_uuid, day, source, count, updated_at) VALUES ('a', ?, 'truck', 5, ?)",
                java.sql.Date.valueOf(DAY), Timestamp.valueOf(at("09:00:00")));
        admin.reconcile();
        admin.reconcile();
        Mockito.verify(notifications, Mockito.times(1)).sendSlackMessage(Mockito.contains("記録機 5 件・サーバー 0 件"));
    }

    /** 時計を hhmmss にした履歴の番（秤の生の読数は無い＝未接続） */
    private ScaleHistoryAdminService adminAt(String hhmmss) {
        ScaleReadingHub h = new ScaleReadingHub(java.time.Clock.fixed(at(hhmmss).atZone(JstBusinessDate.ZONE).toInstant(), JstBusinessDate.ZONE));
        return new ScaleHistoryAdminService(jdbc, h, new ScaleHistoryQueryService(jdbc, h), notifications);
    }

    @Test
    @DisplayName("営業中に 30 分切れたらその場で 1 通・その日はもう送らない（裁定 247）")
    void disconnectAlert() {
        stableOn(DAY.minusDays(1));
        span("08:00:00", "10:00:00");
        adminAt("10:29:00").watchDisconnect();
        Mockito.verifyNoInteractions(notifications);
        adminAt("10:30:00").watchDisconnect();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("10:00"));
        adminAt("11:30:00").watchDisconnect();
        Mockito.verifyNoMoreInteractions(notifications);
    }

    @Test
    @DisplayName("届かなかった知らせは今日の分に数えない: 10 分おいて送り直し、届いたらその日は終わり")
    void disconnectAlertRetriesWhenNotDelivered() {
        stableOn(DAY.minusDays(1));
        span("08:00:00", "09:00:00"); // 時計は 10:00
        jdbc.update("UPDATE scale_history_settings SET last_alert_day = ?", java.sql.Date.valueOf(DAY.minusDays(3)));
        Mockito.doReturn(false).doThrow(new IllegalStateException("x")).doReturn(true).when(notifications).sendSlackMessage(Mockito.any());
        admin.watchDisconnect();
        assertThat(jdbc.queryForObject("SELECT last_alert_day FROM scale_history_settings", LocalDate.class)).isEqualTo(DAY.minusDays(3));
        clock.advance(java.time.Duration.ofMinutes(9));
        admin.watchDisconnect();
        Mockito.verify(notifications, Mockito.times(1)).sendSlackMessage(Mockito.any());
        clock.advance(java.time.Duration.ofMinutes(1));
        admin.watchDisconnect(); // 例外
        clock.advance(java.time.Duration.ofMinutes(9));
        admin.watchDisconnect();
        Mockito.verify(notifications, Mockito.times(2)).sendSlackMessage(Mockito.any());
        clock.advance(java.time.Duration.ofMinutes(1));
        admin.watchDisconnect(); // 届いた
        clock.advance(java.time.Duration.ofMinutes(30));
        admin.watchDisconnect();
        Mockito.verify(notifications, Mockito.times(3)).sendSlackMessage(Mockito.any());
    }

    @Test
    @DisplayName("昼の知らせが届かなくても、夜の突き合わせは送る")
    void nightlyStillSendsAfterFailedDaytimeAlert() {
        stableOn(DAY.minusDays(1));
        span("08:00:00", "09:00:00");
        Mockito.doReturn(false).doReturn(true).when(notifications).sendSlackMessage(Mockito.any());
        admin.watchDisconnect();
        jdbc.update("INSERT INTO scale_history_agent_counts (agent_uuid, day, source, count, updated_at) VALUES ('a', ?, 'truck', 5, ?)",
                java.sql.Date.valueOf(DAY), Timestamp.valueOf(at("09:00:00")));
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("記録機 5 件・サーバー 0 件"));
    }

    @Test
    @DisplayName("営業時間の外・記録が一度も無い店・休みの日は言わない。伝票が在れば開店から数える")
    void disconnectAlertQuiet() {
        slip("1234", "PRINTED", at("08:10:00"), "5620", "0");
        adminAt("10:00:00").watchDisconnect(); // 秤を使ったことの無い店
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        stableOn(DAY.minusDays(1));
        span("06:00:00", "07:00:00");
        adminAt("10:00:00").watchDisconnect(); // 開店後の繋がりも伝票も無い＝休み
        slip("1234", "PRINTED", at("08:10:00"), "5620", "0");
        adminAt("08:29:00").watchDisconnect();
        adminAt("17:01:00").watchDisconnect();
        Mockito.verifyNoInteractions(notifications);
        adminAt("08:30:00").watchDisconnect();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("08:00"));
    }

    @Test
    @DisplayName("今つながっていれば、控えの行が古くても言わない")
    void disconnectAlertConnected() {
        stableOn(DAY.minusDays(1));
        span("08:00:00", "09:00:00");
        ScaleReadingHub h = new ScaleReadingHub(java.time.Clock.fixed(at("12:00:00").atZone(JstBusinessDate.ZONE).toInstant(), JstBusinessDate.ZONE));
        h.report("truck", BigDecimal.ZERO, true, "office");
        new ScaleHistoryAdminService(jdbc, h, new ScaleHistoryQueryService(jdbc, h), notifications).watchDisconnect();
        Mockito.verifyNoInteractions(notifications);
    }

    @Test
    @DisplayName("夜の知らせは一続きの切れ目で見る: 30 分で言い、短い切れ目の合計では言わない")
    void nightlyLongestGap() {
        span("08:00:00", "09:00:00");
        span("09:20:00", "10:00:00");
        span("10:20:00", "11:00:00");
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
        span("11:30:00", "12:00:00");
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("30 分"));
    }

    @Test
    @DisplayName("営業時間内に 60 分以上切れたら知らせる。営業時間外の切れ目は数えない")
    void reconcileGap() {
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?), ('truck', ?, ?)",
                Timestamp.valueOf(at("06:00:00")), Timestamp.valueOf(at("06:05:00")),
                Timestamp.valueOf(at("07:50:00")), Timestamp.valueOf(at("07:59:00")));
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at("09:30:00")), Timestamp.valueOf(at("09:40:00")));
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("90 分"));
    }

    @Test
    @DisplayName("1 年 3 万行でも 1 回で返すのは 1 頁ぶんだけ・絞り込みの答えが正しい（速さは出力で見る）")
    void speed() {
        jdbc.update("""
                INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, agent_id)
                SELECT 'truck', 'STABLE', 1000 + (g % 900) * 10, ts, ts, ts + INTERVAL '40 seconds', 'office'
                FROM (SELECT g, TIMESTAMP '2025-10-24 08:00:00' + (g * INTERVAL '17 minutes') AS ts FROM generate_series(1, 30000) g) x
                """);
        jdbc.update("""
                INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, unit, channel, taken_by, taken_at, target_ref)
                SELECT 'truck', 'p', g, 1000 + (g % 900) * 10, 1000 + (g % 900) * 10, 10, false, true, 'kg', 'PC', '架空',
                       TIMESTAMP '2025-10-24 08:00:10' + (g * INTERVAL '17 minutes'), 'tab'
                FROM generate_series(1, 30000, 3) g
                """);
        jdbc.update("""
                INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at)
                SELECT 200000 + g, TIMESTAMP '2025-10-24 09:00:00' + (g * INTERVAL '1 hour'), '架空', (g % 300)::text, '架空', 0, 0, 0, 'PURCHASE', 'SAVED', 'CASH', now()
                FROM generate_series(1, 8000) g
                """);
        jdbc.update("""
                INSERT INTO slip_items (slip_id, line_no, product_name, category, gross_weight, empty_weight, net_weight, unit_price, amount)
                SELECT id, 1, '架空', '架空', 1000 + (slip_no % 900) * 10, 500, 0, 0, 0 FROM slips
                """);
        jdbc.execute("ANALYZE");
        LocalDate from = LocalDate.parse("2025-10-24");
        // 1 回目は計画のキャッシュがないので捨てる
        svc.search(new ScaleHistoryQueryService.Query(from, DAY, null, null, null, null, null, null, 200, 0));
        // 墙钟は CI の機械で 3 倍以上揺れる（2026-11-07 CI で 10.8 s の便があった）ので断言しない。
        // 速さは SCALE_SPEED の出力で見る。ここで固定するのは「1 頁だけ返す」「絞り込みが効いている」こと
        long t0 = System.nanoTime();
        var res = svc.search(new ScaleHistoryQueryService.Query(from, DAY, null, null, null, null, null, null, 200, 0));
        long allMs = (System.nanoTime() - t0) / 1_000_000;
        t0 = System.nanoTime();
        var exact = svc.search(new ScaleHistoryQueryService.Query(from, DAY, null, null, new BigDecimal("5620"), null, null, null, 200, 0));
        long exactMs = (System.nanoTime() - t0) / 1_000_000;
        t0 = System.nanoTime();
        var unused = svc.search(new ScaleHistoryQueryService.Query(from, DAY, null, null, null, null, null, "unused", 200, 0));
        long unusedMs = (System.nanoTime() - t0) / 1_000_000;
        t0 = System.nanoTime();
        var plate = svc.byPlate("12", from, DAY, 200);
        long plateMs = (System.nanoTime() - t0) / 1_000_000;
        System.out.println("SCALE_SPEED rows=" + res.all() + " all=" + allMs + "ms exact=" + exactMs + "ms unused=" + unusedMs + "ms plate=" + plateMs + "ms");
        assertThat(res.all()).isGreaterThan(25_000);
        assertThat(res.rows()).hasSize(200);
        assertThat(exact.rows()).isNotEmpty().hasSizeLessThanOrEqualTo(200)
                .allSatisfy(r -> assertThat(r.value()).isEqualByComparingTo("5620"));
        assertThat(exact.total()).isLessThan(res.total());
        assertThat(unused.rows()).isNotEmpty().hasSizeLessThanOrEqualTo(200)
                .allSatisfy(r -> assertThat(r.status()).isEqualTo("UNUSED"));
        assertThat(unused.total()).isEqualTo(res.unused()).isLessThan(res.total());
        assertThat(plate.lines()).isNotEmpty().hasSizeLessThanOrEqualTo(200)
                .allSatisfy(l -> assertThat(l.plate()).isEqualTo("12"));
    }

    private ScaleTakeService useService(String truckStep) {
        ScaleSettingsService settings = Mockito.mock(ScaleSettingsService.class);
        Mockito.when(settings.get()).thenReturn(new ScaleSettingsService.Settings(false, true, null, new BigDecimal(truckStep)));
        return new ScaleTakeService(new ScaleReadingHub(new ScaleTestClock()), settings, jdbc);
    }

    private ScaleHistoryQueryService.Row rowOf(long id) {
        var q = new ScaleHistoryQueryService.Query(DAY, DAY, null, null, null, null, null, null, 200, 0);
        return svc.search(q).rows().stream().filter(r -> r.id() == id).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("履歴から入れる: 記録に残り・同じ読数は 2 行へ入らず・本人が戻すと未使用へ戻る")
    void useFromHistory() {
        ScaleTakeService takes = useService("10");
        long id = stable("5625", "09:00:00");
        var target = ScaleTakeService.Target.of("ref-1", null, 0, "gross");

        var first = takes.takeFromHistory(id, "suzuki", target);
        assertThat(first.ok()).isTrue();
        assertThat(first.value()).isEqualByComparingTo("5620");
        assertThat(rowOf(id).status()).isEqualTo("TAKEN_UNSAVED");
        // 第 3 条〔仮番〕: 書いた scale_takes の id を返す
        assertThat(first.takeId()).isNotNull();
        assertThat(jdbc.queryForObject("SELECT reading_seq FROM scale_takes WHERE id = ?", Long.class, first.takeId())).isEqualTo(id);

        assertThat(takes.takeFromHistory(id, "tanaka", target).code()).isEqualTo("TAKEN");
        assertThat(takes.undoFromHistory(id, "tanaka")).isFalse();
        assertThat(takes.undoFromHistory(id, "suzuki")).isTrue();
        assertThat(rowOf(id).status()).isEqualTo("UNUSED");
        assertThat(takes.takeFromHistory(id, "suzuki", target).ok()).isTrue();
    }

    @Test
    @DisplayName("画面の切れ目も同じ口径: 8 時に切れて 9:30 に伝票なら 8:00〜9:30。繋がったままなら言わない。朝の起動前に伝票が無ければ言わない")
    void gapsCountTailWithSlips() {
        stableOn(DAY.minusDays(1));
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at("07:30:00")), Timestamp.valueOf(at("08:00:00")));
        assertThat(svc.gaps(DAY, DAY)).isEmpty();
        slip("1234", "PRINTED", at("09:30:00"), "5620", "0");
        var g = svc.gaps(DAY, DAY).get(DAY);
        assertThat(g).hasSize(1);
        assertThat(g.get(0).from()).isEqualTo(at("08:00:00"));
        assertThat(g.get(0).to()).isEqualTo(at("09:30:00"));
        assertThat(g.get(0).minutes()).isEqualTo(90);

        jdbc.update("DELETE FROM scale_history_spans");
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at("09:00:00")), Timestamp.valueOf(at("09:30:00")));
        assertThat(svc.gaps(DAY, DAY)).as("朝 9 時起動・最初の伝票は 9:30").isEmpty();
    }

    @Test
    @DisplayName("夜通し繋いだ繋がりは日ごとに切って数える: ずっと繋がっていれば何も言わない・昼に 60 分切れたら 60 分のまま")
    void overnightSpanIsCutByDay() {
        stableOn(DAY.minusDays(1));
        slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at("18:00:00").minusDays(1)), Timestamp.valueOf(at("16:00:00")));
        assertThat(svc.gaps(DAY, DAY)).isEmpty();
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);

        jdbc.update("DELETE FROM scale_history_spans");
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?), ('truck', ?, ?)",
                Timestamp.valueOf(at("18:00:00").minusDays(1)), Timestamp.valueOf(at("10:00:00")),
                Timestamp.valueOf(at("11:00:00")), Timestamp.valueOf(at("16:00:00")));
        var g = svc.gaps(DAY, DAY).get(DAY);
        assertThat(g).hasSize(1);
        assertThat(g.get(0).minutes()).isEqualTo(60);
    }

    private void span(String from, String to) {
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at(from)), Timestamp.valueOf(at(to)));
    }

    @Test
    @DisplayName("作廃とテスト受付の伝票は営業の印にしない")
    void voidSlipIsNotBusiness() {
        stableOn(DAY.minusDays(1));
        slip("1234", "VOID", at("15:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
        long test = slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", test);
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
    }

    @Test
    @DisplayName("通知の分は営業時間で切る: 閉店後の伝票は 17 時まで・開店前に切れたら 8 時から")
    void alertClampsToOpenHours() {
        stableOn(DAY.minusDays(1));
        span("08:00:00", "15:00:00");
        slip("1234", "PRINTED", at("19:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("120 分"));

        Mockito.clearInvocations(notifications);
        jdbc.update("UPDATE scale_history_settings SET last_alert_day = NULL WHERE id = 1");
        jdbc.update("DELETE FROM scale_history_spans");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        span("06:00:00", "07:00:00");
        slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("420 分"));
    }

    @Test
    @DisplayName("朝の起動より前に伝票があれば開店から起動まで言う（起動が最後の伝票より遅くても最後の繋がりまで）。記録が始まった日は言わない")
    void headGapNeedsSlipBeforeFirstSpan() {
        stableOn(DAY.minusDays(1));
        span("10:00:00", "16:00:00");
        slip("1234", "PRINTED", at("08:30:00"), "5620", "0");
        slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("120 分"));

        Mockito.clearInvocations(notifications);
        jdbc.update("UPDATE scale_history_settings SET last_alert_day = NULL WHERE id = 1");
        jdbc.update("DELETE FROM scale_history_events");
        stableOn(DAY);
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
    }

    @Test
    @DisplayName("消した日は切れ目を足さない・回数が違っても知らせない。記録が始まった日は朝の分を言わない")
    void gapsAndAlertSkipPurgedDay() {
        stableOn(DAY.minusDays(1));
        slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        admin.purge(DAY, DAY, 0, "admin");
        jdbc.update("INSERT INTO scale_history_agent_counts (agent_uuid, day, source, count, updated_at) VALUES ('a', ?, 'truck', 5, ?)",
                java.sql.Date.valueOf(DAY), Timestamp.valueOf(at("09:00:00")));
        assertThat(svc.gaps(DAY, DAY)).isEmpty();
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
    }

    @Test
    @DisplayName("範囲を消すと回数の控えも消える。保存期限の自動削除も監査の行を残す")
    void purgeClearsCountsAndAudits() {
        stableOn(DAY.minusYears(2));
        jdbc.update("INSERT INTO scale_history_agent_counts (agent_uuid, day, source, count, updated_at) VALUES ('a', ?, 'truck', 5, ?)",
                java.sql.Date.valueOf(DAY.minusYears(2)), Timestamp.valueOf(at("09:00:00")));
        jdbc.update("UPDATE scale_history_settings SET retention_months = 12");
        admin.applyRetention();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_agent_counts", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_purges WHERE kind = 'RETENTION' AND actor = 'system'", Integer.class)).isEqualTo(1);
    }

    @Test
    @DisplayName("記録がまだ 1 件も無い間（秤旁の更新前）は伝票があっても言わない")
    void reconcileBeforeFirstRecord() {
        slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
    }

    private void stableOn(LocalDate day) {
        LocalDateTime t = day.atTime(9, 0);
        event("STABLE", "1000", t, t, t.plusSeconds(30));
    }

    @Test
    @DisplayName("営業中ずっと切れたまま夜を迎えたら知らせる（最後の繋がりから最後の伝票まで）。伝票の無い日は休みなので言わない")
    void reconcileTailGap() {
        stableOn(DAY.minusDays(1));
        // 休みの日: 繋がりも伝票も無い
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
        // 朝だけ繋がって、その後ずっと切れた。伝票は 15:00 まで切っていた
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at("08:00:00")), Timestamp.valueOf(at("09:00:00")));
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications); // 伝票が無い間は言わない
        slip("1234", "PRINTED", at("15:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("360 分"));
    }

    @Test
    @DisplayName("営業中に一度も繋がらなかった日も知らせる。最後の伝票の後に電源を落としただけなら言わない")
    void reconcileNoSpanAndEarlyOff() {
        stableOn(DAY.minusDays(1));
        slip("1234", "PRINTED", at("10:00:00"), "5620", "0");
        admin.reconcile();
        Mockito.verify(notifications).sendSlackMessage(Mockito.contains("120 分"));

        Mockito.clearInvocations(notifications);
        jdbc.update("UPDATE scale_history_settings SET last_alert_day = NULL WHERE id = 1");
        jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at) VALUES ('truck', ?, ?)",
                Timestamp.valueOf(at("08:00:00")), Timestamp.valueOf(at("10:05:00")));
        admin.reconcile();
        Mockito.verifyNoInteractions(notifications);
    }

    @Test
    @DisplayName("履歴から入れた行は入れた時刻に関係なく元の読数へ結ぶ。その時に載っていた同じ重さの車へ結ばない・日を跨いでも結ぶ")
    void historyTakeLinksToItsOwnReading() {
        ScaleTakeService takes = useService("10");
        LocalDateTime earlier = at("09:00:00").minusDays(1);
        long old = event("STABLE", "5620", earlier, earlier, earlier.plusSeconds(30)); // 前日の読数
        long now = stable("5620", "15:00:00"); // 入れた時にたまたま載っていた同じ重さ
        var r = takes.takeFromHistory(old, "suzuki", ScaleTakeService.Target.of("ref-h", null, 0, "gross"));
        assertThat(r.ok()).isTrue();
        jdbc.update("UPDATE scale_takes SET taken_at = ? WHERE boot_id = 'hist'", Timestamp.valueOf(at("15:00:10")));

        assertThat(only(now).status()).as("今の読数はまだ使われていない").isEqualTo("UNUSED");
        assertThat(takes.takeFromHistory(now, "suzuki", ScaleTakeService.Target.of("ref-i", null, 0, "tare")).ok())
                .as("今の読数は入れられる").isTrue();
        jdbc.update("UPDATE scale_takes SET discarded_at = ?, discarded_by = 'x' WHERE reading_seq = ?", Timestamp.valueOf(at("15:00:20")), now);

        long slipId = slip("1234", "PRINTED", at("15:01:00"), "5620", "0");
        jdbc.update("UPDATE scale_takes SET target_slip_id = ? WHERE boot_id = 'hist' AND reading_seq = ?", slipId, old);
        var line = svc.byPlate("1234", DAY, DAY, 10).lines().get(0);
        assertThat(line.gross().how()).isEqualTo("SCALE");
        assertThat(line.gross().readingId()).as("前日の元の読数").isEqualTo(old);
    }

    @Test
    @DisplayName("履歴から入れる: 止まらなかった値・もう取り入れた値・無い番号は断る")
    void useRefused() {
        ScaleTakeService takes = useService("10");
        long peak = event("PEAK", "3210", at("09:00:00"), at("09:00:05"), at("09:00:10"));
        long used = stable("4000", "09:10:00");
        take("4000", "4000", "gross", null, at("09:10:05"));
        assertThat(takes.takeFromHistory(peak, "a", null).code()).isEqualTo("UNSTABLE");
        assertThat(takes.takeFromHistory(used, "a", null).code()).isEqualTo("TAKEN");
        assertThat(takes.takeFromHistory(999_999L, "a", null).code()).isEqualTo("NO_READING");
    }

    private long stableOf(String bootId, long seq, String value, LocalDateTime started, LocalDateTime ended) {
        return jdbc.queryForObject("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, boot_id, reading_seq, agent_id) "
                        + "VALUES ('truck', 'STABLE', ?, ?, ?, ?, ?, ?, 'office') RETURNING id", Long.class,
                new BigDecimal(value), Timestamp.valueOf(started), Timestamp.valueOf(started), Timestamp.valueOf(ended), bootId, seq);
    }

    @Test
    @DisplayName("「直前」で取った読数（降りて 10 秒過ぎ）は履歴でも使用済み・履歴から 2 度入らない（#1586 Codex P2）")
    void aJustLeftTakeIsMatchedByItsReadingNotByTheClock() {
        ScaleTakeService takes = useService("10");
        long ev = stableOf("b-live", 77, "5620", at("09:00:00"), at("09:00:30"));
        // 降りてから 40 秒後に「直前」で取った —— 時刻の窓（±10 秒）の外
        jdbc.update("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, unit, channel, "
                + "taken_by, taken_at, target_ref, target_row, target_field, take_mode) VALUES ('truck', 'b-live', 77, 5620, 5620, 10, false, true, 'kg', 'PC', "
                + "'架空', ?, 'tab', 0, 'tare', 'JUST_LEFT')", Timestamp.valueOf(at("09:01:10")));
        assertThat(only(ev).status()).isEqualTo("TAKEN_UNSAVED");
        assertThat(takes.takeFromHistory(ev, "a", null).code()).isEqualTo("TAKEN");
        // 伝票の詳細でも、その格がどの読数から来たか言える
        long slipId = slip("1234", "SAVED", at("09:02:00"), "9000", "5620");
        jdbc.update("UPDATE scale_takes SET target_slip_id = ? WHERE take_mode = 'JUST_LEFT'", slipId);
        var line = svc.byPlate("1234", DAY, DAY, 10).lines().get(0);
        assertThat(line.tare().how()).isEqualTo("SCALE");
        assertThat(line.tare().readingId()).isEqualTo(ev);
        // 取り入れ方も言う（記録ページ「車が降りた後に取り入れ」・C2b）
        assertThat(line.tare().takeMode()).isEqualTo("JUST_LEFT");
        assertThat(only(ev).takeMode()).isEqualTo("JUST_LEFT");
        assertThat(tripOf(svc.trucks(DAY), slipId).tareTakeMode()).isEqualTo("JUST_LEFT");
        assertThat(tripOf(svc.trucks(DAY), slipId).grossTakeMode()).as("手打ちの総重量は何も言わない").isNull();
    }

    @Test
    @DisplayName("揺れ中の取り入れは同じ値の安定読数に結ばない（安定から取ったと偽らない）・格には「揺れ中」と出す")
    void aSwingTakeIsNotTiedToAStableReadingOfTheSameValue() {
        ScaleTakeService takes = useService("10");
        // 揺れの最多値 6170 を取った 5 秒後に、同じ 6170 で落ち着いた
        long ev = stableOf("b-live", 90, "6170", at("09:00:05"), at("09:00:30"));
        long slipId = slip("1234", "SAVED", at("09:02:00"), "6170", "0");
        jdbc.update("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, unit, channel, "
                + "taken_by, taken_at, target_ref, target_row, target_field, target_slip_id, take_mode) VALUES ('truck', 'b-live', -5, 6170, 6170, 10, false, true, 'kg', 'PC', "
                + "'架空', ?, 'tab', 0, 'gross', ?, 'UNSTABLE')", Timestamp.valueOf(at("09:00:00")), slipId);
        var line = svc.byPlate("1234", DAY, DAY, 10).lines().get(0);
        assertThat(line.gross().how()).isEqualTo("SCALE");
        assertThat(line.gross().takeMode()).isEqualTo("UNSTABLE");
        assertThat(line.gross().readingId()).as("安定読数に結ばない").isNull();
        assertThat(tripOf(svc.trucks(DAY), slipId).grossTakeMode()).isEqualTo("UNSTABLE");
        // 落ち着いた安定読数そのものはまだ誰も取っていない: 取り入れ済みと言わず、履歴から入れられる
        assertThat(only(ev).status()).isNotEqualTo("TAKEN_UNSAVED").isNotEqualTo("TAKEN");
        assertThat(only(ev).takeMode()).isNull();
        assertThat(takes.takeFromHistory(ev, "a", null).ok()).isTrue();
    }

    @Test
    @DisplayName("同じ重さを安定・揺れで 2 行に取っても、格に保存した take_id で取り入れ方を言い分ける（#1590 Codex P2）")
    void theSavedTakeIdDecidesTheModeOfEachCell() {
        long slipId = slip("1234", "SAVED", at("09:02:00"), "6170", "0");
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, gross_weight, empty_weight, net_weight, unit_price, amount) "
                + "VALUES (?, 2, '架空', '架空', 6170, 0, 0, 0, 0)", slipId);
        String sql = "INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, unit, channel, "
                + "taken_by, taken_at, target_ref, target_row, target_field, target_slip_id, take_mode) VALUES ('truck', 'b-live', ?, 6170, 6170, 10, false, true, 'kg', 'PC', "
                + "'架空', ?, 'tab', ?, 'gross', ?, ?) RETURNING id";
        // 2 行目は揺れで先に取り、1 行目は後から同じ 6170 を安定で取った（推定だけなら新しい安定が 2 行とも勝つ）
        long swing = jdbc.queryForObject(sql, Long.class, -7L, Timestamp.valueOf(at("09:00:00")), 1, slipId, "UNSTABLE");
        long steady = jdbc.queryForObject(sql, Long.class, 91L, Timestamp.valueOf(at("09:01:00")), 0, slipId, "STABLE");
        jdbc.update("UPDATE slip_items SET gross_scale_source = 'TRUCK', gross_scale_value = 6170, gross_scale_take_id = ? WHERE slip_id = ? AND line_no = 1", steady, slipId);
        jdbc.update("UPDATE slip_items SET gross_scale_source = 'TRUCK', gross_scale_value = 6170, gross_scale_take_id = ? WHERE slip_id = ? AND line_no = 2", swing, slipId);

        var lines = svc.byPlate("1234", DAY, DAY, 10).lines();
        assertThat(lines).hasSize(2);
        assertThat(lines.get(0).gross().how()).isEqualTo("SCALE");
        assertThat(lines.get(0).gross().takeMode()).as("1 行目は安定で取った").isNull();
        assertThat(lines.get(1).gross().how()).isEqualTo("SCALE");
        assertThat(lines.get(1).gross().takeMode()).as("2 行目は揺れで取った").isEqualTo("UNSTABLE");
    }

    @Test
    @DisplayName("履歴から入れた読数は「直前」でももう出さない・取れない／戻すとまた取れる（#1586 Codex P2 の逆向き）")
    void aHistoryTakeClosesTheJustLeftOfTheSameReading() {
        ScaleTestClock clock = new ScaleTestClock();
        ScaleReadingHub hub = new ScaleReadingHub(clock);
        ScaleSettingsService settings = Mockito.mock(ScaleSettingsService.class);
        Mockito.when(settings.get()).thenReturn(new ScaleSettingsService.Settings(false, true, null, new BigDecimal("10")));
        ScaleTakeService takes = new ScaleTakeService(hub, settings, jdbc);
        long s = hub.report("truck", new BigDecimal("5620"), true, "pc").seq();
        hub.report("truck", BigDecimal.ZERO, true, "pc"); // 車が降りた
        long ev = stableOf(hub.bootId(), s, "5620", at("09:00:00"), at("09:00:30"));
        assertThat(hub.justLeft("truck", clock.instant())).as("対照: 履歴から入れる前は出ている").isNotNull();

        assertThat(takes.takeFromHistory(ev, "suzuki", null).ok()).isTrue();
        assertThat(hub.justLeft("truck", clock.instant())).isNull();
        assertThat(takes.takeRecent(ScaleTakeService.Mode.JUST_LEFT, s, null, ScaleTakeService.Channel.PC, "suzuki", null).ok()).isFalse();

        assertThat(takes.undoFromHistory(ev, "suzuki")).isTrue();
        assertThat(hub.justLeft("truck", clock.instant())).as("戻したら直前の値はまた出る").isNotNull();
        assertThat(takes.takeRecent(ScaleTakeService.Mode.JUST_LEFT, s, null, ScaleTakeService.Channel.PC, "suzuki", null).ok()).isTrue();
    }

    @Test
    @DisplayName("開き直した伝票・取引履歴: take_id から取り入れ方を載せる（直前・揺れ中だけ・安定と take_id なしは null）")
    void reopenedSlipCarriesTheTakeModeOfItsCells() {
        long stable = takeRow("STABLE");
        long left = takeRow("JUST_LEFT");
        long sway = takeRow("UNSTABLE");
        SlipService slips = Mockito.mock(SlipService.class, Mockito.CALLS_REAL_METHODS);
        org.springframework.test.util.ReflectionTestUtils.setField(slips, "counterJdbc", jdbc);
        com.scrapmetalrecycling.dto.SlipItemDTO a = com.scrapmetalrecycling.dto.SlipItemDTO.builder().grossScaleTakeId(left).tareScaleTakeId(sway).build();
        com.scrapmetalrecycling.dto.SlipItemDTO b = com.scrapmetalrecycling.dto.SlipItemDTO.builder().grossScaleTakeId(stable).tareScaleTakeId(null).build();
        com.scrapmetalrecycling.dto.SlipItemDTO c = com.scrapmetalrecycling.dto.SlipItemDTO.builder().grossScaleTakeId(999_999L).build();
        slips.enrichScaleTakeModes(List.of(
                com.scrapmetalrecycling.dto.SlipDTO.builder().items(List.of(a, b)).build(),
                com.scrapmetalrecycling.dto.SlipDTO.builder().items(List.of(c)).build()));
        assertThat(a.getGrossScaleTakeMode()).isEqualTo("JUST_LEFT");
        assertThat(a.getTareScaleTakeMode()).isEqualTo("UNSTABLE");
        assertThat(b.getGrossScaleTakeMode()).as("安定は今までどおり何も言わない").isNull();
        assertThat(b.getTareScaleTakeMode()).isNull();
        assertThat(c.getGrossScaleTakeMode()).as("消えた取り入れ（掃除後）は null").isNull();
    }

    private long takeRow(String mode) {
        return jdbc.queryForObject("INSERT INTO scale_takes (source, boot_id, reading_seq, raw_value, taken_value, step, small_enabled_at, truck_enabled_at, unit, channel, "
                + "taken_by, taken_at, target_ref, target_row, target_field, take_mode) VALUES ('truck', 'b-x', ?, 5620, 5620, 10, false, true, 'kg', 'PC', "
                + "'架空', ?, 'tab', 0, 'gross', ?) RETURNING id", Long.class, (long) -mode.hashCode(), Timestamp.valueOf(at("09:00:00")), mode);
    }

    // ── 按车看（裁定 247〔仮番〕） ──

    private ScaleHistoryQueryService.TruckTrip tripOf(ScaleHistoryQueryService.TruckDay d, long slipId) {
        return d.trips().stream().filter(t -> t.slipIds().contains(slipId)).findFirst().orElseThrow();
    }

    private void pastTare(String plate, String tare, LocalDateTime when) {
        slip(plate, "SAVED", when, "9000", tare);
    }

    @Test
    @DisplayName("按车看: 同じ車の 2 回目は第 2 趟・進来と出去と卸了")
    void trucksTrips() {
        stable("5620", "09:00:00");
        stable("2000", "09:30:00");
        long s1 = slip("1234", "SAVED", at("09:31:00"), "5620", "2000");
        take("5620", "5620", "gross", s1, at("09:00:10"));
        take("2000", "2000", "tare", s1, at("09:30:10"));
        stable("6000", "11:00:00");
        long s2 = slip("1234", "SAVED", at("11:20:00"), "6000", "2100");
        take("6000", "6000", "gross", s2, at("11:00:10"));
        var d = svc.trucks(DAY);
        assertThat(d.trips()).hasSize(2);
        var t1 = tripOf(d, s1);
        assertThat(t1.tripNo()).isEqualTo(1);
        assertThat(t1.tripsOfPlate()).isEqualTo(2);
        assertThat(t1.gross()).isEqualByComparingTo("5620");
        assertThat(t1.tare()).isEqualByComparingTo("2000");
        assertThat(t1.net()).isEqualByComparingTo("3620");
        assertThat(t1.grossHow()).isEqualTo("SCALE");
        assertThat(t1.direction()).isEqualTo("IN");
        assertThat(t1.mismatch()).isFalse();
        assertThat(tripOf(d, s2).tripNo()).isEqualTo(2);
    }

    @Test
    @DisplayName("按车看: 同じ総重量の読数から入れた拆単は 1 行に単号を並べる・推定は畳まない")
    void trucksSplit() {
        stable("5620", "09:00:00");
        long a = slip("1234", "SAVED", at("09:31:00"), "5620", "0");
        long b = slip("1234", "SAVED", at("09:32:00"), "5620", "2000");
        take("5620", "5620", "gross", a, at("09:00:10"));
        take("5620", "5620", "gross", b, at("09:00:12"));
        stable("4000", "10:00:00");
        long g1 = slip("5555", "SAVED", at("10:01:00"), "4000", "0");
        long g2 = slip("5555", "SAVED", at("10:02:00"), "4000", "0");
        var d = svc.trucks(DAY);
        var t = tripOf(d, a);
        assertThat(t.slipIds()).containsExactly(a, b);
        assertThat(t.tare()).isEqualByComparingTo("2000");
        assertThat(t.tripsOfPlate()).isEqualTo(1);
        assertThat(tripOf(d, g1).slipIds()).containsExactly(g1);
        assertThat(tripOf(d, g2).slipIds()).containsExactly(g2);
    }

    @Test
    @DisplayName("按车看: 車号 0 は車番なし（null）で単号ごと・趟を数えない。作廃は出さない")
    void trucksPlateZero() {
        long a = slip("0", "SAVED", at("09:00:00"), "3000", "1000");
        long b = slip("0", "SAVED", at("10:00:00"), "3500", "1000");
        slip("1234", "VOID", at("10:00:00"), "8000", "1000");
        var d = svc.trucks(DAY);
        assertThat(d.trips()).hasSize(2);
        assertThat(tripOf(d, a).plate()).isNull();
        assertThat(tripOf(d, b).tripNo()).isEqualTo(1);
    }

    @Test
    @DisplayName("按车看: 秤から入れたあと手で変えた格があれば対不上・数える")
    void trucksMismatch() {
        stable("5620", "09:00:00");
        long s = slip("1234", "SAVED", at("09:31:00"), "5600", "0");
        take("5620", "5620", "gross", s, at("09:00:10"));
        jdbc.update("UPDATE scale_takes SET target_row = 0");
        var d = svc.trucks(DAY);
        assertThat(tripOf(d, s).mismatch()).isTrue();
        assertThat(tripOf(d, s).grossHow()).isEqualTo("EDITED");
        // 「伝票 5,600／秤 5,620」と言うための元の読数
        assertThat(tripOf(d, s).gross()).isEqualByComparingTo("5600");
        assertThat(tripOf(d, s).grossReading()).isEqualByComparingTo("5620");
        assertThat(tripOf(d, s).tareReading()).isNull();
        assertThat(d.mismatch()).isEqualTo(1);
    }

    @Test
    @DisplayName("空車偏軽: 直近 10 回の空車の中位数より 100kg 以上軽い。ちょうど 99kg は印なし")
    void trucksLightTare() {
        LocalDateTime base = LocalDateTime.parse("2026-10-01T09:00:00");
        // それより前の 5 回の 1000 は直近 10 回から外れる（入れば中位数が 1995 に下がり印が消える）
        for (int i = 0; i < 5; i++) pastTare("1234", "1000", base.minusDays(5 - i));
        String[] tares = {"2000", "2010", "1990", "2020", "1980", "2000", "2005", "1995", "2000", "2000"};
        for (int i = 0; i < tares.length; i++) pastTare("1234", tares[i], base.plusDays(i + 1));
        long light = slip("1234", "SAVED", at("09:00:00"), "6000", "1900");
        pastTare("7777", "2000", base);
        pastTare("7777", "2000", base.plusDays(1));
        pastTare("7777", "2000", base.plusDays(2));
        long ok = slip("7777", "SAVED", at("10:00:00"), "6000", "1901");
        var d = svc.trucks(DAY);
        var t = tripOf(d, light);
        assertThat(t.usualTare()).isEqualByComparingTo("2000");
        assertThat(t.lightTare()).isTrue();
        assertThat(tripOf(d, ok).usualTare()).isEqualByComparingTo("2000");
        assertThat(tripOf(d, ok).lightTare()).isFalse();
        assertThat(d.lightTare()).isEqualTo(1);
    }

    @Test
    @DisplayName("空車偏軽: 来たのが 3 回未満の車は比べない・同じ日のあとの趟は前の趟だけと比べる")
    void trucksLightTareNeedsHistory() {
        LocalDateTime base = LocalDateTime.parse("2026-10-01T09:00:00");
        pastTare("1234", "2000", base);
        pastTare("1234", "2000", base.plusDays(1));
        long s = slip("1234", "SAVED", at("09:00:00"), "6000", "1000");
        slip("1234", "SAVED", at("11:00:00"), "6000", "2000");
        var d = svc.trucks(DAY);
        assertThat(tripOf(d, s).usualTare()).isNull();
        assertThat(tripOf(d, s).lightTare()).isFalse();
        assertThat(d.lightTare()).isEqualTo(0);
    }

    @Test
    @DisplayName("按车看: 伝票の付かない 700kg 以上の安定読数だけ unslipped に出す")
    void trucksUnslipped() {
        long heavy = stable("700", "09:00:00");
        stable("699", "09:10:00");
        stable("5620", "09:20:00");
        long s = slip("1234", "SAVED", at("09:31:00"), "5620", "0");
        take("5620", "5620", "gross", s, at("09:20:10"));
        var d = svc.trucks(DAY);
        assertThat(d.unslipped()).extracting(ScaleHistoryQueryService.Row::id).containsExactly(heavy);
        assertThat(svc.trucks(DAY.plusDays(1)).trips()).isEmpty();
    }

    @Test
    @DisplayName("对不上: 中の行の総重量を手で変えても印が付く（最初の総重量・最後の皮重だけを見ない）")
    void trucksMismatchMiddleLine() {
        stable("5620", "09:00:00");
        stable("3000", "09:10:00");
        long s = slip("1234", "SAVED", at("09:31:00"), "5620", "0");
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, gross_weight, empty_weight, net_weight, unit_price, amount) "
                + "VALUES (?, 2, '架空', '架空', 2990, 0, 0, 0, 0)", s);
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, gross_weight, empty_weight, net_weight, unit_price, amount) "
                + "VALUES (?, 3, '架空', '架空', 0, 2000, 0, 0, 0)", s);
        take("5620", "5620", "gross", s, at("09:00:10"));
        take("3000", "3000", "gross", s, at("09:10:10"));
        jdbc.update("UPDATE scale_takes SET target_row = 1 WHERE raw_value = 3000");
        var d = svc.trucks(DAY);
        var t = tripOf(d, s);
        assertThat(t.grossHow()).isEqualTo("SCALE");
        assertThat(t.mismatch()).isTrue();
        assertThat(d.mismatch()).isEqualTo(1);
    }

    @Test
    @DisplayName("空車偏軽: 過去の拆単（同じ日・同じ最初の総重量）は一趟と数え、途中の皮重は使わない")
    void trucksLightTarePastSplitIsOneTrip() {
        LocalDateTime base = LocalDateTime.parse("2026-10-01T09:00:00");
        // 1 回の来車を 3 枚に拆単: 3 趟とは数えない → 比べない
        pastTare("1234", "5000", base);
        pastTare("1234", "5000", base.plusMinutes(1));
        pastTare("1234", "2000", base.plusMinutes(2));
        long s = slip("1234", "SAVED", at("09:00:00"), "6000", "1000");
        assertThat(tripOf(svc.trucks(DAY), s).usualTare()).isNull();
        // 別の日に 2 回来れば 3 趟。拆単の趟の皮重は最後の 2000（途中の 5000 ではない）
        pastTare("1234", "2000", base.plusDays(1));
        pastTare("1234", "2000", base.plusDays(2));
        assertThat(tripOf(svc.trucks(DAY), s).usualTare()).isEqualByComparingTo("2000");
    }

    private void line(long slipId, int lineNo, String gross, String tare) {
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, gross_weight, empty_weight, net_weight, unit_price, amount) "
                + "VALUES (?, ?, '架空', '架空', ?, ?, 0, 0, 0)", slipId, lineNo, new BigDecimal(gross), new BigDecimal(tare));
    }

    @Test
    @DisplayName("按车看: 1 行目が小物（1.5kg・皮重なし）でも、進来は大秤から入れた総重量の行（本番 11-11 の「卸了 -4,678.5」）")
    void trucksGrossSkipsSmallFirstLine() {
        stable("4830", "16:27:00");
        stable("4680", "16:29:00");
        long s = slip("1234", "SAVED", at("16:30:00"), "1.5", "0");
        line(s, 2, "4830", "4680");
        line(s, 3, "2.5", "0");
        take("4830", "4830", "gross", s, at("16:27:10"));
        take("4680", "4680", "tare", s, at("16:29:10"));
        jdbc.update("UPDATE scale_takes SET target_row = 1 WHERE target_slip_id = ?", s);
        var t = tripOf(svc.trucks(DAY), s);
        assertThat(t.gross()).isEqualByComparingTo("4830");
        assertThat(t.grossHow()).isEqualTo("SCALE");
        assertThat(t.net()).isEqualByComparingTo("150");
    }

    @Test
    @DisplayName("按车看: 手で打った伝票でも、1 行目の小物より皮重を上回る総重量の行を進来にする")
    void trucksGrossSkipsSmallFirstLineTyped() {
        long s = slip("1234", "SAVED", at("16:30:00"), "1.5", "0");
        line(s, 2, "4830", "4680");
        var t = tripOf(svc.trucks(DAY), s);
        assertThat(t.gross()).isEqualByComparingTo("4830");
        assertThat(t.net()).isEqualByComparingTo("150");
    }

    @Test
    @DisplayName("按车看: 1 行目の総重量が手打ち・2 行目が大秤（荷下ろし途中の値）でも、進来は 1 行目（A/A2 #1575: 大秤の格を先に取ると 8000 になった）")
    void trucksGrossKeepsTypedFirstLineOverLaterScaleCell() {
        stable("8000", "16:27:00");
        stable("6000", "16:29:00");
        long s = slip("1234", "SAVED", at("16:30:00"), "10000", "8000");
        line(s, 2, "8000", "6000");
        take("8000", "8000", "gross", s, at("16:27:10"));
        take("6000", "6000", "tare", s, at("16:29:10"));
        jdbc.update("UPDATE scale_takes SET target_row = 1 WHERE target_slip_id = ?", s);
        var t = tripOf(svc.trucks(DAY), s);
        assertThat(t.gross()).isEqualByComparingTo("10000");
        assertThat(t.net()).isEqualByComparingTo("4000");
    }

    @Test
    @DisplayName("按车看: 1 行目の小物の格に取り入れの記録が残っていても（値を 1.5 に直した＝EDITED）、進来は皮重を上回る行")
    void trucksGrossSkipsSmallFirstLineEvenWhenItsCellWasTakenThenEdited() {
        stable("4830", "16:27:00");
        long s = slip("1234", "SAVED", at("16:30:00"), "1.5", "0");
        line(s, 2, "4830", "4680");
        take("4830", "4830", "gross", s, at("16:27:10"));   // target_row = 0（1 行目）のまま
        var t = tripOf(svc.trucks(DAY), s);
        assertThat(t.gross()).isEqualByComparingTo("4830");
        assertThat(t.net()).isEqualByComparingTo("150");
    }

    @Test
    @DisplayName("按车看: まだ皮重が無い（場内の車）なら、1 行目の小物の手打ちより大秤から入れた総重量の格を進来にする")
    void trucksGrossPrefersScaleCellWhileThereIsNoTareYet() {
        stable("4830", "16:27:00");
        long s = slip("1234", "SAVED", at("16:30:00"), "1.5", "0");
        line(s, 2, "4830", "0");
        take("4830", "4830", "gross", s, at("16:27:10"));
        jdbc.update("UPDATE scale_takes SET target_row = 1 WHERE target_slip_id = ?", s);
        var t = tripOf(svc.trucks(DAY), s);
        assertThat(t.gross()).isEqualByComparingTo("4830");
        assertThat(t.grossHow()).isEqualTo("SCALE");
    }

    @Test
    @DisplayName("空車偏軽: 過去の拆単で 1 行目が小物でも、同じ総重量の伝票は一趟に畳む")
    void trucksPastSplitSmallFirstLineIsOneTrip() {
        LocalDateTime base = LocalDateTime.parse("2026-10-01T09:00:00");
        // 1 回の来車を 3 枚に拆単。うち 1 枚は 1 行目が小物
        pastTare("1234", "5000", base);
        long mid = slip("1234", "SAVED", base.plusMinutes(1), "1.5", "0");
        line(mid, 2, "9000", "5000");
        pastTare("1234", "2000", base.plusMinutes(2));
        pastTare("1234", "2000", base.plusDays(1));
        long s = slip("1234", "SAVED", at("09:00:00"), "6000", "1000");
        // 2 趟しか無い → 比べない（小物の行を総重量と見ると 3 趟に数えてしまう）
        assertThat(tripOf(svc.trucks(DAY), s).usualTare()).isNull();
    }

    // ── 絞り込み用の客・日付の範囲（裁定 248〔仮番〕） ──

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers (name) VALUES (?) RETURNING id", Long.class, name);
    }

    @Test
    @DisplayName("按车看: 趟はその最初の伝票の客（id と伝票に写した名前）を持つ。客 id の無い伝票は名前だけ")
    void trucksCustomer() {
        long c = customer("架空商店");
        long a = slip("1234", "SAVED", at("09:31:00"), "5620", "2000");
        jdbc.update("UPDATE slips SET customer_id = ?, customer_name = '架空商店（当時）' WHERE id = ?", c, a);
        long b = slip("5555", "SAVED", at("10:00:00"), "4000", "1000");
        var d = svc.trucks(DAY);
        assertThat(tripOf(d, a).customerId()).isEqualTo(c);
        assertThat(tripOf(d, a).customerName()).as("主档でなく伝票の写し").isEqualTo("架空商店（当時）");
        assertThat(tripOf(d, b).customerId()).isNull();
        assertThat(tripOf(d, b).customerName()).isEqualTo("架空");
    }

    @Test
    @DisplayName("按车看の範囲: 両端を含み新しい日から・逆の指定は入れ替える・長すぎれば終わりの 31 日だけで clamped")
    void trucksRange() {
        slip("1234", "SAVED", at("09:00:00"), "3000", "1000");
        slip("1234", "SAVED", at("09:00:00").minusDays(2), "3000", "1000");
        slip("1234", "SAVED", at("09:00:00").minusDays(31), "3000", "1000");
        var r = svc.trucksRange(DAY, DAY.minusDays(2));
        assertThat(r.clamped()).isFalse();
        assertThat(r.days()).extracting(ScaleHistoryQueryService.TruckDay::day).containsExactly(DAY, DAY.minusDays(1), DAY.minusDays(2));
        assertThat(r.days()).extracting(x -> x.trips().size()).containsExactly(1, 0, 1);

        var exact = svc.trucksRange(DAY.minusDays(30), DAY);
        assertThat(exact.clamped()).as("ちょうど 31 日は切らない").isFalse();
        assertThat(exact.days()).hasSize(31);

        var big = svc.trucksRange(DAY.minusDays(31), DAY);
        assertThat(big.clamped()).isTrue();
        assertThat(big.from()).isEqualTo(DAY.minusDays(30));
        assertThat(big.days()).hasSize(31);
        assertThat(big.days().get(30).day()).isEqualTo(DAY.minusDays(30));
        assertThat(big.days().stream().mapToInt(x -> x.trips().size()).sum()).as("32 日前の伝票は入らない").isEqualTo(2);
    }

    // ── 秤の上の車のナンバー（V231〔仮番〕・大王 2026-11-24） ──

    private static ScalePlate solid(String no) {
        return new ScalePlate(ScalePlate.State.SOLID, no, "なにわ", "100", "あ", true, 2, "TRUCK", 9L);
    }

    private static ScalePlate of(ScalePlate.State st, String no) {
        return new ScalePlate(st, no, null, null, null, false, no == null ? 0 : 1, null, null);
    }

    @SuppressWarnings("unchecked")
    private ScalePlateSnapshotService snapshot(ScalePlateLookup lookup) {
        org.springframework.beans.factory.ObjectProvider<ScalePlateLookup> p = Mockito.mock(org.springframework.beans.factory.ObjectProvider.class);
        Mockito.when(p.getIfAvailable()).thenReturn(lookup);
        return new ScalePlateSnapshotService(jdbc, hub, p);
    }

    private void cam(long eventId, ScalePlate p) {
        new ScalePlateSnapshotService(jdbc, hub, null).write(eventId, p, at("09:59:00"));
    }

    @Test
    @DisplayName("ナンバー記録: 700kg 以上の大秤の安定読数だけを、止まってから 60 秒後に聞く。人の歩き・PEAK・今の読数は聞かない")
    void plateSnapshotPicksHeavyStableOnly() {
        long truck = event("STABLE", "5620", at("08:59:40"), at("09:00:00"), at("09:00:30"));
        long person = stable("70", "09:01:00");
        long edge = stable("700", "09:02:00");
        event("PEAK", "6000", at("09:03:00"), at("09:03:00"), at("09:03:05"));
        long fresh = stable("5000", "09:59:30");
        List<LocalDateTime[]> asked = new java.util.ArrayList<>();
        int n = snapshot((t, trip) -> { asked.add(new LocalDateTime[] {t, trip}); return solid("1234"); }).sweep();
        assertThat(n).isEqualTo(2);
        assertThat(asked.get(0)).containsExactly(at("09:00:00"), at("08:59:40"));
        assertThat(only(truck).cam().plateNo()).isEqualTo("1234");
        assertThat(only(truck).cam().state()).isEqualTo("SOLID");
        assertThat(only(edge).cam()).as("ちょうど 700kg は車").isNotNull();
        assertThat(only(person).cam()).as("人の歩きは車に結ばない").isNull();
        assertThat(only(fresh).cam()).as("止まって 30 秒はまだ聞かない").isNull();
    }

    @Test
    @DisplayName("ナンバー記録: 待読は間を空けて聞き直し、確定した答えは上書きしない。照会が落ちても待読で残す")
    void plateSnapshotRetriesUnreadOnly() {
        long a = stable("5620", "09:00:00");
        long b = stable("4000", "09:10:00");
        long c = stable("3000", "09:20:00");
        int[] calls = {0};
        snapshot((t, trip) -> {
            calls[0]++;
            if (t.equals(at("09:00:00"))) return ScalePlate.unread();
            if (t.equals(at("09:10:00"))) return of(ScalePlate.State.UNPLATED, null);
            throw new IllegalStateException("yard down");
        }).sweep();
        assertThat(only(a).cam().state()).isEqualTo("UNREAD");
        assertThat(only(b).cam().state()).isEqualTo("UNPLATED");
        assertThat(only(c).cam().state()).as("照会の失敗は待読").isEqualTo("UNREAD");
        assertThat(calls[0]).isEqualTo(3);

        // 1 分経たないうちは聞き直さない（checked_at = 10:00、attempts = 1）
        assertThat(snapshot((t, trip) -> solid("1234")).sweep()).isZero();

        jdbc.update("UPDATE scale_history_plates SET checked_at = checked_at - INTERVAL '61 seconds'");
        assertThat(snapshot((t, trip) -> solid("1234")).sweep()).as("待読の 2 件だけ").isEqualTo(2);
        assertThat(only(a).cam().plateNo()).isEqualTo("1234");
        assertThat(only(b).cam().state()).as("確定（板なし）は上書きしない").isEqualTo("UNPLATED");
        assertThat(jdbc.queryForObject("SELECT attempts FROM scale_history_plates WHERE event_id = ?", Integer.class, a)).isEqualTo(2);

        // SOLID になった後に待読が来ても戻さない
        cam(a, ScalePlate.unread());
        assertThat(only(a).cam().state()).isEqualTo("SOLID");
    }

    @Test
    @DisplayName("ナンバー記録: 照会先（車牌窓の scaleAt）が無ければ何もしない・5 桁の番号は切らずに捨てる")
    void plateSnapshotInertWithoutLookupAndDropsLongPlate() {
        long a = stable("5620", "09:00:00");
        assertThat(snapshot(null).sweep()).isZero();
        assertThat(only(a).cam()).isNull();
        snapshot((t, trip) -> solid("12345")).sweep();
        assertThat(only(a).cam().state()).isEqualTo("SOLID");
        assertThat(only(a).cam().plateNo()).as("切ると別の車の番号になる").isNull();
    }

    @Test
    @DisplayName("カメラの車番で引く: 伝票の無い読数も出る・WEAK も出る・待読と板なしは出ない・期間の外は出ない")
    void byCamPlate() {
        long a = stable("5620", "09:00:00");
        long b = stable("4000", "09:10:00");
        long c = stable("3000", "09:20:00");
        long d = event("STABLE", "3100", at("09:00:00").minusDays(3), at("09:00:00").minusDays(3), null);
        cam(a, solid("1234"));
        cam(b, of(ScalePlate.State.WEAK, "1234"));
        cam(c, ScalePlate.unread());
        cam(d, solid("1234"));
        var rows = svc.byCamPlate("1234", DAY, DAY, 200);
        assertThat(rows).extracting(ScaleHistoryQueryService.Row::id).containsExactly(b, a);
        assertThat(rows.get(1).cam().region()).isEqualTo("なにわ");
        assertThat(svc.byCamPlate("9999", DAY, DAY, 200)).isEmpty();
    }

    @Test
    @DisplayName("カメラの車番で引く: 残した「0123」「・123」も 123 で引ける（samePlate と同じ数字だけの口径）・数字の無い語は 0 件")
    void byCamPlateNormalizesDigits() {
        long a = stable("5620", "09:00:00");
        long b = stable("4000", "09:10:00");
        long c = stable("3000", "09:20:00");
        cam(a, solid("0123"));
        cam(b, solid("・123"));
        cam(c, solid("1230"));
        assertThat(svc.byCamPlate("123", DAY, DAY, 200)).extracting(ScaleHistoryQueryService.Row::id).containsExactly(b, a);
        assertThat(svc.byCamPlate("0123", DAY, DAY, 200)).extracting(ScaleHistoryQueryService.Row::id).containsExactly(b, a);
        assertThat(svc.byCamPlate("・", DAY, DAY, 200)).isEmpty();
    }

    @Test
    @DisplayName("按车看: 伝票の車番とカメラ（SOLID）の車番が違えば plateDiff・数える。WEAK・待読・一致（0 埋め・「・」）は黙る")
    void trucksPlateDiff() {
        long e1 = stable("5620", "09:00:00");
        long s1 = slip("1234", "SAVED", at("09:31:00"), "5620", "0");
        take("5620", "5620", "gross", s1, at("09:00:10"));
        cam(e1, solid("5678"));

        long e2 = stable("4000", "09:10:00");
        long s2 = slip("1111", "SAVED", at("09:32:00"), "4000", "0");
        take("4000", "4000", "gross", s2, at("09:10:10"));
        cam(e2, of(ScalePlate.State.WEAK, "2222"));

        long e3 = stable("3000", "09:20:00");
        long s3 = slip("0123", "SAVED", at("09:33:00"), "3000", "0");
        take("3000", "3000", "gross", s3, at("09:20:10"));
        cam(e3, solid("・123"));

        var d = svc.trucks(DAY);
        assertThat(tripOf(d, s1).plateDiff()).isTrue();
        assertThat(tripOf(d, s1).grossCam().plateNo()).isEqualTo("5678");
        assertThat(tripOf(d, s2).plateDiff()).as("WEAK では言わない").isFalse();
        assertThat(tripOf(d, s2).grossCam().state()).isEqualTo("WEAK");
        assertThat(tripOf(d, s3).plateDiff()).as("0123 と ・123 は同じ車").isFalse();
        assertThat(d.plateDiff()).isEqualTo(1);
    }

    @Test
    @DisplayName("按车看: 推定（GUESS）の格は同じ重さの別の車を拾い得るのでカメラを結ばない")
    void trucksGuessCellHasNoCam() {
        long e = stable("5620", "09:00:00");
        long s = slip("1234", "SAVED", at("09:31:00"), "5620", "0");
        cam(e, solid("5678"));
        var t = tripOf(svc.trucks(DAY), s);
        assertThat(t.grossHow()).isEqualTo("GUESS");
        assertThat(t.grossCam()).isNull();
        assertThat(t.plateDiff()).isFalse();
    }

    @Test
    @DisplayName("記録頁の札（裁定 347〔仮番〕）: カメラの行は読んだ経路 source を返す。来場＝YARD・看车牌／F8＝F8（撮った時刻つき）・先読み＝PREFETCH。読数の一覧と按车看の両方")
    void camCarriesLookSource() {
        long yard = stable("5620", "09:00:00");
        cam(yard, solid("1234"));
        long f8 = stable("6100", "09:10:00");
        long pre = stable("7300", "09:20:00");
        ScalePlateLookBinder binder = new ScalePlateLookBinder(jdbc);
        assertThat(binder.bind(new ScalePlateLookBinder.Plate("SOLID", "5678", "なにわ", "100", "あ", true, 2, "F8", at("09:10:10")),
                at("09:10:20"))).isEqualTo(1);
        assertThat(binder.bind(new ScalePlateLookBinder.Plate("WEAK", "9012", null, null, null, false, 1, "PREFETCH", at("09:20:05")),
                at("09:20:20"))).isEqualTo(1);

        assertThat(only(yard).cam().source()).isEqualTo("YARD");
        assertThat(only(yard).cam().lookTakenAt()).as("来場の自動読みは撮った時刻を持たない").isNull();
        assertThat(only(f8).cam().source()).isEqualTo("F8");
        assertThat(only(f8).cam().lookTakenAt()).isEqualTo(at("09:10:10"));
        assertThat(only(pre).cam().source()).isEqualTo("PREFETCH");

        long s = slip("5678", "SAVED", at("09:31:00"), "6100", "0");
        take("6100", "6100", "gross", s, at("09:10:30"));
        assertThat(tripOf(svc.trucks(DAY), s).grossCam().source()).as("按车看の趟にも同じ source").isEqualTo("F8");
    }

    @Test
    @DisplayName("読数を日付で消すとナンバーも一緒に消える")
    void plateCascadesWithEvent() {
        long a = stable("5620", "09:00:00");
        cam(a, solid("1234"));
        jdbc.update("DELETE FROM scale_history_events WHERE id = ?", a);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_plates", Integer.class)).isZero();
    }

    @Test
    @DisplayName("開単頁の格の車: 取り入れ → 読数 → ナンバー。待読は UNREAD・読数に結べない取り入れと記録の無い読数は state なし・知らない番号は返さない")
    void takePlates() {
        long e1 = stable("5620", "09:00:00");
        long e2 = stable("3180", "09:20:00");
        long e3 = stable("4410", "09:40:00");
        take("5620", "5620", "gross", null, at("09:00:10"));
        take("3180", "3180", "tare", null, at("09:20:10"));
        take("4410", "4410", "gross", null, at("09:40:10"));
        take("999", "999", "gross", null, at("09:50:00"));
        cam(e1, solid("1234"));
        cam(e2, ScalePlate.unread());
        List<Long> ids = jdbc.queryForList("SELECT id FROM scale_takes ORDER BY taken_at", Long.class);
        var out = svc.takePlates(new java.util.ArrayList<>(List.of(ids.get(0), ids.get(1), ids.get(2), ids.get(3), 987654L)));
        assertThat(out).hasSize(4);
        var byTake = out.stream().collect(java.util.stream.Collectors.toMap(ScaleHistoryQueryService.TakePlate::takeId, p -> p));
        assertThat(byTake.get(ids.get(0)).eventId()).isEqualTo(e1);
        assertThat(byTake.get(ids.get(0)).state()).isEqualTo("SOLID");
        assertThat(byTake.get(ids.get(0)).plateNo()).isEqualTo("1234");
        assertThat(byTake.get(ids.get(0)).region()).isEqualTo("なにわ");
        assertThat(byTake.get(ids.get(1)).state()).isEqualTo("UNREAD");
        assertThat(byTake.get(ids.get(1)).plateNo()).isNull();
        assertThat(byTake.get(ids.get(2)).eventId()).as("読数はあるがナンバーの記録がまだ").isEqualTo(e3);
        assertThat(byTake.get(ids.get(2)).state()).isNull();
        assertThat(byTake.get(ids.get(3)).eventId()).as("同じ重さの読数が無い取り入れ").isNull();
        assertThat(byTake.get(ids.get(3)).state()).isNull();
        assertThat(svc.takePlates(List.of())).isEmpty();
    }

    @Test
    @DisplayName("開単頁の格の車: 揺れ中の取り入れは同じ値の安定読数があっても結ばない（安定から取ったと偽らない）")
    void takePlatesUnstableNotLinked() {
        long e = stable("5620", "09:00:00");
        take("5620", "5620", "gross", null, at("09:00:10"));
        jdbc.update("UPDATE scale_takes SET take_mode = 'UNSTABLE'");
        cam(e, solid("1234"));
        long id = jdbc.queryForObject("SELECT id FROM scale_takes", Long.class);
        var p = svc.takePlates(List.of(id)).get(0);
        assertThat(p.eventId()).isNull();
        assertThat(p.plateNo()).isNull();
    }

    @Test
    @DisplayName("ふだんの空車: 3 趟以上で 幅（最小〜最大）と中位数・2 趟は出さない・車番 0／空は出さない・今の伝票は数えない")
    void usualTareOf() {
        LocalDateTime base = LocalDateTime.parse("2026-10-01T09:00:00");
        pastTare("1234", "2000", base);
        pastTare("1234", "2010", base.plusDays(1));
        long mine = slip("1234", "SAVED", base.plusDays(2), "9000", "1990");
        var u = svc.usualTareOf("1234", null);
        assertThat(u.samples()).isEqualTo(3);
        assertThat(u.min()).isEqualByComparingTo("1990");
        assertThat(u.max()).isEqualByComparingTo("2010");
        assertThat(u.median()).isEqualByComparingTo("2000");
        assertThat(svc.usualTareOf("1234", mine)).as("今の伝票を除くと 2 趟").isNull();
        pastTare("5555", "2000", base);
        pastTare("5555", "2000", base.plusDays(1));
        assertThat(svc.usualTareOf("5555", null)).isNull();
        pastTare("0", "2000", base);
        pastTare("0", "2000", base.plusDays(1));
        pastTare("0", "2000", base.plusDays(2));
        assertThat(svc.usualTareOf("0", null)).as("車番 0 は買主の登録で車ではない").isNull();
        assertThat(svc.usualTareOf(" ", null)).isNull();
    }

    @Test
    @DisplayName("ナンバー記録: 待読の聞き直しが 50 件を超えていても、まだ行の無い新しい読数を先に書く（2026-11-29 配布直後に後ろへ回った）")
    void plateSnapshotNewReadingsFirst() {
        for (int i = 0; i < 55; i++) {
            long e = event("STABLE", "5000", at("08:00:00").plusMinutes(i), at("08:00:00").plusMinutes(i), at("08:00:30").plusMinutes(i));
            cam(e, ScalePlate.unread());
        }
        jdbc.update("UPDATE scale_history_plates SET checked_at = checked_at - INTERVAL '2 hours'");
        long fresh = stable("6000", "09:30:00");
        snapshot((t, trip) -> ScalePlate.unread()).sweep();
        assertThat(only(fresh).cam()).as("新しい読数が今回のうちに書かれる").isNotNull();
    }

    @Test
    @DisplayName("ナンバー記録: 1 件の書き込みが落ちても、残りの読数は今回のうちに書く")
    void plateSnapshotWriteFailureIsolated() {
        long a = stable("5620", "09:00:00");
        long b = stable("4000", "09:10:00");
        ScalePlateSnapshotService s = Mockito.spy(snapshot((t, trip) -> solid("1234")));
        Mockito.doThrow(new org.springframework.dao.DataIntegrityViolationException("x"))
                .when(s).write(Mockito.eq(a), Mockito.any(), Mockito.any());
        assertThat(s.sweep()).isEqualTo(1);
        assertThat(only(a).cam()).isNull();
        assertThat(only(b).cam().plateNo()).isEqualTo("1234");
    }

    // ── 重さの動き（V239〔仮番〕） ──

    /** 記録機の時計が skewMs 遅れているときの読数（直した時刻で残り、agent の時計は trip − skew） */
    private long journaled(String agent, LocalDateTime trip, long startMs, long endMs, int skewMs) {
        return journaled("STABLE", agent, trip, startMs, endMs, skewMs);
    }

    private long journaled(String kind, String agent, LocalDateTime trip, long startMs, long endMs, int skewMs) {
        return jdbc.queryForObject("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, agent_id, agent_uuid, agent_uid, clock_skew_ms) "
                        + "VALUES ('truck', ?, 6750, ?, ?, ?, 'office', ?, ?, ?) RETURNING id", Long.class, kind, Timestamp.valueOf(trip),
                Timestamp.valueOf(trip.plusNanos(startMs * 1_000_000)), Timestamp.valueOf(trip.plusNanos(endMs * 1_000_000)), agent, nextSeq++, skewMs);
    }

    private void curve(String agent, LocalDateTime start, LocalDateTime end, long skewMs) {
        jdbc.update("INSERT INTO scale_history_curves (source, trip_started_at, ended_at, points, agent_uuid, agent_uid, agent_trip_ms) "
                        + "VALUES ('truck', ?, ?, '[[0,3000],[2000,6750],[60000,0]]', ?, ?, ?)", Timestamp.valueOf(start), Timestamp.valueOf(end), agent, nextSeq++,
                start.atZone(java.time.ZoneId.of("Asia/Tokyo")).toInstant().toEpochMilli() - skewMs);
    }

    @Test
    @DisplayName("重さの動き: 同じ記録機の同じ乗り降りだけに結ぶ。時計のずれを量り直していても外れない")
    void curveOfReading() {
        LocalDateTime trip = at("10:12:04").plusNanos(123_000_000);
        long ev = journaled("a", trip, 2000, 58_000, 12_000);
        // 降りた後の便で送るので、ずれは 40 ミリ秒ちがう値で量られている
        curve("a", trip.plusNanos(40_000_000), trip.plusSeconds(60), 12_040);
        long other = journaled("b", trip, 2000, 58_000, 12_000);
        long next = journaled("a", trip.plusSeconds(90), 2000, 9_000, 12_000);
        long old = stable("5620", "09:00:00");

        var c = svc.curve(ev);
        assertThat(c.points()).isEqualTo("[[0, 3000], [2000, 6750], [60000, 0]]");
        assertThat(c.atMs()).isEqualTo(2000);
        assertThat(c.holds()).containsExactly(new ScaleHistoryQueryService.Hold(2000, 58_000));
        assertThat(List.of(other, next, old)).allSatisfy(id -> assertThat(svc.curve(id)).isNull());
        assertThat(only(ev).curve()).isTrue();
        assertThat(List.of(other, next, old)).allSatisfy(id -> assertThat(only(id).curve()).isNull());
    }

    @Test
    @DisplayName("重さの動き: 一度も止まらなかった記録（PEAK）の位置は、乗り始めでなく最大値に初めて届いた時")
    void curveOfPeak() {
        LocalDateTime trip = at("10:12:04");
        long ev = journaled("PEAK", "a", trip, 0, 60_000, 0);
        curve("a", trip, trip.plusSeconds(60), 0);
        var c = svc.curve(ev);
        assertThat(c.atMs()).isEqualTo(2000);
        assertThat(c.holds()).isEmpty();

        jdbc.update("UPDATE scale_history_curves SET points = '[[0,3000],[1000,-6750],[2000,5000],[3000,6750],[60000,0]]'");
        assertThat(svc.curve(ev).atMs()).as("記録機と同じく絶対値で比べ、同じなら先のほう").isEqualTo(1000);
    }

    @Test
    @DisplayName("重さの動きだけ 1 年で消え、重量の記録は残る。記録を消すと動きも消える")
    void curveExpiry() {
        LocalDate today = LocalDateTime.ofInstant(hub.now(), java.time.ZoneId.of("Asia/Tokyo")).toLocalDate();
        LocalDateTime kept = today.minusYears(1).atStartOfDay();
        LocalDateTime gone = kept.minusSeconds(1);
        journaled("a", gone, 0, 1000, 0);
        curve("a", gone, gone.plusSeconds(60), 0);
        curve("a", kept, kept.plusSeconds(60), 0);
        admin.nightly();
        assertThat(jdbc.queryForList("SELECT trip_started_at FROM scale_history_curves", Timestamp.class)).containsExactly(Timestamp.valueOf(kept));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isEqualTo(1);
        assertThat(admin.logs()).as("重量の記録は消していない").isEmpty();

        curve("a", at("09:00:00"), at("09:01:00"), 0);
        admin.purge(DAY, DAY, 0, "admin");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_curves WHERE trip_started_at >= ?", Integer.class, Timestamp.valueOf(DAY.atStartOfDay()))).isZero();
    }
}
