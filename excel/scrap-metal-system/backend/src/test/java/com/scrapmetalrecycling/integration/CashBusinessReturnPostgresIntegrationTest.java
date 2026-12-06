package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.entity.OperatorCapability;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-business-return-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(FixedBusinessDayClock.class)
class CashBusinessReturnPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("cash_business_return")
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
    MockMvc mvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Test
    void firstPhysicalReturnLazyCreatesOriginalAccountPeriodAndReplayCreatesNone()
            throws Exception {
        resetCashControlFacts();
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertFundManager("return-lazy-period-operator", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                today.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "return-lazy-" + UUID.randomUUID());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", operatorId);
        ReturnCase purchase = new ReturnCase("CASH_ORDER_PAID_OUT", "CASH_ORDER_RETURN_IN",
                "PURCHASE_DRAWER", "CASH_ORDER");
        long payoutId = insertPayout(purchase, 1_600, operatorId, 999, today.minusDays(1));
        String key = "return-lazy-period-" + UUID.randomUUID();
        String body = returnBody(1_600, "現金を全額回収", "1234");

        try {
            String first = performReturn(payoutId, operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString();
            assertThat(jdbc.queryForMap("SELECT period_start,period_end,state,"
                            + "opened_from_close_version_id FROM cash_control_periods "
                            + "WHERE account_code='PURCHASE_DRAWER' AND state='OPEN'"))
                    .containsEntry("period_start", java.sql.Date.valueOf(today))
                    .containsEntry("period_end", java.sql.Date.valueOf(today))
                    .containsEntry("state", "OPEN");
            assertThat(jdbc.queryForObject("SELECT opened_from_close_version_id IS NOT NULL "
                    + "FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' AND state='OPEN'",
                    Boolean.class)).isTrue();

            jdbc.update("DELETE FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                    + "AND state='OPEN'");
            int beforeReplay = jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class);
            assertThat(performReturn(payoutId, operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString()).isEqualTo(first);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                    .isEqualTo(beforeReplay);
        } finally {
            resetCashControlFacts();
        }
    }

    @Test
    void eachPayoutTypeReturnsFullAmountOnceToOriginalAccountWithCanonicalReplay() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertFundManager("return-operator", "1234");
        long otherOperatorId = insertFundManager("return-other-operator", "1234");
        openAccounts(today, operatorId);

        List<ReturnCase> cases = List.of(
                new ReturnCase("CASH_ORDER_PAID_OUT", "CASH_ORDER_RETURN_IN",
                        "PURCHASE_DRAWER", "CASH_ORDER"),
                new ReturnCase("PETTY_EXPENSE_PAID_OUT", "PETTY_EXPENSE_RETURN_IN",
                        "PETTY_CASH", "CASH_EXPENSE"),
                new ReturnCase("PAYABLE_CASH_PAID_OUT", "PAYABLE_CASH_RETURN_IN",
                        "SAFE_RESERVE", "PURCHASE_PAYMENT"));

        int index = 0;
        for (ReturnCase returnCase : cases) {
            long amount = 1200 + index;
            long payoutId = insertPayout(returnCase, amount, operatorId, index);
            String key = "return-case-" + index;
            String body = returnBody(amount, "  実際に現金を回収  ", "1234");

            String first = performReturn(payoutId, operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.eventType").value(returnCase.returnEvent()))
                    .andExpect(jsonPath("$.accountCode").value(returnCase.account()))
                    .andExpect(jsonPath("$.amount").value(amount))
                    .andExpect(jsonPath("$.sourceType").value("CASH_PAYOUT_EVENT"))
                    .andExpect(jsonPath("$.sourceId").value(Long.toString(payoutId)))
                    .andReturn().getResponse().getContentAsString();

            if (index == 0) {
                jdbc.update("UPDATE cash_control_periods SET state='COUNTING' WHERE account_code=?",
                        returnCase.account());
                jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                        + "WHERE account_code=?", otherOperatorId, returnCase.account());
            }
            String replay;
            try {
                replay = performReturn(payoutId, operatorId, key, body)
                        .andExpect(status().isCreated())
                        .andReturn().getResponse().getContentAsString();
            } finally {
                if (index == 0) {
                    jdbc.update("UPDATE cash_control_periods SET state='OPEN' WHERE account_code=?",
                            returnCase.account());
                    jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                            + "WHERE account_code=?", operatorId, returnCase.account());
                }
            }
            assertThat(replay).isEqualTo(first);

            performReturn(payoutId, operatorId, key + "-different", body)
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("CASH_ALREADY_RETURNED"));

            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE event_type=? "
                            + "AND source_type='CASH_PAYOUT_EVENT' AND source_id=? AND amount=? "
                            + "AND reversal_of_event_id IS NULL AND reason='実際に現金を回収'",
                    Integer.class, returnCase.returnEvent(), Long.toString(payoutId), amount)).isOne();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p "
                            + "JOIN cash_events e ON e.id=p.event_id WHERE e.event_type=? "
                            + "AND e.source_id=? AND p.account_code=? AND p.signed_amount=? "
                            + "AND p.affects_operating_expected=TRUE",
                    Integer.class, returnCase.returnEvent(), Long.toString(payoutId),
                    returnCase.account(), amount)).isOne();
            index++;
        }
    }

    @Test
    void wrongPinAndMissingSafeCapabilityLeaveFinancialTablesUnchanged() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long managerId = insertFundManager("return-security-manager", "1234");
        long ordinaryId = insertOperator("return-security-ordinary", "1234");
        openAccounts(today, managerId);
        ReturnCase payable = new ReturnCase("PAYABLE_CASH_PAID_OUT", "PAYABLE_CASH_RETURN_IN",
                "SAFE_RESERVE", "PURCHASE_PAYMENT");
        long payoutId = insertPayout(payable, 3100, managerId, 100);
        long nonReturnEventId = insertNonReturnEvent(managerId);
        FinancialCounts before = financialCounts();

        performReturn(Long.MAX_VALUE, managerId, "return-wrong-pin-missing-source",
                returnBody(3100, "返還", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        performReturn(nonReturnEventId, managerId, "return-wrong-pin-invalid-source",
                returnBody(200, "返還", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        performReturn(payoutId, managerId, "return-wrong-pin-invalid-semantics",
                returnBody(999, "   ", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        performReturn(payoutId, managerId, "return-wrong-pin",
                returnBody(3100, "返還", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        assertThat(financialCounts()).isEqualTo(before);

        performReturn(payoutId, ordinaryId, "return-missing-capability",
                returnBody(3100, "返還", "1234"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_FUND_MANAGE_REQUIRED"));
        assertThat(financialCounts()).isEqualTo(before);
    }

    @Test
    void newReturnRequiresWritablePeriodAndCurrentDrawerCustodianButReplayPrecedesThoseGuards()
            throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long actorId = insertFundManager("return-guard-actor", "1234");
        long otherId = insertFundManager("return-guard-other", "1234");
        openAccounts(today, actorId);
        ReturnCase purchase = new ReturnCase("CASH_ORDER_PAID_OUT", "CASH_ORDER_RETURN_IN",
                "PURCHASE_DRAWER", "CASH_ORDER");
        long payoutId = insertPayout(purchase, 4200, actorId, 200);
        FinancialCounts before = financialCounts();

        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", otherId);
        performReturn(payoutId, actorId, "return-not-custodian",
                returnBody(4200, "返還", "1234"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_CUSTODIAN_REQUIRED"));
        assertThat(financialCounts()).isEqualTo(before);

        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", actorId);
        jdbc.update("UPDATE cash_control_periods SET state='COUNTING' "
                + "WHERE account_code='PURCHASE_DRAWER'");
        performReturn(payoutId, actorId, "return-counting",
                returnBody(4200, "返還", "1234"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_PERIOD_NOT_WRITABLE"));
        assertThat(financialCounts()).isEqualTo(before);

        jdbc.update("UPDATE cash_control_periods SET state='OPEN' "
                + "WHERE account_code='PURCHASE_DRAWER'");
        String key = "return-canonical-" + UUID.randomUUID();
        performReturn(payoutId, actorId, key, returnBody(4200, "  返還理由  ", "1234"))
                .andExpect(status().isCreated());
        FinancialCounts afterSuccess = financialCounts();

        jdbc.update("UPDATE cash_control_periods SET state='COUNTING' "
                + "WHERE account_code='PURCHASE_DRAWER'");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", otherId);
        performReturn(payoutId, actorId, key, returnBody(4201, "返還理由", "1234"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performReturn(payoutId, actorId, key, returnBody(4200, "別理由", "1234"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performReturn(payoutId, otherId, key, returnBody(4200, "返還理由", "1234"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(financialCounts()).isEqualTo(afterSuccess);
    }

    @Test
    void nullReturnCommandFactsReturnStableErrorsWithoutFinancialWrite() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long actorId = insertFundManager("return-null-boundary", "1234");
        openAccounts(today, actorId);
        ReturnCase purchase = new ReturnCase("CASH_ORDER_PAID_OUT", "CASH_ORDER_RETURN_IN",
                "PURCHASE_DRAWER", "CASH_ORDER");
        long payoutId = insertPayout(purchase, 1800, actorId, 300);
        List<NullReturnCase> cases = List.of(
                new NullReturnCase("null", "CASH_BODY_REQUIRED"),
                new NullReturnCase("{\"confirmationAmount\":null,\"reason\":\"返還\","
                        + "\"pin\":\"1234\"}", "CASH_AMOUNT_INVALID"),
                new NullReturnCase("{\"confirmationAmount\":1800,\"reason\":null,"
                        + "\"pin\":\"1234\"}", "CASH_REASON_REQUIRED"),
                new NullReturnCase("{\"confirmationAmount\":1800,\"reason\":\"返還\","
                        + "\"pin\":null}", "CASH_PIN_REQUIRED"));

        int index = 0;
        for (NullReturnCase invalid : cases) {
            FinancialCounts before = financialCounts();
            performReturn(payoutId, actorId, "return-null-" + index++, invalid.body())
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value(invalid.errorCode()));
            assertThat(financialCounts()).isEqualTo(before);
        }
    }

    @Test
    void returnReasonAcceptsTwoThousandCharactersAndRejectsTwoThousandOneWithoutWrite()
            throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long actorId = insertFundManager("return-reason-boundary", "1234");
        openAccounts(today, actorId);
        ReturnCase purchase = new ReturnCase("CASH_ORDER_PAID_OUT", "CASH_ORDER_RETURN_IN",
                "PURCHASE_DRAWER", "CASH_ORDER");
        long acceptedPayoutId = insertPayout(purchase, 2_000, actorId, 401);
        long rejectedPayoutId = insertPayout(purchase, 2_001, actorId, 402);
        String acceptedReason = "返".repeat(2_000);
        String rejectedReason = "返".repeat(2_001);

        performReturn(acceptedPayoutId, actorId, "return-reason-accepted",
                returnBody(2_000, acceptedReason, "1234"))
                .andExpect(status().isCreated());
        assertThat(jdbc.queryForObject("SELECT char_length(reason) FROM cash_events "
                        + "WHERE event_type='CASH_ORDER_RETURN_IN' AND source_type='CASH_PAYOUT_EVENT' "
                        + "AND source_id=?", Integer.class, Long.toString(acceptedPayoutId)))
                .isEqualTo(2_000);

        FinancialCounts beforeRejected = financialCounts();
        performReturn(rejectedPayoutId, actorId, "return-reason-rejected",
                returnBody(2_001, rejectedReason, "1234"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_REASON_TOO_LONG"));
        assertThat(financialCounts()).isEqualTo(beforeRejected);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                        + "WHERE event_type='CASH_ORDER_RETURN_IN' AND source_type='CASH_PAYOUT_EVENT' "
                        + "AND source_id=?", Integer.class, Long.toString(rejectedPayoutId)))
                .isZero();
    }

    private org.springframework.test.web.servlet.ResultActions performReturn(
            long payoutId, long operatorId, String key, String body) throws Exception {
        return mvc.perform(post("/cash-control/events/{payoutEventId}/cash-return", payoutId)
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", operatorId)
                .requestAttr("operatorName", "stale-token-name")
                .requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private String returnBody(long amount, String reason, String pin) {
        return """
                {
                  "confirmationAmount": %d,
                  "reason": "%s",
                  "pin": "%s"
                }
                """.formatted(amount, reason, pin);
    }

    private long insertFundManager(String loginCode, String pin) {
        loginCode = loginCode + "-" + UUID.randomUUID().toString().substring(0, 8);
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('DB返金担当',?,'OPERATOR',TRUE,?) RETURNING id",
                Long.class, loginCode, new BCryptPasswordEncoder().encode(pin));
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) VALUES (?,?,?)",
                loginCode, OperatorCapability.CASH_FUND_MANAGE, "Task3 return integration");
        return id;
    }

    private long insertOperator(String loginCode, String pin) {
        loginCode = loginCode + "-" + UUID.randomUUID().toString().substring(0, 8);
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('DB返金一般担当',?,'OPERATOR',TRUE,?) RETURNING id",
                Long.class, loginCode, new BCryptPasswordEncoder().encode(pin));
    }

    private void openAccounts(LocalDate today, long custodianId) {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", custodianId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PURCHASE_DRAWER',?,?, 'DAILY','OPEN'),"
                        + "('PETTY_CASH',?,?, 'DAILY','OPEN'),"
                        + "('SAFE_RESERVE',date_trunc('month',?::date)::date,"
                        + "(date_trunc('month',?::date)+interval '1 month - 1 day')::date,'MONTHLY','OPEN') "
                        + "ON CONFLICT (account_code,period_start) DO UPDATE SET state='OPEN'",
                today, today, today, today, today, today);
    }

    private FinancialCounts financialCounts() {
        return new FinancialCounts(
                jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class));
    }

    private void resetCashControlFacts() {
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_transfers,cash_events,"
                + "cash_action_approvals RESTART IDENTITY CASCADE");
        jdbc.update("UPDATE cash_account_states SET last_event_seq=0,version=0,"
                + "current_custodian_operator_id=NULL,pending_custody_handover_id=NULL");
    }

    private long insertPayout(ReturnCase returnCase, long amount, long actorId, int index) {
        return insertPayout(returnCase, amount, actorId, index, null);
    }

    private long insertPayout(ReturnCase returnCase, long amount, long actorId, int index,
                              LocalDate businessDate) {
        return jdbc.queryForObject("""
                WITH created AS (
                  INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,
                                          source_version,idempotency_key,actor_operator_id,reason)
                  VALUES (?,COALESCE(?::date,current_date),?,?,?,1,?,?, 'Task3 seeded payout')
                  RETURNING id
                )
                INSERT INTO cash_postings(event_id,account_code,account_seq,signed_amount,
                                          affects_operating_expected)
                SELECT id,?,1,?,TRUE FROM created
                RETURNING event_id
                """, Long.class, returnCase.payoutEvent(), businessDate, amount, returnCase.sourceType(),
                "seed-source-" + index, "seed-payout-" + index, actorId,
                returnCase.account(), -amount);
    }

    private long insertNonReturnEvent(long actorId) {
        return jdbc.queryForObject("""
                WITH created AS (
                  INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,
                                          source_version,idempotency_key,actor_operator_id,reason)
                  VALUES ('BANK_TO_SAFE_IN',current_date,200,'BANK_MOVEMENT',
                          'seed-non-return',1,'seed-non-return',?,'Task3 non-return event')
                  RETURNING id
                )
                INSERT INTO cash_postings(event_id,account_code,account_seq,signed_amount,
                                          affects_operating_expected)
                SELECT id,'SAFE_RESERVE',1,200,TRUE FROM created
                RETURNING event_id
                """, Long.class, actorId);
    }

    private record ReturnCase(String payoutEvent, String returnEvent, String account,
                              String sourceType) { }

    private record FinancialCounts(int events, int postings) { }

    private record NullReturnCase(String body, String errorCode) { }
}
