package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 代理から受けた記録（実 DB）。時計は 2026-10-24T01:00:00Z = JST 10:00 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("秤の記録の受け口（実 DB）")
class ScaleHistoryIngestServiceTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("scale_ingest").withUsername("test").withPassword("test");

    private static final long T0 = Instant.parse("2026-10-24T01:00:00Z").toEpochMilli();
    private static final String UUID = "agent-1";
    private static JdbcTemplate jdbc;
    private ScaleHistoryIngestService svc;

    @BeforeAll
    static void migrate() {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void fresh() {
        jdbc.update("DELETE FROM scale_history_events");
        jdbc.update("DELETE FROM scale_history_curves");
        jdbc.update("DELETE FROM scale_history_spans");
        jdbc.update("DELETE FROM scale_history_agents");
        jdbc.update("DELETE FROM scale_history_agent_counts");
        jdbc.update("DELETE FROM scale_history_purges");
        svc = new ScaleHistoryIngestService(new ScaleReadingHub(new ScaleTestClock()), jdbc);
    }

    private static ScaleHistoryIngestService.EventRow event(long uid, String value, Long endedMs) {
        return new ScaleHistoryIngestService.EventRow(uid, "truck", "STABLE", new BigDecimal(value), T0 - 5000, T0 - 4000, endedMs);
    }

    private static ScaleHistoryIngestService.Batch batch(long agentNowMs, List<ScaleHistoryIngestService.EventRow> events) {
        return new ScaleHistoryIngestService.Batch(UUID, "office", agentNowMs, 0, null, events, List.of(), List.of(), null);
    }

    private static LocalDateTime jst(String hhmmss) {
        return LocalDateTime.parse("2026-10-24T" + hhmmss);
    }

    private static LocalDateTime time(Object ts) {
        return ((Timestamp) ts).toLocalDateTime();
    }

    @Test void 同じ行を何度送っても1行で_時刻はJST() {
        svc.ingest(batch(T0, List.of(event(1, "5620", null))));
        svc.ingest(batch(T0, List.of(event(1, "5620", null))));
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM scale_history_events");
        assertThat(rows).hasSize(1);
        assertThat(time(rows.get(0).get("started_at"))).isEqualTo(jst("09:59:56"));
        assertThat(rows.get(0).get("ended_at")).isNull();
        assertThat(rows.get(0).get("agent_uuid")).isEqualTo(UUID);
    }

    @Test void 閉じて送り直すと終わりだけ入り_値と開始は最初のまま() {
        svc.ingest(batch(T0, List.of(event(1, "5620", null))));
        svc.ingest(batch(T0, List.of(new ScaleHistoryIngestService.EventRow(
                1L, "truck", "STABLE", new BigDecimal("9999"), T0 - 5000, T0 - 1000, T0))));
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM scale_history_events");
        assertThat((BigDecimal) row.get("value")).isEqualByComparingTo("5620");
        assertThat(time(row.get("started_at"))).isEqualTo(jst("09:59:56"));
        assertThat(time(row.get("ended_at"))).isEqualTo(jst("10:00:00"));
    }

    @Test void 閉じた行を開いたまま送り直しても終わりは消えない() {
        svc.ingest(batch(T0, List.of(event(1, "5620", T0))));
        svc.ingest(batch(T0, List.of(event(1, "5620", null))));
        assertThat(time(jdbc.queryForMap("SELECT ended_at FROM scale_history_events").get("ended_at"))).isEqualTo(jst("10:00:00"));
    }

    @Test void 別の機械の同じ番号は別の行() {
        svc.ingest(batch(T0, List.of(event(1, "5620", null))));
        svc.ingest(new ScaleHistoryIngestService.Batch("agent-2", "office", T0, 0, null, List.of(event(1, "5620", null)), List.of(), List.of(), null));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM scale_history_events", Integer.class)).isEqualTo(2);
    }

    @Test void 壊れた行は飛ばし_他の行は受ける() {
        var result = svc.ingest(batch(T0, List.of(
                event(1, "5620", null),
                new ScaleHistoryIngestService.EventRow(2L, "truck", "NOPE", BigDecimal.ONE, T0, T0, null),
                new ScaleHistoryIngestService.EventRow(3L, "other", "STABLE", BigDecimal.ONE, T0, T0, null),
                new ScaleHistoryIngestService.EventRow(4L, "truck", "STABLE", null, T0, T0, null),
                new ScaleHistoryIngestService.EventRow(5L, "truck", "STABLE", BigDecimal.ONE, 0L, 0L, null),
                new ScaleHistoryIngestService.EventRow(null, "truck", "STABLE", BigDecimal.ONE, T0, T0, null),
                event(7, "5540", null))));
        assertThat(result.accepted()).isEqualTo(2);
        assertThat(result.rejected()).isEqualTo(5);
        assertThat(jdbc.queryForList("SELECT agent_uid FROM scale_history_events ORDER BY agent_uid", Long.class)).containsExactly(1L, 7L);
    }

    @Test void 時計のずれは2秒以内なら直さず_超えたらサーバの時刻へ直す() {
        svc.ingest(batch(T0 - 2000, List.of(event(1, "5620", null))));
        assertThat(time(jdbc.queryForMap("SELECT started_at FROM scale_history_events WHERE agent_uid = 1").get("started_at"))).isEqualTo(jst("09:59:56"));

        // 記録機の時計が 12 秒遅れている
        svc.ingest(batch(T0 - 12_000, List.of(new ScaleHistoryIngestService.EventRow(
                2L, "truck", "STABLE", BigDecimal.TEN, T0 - 20_000, T0 - 20_000, null))));
        Map<String, Object> row = jdbc.queryForMap("SELECT started_at, clock_skew_ms FROM scale_history_events WHERE agent_uid = 2");
        assertThat(time(row.get("started_at"))).isEqualTo(jst("09:59:52"));
        assertThat(row.get("clock_skew_ms")).isEqualTo(12_000);
        assertThat(jdbc.queryForObject("SELECT last_skew_ms FROM scale_history_agents", Integer.class)).isEqualTo(12_000);
    }

    @Test void 記録機の今と日ごとの件数を残す() {
        svc.ingest(new ScaleHistoryIngestService.Batch(UUID, "office", T0, 3, null, List.of(), List.of(),
                List.of(new ScaleHistoryIngestService.DayCount(LocalDate.parse("2026-10-24"), "truck", 86)), null));
        svc.ingest(new ScaleHistoryIngestService.Batch(UUID, "office", T0, 0, null, List.of(), List.of(),
                List.of(new ScaleHistoryIngestService.DayCount(LocalDate.parse("2026-10-24"), "truck", 87)), null));
        assertThat(jdbc.queryForObject("SELECT pending_count FROM scale_history_agents", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count FROM scale_history_agent_counts", Integer.class)).isEqualTo(87);
    }

    @Test void 繋がりの行も何度送っても1行で_終わりが伸びる() {
        var first = new ScaleHistoryIngestService.SpanRow(1L, "truck", T0 - 60_000, T0 - 30_000);
        var later = new ScaleHistoryIngestService.SpanRow(1L, "truck", T0 - 60_000, T0);
        svc.ingest(new ScaleHistoryIngestService.Batch(UUID, "office", T0, 0, null, List.of(), List.of(first), List.of(), null));
        svc.ingest(new ScaleHistoryIngestService.Batch(UUID, "office", T0, 0, null, List.of(), List.of(later), List.of(), null));
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM scale_history_spans");
        assertThat(time(row.get("ended_at"))).isEqualTo(jst("10:00:00"));
    }

    @Test void 値と時刻はDBが書き換えを止め_終わりの時刻は動かせる() {
        svc.ingest(batch(T0, List.of(event(1, "5620", null))));
        assertThatThrownBy(() -> jdbc.update("UPDATE scale_history_events SET value = 1")).isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE scale_history_events SET started_at = started_at + interval '1 minute'")).isInstanceOf(DataAccessException.class);
        assertThat(jdbc.update("UPDATE scale_history_events SET ended_at = started_at")).isEqualTo(1);
    }

    @Test void サーバで畳んだ古い経路の閉じる更新は今までどおり通る() {
        jdbc.update("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at) VALUES ('truck','STABLE',100,now(),now())");
        assertThat(jdbc.update("UPDATE scale_history_events SET ended_at = now()")).isEqualTo(1);
    }

    @Test
    @DisplayName("消した範囲の行は補送で生き返らず、消した後に来た行は入る。代理にはまだの削除だけ伝える")
    void 消した範囲は生き返らない() {
        jdbc.update("INSERT INTO scale_history_purges (kind, from_day, to_day, events, spans, actor, purged_at) "
                + "VALUES ('MANUAL', '2026-10-24', '2026-10-24', 1, 0, 'admin', ?)", Timestamp.valueOf(jst("09:59:59")));
        Long purgeId = jdbc.queryForObject("SELECT max(id) FROM scale_history_purges", Long.class);

        // T0-400x = 消す前に載った行（新しい起動の補送）→ 入らない。受けたことにする
        var old = new ScaleHistoryIngestService.EventRow(1L, "truck", "STABLE", new BigDecimal("5620"), T0 - 5000, T0 - 4000, T0 - 3000);
        var result = svc.ingest(batch(T0, List.of(old)));
        assertThat(result.accepted()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isZero();
        assertThat(result.purges()).extracting(ScaleHistoryIngestService.Purge::id).containsExactly(purgeId);

        // 消した時刻より後の同じ日の行は入る
        var fresh = new ScaleHistoryIngestService.EventRow(2L, "truck", "STABLE", new BigDecimal("5540"), T0 - 300, T0 - 200, null);
        svc.ingest(batch(T0, List.of(fresh)));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Integer.class)).isEqualTo(1);

        // 反映済みと言えば次からは来ない
        var done = svc.ingest(new ScaleHistoryIngestService.Batch(UUID, "office", T0, 0, purgeId, List.of(), List.of(), List.of(), null));
        assertThat(done.purges()).isEmpty();
    }

    // ── 重さの動き（V239〔仮番〕） ──

    private static ScaleHistoryIngestService.CurveRow curve(long uid, long start, long end, long[]... points) {
        return new ScaleHistoryIngestService.CurveRow(uid, "truck", start, end, java.util.Arrays.stream(points)
                .map(p -> java.util.Arrays.stream(p).mapToObj(BigDecimal::valueOf).toList()).toList());
    }

    private static ScaleHistoryIngestService.Batch curves(long agentNowMs, ScaleHistoryIngestService.CurveRow... rows) {
        return new ScaleHistoryIngestService.Batch(UUID, "office", agentNowMs, 0, null, List.of(), List.of(), List.of(), List.of(rows));
    }

    private int curveCount() {
        return jdbc.queryForObject("SELECT count(*) FROM scale_history_curves", Integer.class);
    }

    @Test void 曲線は何度送っても1行で_片付いた数を返す_曲線の無い便でも返す() {
        var c = curve(1, T0 - 60_000, T0 - 10_000, new long[]{0, 3000}, new long[]{2000, 6750}, new long[]{50_000, 0});
        assertThat(svc.ingest(curves(T0, c)).curves()).isEqualTo(1);
        assertThat(svc.ingest(curves(T0, c)).curves()).isEqualTo(1);
        assertThat(curveCount()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT points::text FROM scale_history_curves", String.class))
                .isEqualTo("[[0, 3000], [2000, 6750], [50000, 0]]");
        // 代理はこの鍵が在ることで「受けられるサーバ」と知る
        assertThat(svc.ingest(batch(T0, List.of())).curves()).isZero();
    }

    @Test void 壊れた曲線は断るが_重さの記録は受ける() {
        var result = svc.ingest(new ScaleHistoryIngestService.Batch(UUID, "office", T0, 0, null, List.of(event(1, "5620", null)), List.of(), List.of(),
                java.util.Arrays.asList(null,
                        curve(1, T0 - 10_000, T0 - 20_000, new long[]{0, 1}),
                        curve(2, T0 - 20_000, T0 - 10_000),
                        curve(3, T0 - 20_000, T0 - 10_000, new long[]{0}),
                        curve(4, T0 - 20_000, T0 - 10_000, new long[]{90_000, 1}),
                        curve(5, T0 - 20_000, T0 - 10_000, new long[]{0, 9_000_000}))));
        assertThat(result.accepted()).isEqualTo(1);
        assertThat(result.rejected()).isEqualTo(6);
        assertThat(result.curves()).as("断った分も片付いた＝代理は送り直さない").isEqualTo(6);
        assertThat(curveCount()).isZero();
    }

    @Test void 消した範囲の曲線は補送で生き返らない() {
        jdbc.update("INSERT INTO scale_history_purges (kind, from_day, to_day, events, spans, actor, purged_at) "
                + "VALUES ('MANUAL', '2026-10-24', '2026-10-24', 1, 0, 'admin', ?)", Timestamp.valueOf(jst("09:59:59")));
        assertThat(svc.ingest(curves(T0, curve(1, T0 - 60_000, T0 - 10_000, new long[]{0, 3000}))).curves()).isEqualTo(1);
        assertThat(curveCount()).isZero();
    }
}
