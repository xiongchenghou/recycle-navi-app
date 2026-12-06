package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.entity.OperatorCapability;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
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
import java.time.ZoneId;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-business-payable-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class CashBusinessPayablePostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("cash_business_payable")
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
    void firstCashPayableLazyCreatesCurrentSafePeriodAndReplayCreatesNone() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-lazy-period-operator", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                today.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "payable-lazy-" + UUID.randomUUID());
        long customerId = jdbc.queryForObject("INSERT INTO customers(name) "
                + "VALUES ('Task3 lazy payable customer') RETURNING id", Long.class);
        long payableId = insertPayable(customerId, "Task3 lazy payable customer", today, 2_000);
        String key = "payable-lazy-period-" + UUID.randomUUID();
        String body = cashBody(customerId, today, payableId, 1_000, "1234", false);

        try {
            String first = performCash(operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString();
            assertThat(jdbc.queryForMap("SELECT period_start,period_end,cadence,state,"
                            + "opened_from_close_version_id FROM cash_control_periods "
                            + "WHERE account_code='SAFE_RESERVE' AND state='OPEN'"))
                    .containsEntry("period_start", java.sql.Date.valueOf(today.withDayOfMonth(1)))
                    .containsEntry("period_end", java.sql.Date.valueOf(
                            today.withDayOfMonth(today.lengthOfMonth())))
                    .containsEntry("cadence", "MONTHLY")
                    .containsEntry("state", "OPEN");
            assertThat(jdbc.queryForObject("SELECT opened_from_close_version_id IS NOT NULL "
                    + "FROM cash_control_periods WHERE account_code='SAFE_RESERVE' AND state='OPEN'",
                    Boolean.class)).isTrue();

            jdbc.update("DELETE FROM cash_control_periods WHERE account_code='SAFE_RESERVE' AND state='OPEN'");
            int beforeReplay = jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class);
            assertThat(performCash(operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString()).isEqualTo(first);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                    .isEqualTo(beforeReplay);
        } finally {
            jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        }
    }

    @Test
    void payableCashRejectsFractionalOrOverflowingPaymentAmountBeforeAnyWrite() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-invalid-amount-operator", "1234");
        openSafe(today);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 invalid amount customer') RETURNING id",
                Long.class);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        for (String invalidAmount : new String[]{"1000.5", "9223372036854775808"}) {
            String body = """
                    {
                      "customerId": %d,
                      "paymentDate": "%s",
                      "method": "CASH",
                      "amount": %s,
                      "allocations": [],
                      "cashHandover": {
                        "confirmationAmount": 1000,
                        "handoverState": "CASH_DELIVERED",
                        "pin": "1234"
                      }
                    }
                    """.formatted(customerId, today, invalidAmount);
            performCash(operatorId, "payable-invalid-amount-" + invalidAmount, body)
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_BUSINESS_AMOUNT_INVALID"));
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);
    }

    @Test
    void nullNestedCashHandoverFactsReturnStableErrorsWithoutAccountingOrCashWrite()
            throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-null-boundary-operator", "1234");
        openSafe(today);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 null payable customer') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 null payable customer", today, 2000);
        String[] handovers = {
                "null",
                "{\"confirmationAmount\":null,\"handoverState\":\"CASH_DELIVERED\","
                        + "\"pin\":\"1234\"}",
                "{\"confirmationAmount\":1000,\"handoverState\":null,\"pin\":\"1234\"}",
                "{\"confirmationAmount\":1000,\"handoverState\":\"CASH_DELIVERED\","
                        + "\"pin\":null}"
        };
        String[] errors = {
                "CASH_HANDOVER_REQUIRED", "CASH_AMOUNT_INVALID",
                "CASH_HANDOVER_STATE_INVALID", "CASH_PIN_REQUIRED"
        };

        for (int index = 0; index < handovers.length; index++) {
            String body = "{\"customerId\":" + customerId + ",\"paymentDate\":\"" + today
                    + "\",\"method\":\"CASH\",\"amount\":1000,\"allocations\":[{\"payableId\":"
                    + payableId + ",\"amount\":1000}],\"cashHandover\":" + handovers[index] + "}";
            int paymentsBefore = jdbc.queryForObject("SELECT count(*) FROM purchase_payments",
                    Integer.class);
            int allocationsBefore = jdbc.queryForObject(
                    "SELECT count(*) FROM purchase_payment_allocations", Integer.class);
            int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
            int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

            performCash(operatorId, "payable-null-" + index, body)
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value(errors[index]));
            assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments", Integer.class))
                    .isEqualTo(paymentsBefore);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations",
                    Integer.class)).isEqualTo(allocationsBefore);
            assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                    Long.class, payableId)).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                    .isEqualTo(eventsBefore);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                    .isEqualTo(postingsBefore);
        }
    }

    @Test
    void transferKeepsLegacyFieldsAndNumericStringAmountButNeverWritesCash() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 transfer customer') RETURNING id", Long.class);
        long payableId = insertPayable(customerId, "Task3 transfer customer", today, 3000);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        performCash(0, "ignored-transfer-null-customer", """
                {"customerId":null,"paymentDate":"%s","method":"TRANSFER",
                 "amount":1000,"allocations":[]}
                """.formatted(today))
                .andExpect(status().isBadRequest());
        performCash(0, "ignored-transfer-null-amount", """
                {"customerId":%d,"paymentDate":"%s","method":"TRANSFER",
                 "amount":null,"allocations":[]}
                """.formatted(customerId, today))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isZero();

        // 🔴 V127（BOARD #42）: 振込は振込先の 5 欄が必須。銀行名だけの旧い形は 400（施行規則 10 条）
        performCash(0, "ignored-transfer-bank-only", """
                {"customerId":%d,"paymentDate":"%s","method":"TRANSFER","bankName":"Task3 bank",
                 "amount":1000,"allocations":[{"payableId": %d, "amount": 1000}]}
                """.formatted(customerId, today, payableId))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isZero();

        String transfer = """
                {
                  "customerId": %d,
                  "paymentDate": "%s",
                  "method": "TRANSFER",
                  "bankName": "Task3 bank",
                  "bankBranch": "Task3 branch", "accountType": "普通",
                  "accountNumber": "1234567", "accountHolder": "タスク サン",
                  "amount": "1000",
                  "note": "legacy transfer fields",
                  "usePrepaid": false,
                  "allocations": [{"payableId": %d, "amount": 1000}],
                  "operatorName": "legacy body operator"
                }
                """.formatted(customerId, today, payableId);
        performCash(0, "ignored-transfer-key", transfer)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.method").value("TRANSFER"))
                .andExpect(jsonPath("$.amount").value(1000))
                .andExpect(jsonPath("$.allocations[0].amount").value(1000));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=? "
                + "AND method='TRANSFER' AND bank_name='Task3 bank' AND operator_name='stale-token-name'",
                Integer.class, customerId)).isOne();
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isEqualTo(1000L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);

        String forbidden = transfer.substring(0, transfer.lastIndexOf('}'))
                + ",\"cashHandover\":{\"confirmationAmount\":1000,"
                + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"}}";
        performCash(0, "ignored-transfer-forbidden-key", forbidden)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_HANDOVER_FORBIDDEN_FOR_TRANSFER"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
    }

    @Test
    void wrongPinOrMissingSafeCapabilityLeavesPayableAndCashTablesUntouched() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        openSafe(today);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 rejected payable customer') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 rejected payable customer", today, 2000);
        long wrongPinOperator = insertFundManager("payable-wrong-pin-operator", "1234");
        long noCapabilityOperator = insertOperator("payable-no-capability-operator", "1234");
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        String wrongPinInvalidSemantics = cashBody(
                customerId, today, payableId, 1000, "9999", false)
                .replace("\"confirmationAmount\": 1000", "\"confirmationAmount\": 999")
                .replace("\"handoverState\": \"CASH_DELIVERED\"",
                        "\"handoverState\": \"NOT_DELIVERED\"");
        performCash(wrongPinOperator, "payable-wrong-pin-invalid-semantics",
                wrongPinInvalidSemantics)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        String wrongPin = cashBody(customerId, today, payableId, 1000, "9999", false);
        performCash(wrongPinOperator, "payable-wrong-pin", wrongPin)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        String wrongPinWithForgedActor = wrongPin.substring(0, wrongPin.lastIndexOf('}'))
                + ",\"operatorName\":\"client-forged-actor\"}";
        performCash(wrongPinOperator, "payable-wrong-pin-forged-actor", wrongPinWithForgedActor)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        String validPinWithForgedActor = cashBody(
                customerId, today, payableId, 1000, "1234", false);
        validPinWithForgedActor = validPinWithForgedActor.substring(
                0, validPinWithForgedActor.lastIndexOf('}'))
                + ",\"operatorName\":\"client-forged-actor\"}";
        performCash(wrongPinOperator, "payable-valid-pin-forged-actor", validPinWithForgedActor)
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
        String noCapabilityWrongPin = cashBody(customerId, today, payableId, 1000, "9999", false);
        performCash(noCapabilityOperator, "payable-no-capability-wrong-pin", noCapabilityWrongPin)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        String noCapability = cashBody(customerId, today, payableId, 1000, "1234", false);
        performCash(noCapabilityOperator, "payable-no-capability", noCapability)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_FUND_MANAGE_REQUIRED"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations WHERE payable_id=?",
                Integer.class, payableId)).isZero();
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_prepaid_balances WHERE customer_id=?",
                Integer.class, customerId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);
    }

    @Test
    void prepaidCanIncreaseAllocationButSafePayoutUsesOnlyInsertedPaymentAndLegacyVoidIsRejected()
            throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        openSafe(today);
        long operatorId = insertFundManager("payable-prepaid-operator", "1234");
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 prepaid payable customer') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 prepaid payable customer", today, 3000);
        jdbc.update("INSERT INTO customer_prepaid_balances(customer_id,balance) VALUES (?,500)", customerId);

        String body = prepaidCashBody(customerId, today, payableId, "1234");
        String first = performCash(operatorId, "payable-prepaid-success", body)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.amount").value(1000))
                .andExpect(jsonPath("$.allocations[0].amount").value(1500))
                .andExpect(jsonPath("$.prepaidUsed").value(500))
                .andExpect(jsonPath("$.prepaidAdded").value(0))
                .andReturn().getResponse().getContentAsString();
        String replay = performCash(operatorId, "payable-prepaid-success", body)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.prepaidUsed").value(500))
                .andExpect(jsonPath("$.prepaidAdded").value(0))
                .andReturn().getResponse().getContentAsString();
        assertThat(replay).isEqualTo(first);

        Long paymentId = jdbc.queryForObject("SELECT id FROM purchase_payments WHERE customer_id=?",
                Long.class, customerId);
        assertThat(jdbc.queryForObject("SELECT amount FROM purchase_payments WHERE id=?",
                Long.class, paymentId)).isEqualTo(1000L);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isEqualTo(1500L);
        assertThat(jdbc.queryForObject("SELECT balance FROM customer_prepaid_balances WHERE customer_id=?",
                Long.class, customerId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e ON e.id=p.event_id "
                        + "WHERE e.source_type='PURCHASE_PAYMENT' AND e.source_id=? "
                        + "AND e.amount=1000 AND p.account_code='SAFE_RESERVE' AND p.signed_amount=-1000",
                Integer.class, paymentId.toString())).isOne();

        int eventsBeforeVoid = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBeforeVoid = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        mvc.perform(post("/payables/payments/{id}/void", paymentId)
                        .requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "DB現金責任者")
                        .requestAttr("role", "ADMIN"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_PAYABLE_CASH_FACT_IMMUTABLE"))
                .andExpect(jsonPath("$.message").value(
                        org.hamcrest.Matchers.containsString("現金返還")));
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isEqualTo(1500L);
        assertThat(jdbc.queryForObject("SELECT balance FROM customer_prepaid_balances WHERE customer_id=?",
                Long.class, customerId)).isZero();
        assertThat(jdbc.queryForObject("SELECT status FROM purchase_payments WHERE id=?",
                String.class, paymentId)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='PURCHASE_PAYMENT' "
                        + "AND source_id=? AND event_type='PAYABLE_CASH_PAID_OUT'",
                Integer.class, paymentId.toString())).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE event_type='PAYABLE_CASH_RETURN_IN'",
                Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBeforeVoid);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBeforeVoid);

        performCash(operatorId, "payable-prepaid-success", body)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(paymentId))
                .andExpect(jsonPath("$.status").value("ACTIVE"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBeforeVoid);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBeforeVoid);
    }

    @Test
    void postingFailureRollsBackPaymentAllocationPrepaidPayableAndCashEvent() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        openSafe(today);
        long operatorId = insertFundManager("payable-rollback-operator", "1234");
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 rollback payable customer') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 rollback payable customer", today, 3000);
        jdbc.update("INSERT INTO customer_prepaid_balances(customer_id,balance) VALUES (?,500)", customerId);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        jdbc.execute("""
                CREATE OR REPLACE FUNCTION task3_fail_payable_cash_posting() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  IF EXISTS (SELECT 1 FROM cash_events
                              WHERE id=NEW.event_id AND event_type='PAYABLE_CASH_PAID_OUT') THEN
                    RAISE EXCEPTION 'Task3 forced payable posting failure';
                  END IF;
                  RETURN NEW;
                END $$
                """);
        jdbc.execute("CREATE TRIGGER task3_fail_payable_cash_posting BEFORE INSERT ON cash_postings "
                + "FOR EACH ROW EXECUTE FUNCTION task3_fail_payable_cash_posting()");
        try {
            performCash(operatorId, "payable-forced-rollback",
                            prepaidCashBody(customerId, today, payableId, "1234"))
                    .andExpect(status().isInternalServerError());
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS task3_fail_payable_cash_posting ON cash_postings");
            jdbc.execute("DROP FUNCTION IF EXISTS task3_fail_payable_cash_posting()");
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations WHERE payable_id=?",
                Integer.class, payableId)).isZero();
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isZero();
        assertThat(jdbc.queryForObject("SELECT balance FROM customer_prepaid_balances WHERE customer_id=?",
                Long.class, customerId)).isEqualTo(500L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);
    }

    @Test
    void payableCashKeepsAllocationAndPrepaidSemanticsAndAppendsOneSafePayout() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-cash-operator", "1234");
        openSafe(today);
        long customerId = jdbc.queryForObject("INSERT INTO customers(name) VALUES ('Task3 payable customer') "
                + "RETURNING id", Long.class);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (730101,?::date,?,'Task3 payable customer','担当',1,3000,273,'PURCHASE',"
                        + "'LEDGER_CONFIRMED','MONTHLY',0) RETURNING id", Long.class, today, customerId);
        long payableId = jdbc.queryForObject("INSERT INTO purchase_payables(slip_id,customer_id,customer_name,"
                        + "due_date,amount,paid_amount,status) VALUES (?,?, 'Task3 payable customer',?,3000,0,'UNPAID') "
                        + "RETURNING id", Long.class, slipId, customerId, today);

        String body = """
                {
                  "customerId": %d,
                  "paymentDate": "%s",
                  "method": "CASH",
                  "amount": 1000,
                  "allocations": [{"payableId": %d, "amount": 1000}],
                  "cashHandover": {
                    "confirmationAmount": 1000,
                    "handoverState": "CASH_DELIVERED",
                    "pin": "1234"
                  }
                }
                """.formatted(customerId, today, payableId);

        String first = performCash(operatorId, "payable-cash-730101", body)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").isNumber())
                .andExpect(jsonPath("$.allocations[0].amount").value(1000))
                .andReturn().getResponse().getContentAsString();
        jdbc.update("UPDATE cash_control_periods SET state='COUNTING' "
                + "WHERE account_code='SAFE_RESERVE' AND state='OPEN'");
        String replay;
        try {
            replay = performCash(operatorId, "payable-cash-730101", body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString();
        } finally {
            jdbc.update("UPDATE cash_control_periods SET state='OPEN' "
                    + "WHERE account_code='SAFE_RESERVE' AND state='COUNTING'");
        }

        assertThat(replay).isEqualTo(first);
        String changedReportingFields = body
                .replace("\"paymentDate\": \"" + today + "\"",
                        "\"paymentDate\": \"" + today.minusDays(2) + "\"")
                .replace("\"method\": \"CASH\"", "\"method\": \"CASH\",\"note\":\"retry note\"");
        String canonicalReplay = performCash(operatorId, "payable-cash-730101", changedReportingFields)
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        assertThat(canonicalReplay).isEqualTo(first);

        String changedAmount = body.replace("\"amount\": 1000", "\"amount\": 900")
                .replace("\"amount\": 1000}]", "\"amount\": 900}]")
                .replace("\"confirmationAmount\": 1000", "\"confirmationAmount\": 900");
        performCash(operatorId, "payable-cash-730101", changedAmount)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        long otherOperator = insertFundManager("payable-cash-other-operator", "1234");
        performCash(otherOperator, "payable-cash-730101", body)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=? "
                + "AND method='CASH'", Integer.class, customerId)).isOne();
        Long paymentId = jdbc.queryForObject("SELECT id FROM purchase_payments WHERE customer_id=?",
                Long.class, customerId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations "
                + "WHERE payment_id=? AND payable_id=? AND amount=1000", Integer.class, paymentId, payableId)).isOne();
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isEqualTo(1000L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE event_type='PAYABLE_CASH_PAID_OUT' "
                        + "AND source_type='PURCHASE_PAYMENT' AND source_id=? AND amount=1000",
                Integer.class, Long.toString(paymentId))).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e ON e.id=p.event_id "
                        + "WHERE e.source_type='PURCHASE_PAYMENT' AND e.source_id=? "
                        + "AND p.account_code='SAFE_RESERVE' AND p.signed_amount=-1000",
                Integer.class, Long.toString(paymentId))).isOne();
    }

    @Test
    void sameKeyPayableUsesStableMergedCustomerIdentityButRejectsDifferentLiveCustomer()
            throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-customer-replay-operator", "1234");
        openSafe(today);
        long liveCustomerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 replay live customer') RETURNING id",
                Long.class);
        long mergedCustomerId = jdbc.queryForObject(
                "INSERT INTO customers(name,merged_into_customer_id,merged_at) "
                        + "VALUES ('Task3 replay merged customer',?,now()) RETURNING id",
                Long.class, liveCustomerId);
        long otherCustomerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 replay other customer') RETURNING id",
                Long.class);
        long payableId = insertPayable(liveCustomerId, "Task3 replay live customer", today, 2000);
        String key = "payable-stable-customer-replay";
        String firstBody = cashBody(liveCustomerId, today, payableId, 1000, "1234", false);

        performCash(operatorId, key, firstBody)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").isNumber());
        long paymentId = jdbc.queryForObject(
                "SELECT id FROM purchase_payments WHERE customer_id=? AND method='CASH'",
                Long.class, liveCustomerId);
        int paymentsAfterFirst = jdbc.queryForObject("SELECT count(*) FROM purchase_payments",
                Integer.class);
        int allocationsAfterFirst = jdbc.queryForObject(
                "SELECT count(*) FROM purchase_payment_allocations", Integer.class);
        int prepaidAfterFirst = jdbc.queryForObject("SELECT count(*) FROM customer_prepaid_balances",
                Integer.class);
        int eventsAfterFirst = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsAfterFirst = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        performCash(operatorId, key,
                cashBody(otherCustomerId, today, payableId, 1000, "1234", false))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performCash(operatorId, key,
                cashBody(mergedCustomerId, today.minusDays(4), payableId, 1000, "1234", false)
                        .replace("\"method\": \"CASH\"",
                                "\"method\": \"CASH\",\"note\":\"replay note\""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(paymentId))
                .andExpect(jsonPath("$.customerId").value(liveCustomerId));

        long laterMergeTargetId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 replay later merge target') RETURNING id",
                Long.class);
        jdbc.update("UPDATE customers SET merged_into_customer_id=?,merged_at=now() WHERE id=?",
                laterMergeTargetId, liveCustomerId);
        performCash(operatorId, key,
                cashBody(liveCustomerId, today, payableId, 1000, "1234", false))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(paymentId));
        performCash(operatorId, key,
                cashBody(laterMergeTargetId, today, payableId, 1000, "1234", false))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(paymentId));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments", Integer.class))
                .isEqualTo(paymentsAfterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations",
                Integer.class)).isEqualTo(allocationsAfterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_prepaid_balances",
                Integer.class)).isEqualTo(prepaidAfterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsAfterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsAfterFirst);
    }

    @Test
    void payableCashBusinessFieldsAreValidatedOnlyAfterWrongOrLockedPin() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        openSafe(today);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 PIN first root fields') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 PIN first root fields", today, 2000);
        long wrongPinActor = insertFundManager("payable-root-wrong-pin-operator", "1234");
        long lockedActor = insertFundManager("payable-root-locked-pin-operator", "2468");
        long validActor = insertFundManager("payable-root-valid-pin-operator", "1357");
        String nullCustomerWrongPin = cashBody(customerId, today, payableId, 1000, "9999", false)
                .replace("\"customerId\": " + customerId, "\"customerId\": null");
        String nullAmountWrongPin = cashBody(customerId, today, payableId, 1000, "9999", false)
                .replaceFirst("\"amount\": 1000", "\"amount\": null");
        int paymentsBefore = jdbc.queryForObject("SELECT count(*) FROM purchase_payments", Integer.class);
        int allocationsBefore = jdbc.queryForObject(
                "SELECT count(*) FROM purchase_payment_allocations", Integer.class);
        int prepaidBefore = jdbc.queryForObject("SELECT count(*) FROM customer_prepaid_balances",
                Integer.class);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        performCash(wrongPinActor, "payable-null-customer-wrong-pin", nullCustomerWrongPin)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        performCash(wrongPinActor, "payable-null-amount-wrong-pin", nullAmountWrongPin)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));

        String lockBody = cashBody(customerId, today, payableId, 1000, "0000", false);
        for (int attempt = 0; attempt < 5; attempt++) {
            performCash(lockedActor, "payable-root-pin-lock-" + attempt, lockBody)
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        }
        performCash(lockedActor, "payable-null-customer-locked-pin",
                nullCustomerWrongPin.replace("\"9999\"", "\"2468\""))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));
        performCash(lockedActor, "payable-null-amount-locked-pin",
                nullAmountWrongPin.replace("\"9999\"", "\"2468\""))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));

        performCash(validActor, "payable-null-customer-valid-pin",
                nullCustomerWrongPin.replace("\"9999\"", "\"1357\""))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_PAYABLE_CUSTOMER_REQUIRED"));
        performCash(validActor, "payable-null-amount-valid-pin",
                nullAmountWrongPin.replace("\"9999\"", "\"1357\""))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_BUSINESS_AMOUNT_INVALID"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments", Integer.class))
                .isEqualTo(paymentsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations",
                Integer.class)).isEqualTo(allocationsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_prepaid_balances",
                Integer.class)).isEqualTo(prepaidBefore);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);
    }

    @Test
    void concurrentSameKeyPayableCommitsOnePaymentAllocationAndCashEffectWithoutOrphan()
            throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-concurrent-operator", "1234");
        openSafe(today);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 concurrent payable') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 concurrent payable", today, 2000);
        String body = cashBody(customerId, today, payableId, 1000, "1234", false);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<org.springframework.test.web.servlet.MvcResult> call = () -> {
                ready.countDown();
                if (!start.await(10, TimeUnit.SECONDS)) {
                    throw new AssertionError("concurrent payable start timed out");
                }
                return performCash(operatorId, "payable-concurrent-same-key", body).andReturn();
            };
            Future<org.springframework.test.web.servlet.MvcResult> first = pool.submit(call);
            Future<org.springframework.test.web.servlet.MvcResult> second = pool.submit(call);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var firstResult = first.get(20, TimeUnit.SECONDS);
            var secondResult = second.get(20, TimeUnit.SECONDS);

            assertThat(firstResult.getResponse().getStatus()).isEqualTo(201);
            assertThat(secondResult.getResponse().getStatus()).isEqualTo(201);
            assertThat(secondResult.getResponse().getContentAsString())
                    .isEqualTo(firstResult.getResponse().getContentAsString());
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id=?",
                Integer.class, customerId)).isOne();
        Long paymentId = jdbc.queryForObject("SELECT id FROM purchase_payments WHERE customer_id=?",
                Long.class, customerId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations "
                        + "WHERE payment_id=? AND payable_id=?", Integer.class, paymentId, payableId))
                .isOne();
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isEqualTo(1000L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type="
                + "'PURCHASE_PAYMENT' AND source_id=?", Integer.class, paymentId.toString())).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e "
                + "ON e.id=p.event_id WHERE e.source_type='PURCHASE_PAYMENT' AND e.source_id=?",
                Integer.class, paymentId.toString())).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments p LEFT JOIN cash_events e "
                + "ON e.source_type='PURCHASE_PAYMENT' AND e.source_id=p.id::text "
                + "WHERE p.customer_id=? AND e.id IS NULL", Integer.class, customerId)).isZero();
    }

    @Test
    void losingPostBusinessEventClaimRollsBackNewPayableFactsInsteadOfReturningWinner()
            throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long operatorId = insertFundManager("payable-claim-loss-operator", "1234");
        openSafe(today);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('Task3 claim loss payable') RETURNING id",
                Long.class);
        long payableId = insertPayable(customerId, "Task3 claim loss payable", today, 2000);
        long seedPaymentId = jdbc.queryForObject("INSERT INTO purchase_payments(customer_id,"
                        + "customer_name,payment_date,method,amount,operator_name,status,created_at) "
                        + "VALUES (?,'Task3 claim loss payable',?,'CASH',1000,'seed','ACTIVE',now()) "
                        + "RETURNING id", Long.class, customerId, today.minusDays(1));
        String rawKey = "payable-forced-claim-loss";
        String canonicalKey = "business-payable:" + sha256(rawKey);
        int paymentsBefore = jdbc.queryForObject("SELECT count(*) FROM purchase_payments",
                Integer.class);
        int allocationsBefore = jdbc.queryForObject(
                "SELECT count(*) FROM purchase_payment_allocations", Integer.class);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);
        installPayableClaimLossTrigger(seedPaymentId, operatorId, canonicalKey);
        try {
            performCash(operatorId, rawKey,
                    cashBody(customerId, today, payableId, 1000, "1234", false))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("CASH_IDEMPOTENCY_RACE"));
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS task3_force_payable_claim_loss "
                    + "ON purchase_payments");
            jdbc.execute("DROP FUNCTION IF EXISTS task3_force_payable_claim_loss()");
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments", Integer.class))
                .isEqualTo(paymentsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payment_allocations",
                Integer.class)).isEqualTo(allocationsBefore);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?",
                Long.class, payableId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);
    }

    private org.springframework.test.web.servlet.ResultActions performCash(
            long operatorId, String key, String body) throws Exception {
        return mvc.perform(post("/payables/payments")
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", operatorId)
                .requestAttr("operatorName", "stale-token-name")
                .requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private long insertFundManager(String loginCode, String pin) {
        long id = insertOperator(loginCode, pin);
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) VALUES (?,?,?)",
                loginCode, OperatorCapability.CASH_FUND_MANAGE, "Task3 payable integration");
        return id;
    }

    private long insertOperator(String loginCode, String pin) {
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('DB現金責任者',?,'OPERATOR',TRUE,?) RETURNING id",
                Long.class, loginCode, new BCryptPasswordEncoder().encode(pin));
    }

    private long insertPayable(long customerId, String customerName, LocalDate today, long amount) {
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (nextval('slip_no_seq'),?::date,?,?, '担当',1,?,0,'PURCHASE',"
                        + "'LEDGER_CONFIRMED','MONTHLY',0) RETURNING id",
                Long.class, today, customerId, customerName, amount);
        return jdbc.queryForObject("INSERT INTO purchase_payables(slip_id,customer_id,customer_name,"
                        + "due_date,amount,paid_amount,status) VALUES (?,?,?,?,?,0,'UNPAID') RETURNING id",
                Long.class, slipId, customerId, customerName, today, amount);
    }

    private String cashBody(long customerId, LocalDate today, long payableId, long amount,
                            String pin, boolean usePrepaid) {
        return """
                {
                  "customerId": %d,
                  "paymentDate": "%s",
                  "method": "CASH",
                  "amount": %d,
                  "usePrepaid": %s,
                  "allocations": [{"payableId": %d, "amount": %d}],
                  "cashHandover": {
                    "confirmationAmount": %d,
                    "handoverState": "CASH_DELIVERED",
                    "pin": "%s"
                  }
                }
                """.formatted(customerId, today, amount, usePrepaid, payableId, amount, amount, pin);
    }

    private String prepaidCashBody(long customerId, LocalDate today, long payableId, String pin) {
        return """
                {
                  "customerId": %d,
                  "paymentDate": "%s",
                  "method": "CASH",
                  "amount": 1000,
                  "usePrepaid": true,
                  "allocations": [{"payableId": %d, "amount": 1500}],
                  "cashHandover": {
                    "confirmationAmount": 1000,
                    "handoverState": "CASH_DELIVERED",
                    "pin": "%s"
                  }
                }
                """.formatted(customerId, today, payableId, pin);
    }

    private void openSafe(LocalDate today) {
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('SAFE_RESERVE',date_trunc('month',?::date)::date,"
                        + "(date_trunc('month',?::date)+interval '1 month - 1 day')::date,'MONTHLY','OPEN') "
                        + "ON CONFLICT (account_code,period_start) DO UPDATE SET state='OPEN'",
                today, today);
    }

    private void installPayableClaimLossTrigger(long seedPaymentId, long actorId,
                                                String canonicalKey) {
        jdbc.execute("""
                CREATE OR REPLACE FUNCTION task3_force_payable_claim_loss()
                RETURNS trigger LANGUAGE plpgsql AS $function$
                DECLARE forced_event_id bigint;
                DECLARE forced_account_seq bigint;
                BEGIN
                  INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,
                                          source_version,idempotency_key,actor_operator_id,reason)
                  VALUES ('PAYABLE_CASH_PAID_OUT',current_date,NEW.amount,'PURCHASE_PAYMENT',
                          '%d',1,'%s',%d,'Task3 forced idempotency winner')
                  RETURNING id INTO forced_event_id;
                  SELECT COALESCE(max(account_seq),0)+1 INTO forced_account_seq
                    FROM cash_postings WHERE account_code='SAFE_RESERVE';
                  INSERT INTO cash_postings(event_id,account_code,account_seq,signed_amount,
                                            affects_operating_expected)
                  VALUES (forced_event_id,'SAFE_RESERVE',forced_account_seq,-NEW.amount,TRUE);
                  RETURN NEW;
                END;
                $function$;
                """.formatted(seedPaymentId, canonicalKey, actorId));
        jdbc.execute("CREATE TRIGGER task3_force_payable_claim_loss "
                + "AFTER INSERT ON purchase_payments FOR EACH ROW "
                + "WHEN (NEW.id <> " + seedPaymentId + ") "
                + "EXECUTE FUNCTION task3_force_payable_claim_loss()");
    }

    private String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new AssertionError(exception);
        }
    }
}
