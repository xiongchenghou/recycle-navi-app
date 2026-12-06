package com.scrapmetalrecycling.integration;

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
 * 🔴 BOARD #38（Q-20260926-01 ①）: <b>受け取った受付は iPad を押さえない</b> —— 前端と後端を同じ口径に。
 *
 * <p>客が署名して明細を見ないまま帰る → 操作員が「受け取る」（{@code collected_at} だけ入り、status は
 * IN_PROGRESS のまま）。前端 {@code counterSessionHoldsDevice} は 09-20 から<b>受け取り済み＝手を離す</b>と
 * 見て「iPad へ渡す」を押せるようにしていたが、後端 {@code request()} は status しか見ておらず 409 で断っていた。
 * しかも部分ユニーク索引（接客中は 1 台に 1 件）も status だけを見るので、判定を直すだけでは INSERT が落ちる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受け取った受付は iPad を押さえない（実 DB）")
class CounterCollectedReleasesDeviceIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("collected_release_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;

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
        jdbc.update("DELETE FROM counter_shifts");
        deviceId = UUID.randomUUID();
        // 心跳は「たった今」＝繋がっている端末（送る前の門を通すため）
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by, last_seen_at) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者', ?)",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32),
                LocalDateTime.now(), LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo")));
        // BOARD #66（V123）: 回に属さない端末は動かない —— 営業の回を開いてこの端末を入れておく
        UUID shiftId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                + "VALUES (?, 'LIVE', '123456', '架空 管理者', 1, ?)", shiftId, LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET shift_id = ? WHERE id = ?", shiftId, deviceId);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    @Test
    @DisplayName("🔴 署名済みで受け取った（明細は未確認・IN_PROGRESS）受付の後に、次の客を渡せる")
    void nextCustomerAfterCollect() {
        UUID first = signedInProgress();
        sessions.collect(first);

        UUID next = sessions.request(deviceId, 1L, "架空 操作員", "tab-2", "5678", null, null, "{}", "v1.5");

        assertThat(next).isNotNull();
        assertThat(status(next)).isEqualTo("PENDING");
        // 前の受付は終わる（iPad は黙って待機へ戻り、次を拾う）。取消ではない —— 受け取り済み
        assertThat(status(first)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("前の受付は受け取った中身を失わず、あとから伝票へ結べる")
    void collectedContentSurvivesTheHandOff() {
        UUID first = signedInProgress();
        sessions.collect(first);
        sessions.request(deviceId, 1L, "架空 操作員", "tab-2", "5678", null, null, "{}", "v1.5");

        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?",
                String.class, first)).isEqualTo("{\"declared\":{\"name\":\"架空 太郎\"}}");
        assertThat(jdbc.queryForObject("SELECT details_confirmed_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, first)).as("客は明細を確かめていない —— 刻まない").isNull();
        assertThat(jdbc.queryForObject("SELECT collected_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, first)).isNotNull();
    }

    @Test
    @DisplayName("申告が 1 つも届く前に受け取った受付でも、次の客を渡せる（COMPLETED にはできないので EXPIRED で閉じる）")
    void nextCustomerAfterCollectWithoutPayload() {
        UUID first = signedInProgress();
        jdbc.update("UPDATE counter_sessions SET submitted_json = NULL WHERE id = ?", first);
        sessions.collect(first);

        UUID next = sessions.request(deviceId, 1L, "架空 操作員", "tab-2", "5678", null, null, "{}", "v1.5");

        assertThat(status(next)).isEqualTo("PENDING");
        assertThat(status(first)).isEqualTo("EXPIRED");
    }

    @Test
    @DisplayName("陽性対照: まだ受け取っていない接客中の受付があれば、これまでどおり断る")
    void uncollectedStillHoldsTheDevice() {
        signedInProgress();

        assertThatThrownBy(() -> sessions.request(deviceId, 1L, "架空 操作員", "tab-2", "5678",
                null, null, "{}", "v1.5"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("接客中");
    }

    private UUID signedInProgress() {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status,
                   submitted_json, signed_at, created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', 'tab-1', '1234', 'DETAILS', 'IN_PROGRESS',
                        '{"declared":{"name":"架空 太郎"}}', ?, ?, ?, ?)
                """, id, deviceId, now, now, now, now.plusMinutes(10));
        jdbc.update("""
                INSERT INTO counter_signatures
                  (id, session_id, stroke_json, image_png, image_width, image_height,
                   point_count, stroke_count, duration_ms, has_pressure, input_kind, captured_at, created_at)
                VALUES (?, ?, '[]', ?, 10, 10, 3, 1, 500, false, 'TOUCH', ?, ?)
                """, UUID.randomUUID(), id, new byte[]{1, 2, 3}, now, now);
        return id;
    }

    private String status(UUID id) {
        return jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, id);
    }
}
