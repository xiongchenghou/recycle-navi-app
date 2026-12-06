package com.scrapmetalrecycling.service;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementCreator;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 秤の履歴の書き込みを実 DB で確かめる。時計は 2026-10-24T01:00:00Z = JST 10:00 から */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("秤の履歴（実 DB）")
class ScaleHistoryRecorderTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("scale_history").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private final ScaleTestClock clock = new ScaleTestClock();
    private ScaleReadingHub hub;
    private ScaleHistoryRecorder rec;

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
        jdbc.update("DELETE FROM scale_history_spans");
        hub = new ScaleReadingHub(clock);
        rec = new ScaleHistoryRecorder(hub, jdbc);
    }

    /** 1 秒進めて読数を入れる */
    private ScaleReadingHub.Reading feed(String value, boolean stable) {
        clock.advance(Duration.ofSeconds(1));
        ScaleReadingHub.Reading r = hub.report("truck", new BigDecimal(value), stable, "office-pc");
        rec.observe(r);
        rec.drain();
        return r;
    }

    private static LocalDateTime time(Object ts) {
        return ((java.sql.Timestamp) ts).toLocalDateTime();
    }

    @Test void 止まった値を時刻はJSTで残し読数の番号でscale_takesと結べる() {
        feed("0", true);
        feed("3000", false);
        ScaleReadingHub.Reading r = feed("5620", true);
        feed("5620", true);
        feed("0", true);

        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM scale_history_events");
        assertThat(rows).hasSize(1);
        Map<String, Object> row = rows.get(0);
        assertThat(row.get("kind")).isEqualTo("STABLE");
        assertThat((BigDecimal) row.get("value")).isEqualByComparingTo("5620");
        assertThat(time(row.get("trip_started_at"))).isEqualTo(LocalDateTime.of(2026, 10, 24, 10, 0, 2));
        assertThat(time(row.get("started_at"))).isEqualTo(LocalDateTime.of(2026, 10, 24, 10, 0, 3));
        assertThat(time(row.get("ended_at"))).isEqualTo(LocalDateTime.of(2026, 10, 24, 10, 0, 5));
        assertThat(row.get("boot_id")).isEqualTo(hub.bootId());
        assertThat(row.get("reading_seq")).isEqualTo(r.seq());
        assertThat(row.get("agent_id")).isEqualTo("office-pc");
    }

    @Test void 一度も止まらなければ最大値を1行() {
        feed("0", true);
        feed("1200", false);
        feed("5300", false);
        feed("0", false);
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM scale_history_events");
        assertThat(row.get("kind")).isEqualTo("PEAK");
        assertThat((BigDecimal) row.get("value")).isEqualByComparingTo("5300");
        assertThat(row.get("reading_seq")).isNull();
    }

    @Test void 繋がっていた時間を残し切れた後は別の行() {
        feed("0", true);
        feed("0", true);
        clock.advance(Duration.ofSeconds(10));
        rec.tickAll(clock.instant());
        feed("0", true);
        List<Map<String, Object>> spans = jdbc.queryForList("SELECT * FROM scale_history_spans ORDER BY started_at");
        assertThat(spans).hasSize(2);
        assertThat(time(spans.get(0).get("started_at"))).isEqualTo(LocalDateTime.of(2026, 10, 24, 10, 0, 1));
        assertThat(time(spans.get(0).get("ended_at"))).isEqualTo(LocalDateTime.of(2026, 10, 24, 10, 0, 2));
        assertThat(time(spans.get(1).get("started_at"))).isEqualTo(LocalDateTime.of(2026, 10, 24, 10, 0, 13));
    }

    @Test void 止めるとき開いている行を閉じる() {
        feed("5620", true);
        rec.shutdownAll();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events WHERE ended_at IS NOT NULL", Long.class)).isEqualTo(1);
    }

    @Test void 小秤は記録しない() {
        rec.observe(hub.report("small", new BigDecimal("12"), true, "office-pc"));
        rec.observe(hub.report("truck", new BigDecimal("5620"), true, "office-pc"));
        rec.drain();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events WHERE source = 'small'", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events WHERE source = 'truck'", Integer.class)).isEqualTo(1);
    }

    @Test void agentIdが無くても書ける() {
        clock.advance(Duration.ofSeconds(1));
        rec.observe(hub.report("truck", new BigDecimal("5620"), true, null));
        rec.drain();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM scale_history_events", Long.class)).isEqualTo(1);
    }

    @Test void DBが落ちていても読数の受け取りは止まらず投げない() {
        JdbcTemplate broken = mock(JdbcTemplate.class);
        when(broken.update(any(PreparedStatementCreator.class), any(org.springframework.jdbc.support.KeyHolder.class)))
                .thenThrow(new DataAccessResourceFailureException("db down"));
        ScaleHistoryRecorder down = new ScaleHistoryRecorder(hub, broken);
        ScaleReadingHub.Reading r = hub.report("truck", new BigDecimal("5620"), true, "pc");
        assertThatCode(() -> {
            down.observe(r);
            down.drain();
        }).doesNotThrowAnyException();
    }

    @Test void 始まりの行を書けなくても_DBが戻れば以後の繋がりは残る() throws Exception {
        var failing = new JdbcTemplate(jdbc.getDataSource()) {
            int left = 3; // 3 回やり直して捨てる
            @Override public int update(PreparedStatementCreator psc, org.springframework.jdbc.support.KeyHolder keys) {
                if (left > 0) { left--; throw new DataAccessResourceFailureException("db down"); }
                return super.update(psc, keys);
            }
        };
        rec = new ScaleHistoryRecorder(hub, failing);
        feed("0", true);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM scale_history_spans", Integer.class)).isZero();
        for (int i = 0; i < 60; i++) feed("0", true);
        Map<String, Object> span = jdbc.queryForMap("SELECT * FROM scale_history_spans");
        assertThat(span.get("agent_id")).isEqualTo("office-pc");
        LocalDateTime healedAt = time(span.get("ended_at"));
        for (int i = 0; i < 60; i++) feed("0", true);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM scale_history_spans", Integer.class)).isEqualTo(1);
        assertThat(time(jdbc.queryForMap("SELECT ended_at FROM scale_history_spans").get("ended_at"))).isAfter(healedAt);
    }

    @Test void 書き込みの糸が止まらないときは止める側が状態に触らない() throws Exception {
        var entered = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        var stuck = new JdbcTemplate(jdbc.getDataSource()) {
            @Override public int update(PreparedStatementCreator psc, org.springframework.jdbc.support.KeyHolder keys) {
                calls.incrementAndGet();
                entered.countDown();
                boolean done = false;
                while (!done) { // JDBC と同じく割り込みでは戻らない
                    try { release.await(); done = true; } catch (InterruptedException ignored) { }
                }
                throw new DataAccessResourceFailureException("db down");
            }
        };
        var r = new ScaleHistoryRecorder(hub, stuck);
        r.start();
        r.observe(hub.report("truck", new BigDecimal("0"), true, "office-pc"));
        assertThat(entered.await(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
        r.stop();
        assertThat(calls.get()).as("止める側は書かない").isEqualTo(1);
        release.countDown();
    }

    @Test void 箱があふれても受け取りは待たず投げない() {
        ScaleReadingHub.Reading r = hub.report("truck", new BigDecimal("5620"), true, "pc");
        long start = System.nanoTime();
        assertThatCode(() -> {
            for (int i = 0; i < 10_050; i++) rec.observe(r);
        }).doesNotThrowAnyException();
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(5));
    }
}
