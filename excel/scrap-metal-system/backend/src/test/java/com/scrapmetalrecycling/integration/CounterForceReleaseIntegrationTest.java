package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterDetailConfirmations;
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
 * 🔴 BOARD #41（Q-20260926-06）: 設定→受付端末の「強制解放」。断電・再起動・どのタブが押さえているか
 * 分からないとき、ADMIN が一押しでその端末の受付を全部片付ける。大王は「押し間違えたら消える」を承知している。
 * 片付け方は既存の取消と同じ —— 客が同意して送信した申告は残る。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("強制解放: その端末の受付を全部片付ける（実 DB）")
class CounterForceReleaseIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("force_release_test").withUsername("test").withPassword("test");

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
    @DisplayName("確認済みで iPad に出たままの買取（COMPLETED）も占有に出て、強制解放で閉じ、1 件と数える")
    void forceReleaseClosesCompletedResident() {
        UUID s = residentCompleted("3");

        CounterSessionService.DeviceOccupancy occ = sessions.occupancyOf(deviceId);
        assertThat(occ.live()).isNull();
        assertThat(occ.resident().sessionId()).isEqualTo(s);
        assertThat(occ.resident().plateNo()).isEqualTo("3");

        assertThat(sessions.forceRelease(deviceId, "admin")).isEqualTo(1);
        assertThat(sessions.occupancyOf(deviceId).resident()).isNull();
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, s)).isEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT closed_reason FROM counter_detail_confirmations WHERE session_id = ?", String.class, s))
                .isEqualTo(CounterDetailConfirmations.CLOSED_FORCE);
    }

    @Test
    @DisplayName("押さえている受付（車号・段・いつから）を答える。顧客名は出さない")
    void occupancyNamesTheHolder() {
        UUID s = session("IN_PROGRESS", false, "1234");

        CounterSessionService.DeviceOccupancy occ = sessions.occupancyOf(deviceId);

        assertThat(occ.live()).isNotNull();
        assertThat(occ.live().sessionId()).isEqualTo(s);
        assertThat(occ.live().plateNo()).isEqualTo("1234");
        assertThat(occ.live().step()).isEqualTo("DETAILS");
        assertThat(occ.live().since()).isNotNull();
    }

    @Test
    @DisplayName("🔴 強制解放: 接客中も一時中断も片付き、次の客を渡せる。誰がやったかが残る")
    void forceReleaseClearsEverythingOnTheDevice() {
        UUID live = session("IN_PROGRESS", false, "1234");
        UUID paused = session("SUSPENDED", false, "5678");

        int n = sessions.forceRelease(deviceId, "makoto");

        assertThat(n).isEqualTo(2);
        assertThat(status(live)).isEqualTo("CANCELLED");
        assertThat(status(paused)).isEqualTo("CANCELLED");
        assertThat(reason(live)).isEqualTo("FORCE_RELEASE:makoto");
        assertThat(sessions.occupancyOf(deviceId).live()).isNull();
        assertThat(sessions.request(deviceId, 1L, "架空 操作員", "tab-9", "9999", null, null, "{}", "v1.5"))
                .isNotNull();
    }

    @Test
    @DisplayName("🔴 同意して送信した申告は強制解放でも残る（既存の取消と同じ）。未同意は捨てる")
    void forceReleaseKeepsConsentedDeclaration() {
        UUID signed = session("IN_PROGRESS", true, "1234");

        sessions.forceRelease(deviceId, "makoto");

        assertThat(declaration(signed)).isEqualTo("{\"declared\":{\"name\":\"架空 太郎\"}}");
    }

    @Test
    @DisplayName("未同意の書きかけは強制解放で捨てる")
    void forceReleaseDiscardsUnconsented() {
        UUID s = session("IN_PROGRESS", false, "1234");

        sessions.forceRelease(deviceId, "makoto");

        assertThat(declaration(s)).isNull();
    }

    @Test
    @DisplayName("受け取り済みの接客中は取消ではなく完了で閉じる（受け取った中身を伝票へ結べるまま）")
    void forceReleaseCompletesCollected() {
        UUID s = signedInProgress();
        sessions.collect(s);

        sessions.forceRelease(deviceId, "makoto");

        assertThat(status(s)).isEqualTo("COMPLETED");
    }

    @Test
    @DisplayName("他の端末の受付には触らない")
    void otherDeviceIsUntouched() {
        UUID otherDevice = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付②','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                otherDevice, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        UUID mine = session("IN_PROGRESS", false, "1234");
        UUID theirs = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        jdbc.update("""
                INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, step, status,
                  created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空', '4321', 'PROFILE', 'IN_PROGRESS', ?, ?, ?)
                """, theirs, otherDevice, now, now, now.plusMinutes(10));

        sessions.forceRelease(deviceId, "makoto");

        assertThat(status(mine)).isEqualTo("CANCELLED");
        assertThat(status(theirs)).isEqualTo("IN_PROGRESS");
    }

    /** 買取: 客が確認して COMPLETED になり、PC が閉じるまで iPad に出たまま */
    private UUID residentCompleted(String plate) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status,
                   submitted_json, submitted_at, created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', 'tab-1', ?, 'DONE', 'COMPLETED', '{}'::jsonb, ?, ?, ?, ?)
                """, id, deviceId, plate, now, now, now, now.plusMinutes(10));
        jdbc.update("INSERT INTO counter_detail_confirmations "
                        + "(id, session_id, device_id, kind, confirmed_at, confirmed_rev, confirmed_total) "
                        + "VALUES (?,?,?,?,?,?,?)",
                UUID.randomUUID(), id, deviceId, CounterDetailConfirmations.KIND_PURCHASE, now, "r1", 23340L);
        return id;
    }

    private UUID session(String status, boolean signed, String plate) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status,
                   submitted_json, signed_at, consent_agreed_at, created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', 'tab-1', ?, 'DETAILS', ?,
                        '{"declared":{"name":"架空 太郎"}}', ?, ?, ?, ?, ?)
                """, id, deviceId, plate, status, signed ? now : null,
                // V117: 申告を残す条件は「同意して送信」の時刻。署名した便は iPad が同時に控える
                signed ? now : null, now, now, now.plusMinutes(10));
        if (signed) {
            jdbc.update("""
                    INSERT INTO counter_signatures
                      (id, session_id, stroke_json, image_png, image_width, image_height,
                       point_count, stroke_count, duration_ms, has_pressure, input_kind, captured_at, created_at)
                    VALUES (?, ?, '[]', ?, 10, 10, 3, 1, 500, false, 'TOUCH', ?, ?)
                    """, UUID.randomUUID(), id, new byte[]{1, 2, 3}, now, now);
        }
        return id;
    }

    private String reason(UUID id) {
        return jdbc.queryForObject("SELECT cancel_reason FROM counter_sessions WHERE id = ?", String.class, id);
    }

    private String declaration(UUID id) {
        return jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id = ?", String.class, id);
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
