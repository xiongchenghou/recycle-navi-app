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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import com.scrapmetalrecycling.util.JstBusinessDate;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 小口現金の支出の<b>日付の門</b>（大王 2026-10-05「補記は A」の第一段：先に穴を塞ぐ）。
 *
 * <p>従来、後端に日付の検査が無く、直接 API を叩けば<b>明日でも去年でも</b>任意の日付で書けた（前端が業務日に固定していただけ）。
 * 現金管理モードでは、帳簿の日付だけ過去・現金事件は今日、で小口帳と現金管理の 2 冊が分裂する。
 * この段では「<b>今日（サーバー業務日）の記録だけ通す</b>」。過去日付の補記は、監査・送付済み月の理由・画面と一緒に次の段で開ける。</p>
 *
 * <p>🔴 試験の「今日」とサーバーの業務日は<b>同じ時計</b>から取る（2026-10-22 CI 赤: JST 00:00:10 に流れた便で、
 * 試験は前日を握ったまま、門は日付が変わった後に評価して 201 のはずが 409）。時計は JST 23:59:59.999 に止め、
 * 壁時計がいつでも結果が変わらないようにする。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=petty-date-guard-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class PettyExpenseDateGuardPostgresIntegrationTest {

    /** JST 2026-10-22 23:59:59.999 —— 日付が変わる直前。試験と門が別々の時計を読めば、ここで必ず食い違う */
    static final Instant NOW = Instant.parse("2026-10-22T14:59:59.999Z");

    @TestConfiguration
    static class FixedClockConfig {
        @Bean
        @Primary
        Clock fixedClock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("petty_date_guard").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired Clock clock;

    private LocalDate today;
    private long operatorId;

    @BeforeEach
    void fresh() {
        today = clock.instant().atZone(JstBusinessDate.ZONE).toLocalDate();
        for (String table : new String[]{"cash_audit_log", "cash_business_command_receipts", "cash_expenses", "cash_deposits"}) {
            jdbc.execute("TRUNCATE TABLE " + table + " CASCADE");
        }
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");   // 旧モードに戻す
        // PIN の扱いはこの試験の関心ではない（PIN を使う版でも使わない版でも通る）: 正しい PIN を付けて送る
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                + "VALUES ('日付門担当',?,'OPERATOR',TRUE,?) RETURNING id", Long.class, "date-guard-" + UUID.randomUUID(),
                new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder().encode("1234"));
    }

    private void startCashControl() {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? WHERE account_code='PETTY_CASH'", operatorId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',?,?, 'DAILY','OPEN') ON CONFLICT DO NOTHING", today, today);
    }

    private ResultActions expense(LocalDate date) throws Exception {
        return mvc.perform(post("/cash/expenses").header("Idempotency-Key", "guard-" + UUID.randomUUID())
                .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"" + date + "\",\"categoryName\":\"日付門\",\"amount\":500,\"description\":\"日付門の試験\",\"pin\":\"1234\"}"));
    }

    private int count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class);
    }

    @Test
    void legacyModeAcceptsTodayOnly() throws Exception {
        expense(today).andExpect(status().isCreated());
        int expenses = count("cash_expenses");

        expense(today.plusDays(1)).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_DATE_FUTURE"));
        expense(today.minusDays(1)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_BACKDATE_NOT_ALLOWED"));
        expense(today.minusYears(1)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_BACKDATE_NOT_ALLOWED"));
        assertThat(count("cash_expenses")).isEqualTo(expenses);
    }

    @Test
    void cashControlModeAcceptsTodayOnlyAndRefusalsWriteNothing() throws Exception {
        startCashControl();
        expense(today).andExpect(status().isCreated());
        int expenses = count("cash_expenses");
        int events = count("cash_events");
        int postings = count("cash_postings");

        expense(today.plusDays(1)).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_DATE_FUTURE"));
        expense(today.minusDays(2)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_BACKDATE_NOT_ALLOWED"));
        assertThat(count("cash_expenses")).isEqualTo(expenses);
        assertThat(count("cash_events")).isEqualTo(events);
        assertThat(count("cash_postings")).isEqualTo(postings);
    }

    @Test
    void aRetryOfTodaysRequestStillReplays() throws Exception {
        String key = "replay-" + UUID.randomUUID();
        String body = "{\"date\":\"" + today + "\",\"categoryName\":\"再送\",\"amount\":300,\"description\":\"再送\",\"pin\":\"1234\"}";
        for (int i = 0; i < 2; i++) {
            mvc.perform(post("/cash/expenses").header("Idempotency-Key", key)
                            .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isCreated());
        }
        assertThat(count("cash_expenses")).isEqualTo(1);
    }
}
