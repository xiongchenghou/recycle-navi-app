package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import org.flywaydb.core.Flyway;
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
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 <b>終わった受付を、後から受け取ったり進めたりさせない</b>（1.3 分診 c・2026-09-26）。
 *
 * <p>前端は期限切れの受付に「受け取る」を出さないが、<b>後端は断っていなかった</b>:
 * {@code collect()} は「COMPLETED か署名が在るか」しか見ず、期限切れ・取消の受付でも受け取れた。
 * {@code markStep} / {@code confirm} は {@code status='IN_PROGRESS'} だけを見るので、期限を過ぎてから
 * 掃除（1 分ごと）が走るまでの間は iPad の操作が通っていた。</p>
 *
 * <p>⚠️ {@code attachSlip} は分診の案（EXPIRED を断る）のとおりには<b>しない</b>。掃除は受け取り<b>後</b>の
 * IN_PROGRESS も EXPIRED にするので、「受け取ってから保存までに期限が来た」便の署名が伝票に載らなくなる。
 * 受け取りの門（collect）が「生きている受付だけ」を通せば、attachSlip の {@code collected_at IS NOT NULL}
 * がそのまま「生きているうちに受け取った」を意味する。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("終わった受付を後から受け取らせない・進めさせない（実 DB）")
class CounterExpiredGatesIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("expired_gates_test").withUsername("test").withPassword("test");

    private static final String DECLARED = "{\"declared\":{\"name\":\"架空 太郎\",\"phone\":\"090-0000-0000\"}}";

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;
    private long slipId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM slips");
        LocalDateTime now = LocalDateTime.now();
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, "
                        + " operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, "
                        + " payment_method, created_at) "
                        + "VALUES (90201, ?, NULL, '架空 太郎', '8888', '受付 花子', 10, 1000, 91, "
                        + " 'PURCHASE','SAVED','CASH', ?) RETURNING id",
                Long.class, now, now);
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    /* ───────── 受け取り（collect） ───────── */

    @Test
    @DisplayName("陽性対照: 生きている署名済みの受付は受け取れる")
    void liveSignedSessionCanBeCollected() {
        UUID s = signedLiveSession();
        sessions.collect(s);
        assertThat(collected(s)).isTrue();
    }

    @Test
    @DisplayName("🔴 期限切れ（掃除済み）の受付は、署名があっても受け取れない")
    void expiredSessionCannotBeCollected() {
        UUID s = signedLiveSession();
        pastExpiry(s);
        sessions.expireStale();
        assertThat(status(s)).isEqualTo("EXPIRED");

        assertThatThrownBy(() -> sessions.collect(s)).isInstanceOf(IllegalStateException.class);
        assertThat(collected(s)).isFalse();
    }

    @Test
    @DisplayName("🔴 取り消した受付は、署名があっても受け取れない")
    void cancelledSessionCannotBeCollected() {
        UUID s = signedLiveSession();
        sessions.cancel(s, "架空の取消");

        assertThatThrownBy(() -> sessions.collect(s)).isInstanceOf(IllegalStateException.class);
        assertThat(collected(s)).isFalse();
    }

    @Test
    @DisplayName("🔴 期限を過ぎていれば、掃除がまだ走っていなくても受け取れない")
    void pastExpiryCannotBeCollectedBeforeTheSweep() {
        UUID s = signedLiveSession();
        pastExpiry(s);
        assertThat(status(s)).as("掃除前").isEqualTo("IN_PROGRESS");

        assertThatThrownBy(() -> sessions.collect(s)).isInstanceOf(IllegalStateException.class);
        assertThat(collected(s)).isFalse();
    }

    /* ───────── 伝票への結び付け（attachSlip）—— 正当な流れを守る ───────── */

    @Test
    @DisplayName("🔴 生きているうちに受け取った受付は、保存までに期限が来ても伝票に結べる（署名が伝票に載る）")
    void collectedThenExpiredStillAttaches() {
        UUID s = signedLiveSession();
        sessions.collect(s);
        pastExpiry(s);
        sessions.expireStale();
        assertThat(status(s)).as("掃除は受け取り後の IN_PROGRESS も落とす").isEqualTo("EXPIRED");

        sessions.attachSlip(s, slipId);

        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id = ?", Long.class, s))
                .isEqualTo(slipId);
    }

    /* A の #301 審査: 取消は IN_PROGRESS にも効くので「受け取った後で操作員が取り消した」受付が在り得る。
       attachSlip は collected_at しか見ておらず、取り消した受付の署名・写しが伝票へ結ばれていた。
       ⚠️ 期限切れ（掃除が落とした EXPIRED）は上の試験のとおり結べる —— 断るのは取消だけ。 */
    @Test
    @DisplayName("🔴 受け取った後で操作員が取り消した受付は、伝票に結ばない")
    void collectedThenCancelledDoesNotAttach() {
        UUID s = signedLiveSession();
        sessions.collect(s);
        sessions.cancel(s, "架空の取消");

        assertThatThrownBy(() -> sessions.attachSlip(s, slipId)).isInstanceOf(ResourceNotFoundException.class);
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id = ?", Long.class, s)).isNull();
    }

    /* ───────── iPad の操作（markStep / confirm） ───────── */

    @Test
    @DisplayName("🔴 期限を過ぎた受付の段は進められない（掃除の前でも）")
    void markStepRefusesPastExpiry() {
        UUID s = signedLiveSession();
        pastExpiry(s);

        assertThatThrownBy(() -> sessions.markStep(s, deviceId, "DETAILS", null))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("SIGNATURE");
    }

    @Test
    @DisplayName("🔴 期限を過ぎた受付は送信（confirm）できない（掃除の前でも）")
    void confirmRefusesPastExpiry() {
        UUID s = signedLiveSession();
        pastExpiry(s);

        assertThatThrownBy(() -> sessions.confirm(s, deviceId, DECLARED, "DETAILS"))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(status(s)).isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("陽性対照: 期限内なら段は進められる")
    void markStepWorksBeforeExpiry() {
        UUID s = signedLiveSession();
        sessions.markStep(s, deviceId, "DETAILS", null);
        assertThat(jdbc.queryForObject("SELECT step FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("DETAILS");
    }

    /* ───────── 下ごしらえ ───────── */

    private UUID signedLiveSession() {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status, submitted_json,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'SIGNATURE', 'IN_PROGRESS', ?, ?, ?, ?)
                """, id, deviceId, DECLARED, now, now, now.plusMinutes(10));
        jdbc.update("""
                INSERT INTO counter_signatures
                  (id, session_id, stroke_json, image_png, image_width, image_height,
                   point_count, stroke_count, duration_ms, has_pressure, input_kind, captured_at, created_at)
                VALUES (?, ?, '[]', ?, 10, 10, 3, 1, 500, false, 'TOUCH', ?, ?)
                """, UUID.randomUUID(), id, new byte[]{1, 2, 3}, now, now);
        jdbc.update("UPDATE counter_sessions SET signed_at = ? WHERE id = ?", now, id);
        return id;
    }

    private void pastExpiry(UUID session) {
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?",
                LocalDateTime.now().minusMinutes(1), session);
    }

    private String status(UUID session) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, session);
    }

    private boolean collected(UUID session) {
        return jdbc.queryForObject("SELECT collected_at IS NOT NULL FROM counter_sessions WHERE id = ?",
                Boolean.class, session);
    }
}
