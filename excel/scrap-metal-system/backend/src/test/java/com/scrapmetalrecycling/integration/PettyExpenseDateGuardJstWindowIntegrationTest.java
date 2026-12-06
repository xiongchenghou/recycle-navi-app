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
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 日付の門の「今日」は <b>JST の業務日</b>であって、UTC の日付でも JVM の now() でもない
 * （総司令の発布前チェック・2026-10-05）。JST 00:00〜09:00 は UTC ではまだ前の日なので、UTC で数えると 1 日ずれる。
 * CI は UTC なので、ここで<b>時計を固定して</b>その時間帯を直接再現する。
 *
 * <p>固定する時刻: 2026-10-04T16:30:00Z ＝ JST 2026-10-05 01:30（UTC の日付は 10-04）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=petty-date-guard-jst-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class PettyExpenseDateGuardJstWindowIntegrationTest {

    /** JST 2026-10-05 01:30（UTC では 2026-10-04 16:30） */
    static final Instant NOW = Instant.parse("2026-10-04T16:30:00Z");
    static final LocalDate JST_TODAY = LocalDate.of(2026, 10, 5);
    static final LocalDate UTC_TODAY = LocalDate.of(2026, 10, 4);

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
            .withDatabaseName("petty_date_guard_jst").withUsername("postgres").withPassword("postgres");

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
        for (String table : new String[]{"cash_audit_log", "cash_business_command_receipts", "cash_expenses", "cash_deposits"}) {
            jdbc.execute("TRUNCATE TABLE " + table + " CASCADE");
        }
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                + "VALUES ('JST担当',?,'OPERATOR',TRUE,?) RETURNING id", Long.class, "jst-window-" + UUID.randomUUID(),
                new BCryptPasswordEncoder().encode("1234"));
    }

    private ResultActions expense(LocalDate date) throws Exception {
        return mvc.perform(post("/cash/expenses").header("Idempotency-Key", "jst-" + UUID.randomUUID())
                .requestAttr("operatorId", operatorId).requestAttr("operatorName", "x").requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"" + date + "\",\"categoryName\":\"JST\",\"amount\":500,\"description\":\"JST 時間帯\",\"pin\":\"1234\"}"));
    }

    @Test
    void atJst0130TodayIsTheJstDateNotTheUtcDate() throws Exception {
        // JST の今日（10-05）は通る。UTC の日付（10-04）は JST ではもう「昨日」＝不可。10-06 は明日＝不可
        expense(JST_TODAY).andExpect(status().isCreated());
        expense(UTC_TODAY).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("CASH_BACKDATE_NOT_ALLOWED"));
        expense(JST_TODAY.plusDays(1)).andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_DATE_FUTURE"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class)).isEqualTo(1);
    }

    @Test
    void theSameHoldsUnderCashControl() throws Exception {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? WHERE account_code='PETTY_CASH'", operatorId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',?,?, 'DAILY','OPEN')", JST_TODAY, JST_TODAY);
        expense(UTC_TODAY).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("CASH_BACKDATE_NOT_ALLOWED"));
        expense(JST_TODAY).andExpect(status().isCreated());
    }
}
