package com.scrapmetalrecycling.migration;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.BeforeAll;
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

/**
 * 🔴 V117 の回填（総指揮 0・2026-09-26）: 配布の瞬間に<b>既に署名済み・まだ同意の時刻が無い</b>接客中の受付は、
 * 署名の時刻で同意を控える（版は NULL＝legacy）。これをしないと、移行前に押した客の申告が
 * 配布直後の期限切れ・取消で捨てられる（数分の窓）。
 *
 * <p>触るのは「接客中（PENDING / IN_PROGRESS / SUSPENDED）・署名の行が在る・同意の時刻が無い」行だけ。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("V117: 接客中で署名済みの受付は署名の時刻で同意を回填する（実 DB）")
class V117ConsentBackfillIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("v117_backfill").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private static final LocalDateTime SIGNED = LocalDateTime.of(2026, 9, 26, 10, 15, 30);
    private static UUID liveSigned, liveUnsigned, suspendedSigned, completedSigned, cancelledSigned;

    @BeforeAll
    static void migrateAroundV117() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration")
                .target(MigrationVersion.fromVersion("116")).load().migrate();
        jdbc = new JdbcTemplate(ds);

        // 端末は受付ごとに分ける（接客中は 1 台につき 1 件という部分ユニーク索引があるため）
        liveSigned = session("IN_PROGRESS", true);
        liveUnsigned = session("IN_PROGRESS", false);
        suspendedSigned = session("SUSPENDED", true);
        completedSigned = session("COMPLETED", true);
        cancelledSigned = session("CANCELLED", true);

        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
    }

    @Test
    @DisplayName("🔴 接客中・署名済みの受付は、署名の時刻で同意を控える（版は NULL＝legacy）")
    void liveSignedIsBackfilled() {
        assertThat(consentAt(liveSigned)).isEqualTo(SIGNED);
        assertThat(consentVersion(liveSigned)).isNull();
        assertThat(consentAt(suspendedSigned)).isEqualTo(SIGNED);
    }

    @Test
    @DisplayName("署名していない受付は触らない（同意したことにしない）")
    void unsignedIsUntouched() {
        assertThat(consentAt(liveUnsigned)).isNull();
    }

    @Test
    @DisplayName("終わった受付（COMPLETED・CANCELLED）は触らない —— 取消・期限切れの条件に掛からない")
    void finishedIsUntouched() {
        assertThat(consentAt(completedSigned)).isNull();
        assertThat(consentAt(cancelledSigned)).isNull();
    }

    private static UUID session(String status, boolean signed) {
        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                device, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        boolean completed = "COMPLETED".equals(status);
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status, submitted_json,
                   submitted_at, created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', '8888', 'DETAILS', ?, '{}', ?, ?, ?, ?)
                """, id, device, status, completed ? now : null, now, now, now.plusMinutes(10));
        if (signed) {
            jdbc.update("""
                    INSERT INTO counter_signatures
                      (id, session_id, stroke_json, image_png, image_width, image_height,
                       point_count, stroke_count, duration_ms, has_pressure, input_kind, captured_at, created_at)
                    VALUES (?, ?, '[]', ?, 10, 10, 3, 1, 500, false, 'TOUCH', ?, ?)
                    """, UUID.randomUUID(), id, new byte[]{1, 2, 3}, SIGNED, SIGNED);
        }
        return id;
    }

    private static LocalDateTime consentAt(UUID id) {
        return jdbc.queryForObject("SELECT consent_agreed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, id);
    }

    private static String consentVersion(UUID id) {
        return jdbc.queryForObject("SELECT consent_agreed_version FROM counter_sessions WHERE id = ?",
                String.class, id);
    }
}
