package com.scrapmetalrecycling.service;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

/**
 * 🔴 受付の掃除（sweep・1 分ごと）が 1 行の坏いデータで止まらないこと（2026-10-10 P0・Q の生産只読実測）。
 *
 * <p>生産では 10-03 14:33 から毎分「counter sweep failed type=DataIntegrityViolationException」だった。
 * 7 日の申告廃棄（discardUncollected）が「完了・未収下」の受付の submitted_json を NULL にしようとして、
 * V93 の ck_counter_session_completed_needs_payload（完了なら中身が要る）に当たっていた（該当 1 件・09-26 14:32 送信）。</p>
 *
 * <p>同じ形の穴がもう 1 つ: expireStale の 1 文目は「開き直した送信済み」を完了へ戻すが、開き直した後に
 * submitted_json が空になった受付があると同じ制約に当たり、2 文目（期限切れへ落として端末の一意索引を空ける）が
 * 走らない。生産には今その行は無い（A・Q の実測）が、形は在るので塞ぐ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受付の掃除は坏い 1 行で止まらない（実 DB）")
class CounterSweepIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;

    @BeforeAll static void database() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
    }

    @BeforeEach void clean() {
        jdbc.execute("DROP TRIGGER IF EXISTS sweep_test_poison ON counter_sessions");
        jdbc.execute("TRUNCATE counter_session_slips,counter_sessions,counter_devices CASCADE");
    }

    @AfterEach void dropPoison() {
        jdbc.execute("DROP TRIGGER IF EXISTS sweep_test_poison ON counter_sessions");
    }

    private UUID device() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                id, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        return id;
    }

    /** 受付 1 件。expiredMinutes>0 なら期限切れ。submitted/json は送信済みの形 */
    private UUID visit(UUID device, String status, String step, boolean submitted, String json, int expiredMinutes) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,submitted_json,"
                        + "submitted_at,created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888',?,?,?,"
                        + (submitted ? "CURRENT_TIMESTAMP" : "NULL") + ",CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,"
                        + "CURRENT_TIMESTAMP + (? * interval '1 minute'))",
                id, device, step, status, json, -expiredMinutes);
        return id;
    }

    private String status(UUID id) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id=?", String.class, id);
    }

    @Test @DisplayName("🔴 生産の形: 完了・未収下・8 日前の申告を捨てても掃除が落ちない（申告は捨て、受付は終端へ）")
    void anUncollectedCompletedDeclarationOlderThanSevenDaysIsDiscardedWithoutBreakingTheSweep() {
        UUID d = device();
        UUID old = visit(d, "COMPLETED", "DONE", true, "{\"declared\":{\"name\":\"合成\"}}", 0);
        jdbc.update("UPDATE counter_sessions SET submitted_at = CURRENT_TIMESTAMP - interval '8 days' WHERE id=?", old);
        UUID recent = visit(d, "COMPLETED", "DONE", true, "{\"declared\":{\"name\":\"合成二\"}}", 0);

        assertThatCode(() -> sessions.discardUncollected()).doesNotThrowAnyException();

        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, old)).isNull();
        assertThat(status(old)).isNotEqualTo("COMPLETED");
        // 7 日たっていないものは触らない
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, recent)).isNotNull();
        assertThat(status(recent)).isEqualTo("COMPLETED");
    }

    @Test @DisplayName("🔴 伝票に結び付いた受付は、収下の印が無くても 7 日で捨てない（台帳が完了の受付から署名・証明書の事実を読む）")
    void aVisitAlreadyAttachedToASlipIsNotDiscardedEvenIfNeverCollected() {
        UUID d = device();
        // 販売の受付は収下なしで伝票に結べる（attachSlip の販売の枝）。1 枚目は counter_sessions.slip_id、続きは counter_session_slips
        UUID byColumn = visit(d, "COMPLETED", "DONE", true, "{\"declared\":{\"name\":\"合成\"}}", 0);
        UUID byLink = visit(d, "COMPLETED", "DONE", true, "{\"declared\":{\"name\":\"合成二\"}}", 0);
        jdbc.update("UPDATE counter_sessions SET submitted_at = CURRENT_TIMESTAMP - interval '8 days' WHERE id IN (?,?)", byColumn, byLink);
        jdbc.update("UPDATE counter_sessions SET slip_id = 990001 WHERE id = ?", byColumn);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,990002,1,CURRENT_TIMESTAMP)", byLink);

        assertThatCode(() -> sessions.sweep()).doesNotThrowAnyException();

        for (UUID id : new UUID[]{byColumn, byLink}) {
            assertThat(status(id)).isEqualTo("COMPLETED");
            assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?", String.class, id)).isNotNull();
        }
    }

    @Test @DisplayName("🔴 開き直した送信済みの中身が空でも、期限切れの掃除は止まらず端末を空ける")
    void aReopenedVisitWhoseDeclarationWasClearedDoesNotBlockExpiry() {
        UUID d1 = device(), d2 = device();
        UUID broken = visit(d1, "IN_PROGRESS", "DETAILS", true, null, 10);   // 開き直し後に submitted_json が消えた形
        UUID stale = visit(d2, "PENDING", "IDENTITY", false, null, 10);      // 普通の期限切れ

        var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(CounterSessionService.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start(); logger.addAppender(appender);
        try {
            assertThatCode(() -> sessions.sweep()).doesNotThrowAnyException();
        } finally { logger.detachAppender(appender); appender.stop(); }
        // 中身の無い行を完了へ戻そうとして落ちる（＝飛ばす）こと自体を起こさない。警告なしで期限切れへ落ちる
        assertThat(warningsFromThisThread(appender)).isEmpty();

        assertThat(status(stale)).isEqualTo("EXPIRED");
        assertThat(status(broken)).isIn("EXPIRED", "COMPLETED").isNotEqualTo("IN_PROGRESS");
        // 完了へ戻すなら中身が要る（制約）。中身が無いので期限切れへ落ちる
        assertThat(status(broken)).isEqualTo("EXPIRED");
    }

    /**
     * このスレッドの WARN 以上だけ。⚠️ logger は JVM 全体で 1 つなので、同じ JVM に残っている別の Spring 文脈の
     * {@code @Scheduled sweep}（scheduling-1・止まった Testcontainer へ「Connection refused」を毎回吐く）の WARN が
     * 窓に入ると、掃除が何も警告していなくても赤くなる（2026-10-12/13 の CI で 2 度）。sweep() は呼んだスレッドで走る。
     */
    private static java.util.List<String> warningsFromThisThread(
            ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent> appender) {
        String me = Thread.currentThread().getName();
        return new java.util.ArrayList<>(appender.list).stream()
                .filter(e -> me.equals(e.getThreadName()) && e.getLevel().isGreaterOrEqual(ch.qos.logback.classic.Level.WARN))
                .map(e -> e.getLevel() + " " + e.getFormattedMessage()).toList();
    }

    @Test @DisplayName("別スレッドの WARN は数えない（別文脈の定期掃除が止まった DB へ吐く警告で赤くならない）")
    void aWarningFromAnotherThreadIsNotCountedAgainstThisSweep() throws Exception {
        var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(CounterSessionService.class);
        var appender = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        appender.start(); logger.addAppender(appender);
        try {
            String fromOtherThread = "counter sweep closeStaleResidents failed cause=ConnectException: Connection refused";
            String fromThisThread = "同じスレッドの警告は数える";
            Thread other = new Thread(() -> logger.warn(fromOtherThread), "scheduling-1");
            other.start(); other.join();
            logger.warn(fromThisThread);
            // ⚠️ 総数は数えない: appender にはこの試験の外（別文脈の @Scheduled sweep）の WARN も入り得る（CI run 42343247753 で hasSize(2) が赤）。
            // 別スレッドの分も appender へ届いたことを見てから、このスレッドの分だけが残ることを見る（届いていなければ除外の証明にならない）。
            assertThat(java.util.List.copyOf(appender.list))
                    .extracting(ch.qos.logback.classic.spi.ILoggingEvent::getFormattedMessage)
                    .contains(fromOtherThread, fromThisThread);
            assertThat(warningsFromThisThread(appender)).containsExactly("WARN " + fromThisThread);
        } finally { logger.detachAppender(appender); appender.stop(); }
    }

    @Test @DisplayName("🔴 どの 1 行が落ちても、残りの期限切れは同じ回で終端へ落ちる（行ごとに隔離）")
    void oneRowThatCannotBeUpdatedDoesNotStopTheRestOfTheBatch() {
        UUID d1 = device(), d2 = device(), d3 = device();
        UUID poisoned = visit(d1, "PENDING", "IDENTITY", false, null, 30);   // いちばん古い＝毎回同じ批の先頭に来る
        UUID a = visit(d2, "PENDING", "IDENTITY", false, null, 20);
        UUID b = visit(d3, "IN_PROGRESS", "PROFILE", false, null, 10);
        // この 1 行だけ更新できない（生産で起き得る未知の制約違反の代わり）
        jdbc.execute("CREATE OR REPLACE FUNCTION sweep_test_poison_fn() RETURNS trigger AS $$ BEGIN "
                + "IF OLD.id = '" + poisoned + "'::uuid THEN RAISE EXCEPTION 'poisoned row' USING ERRCODE = '23514'; END IF; "
                + "RETURN NEW; END $$ LANGUAGE plpgsql");
        jdbc.execute("CREATE TRIGGER sweep_test_poison BEFORE UPDATE ON counter_sessions FOR EACH ROW EXECUTE FUNCTION sweep_test_poison_fn()");

        assertThatCode(() -> sessions.sweep()).doesNotThrowAnyException();

        assertThat(status(a)).isEqualTo("EXPIRED");
        assertThat(status(b)).isEqualTo("EXPIRED");
        assertThat(status(poisoned)).isEqualTo("PENDING");
    }
}
