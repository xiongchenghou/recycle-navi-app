package com.scrapmetalrecycling.integration;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 <b>同じキーの再送は、日付の門より先に「既に記録したか」を見て再生する</b>（A の査読 2026-10-06）。
 *
 * <p>画面を開いたまま 0 時を跨ぎ、23:50 に送った支出の応答が失われて 0:10 に同じキーで再送されたとき、
 * 1 回目が落ちていれば<b>同じ結果を返す</b>こと。日付の門を再生より前に置くと、記録済みの支出に 409 が返り、
 * 前端はそれを「書かれていない」と読んで新しいキーで出し直す＝<b>同じ支出が 2 回計上される</b>。
 * 同じ日の再送しか試していなかった既存の試験は、順序を入れ替えても緑のままだった。</p>
 *
 * <p>時計を差し替えて本当に日付を跨がせる。陽性対照として、跨いだ後に<b>新しいキー</b>で昨日の日付を送ると 409。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=petty-cross-midnight-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class PettyExpenseCrossMidnightReplayIntegrationTest {

    /** JST 2026-10-05 23:50 */
    static final Instant BEFORE_MIDNIGHT = Instant.parse("2026-10-05T14:50:00Z");
    /** JST 2026-10-06 00:10 */
    static final Instant AFTER_MIDNIGHT = Instant.parse("2026-10-05T15:10:00Z");
    static final String YESTERDAY = "2026-10-05";

    /** 試験の中で針を進められる時計。CashControlService は起動時に 1 度だけ Clock を受け取るので、読むたびに今の値を返す */
    static final class MovableClock extends Clock {
        private volatile Instant now = BEFORE_MIDNIGHT;
        void set(Instant instant) { now = instant; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    static final MovableClock CLOCK = new MovableClock();

    @TestConfiguration
    static class MovableClockConfig {
        @Bean
        @Primary
        Clock movableClock() {
            return CLOCK;
        }
    }

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("petty_cross_midnight").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    private long operatorId;

    @BeforeEach
    void fresh() {
        CLOCK.set(BEFORE_MIDNIGHT);
        for (String table : new String[]{"cash_audit_log", "cash_business_command_receipts", "cash_expenses", "cash_deposits"}) {
            jdbc.execute("TRUNCATE TABLE " + table + " CASCADE");
        }
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                + "VALUES ('跨日担当',?,'OPERATOR',TRUE,?) RETURNING id", Long.class, "midnight-" + UUID.randomUUID(),
                new BCryptPasswordEncoder().encode("1234"));
    }

    private ResultActions expense(String key) throws Exception {
        return mvc.perform(post("/cash/expenses").header("Idempotency-Key", key)
                .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"" + YESTERDAY + "\",\"categoryName\":\"跨日\",\"amount\":700,\"description\":\"23時50分の分\",\"pin\":\"1234\"}"));
    }

    private int expenses() {
        return jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class);
    }

    private void crossesMidnightAndStillReplays() throws Exception {
        String key = "midnight-" + UUID.randomUUID();
        expense(key).andExpect(status().isCreated());
        assertThat(expenses()).isEqualTo(1);
        long firstId = jdbc.queryForObject("SELECT id FROM cash_expenses", Long.class);

        CLOCK.set(AFTER_MIDNIGHT);
        // 同じキー・同じ中身の再送: 日付の門より先に再生され、<b>最初の記録</b>が返る。2 件目は作られない
        //（再生の印は二財布モードだけが cashCommandDisposition で言う。現金管理モードは同じ記録を返すだけなので id で見る）
        expense(key).andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(firstId))
                .andExpect(jsonPath("$.expenseDate").value(YESTERDAY));
        assertThat(expenses()).isEqualTo(1);

        // 陽性対照: 門は跨いだ後も働いている —— 新しいキーで昨日を送ると 409
        expense("midnight-new-" + UUID.randomUUID()).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_BACKDATE_NOT_ALLOWED"));
        assertThat(expenses()).isEqualTo(1);
    }

    @Test
    void legacyModeReplaysARetryAcrossMidnightBeforeTheDateGuard() throws Exception {
        crossesMidnightAndStillReplays();
    }

    @Test
    void cashControlModeReplaysARetryAcrossMidnightBeforeTheDateGuard() throws Exception {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? WHERE account_code='PETTY_CASH'", operatorId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',?::date,?::date,'DAILY','OPEN')", YESTERDAY, YESTERDAY);
        crossesMidnightAndStillReplays();
    }
}
