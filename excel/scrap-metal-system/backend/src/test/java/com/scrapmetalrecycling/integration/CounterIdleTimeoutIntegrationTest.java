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
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 <b>受付は「誰も触らずに N 分」で切れる。客が操作するたびに N 分延長。N は画面で変えられる（既定 3）</b>
 * （大王 2026-09-26 00:2x 問答卡「10分钟太久了，默认3分钟，后台可调节」＋「没人碰 3 分钟才过期」・V121）。
 *
 * <p>以前は派単の時点で「＋10 分」を 1 回書くだけで、客が何をしても延びず、ポーリングも延ばさなかった。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("受付の無操作タイムアウト（実 DB・V121）")
class CounterIdleTimeoutIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("idle_timeout_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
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
        jdbc.update("DELETE FROM company_settings");
        // 移行の DEFAULT がそのまま効くか見るため、列を指定せずに 1 行入れる（本番の既存行と同じ扱い）
        jdbc.update("INSERT INTO company_settings (company_name) VALUES ('架空商事')");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        // 派単は「いま繋がっている iPad」にしか出せない
        jdbc.update("UPDATE counter_devices SET last_seen_at = ? WHERE id = ?", LocalDateTime.now(JST), deviceId);
        // 予備値はわざと 10（表の値が効いていることを見分けるため）
        // BOARD #66（V123）: 回に属さない端末は動かない —— 営業の回を開いてこの端末を入れておく
        UUID shiftId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                + "VALUES (?, 'LIVE', '123456', '架空 管理者', 1, ?)", shiftId, LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET shift_id = ? WHERE id = ?", shiftId, deviceId);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    @Test
    @DisplayName("🔴 既定は 3 分（移行の DEFAULT）: 派単した受付は 3 分後に切れる")
    void defaultIsThreeMinutes() {
        UUID s = request();
        assertThat(minutesLeft(s)).isBetween(2.9, 3.05);
        assertThat(sessions.expiresMinutes()).as("画面の「いま効いている」も 3").isEqualTo(3);
    }

    @Test
    @DisplayName("🔴 画面で 5 分に変えたら、次の派単から 5 分")
    void settingChangesTheTimeout() {
        assertThat(sessions.updateIdleMinutes(5)).isEqualTo(5);
        UUID s = request();
        assertThat(minutesLeft(s)).isBetween(4.9, 5.05);
    }

    @Test
    @DisplayName("🔴 客が段を進めると、そこから 3 分に延びる")
    void stepExtends() {
        UUID s = claimed();
        almostExpired(s);
        sessions.markStep(s, deviceId, "PROFILE", null);
        assertThat(minutesLeft(s)).isBetween(2.9, 3.05);
    }

    @Test
    @DisplayName("🔴 客が申告を書くと、そこから 3 分に延びる")
    void declaredExtends() {
        UUID s = claimed();
        almostExpired(s);
        sessions.saveDeclared(s, deviceId, "{\"declared\":{\"name\":\"架空 太郎\"}}");
        assertThat(minutesLeft(s)).isBetween(2.9, 3.05);
    }

    @Test
    @DisplayName("🔴 ポーリング（接客中の読み直し）では延びない")
    void pollingDoesNotExtend() {
        UUID s = claimed();
        almostExpired(s);
        sessions.currentForDevice(deviceId);
        sessions.readingFor(s, deviceId);
        assertThat(minutesLeft(s)).isLessThan(0.6);
    }

    @Test
    @DisplayName("🔴 iPad の再読込で同じ受付を拾い直しても延びない（置きっぱなしの iPad が受付を生かし続けない）")
    void reclaimDoesNotExtend() {
        UUID s = claimed();
        almostExpired(s);
        sessions.claimPending(deviceId);
        assertThat(minutesLeft(s)).isLessThan(0.6);
    }

    @Test
    @DisplayName("画面が客の前に出た（PENDING→IN_PROGRESS）瞬間から数え直す")
    void firstClaimRestartsTheClock() {
        UUID s = request();
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?",
                LocalDateTime.now(JST).plusSeconds(30), s);
        sessions.claimPending(deviceId);
        assertThat(minutesLeft(s)).isBetween(2.9, 3.05);
    }

    @Test
    @DisplayName("1〜60 分以外は保存しない（画面の口も DB の CHECK も）")
    void outOfRangeIsRefused() {
        assertThatThrownBy(() -> sessions.updateIdleMinutes(0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> sessions.updateIdleMinutes(61)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE company_settings SET counter_idle_minutes = 0"))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(sessions.expiresMinutes()).isEqualTo(3);
    }

    /* ───────── 球が PC 側に在る間は数えない（A の査読・0 の決定 2026-09-26: 方案 1） ───────── */

    private static final String WITH_ITEMS = "{\"items\":[{\"productName\":\"上銅\",\"netWeight\":\"12.4\"}]}";

    @Test
    @DisplayName("🔴 署名を終えて明細待ち（DETAILS・PC がまだ明細を送っていない）の間は、3 分で切らない —— 称重が遅いのは客のせいではない")
    void awaitingThePcDoesNotExpire() {
        UUID s = claimed();
        sessions.markStep(s, deviceId, "SIGNATURE", null);
        sessions.markStep(s, deviceId, "DETAILS", null);

        assertThat(minutesLeft(s)).as("PC 側で称重中は無操作と数えない").isGreaterThan(60);
        sessions.expireStale();
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("IN_PROGRESS");
    }

    @Test
    @DisplayName("🔴 PC が明細を送った瞬間から 3 分を数え直す（球が客へ戻った）")
    void theClockRestartsWhenThePcSendsTheDetails() {
        UUID s = claimed();
        sessions.markStep(s, deviceId, "DETAILS", null);
        almostExpired(s);   // 期限が何であれ、送った瞬間から数え直すことを見る

        sessions.updateDisplay(s, WITH_ITEMS);

        assertThat(minutesLeft(s)).isBetween(2.9, 3.05);
    }

    @Test
    @DisplayName("明細が先に届いていれば、DETAILS に入った時点で球は客にある —— 普段どおり 3 分")
    void detailsAlreadySentMeansTheCustomerHasTheBall() {
        UUID s = claimed();
        sessions.updateDisplay(s, WITH_ITEMS);
        sessions.markStep(s, deviceId, "DETAILS", null);

        assertThat(minutesLeft(s)).isBetween(2.9, 3.05);
    }

    @Test
    @DisplayName("DETAILS より前に PC が見せる内容を変えても、客の無操作の数え方は変えない")
    void pcDisplayBeforeDetailsDoesNotTouchTheClock() {
        UUID s = claimed();
        almostExpired(s);
        sessions.updateDisplay(s, WITH_ITEMS);
        assertThat(minutesLeft(s)).isLessThan(0.6);
    }

    /* ───────── 下ごしらえ ───────── */

    private UUID request() {
        return sessions.request(deviceId, 1L, "架空 操作員", "tab-1", "8888", null, null, null, null);
    }

    private UUID claimed() {
        UUID s = request();
        sessions.claimPending(deviceId);
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("IN_PROGRESS");
        return s;
    }

    private void almostExpired(UUID s) {
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?",
                LocalDateTime.now(JST).plusSeconds(30), s);
    }

    private double minutesLeft(UUID s) {
        LocalDateTime expires = jdbc.queryForObject("SELECT expires_at FROM counter_sessions WHERE id = ?",
                LocalDateTime.class, s);
        return Duration.between(LocalDateTime.now(JST), expires).toMillis() / 60000.0;
    }
}
