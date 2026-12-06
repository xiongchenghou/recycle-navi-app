package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashDenominationQuantities;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.service.CashControlException;
import com.scrapmetalrecycling.service.CashControlService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDate;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=cash-control-integration-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
class CashControlSecurityPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("cash_control_security")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired
    CashControlService service;

    @Autowired
    JdbcTemplate jdbc;

    @Test
    void dbCurrentActorCapabilityAndRealPinRateLimitFailBeforeFinancialWrites() {
        String pinHash = new BCryptPasswordEncoder().encode("1234");
        long operatorId = jdbc.queryForObject("INSERT INTO operators "
                        + "(name,login_code,role,active,pin_hash) VALUES "
                        + "('現金担当','cash-security-operator','OPERATOR',TRUE,?) RETURNING id",
                Long.class, pinHash);
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) VALUES (?,?,?)",
                "cash-security-operator", OperatorCapability.CASH_FUND_MANAGE,
                "cash-control integration acceptance");
        LocalDate businessDate = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('SAFE_RESERVE',date_trunc('month',?::date)::date,"
                        + "(date_trunc('month',?::date)+interval '1 month - 1 day')::date,'MONTHLY','OPEN'),"
                        + "('PETTY_CASH',?::date,?::date,'DAILY','OPEN')",
                businessDate, businessDate, businessDate, businessDate);

        MockHttpServletRequest request = request(operatorId);
        CashControlRequests.Transfer valid = transfer("1234");
        assertThat(service.transfer("security-valid", valid, request).amount()).isEqualTo(10_000L);
        LedgerCounts afterValid = counts();

        jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", operatorId);
        assertCashError(() -> service.transfer("security-inactive", valid, request),
                HttpStatus.UNAUTHORIZED, "CASH_AUTH_REQUIRED");
        assertThat(counts()).isEqualTo(afterValid);

        jdbc.update("UPDATE operators SET active=TRUE WHERE id=?", operatorId);
        jdbc.update("DELETE FROM operator_capabilities WHERE login_code=?", "cash-security-operator");
        assertCashError(() -> service.transfer("security-no-capability", valid, request),
                HttpStatus.FORBIDDEN, "CASH_FUND_MANAGE_REQUIRED");
        assertThat(counts()).isEqualTo(afterValid);
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) VALUES (?,?,?)",
                "cash-security-operator", OperatorCapability.CASH_FUND_MANAGE,
                "cash-control integration acceptance");

        CashControlRequests.Transfer wrongPin = transfer("9999");
        for (int attempt = 0; attempt < 5; attempt++) {
            int currentAttempt = attempt;
            assertCashError(() -> service.transfer("security-wrong-pin-" + currentAttempt, wrongPin, request),
                    HttpStatus.UNAUTHORIZED, "CASH_PIN_INVALID");
            assertThat(counts()).isEqualTo(afterValid);
        }
        assertCashError(() -> service.transfer("security-locked-pin", wrongPin, request),
                HttpStatus.TOO_MANY_REQUESTS, "CASH_PIN_LOCKED");
        assertThat(counts()).isEqualTo(afterValid);
    }

    private MockHttpServletRequest request(long operatorId) {
        MockHttpServletRequest result = new MockHttpServletRequest();
        result.setAttribute("operatorId", operatorId);
        result.setAttribute("role", "ADMIN");
        result.setAttribute("operatorName", "stale token name");
        return result;
    }

    private CashControlRequests.Transfer transfer(String pin) {
        CashControlRequests.Transfer result = new CashControlRequests.Transfer();
        result.setToAccount("PETTY_CASH");
        result.setPin(pin);
        result.setReason("現金セキュリティ統合テスト");
        result.setDenominations(new CashDenominationQuantities(1, 0, 0, 0, 0, 0, 0, 0, 0));
        return result;
    }

    private void assertCashError(ThrowingCall call, HttpStatus status, String code) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(CashControlException.class, error -> {
            assertThat(error.status()).isEqualTo(status);
            assertThat(error.code()).isEqualTo(code);
        });
    }

    private LedgerCounts counts() {
        return new LedgerCounts(
                jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Long.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_events", Long.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_postings", Long.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines", Long.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Long.class),
                jdbc.queryForObject("SELECT sum(last_event_seq) FROM cash_account_states", Long.class),
                jdbc.queryForObject("SELECT sum(version) FROM cash_account_states", Long.class));
    }

    @FunctionalInterface
    private interface ThrowingCall {
        void run();
    }

    private record LedgerCounts(long transfers, long events, long postings, long denominationLines,
                                long approvals, long accountSequence, long accountVersion) { }
}
