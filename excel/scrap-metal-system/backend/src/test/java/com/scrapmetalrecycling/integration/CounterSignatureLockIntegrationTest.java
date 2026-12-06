package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterSignatureService.SaveCommand;
import com.scrapmetalrecycling.service.CounterSignatureService.SignatureLockedException;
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
import java.util.Base64;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 <b>印刷後（署名が伝票に結び付いた後）は iPad で書き直させない</b>（大王 2026-09-26 00:2x 問答卡）。
 * あわせて<b>別の iPad がこの受付の署名を書ける口</b>（1.3 分診 g の S11）を塞ぐ。
 *
 * <p>署名は {@code ON CONFLICT (session_id) DO UPDATE} で差し替わり、id も slip_id も変わらない。
 * 結び付けた後に書き直すと、法定台帳の {@code signature_id} は同じ行を指したまま<b>中身だけ</b>が替わり、
 * 紙の署名と DB の署名が食い違う（痕跡も残らない）。署名の口は端末の認証しか見ておらず、
 * 他の端末・終わった受付でも書けた。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("印刷後は重签させない・他の iPad に署名を書かせない（実 DB）")
class CounterSignatureLockIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("signature_lock_test").withUsername("test").withPassword("test");

    /** 1×1 の PNG（先頭バイトで判定されるので本物の形にする） */
    private static final String PNG = Base64.getEncoder().encodeToString(new byte[]{
            (byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R',
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, (byte) 0xC4, (byte) 0x89});

    private static JdbcTemplate jdbc;
    private CounterSignatureService signatures;
    private UUID deviceId;
    private UUID otherDeviceId;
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
                        + "VALUES (90301, ?, NULL, '架空 太郎', '8888', '受付 花子', 10, 1000, 91, "
                        + " 'PURCHASE','SAVED','CASH', ?) RETURNING id",
                Long.class, now, now);
        deviceId = device("受付①");
        otherDeviceId = device("受付②");
        signatures = new CounterSignatureService(jdbc);
    }

    @Test
    @DisplayName("陽性対照: 接客中の受付には、担当の iPad が署名できる・書き直しもできる（結び付ける前）")
    void liveSessionCanSignAndResign() {
        UUID s = liveSession(deviceId);
        signatures.save(sign(s, deviceId, 3));
        signatures.save(sign(s, deviceId, 5));
        assertThat(points(s)).isEqualTo(5);
    }

    @Test
    @DisplayName("🔴 署名が伝票に結び付いた後は、同じ iPad でも書き直せない（旧署名は残る）")
    void resignAfterAttachIsRefused() {
        UUID s = liveSession(deviceId);
        signatures.save(sign(s, deviceId, 3));
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slipId, s);
        signatures.attachToSlip(s, slipId);

        assertThatThrownBy(() -> signatures.save(sign(s, deviceId, 9)))
                .isInstanceOf(SignatureLockedException.class);
        assertThat(points(s)).as("紙に刷られた署名のまま").isEqualTo(3);
    }

    @Test
    @DisplayName("🔴 受付が伝票に結び付いていれば（署名の結び付けが遅れていても）書き直せない")
    void resignAfterSessionAttachIsRefused() {
        UUID s = liveSession(deviceId);
        signatures.save(sign(s, deviceId, 3));
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slipId, s);

        assertThatThrownBy(() -> signatures.save(sign(s, deviceId, 9)))
                .isInstanceOf(SignatureLockedException.class);
        assertThat(points(s)).isEqualTo(3);
    }

    @Test
    @DisplayName("🔴 別の iPad は、この受付の署名を書けない（S11）")
    void otherDeviceCannotSign() {
        UUID s = liveSession(deviceId);
        assertThatThrownBy(() -> signatures.save(sign(s, otherDeviceId, 3)))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(count(s)).isZero();
    }

    @Test
    @DisplayName("🔴 終わった受付（期限切れ・取消・完了）には署名を書けない")
    void endedSessionCannotBeSigned() {
        UUID expired = liveSession(deviceId);
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?",
                LocalDateTime.now().minusMinutes(1), expired);
        assertThatThrownBy(() -> signatures.save(sign(expired, deviceId, 3)))
                .isInstanceOf(ResourceNotFoundException.class);

        UUID cancelled = liveSession(deviceId);
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", cancelled);
        assertThatThrownBy(() -> signatures.save(sign(cancelled, deviceId, 3)))
                .isInstanceOf(ResourceNotFoundException.class);

        assertThat(count(expired) + count(cancelled)).isZero();
    }

    /* ───────── 下ごしらえ ───────── */

    private UUID device(String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,?,'PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                id, name, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        return id;
    }

    private UUID liveSession(UUID device) {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=? AND status IN ('PENDING','IN_PROGRESS')",
                device);
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'SIGNATURE', 'IN_PROGRESS', ?, ?, ?)
                """, id, device, now, now, now.plusMinutes(10));
        return id;
    }

    private static SaveCommand sign(UUID session, UUID device, int points) {
        return new SaveCommand(session, device, PNG, "[[1,2,3]]", 10, 10, points, 1, 500,
                false, "TOUCH", 1000L, null, null);
    }

    private int points(UUID session) {
        return jdbc.queryForObject("SELECT point_count FROM counter_signatures WHERE session_id = ?",
                Integer.class, session);
    }

    private int count(UUID session) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures WHERE session_id = ?",
                Integer.class, session);
    }
}
