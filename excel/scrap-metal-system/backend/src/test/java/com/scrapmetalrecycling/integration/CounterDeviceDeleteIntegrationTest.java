package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CounterCodeHasher;
import com.scrapmetalrecycling.service.CounterDeviceService;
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
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 使えなくなった受付端末を一覧から消す（大王 2026-09-26 11:4x「没用的这些你得让我删除」）。
 *
 * <p>受付にも署名にも使われていない端末は<b>行ごと消す</b>。使われたことのある端末は
 * <b>行を残して隠す</b>（{@code counter_sessions.device_id} は NOT NULL の外部キーで、
 * 過去の受付から端末名を引けなくなるのは困る）。<b>まだ使える端末は消させない。</b></p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受付端末を一覧から消す（実 DB）")
class CounterDeviceDeleteIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("device_delete_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterDeviceService devices;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_device_audit");
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        devices = new CounterDeviceService(jdbc, new CounterCodeHasher("test-pepper-0123456789abcdef"));
    }

    /* ───────── 行ごと消す ───────── */

    @Test
    @DisplayName("使われていない無効化済みの端末は行ごと消え、記録が 1 行残る")
    void unusedRevokedDeviceIsDeleted() {
        UUID d = device("試験機A", "REVOKED", null);

        assertThat(devices.delete(d, "admin01")).isEqualTo(CounterDeviceService.DeleteOutcome.DELETED);

        assertThat(count("SELECT count(*) FROM counter_devices WHERE id = ?", d)).isZero();
        Map<String, Object> a = audit(d);
        assertThat(a.get("action")).isEqualTo("DELETE");
        assertThat(a.get("device_name")).isEqualTo("試験機A");
        assertThat(a.get("actor")).isEqualTo("admin01");
        assertThat(a.get("sessions_count")).isEqualTo(0);
    }

    @Test
    @DisplayName("期限の切れた当日限りの端末（ACTIVE のまま）も消せる")
    void expiredDayPassCanBeDeleted() {
        UUID d = device("当日券", "ACTIVE", LocalDateTime.now().minusHours(1));

        assertThat(devices.delete(d, "admin01")).isEqualTo(CounterDeviceService.DeleteOutcome.DELETED);
        assertThat(count("SELECT count(*) FROM counter_devices WHERE id = ?", d)).isZero();
    }

    /* ───────── 使われた端末は隠す ───────── */

    @Test
    @DisplayName("🔴 受付に使われた端末は行を残して隠す —— 過去の受付から端末名が引ける")
    void usedDeviceIsHiddenNotDeleted() {
        UUID d = device("受付①", "REVOKED", null);
        UUID s = session(d);

        assertThat(devices.delete(d, "admin01")).isEqualTo(CounterDeviceService.DeleteOutcome.HIDDEN);

        Map<String, Object> row = jdbc.queryForMap(
                "SELECT status, deleted_at, deleted_by FROM counter_devices WHERE id = ?", d);
        assertThat(row.get("status")).isEqualTo("DELETED");
        assertThat(row.get("deleted_at")).isNotNull();
        assertThat(row.get("deleted_by")).isEqualTo("admin01");
        assertThat(jdbc.queryForObject("SELECT d.device_name FROM counter_sessions s "
                + "JOIN counter_devices d ON d.id = s.device_id WHERE s.id = ?", String.class, s))
                .isEqualTo("受付①");
        assertThat(devices.list()).extracting(CounterDeviceService.DeviceRow::id).doesNotContain(d);

        Map<String, Object> a = audit(d);
        assertThat(a.get("action")).isEqualTo("HIDE");
        assertThat(a.get("sessions_count")).isEqualTo(1);
    }

    @Test
    @DisplayName("署名にだけ使われた端末も隠す（署名は法定の証拠・外部キーは無いが消さない）")
    void deviceUsedOnlyBySignatureIsHidden() {
        UUID d = device("受付②", "REVOKED", null);
        signature(d);

        assertThat(devices.delete(d, "admin01")).isEqualTo(CounterDeviceService.DeleteOutcome.HIDDEN);
        assertThat(audit(d).get("signatures_count")).isEqualTo(1);
    }

    @Test
    @DisplayName("陽性対照: 消していない無効化済みの端末は一覧に出る")
    void revokedButNotDeletedStaysListed() {
        UUID d = device("受付③", "REVOKED", null);
        assertThat(devices.list()).extracting(CounterDeviceService.DeviceRow::id).contains(d);
    }

    /* ───────── 消させない ───────── */

    @Test
    @DisplayName("🔴 まだ使える端末は消せない（先に無効化させる）・何も書かない")
    void usableDeviceCannotBeDeleted() {
        UUID d = device("受付④", "ACTIVE", null);

        assertThatThrownBy(() -> devices.delete(d, "admin01")).isInstanceOf(IllegalStateException.class);

        assertThat(jdbc.queryForObject("SELECT status FROM counter_devices WHERE id = ?", String.class, d))
                .isEqualTo("ACTIVE");
        assertThat(count("SELECT count(*) FROM counter_device_audit WHERE device_id = ?", d)).isZero();
    }

    @Test
    @DisplayName("期限内の当日限りの端末も消せない")
    void unexpiredDayPassCannotBeDeleted() {
        UUID d = device("当日券", "ACTIVE", LocalDateTime.now().plusHours(3));
        assertThatThrownBy(() -> devices.delete(d, "admin01")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("無い端末・消した端末をもう一度消すと 404（記録を二重に作らない）")
    void unknownOrAlreadyDeletedIsNotFound() {
        assertThatThrownBy(() -> devices.delete(UUID.randomUUID(), "admin01"))
                .isInstanceOf(ResourceNotFoundException.class);

        UUID d = device("受付⑤", "REVOKED", null);
        session(d);
        devices.delete(d, "admin01");
        assertThatThrownBy(() -> devices.delete(d, "admin01")).isInstanceOf(ResourceNotFoundException.class);
        assertThat(count("SELECT count(*) FROM counter_device_audit WHERE device_id = ?", d)).isEqualTo(1);
    }

    @Test
    @DisplayName("消した人が分からなければ何もしない")
    void actorIsRequired() {
        UUID d = device("受付⑥", "REVOKED", null);
        assertThatThrownBy(() -> devices.delete(d, " ")).isInstanceOf(IllegalArgumentException.class);
        assertThat(count("SELECT count(*) FROM counter_devices WHERE id = ?", d)).isEqualTo(1);
    }

    /* ───────── 下ごしらえ ───────── */

    private UUID device(String name, String status, LocalDateTime expiresAt) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        boolean revoked = "REVOKED".equals(status);
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, "
                        + " status, issued_at, issued_by, expires_at, revoked_at, revoked_by) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, '架空 管理者', ?, ?, ?)",
                id, name, expiresAt != null ? "DAY_PASS" : "PRIMARY", "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32),
                status, now.minusDays(3), expiresAt,
                revoked ? now.minusDays(1) : null, revoked ? "架空 管理者" : null);
        return id;
    }

    private UUID session(UUID deviceId) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, status, "
                        + " created_at, updated_at, expires_at) VALUES (?, ?, 1, '架空 操作員', 'CANCELLED', ?, ?, ?)",
                id, deviceId, now.minusDays(2), now.minusDays(2), now.minusDays(2));
        return id;
    }

    private void signature(UUID deviceId) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_signatures (id, session_id, stroke_json, image_png, image_width, "
                        + " image_height, point_count, stroke_count, duration_ms, has_pressure, input_kind, "
                        + " device_id, captured_at, created_at) "
                        + "VALUES (?, ?, '[]', ?, 10, 10, 1, 1, 100, FALSE, 'TOUCH', ?, ?, ?)",
                UUID.randomUUID(), UUID.randomUUID(), new byte[]{1}, deviceId, now, now);
    }

    private Map<String, Object> audit(UUID deviceId) {
        return jdbc.queryForMap("SELECT action, device_name, actor, sessions_count, signatures_count "
                + "FROM counter_device_audit WHERE device_id = ?", deviceId);
    }

    private int count(String sql, Object... args) {
        Integer n = jdbc.queryForObject(sql, Integer.class, args);
        return n == null ? 0 : n;
    }
}
