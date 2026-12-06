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
 * 🔴 客が明細を確認した後も、iPad は明細を出したまま PC を待つ（Q-17・大王 2026-09-26「明细页面直到 pc 点击了记入出纳账就返回待机」）。
 * iPad は自分の受付の行方を {@code outcomeOf} で聞く。待つ間は {@code AWAITING_PC}、戻ってよくなったら {@code COMPLETED}、
 * 次のお客様が来ていれば {@code COMPLETED_NEXT}（「ありがとう」を出さずにすぐ譲る）。判断は {@code CounterAwaitRelease}。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細確認の後に iPad を待機へ戻す合図（実 DB・Q-17）")
class CounterAwaitSettlementIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("await_settlement_test").withUsername("test").withPassword("test");

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static JdbcTemplate jdbc;
    private static final java.util.concurrent.atomic.AtomicInteger NEXT_SLIP_NO = new java.util.concurrent.atomic.AtomicInteger(910000);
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
        jdbc.update("DELETE FROM slips WHERE slip_no >= 910000");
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
        // BOARD #66（V123）: 回に属さない端末は動かない —— 営業の回を開いてこの端末を入れておく
        UUID shiftId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_shifts (id, mode, code, opened_by, opened_by_operator_id, opened_at) "
                + "VALUES (?, 'LIVE', '123456', '架空 管理者', 1, ?)", shiftId, LocalDateTime.now());
        jdbc.update("UPDATE counter_devices SET shift_id = ? WHERE id = ?", shiftId, deviceId);
        // 予備値はわざと 10（表の値が効いていることを見分けるため）
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    @Test
    @DisplayName("🔴 客が確認しただけでは待つ（伝票はまだ結び付いていない）")
    void waitsRightAfterTheCustomerConfirms() {
        UUID s = confirmedByCustomer();
        assertThat(sessions.outcomeOf(s, deviceId)).contains("AWAITING_PC");
    }

    @Test
    @DisplayName("🔴 買い: 印刷しただけでは待つ・出納帳へ記入したら戻す")
    void purchaseIsReleasedByTheLedger() {
        UUID s = confirmedByCustomer();
        long slip = slip("PURCHASE", "PRINTED");
        attach(s, slip);
        jdbc.update("UPDATE slips SET printed_at = ? WHERE id = ?", LocalDateTime.now(JST), slip);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("AWAITING_PC");

        jdbc.update("UPDATE slips SET status = 'LEDGER_CONFIRMED', ledger_confirmed_at = ? WHERE id = ?", LocalDateTime.now(JST), slip);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("COMPLETED");
    }

    @Test
    @DisplayName("🔴 売り: 印刷で戻す")
    void saleIsReleasedByPrinting() {
        UUID s = confirmedByCustomer();
        long slip = slip("SALE", "SAVED");
        attach(s, slip);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("AWAITING_PC");
        jdbc.update("UPDATE slips SET status = 'PRINTED', printed_at = ? WHERE id = ?", LocalDateTime.now(JST), slip);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("COMPLETED");
    }

    @Test
    @DisplayName("🔴 兜底: 最後の動作から 3 分（受付の無操作タイムアウト）で戻す")
    void fallsBackToTheIdleTimeout() {
        UUID s = confirmedByCustomer();
        jdbc.update("UPDATE counter_sessions SET details_confirmed_at = ? WHERE id = ?",
                LocalDateTime.now(JST).minusMinutes(4), s);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("COMPLETED");
    }

    @Test
    @DisplayName("🔴 操作員の「受け取る」も動作 —— そこから数え直す")
    void collectingRestartsTheClock() {
        UUID s = confirmedByCustomer();
        jdbc.update("UPDATE counter_sessions SET details_confirmed_at = ?, collected_at = ? WHERE id = ?",
                LocalDateTime.now(JST).minusMinutes(10), LocalDateTime.now(JST).minusMinutes(1), s);
        assertThat(sessions.outcomeOf(s, deviceId)).contains("AWAITING_PC");
    }

    @Test
    @DisplayName("🔴 次のお客様がこの iPad へ送られたら、待たずに譲る")
    void yieldsToTheNextCustomer() {
        UUID s = confirmedByCustomer();
        request();
        assertThat(sessions.outcomeOf(s, deviceId)).contains("COMPLETED_NEXT");
    }

    @Test
    @DisplayName("陽性対照: 取消は今までどおり CANCELLED（待つのは確認済みの受付だけ）")
    void cancelledIsUnchanged() {
        UUID s = claimed();
        sessions.cancel(s, "試験");
        assertThat(sessions.outcomeOf(s, deviceId)).contains("CANCELLED");
    }

    private UUID confirmedByCustomer() {
        UUID s = claimed();
        sessions.markStep(s, deviceId, "SIGNATURE", null);
        sessions.markStep(s, deviceId, "DETAILS", null);
        sessions.confirm(s, deviceId, "{\"identityConfirmed\":true}", "DETAILS");
        assertThat(jdbc.queryForObject("SELECT status FROM counter_sessions WHERE id = ?", String.class, s))
                .isEqualTo("COMPLETED");
        return s;
    }

    private long slip(String type, String status) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_name,status,slip_type,total_amount,tax_amount,"
                + "total_net_weight,transaction_date) VALUES (?, '架空 太郎', ?, ?, 1000, 91, 10, CURRENT_DATE) RETURNING id",
                Long.class, NEXT_SLIP_NO.getAndIncrement(), status, type);
    }

    private void attach(UUID session, long slipId) {
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", slipId, session);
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
