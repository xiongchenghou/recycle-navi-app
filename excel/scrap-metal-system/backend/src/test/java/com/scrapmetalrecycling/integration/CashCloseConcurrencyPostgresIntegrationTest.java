package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CashClosingRequests;
import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashDenominationQuantities;
import com.scrapmetalrecycling.dto.CashExpenseRequest;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.CashClosingTransactionService;
import com.scrapmetalrecycling.service.CashControlException;
import com.scrapmetalrecycling.service.CashControlService;
import com.scrapmetalrecycling.service.SlipService;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Array;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.LockSupport;

import static org.assertj.core.api.Assertions.assertThat;

// ⚠️ 兄弟の統合テスト 11 本はすべて disabledWithoutDocker を付けているが、ここだけ
//    抜けていた。Docker が無い機器では**スキップされずに Error になり、
//    `mvn clean package` を落として全員のデプロイを止める**（2026-09-04 に実際に踏んだ）。
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-close-concurrency-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "spring.datasource.hikari.maximum-pool-size=8"
})
@Import(CashCloseConcurrencyPostgresIntegrationTest.FixedClockConfiguration.class)
class CashCloseConcurrencyPostgresIntegrationTest {

    private static final LocalDate MONTH_END = LocalDate.of(2026, 8, 31);
    private static final LocalDate PRIOR_MONTH_END = LocalDate.of(2026, 7, 31);
    private static final Duration BLOCK_OBSERVATION_TIMEOUT = Duration.ofSeconds(8);
    private static final AtomicInteger SEQUENCE = new AtomicInteger();

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15.18-alpine")
                    .withDatabaseName("cash_close_concurrency")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired ObjectMapper objectMapper;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired CashBusinessTransactionService businessTransactions;
    @Autowired CashClosingTransactionService closingTransactions;
    @Autowired CashControlService cashControl;
    @Autowired SlipService slipService;
    @Autowired MutableClock clock;

    @BeforeEach
    void resetCashFacts() {
        clock.set(MONTH_END.atStartOfDay(ZoneOffset.UTC).toInstant());
        jdbc.execute("TRUNCATE TABLE slip_audit_log,cash_expenses,cash_control_periods,cash_events,"
                + "cash_transfers,cash_action_approvals,slips,cash_custody_handover_actions,"
                + "cash_custody_handovers,cash_account_states,cash_restricted_custody_state "
                + "RESTART IDENTITY CASCADE");
        jdbc.update("INSERT INTO cash_account_states(account_code) "
                + "SELECT account_code FROM cash_accounts");
        jdbc.update("INSERT INTO cash_restricted_custody_state(singleton_id) VALUES(TRUE)");
    }

    /**
     * Break caught: removing the common account-state lock from either a real posting command or
     * count start would let the posting cross the frozen horizon without a PostgreSQL blocker.
     */
    @ParameterizedTest(name = "posting/start horizon: {0}")
    @EnumSource(StartOrder.class)
    void postingAndStartCountShareOneFrozenHorizon(StartOrder order) throws Exception {
        String prefix = unique("a-" + order.name().toLowerCase());
        long operatorId = insertOperator(prefix + "-operator", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                PRIOR_MONTH_END, prefix + "-baseline");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", operatorId);
        long previousClose = latestClose("PETTY_CASH");
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,"
                        + "cadence,state,opened_from_close_version_id) "
                        + "VALUES ('PETTY_CASH',?,?,'DAILY','OPEN',?)",
                MONTH_END, MONTH_END, previousClose);

        String description = prefix + "-expense";
        CashExpenseRequest expense = objectMapper.readValue("""
                {"date":"2026-08-31","categoryName":"並行小口費","amount":200,
                 "description":"%s","pin":"1234"}
                """.formatted(description), CashExpenseRequest.class);
        CashClosingRequests.StartCount start = objectMapper.readValue(
                "{\"countState\":\"COUNT_STARTED\"}", CashClosingRequests.StartCount.class);

        RaceResult<?> race = runBlockedRace(order,
                () -> businessTransactions.createPettyExpense(
                        prefix + "-expense-key", expense, request(operatorId)),
                () -> closingTransactions.startCount("PETTY_CASH",
                        prefix + "-start-key", start, request(operatorId)),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(race.left().pid()).isNotEqualTo(race.right().pid());

        JsonNode facts = freshFactsForA(description);
        System.out.printf("B8-A order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), facts);
        assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());

        assertThat(facts.path("period").path("state").asText()).isEqualTo("COUNTING");
        assertThat(facts.path("period").path("version").asLong()).isEqualTo(1L);
        assertThat(facts.path("sessions")).hasSize(1);
        assertThat(facts.path("sessions").get(0).path("period_version_at_open").asLong())
                .isZero();
        assertThat(facts.path("attempts").asInt()).isZero();

        if (order == StartOrder.LEFT_FIRST) {
            assertThat(race.left().succeeded()).isTrue();
            assertThat(race.right().succeeded()).isTrue();
            assertThat(facts.path("account").path("last_event_seq").asLong()).isEqualTo(1L);
            assertThat(facts.path("sessions").get(0).path("frozen_event_seq").asLong())
                    .isEqualTo(1L);
            assertThat(facts.path("sessions").get(0).path("frozen_expected_total").asLong())
                    .isEqualTo(800L);
            assertThat(facts.path("expenses")).hasSize(1);
            assertThat(facts.path("events")).hasSize(1);
            assertThat(facts.path("events").get(0).path("event_type").asText())
                    .isEqualTo("PETTY_EXPENSE_PAID_OUT");
            assertThat(facts.path("events").get(0).path("source_type").asText())
                    .isEqualTo("CASH_EXPENSE");
            assertThat(facts.path("events").get(0).path("amount").asLong()).isEqualTo(200L);
            assertThat(facts.path("postings")).hasSize(1);
            assertThat(facts.path("postings").get(0).path("account_code").asText())
                    .isEqualTo("PETTY_CASH");
            assertThat(facts.path("postings").get(0).path("account_seq").asLong())
                    .isEqualTo(1L);
            assertThat(facts.path("postings").get(0).path("signed_amount").asLong())
                    .isEqualTo(-200L);
            assertThat(facts.path("postings").get(0).path("affects_operating_expected").asBoolean())
                    .isTrue();
        } else {
            assertThat(race.right().succeeded()).isTrue();
            assertThat(race.left().businessCode()).isEqualTo("CASH_PERIOD_NOT_WRITABLE");
            assertThat(facts.path("account").path("last_event_seq").asLong()).isZero();
            assertThat(facts.path("sessions").get(0).path("frozen_event_seq").asLong()).isZero();
            assertThat(facts.path("sessions").get(0).path("frozen_expected_total").asLong())
                    .isEqualTo(1000L);
            assertThat(facts.path("expenses")).isEmpty();
            assertThat(facts.path("events")).isEmpty();
            assertThat(facts.path("postings")).isEmpty();
        }
    }

    /**
     * Break caught: a transfer that does not retain both account-state locks can cross a drawer's
     * frozen count horizon or leave only one side of its equal/opposite posting pair committed.
     */
    @ParameterizedTest(name = "transfer/drawer start: {0}")
    @EnumSource(StartOrder.class)
    void transferAndStartCountSerializeBothOrders(StartOrder order) throws Exception {
        String prefix = unique("b-" + order.name().toLowerCase());
        long operatorId = insertOperator(prefix + "-operator", "ADMIN", "1234", true);
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                PRIOR_MONTH_END, prefix + "-baseline");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", operatorId);
        insertOpenPeriod("SAFE_RESERVE", MONTH_END.withDayOfMonth(1), MONTH_END, "MONTHLY");
        insertOpenPeriod("PETTY_CASH", MONTH_END, MONTH_END, "DAILY");

        CashControlRequests.Transfer transfer = new CashControlRequests.Transfer();
        transfer.setToAccount("PETTY_CASH");
        transfer.setDenominations(new CashDenominationQuantities(
                0, 0, 0, 0, 2, 0, 0, 0, 0));
        transfer.setPin("1234");
        transfer.setReason(prefix + "-safe-to-petty");
        CashClosingRequests.StartCount start = objectMapper.readValue(
                "{\"countState\":\"COUNT_STARTED\"}", CashClosingRequests.StartCount.class);

        RaceResult<?> race = runBlockedRace(order,
                () -> cashControl.transfer(prefix + "-transfer", transfer,
                        request(operatorId, "ADMIN")),
                () -> closingTransactions.startCount("PETTY_CASH", prefix + "-start", start,
                        request(operatorId)),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        JsonNode facts = freshFactsForB();
        System.out.printf("B8-B order=%s leftPid=%d rightPid=%d observerPid=%d "
                        + "blocker=%s leftCode=%s rightCode=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), facts);

        assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        assertThat(facts.path("pettyPeriod").path("state").asText()).isEqualTo("COUNTING");
        assertThat(facts.path("pettyPeriod").path("version").asLong()).isEqualTo(1L);
        assertThat(facts.path("sessions")).hasSize(1);
        assertThat(facts.path("attempts").asLong()).isZero();
        assertThat(facts.path("netPosting").asLong()).isZero();

        if (order == StartOrder.LEFT_FIRST) {
            assertThat(race.left().succeeded()).isTrue();
            assertThat(race.right().succeeded()).isTrue();
            assertThat(facts.path("transfers")).hasSize(1);
            JsonNode transferRow = facts.path("transfers").get(0);
            assertThat(transferRow.path("from_account").asText()).isEqualTo("SAFE_RESERVE");
            assertThat(transferRow.path("to_account").asText()).isEqualTo("PETTY_CASH");
            assertThat(transferRow.path("amount").asLong()).isEqualTo(200L);
            assertThat(transferRow.path("idempotency_key").asText()).isNotBlank();
            assertThat(facts.path("events")).hasSize(1);
            JsonNode event = facts.path("events").get(0);
            assertThat(event.path("event_type").asText()).isEqualTo("INTERNAL_TRANSFER");
            assertThat(event.path("source_type").asText()).isEqualTo("CASH_TRANSFER");
            assertThat(event.path("source_id").asText()).isEqualTo(transferRow.path("id").asText());
            assertThat(event.path("transfer_id").asText()).isEqualTo(transferRow.path("id").asText());
            assertThat(event.path("idempotency_key").asText()).isNotBlank();
            assertThat(facts.path("postings")).hasSize(2);
            assertThat(facts.path("postings").get(0).path("account_code").asText())
                    .isEqualTo("PETTY_CASH");
            assertThat(facts.path("postings").get(0).path("signed_amount").asLong())
                    .isEqualTo(200L);
            assertThat(facts.path("postings").get(1).path("account_code").asText())
                    .isEqualTo("SAFE_RESERVE");
            assertThat(facts.path("postings").get(1).path("signed_amount").asLong())
                    .isEqualTo(-200L);
            assertThat(facts.path("postings").get(0).path("account_seq").asLong()).isEqualTo(1L);
            assertThat(facts.path("postings").get(1).path("account_seq").asLong()).isEqualTo(1L);
            assertThat(facts.path("denominations")).hasSize(9);
            assertThat(facts.path("denominations").get(4).path("denomination_value").asInt())
                    .isEqualTo(100);
            assertThat(facts.path("denominations").get(4).path("quantity").asInt()).isEqualTo(2);
            assertThat(facts.path("approvals")).hasSize(1);
            JsonNode approval = facts.path("approvals").get(0);
            assertThat(approval.path("action_type").asText()).isEqualTo("FUND_MANAGEMENT");
            assertThat(approval.path("aggregate_type").asText()).isEqualTo("CASH_TRANSFER");
            assertThat(approval.path("aggregate_id").asText())
                    .isEqualTo(transferRow.path("id").asText());
            assertThat(approval.path("idempotency_key").asText()).isNotBlank();
            assertThat(facts.path("accounts").get(0).path("last_event_seq").asLong())
                    .isEqualTo(1L);
            assertThat(facts.path("accounts").get(1).path("last_event_seq").asLong())
                    .isEqualTo(1L);
            assertThat(facts.path("sessions").get(0).path("frozen_event_seq").asLong())
                    .isEqualTo(1L);
            assertThat(facts.path("sessions").get(0).path("frozen_expected_total").asLong())
                    .isEqualTo(1200L);
        } else {
            assertThat(race.right().succeeded()).isTrue();
            assertThat(race.left().businessCode()).isEqualTo("CASH_PERIOD_NOT_WRITABLE");
            assertThat(facts.path("transfers")).isEmpty();
            assertThat(facts.path("events")).isEmpty();
            assertThat(facts.path("postings")).isEmpty();
            assertThat(facts.path("denominations")).isEmpty();
            assertThat(facts.path("approvals")).isEmpty();
            assertThat(facts.path("accounts").get(0).path("last_event_seq").asLong()).isZero();
            assertThat(facts.path("accounts").get(1).path("last_event_seq").asLong()).isZero();
            assertThat(facts.path("sessions").get(0).path("frozen_event_seq").asLong()).isZero();
            assertThat(facts.path("sessions").get(0).path("frozen_expected_total").asLong())
                    .isEqualTo(1000L);
        }
    }

    /**
     * Break caught: an attempt that does not share the session's account/period lock chain can
     * append nine count lines after cancellation has made the session terminal.
     */
    @ParameterizedTest(name = "non-terminal attempt/cancel: {0}")
    @EnumSource(StartOrder.class)
    void attemptAndCancelSerializeBothOrders(StartOrder order) throws Exception {
        String prefix = unique("c-cancel-" + order.name().toLowerCase());
        long operatorId = insertOperator(prefix + "-operator", "OPERATOR", "1234");
        UUID sessionId = startPettyCountingSession(prefix, operatorId);
        CashClosingRequests.CountAttempt attempt = countAttempt(0, 0, 0, 1, 4, 0, 0, 0, 0);
        CashClosingRequests.CancelCount cancel = objectMapper.readValue(
                "{\"reason\":\"非終局点検との並行取消\"}",
                CashClosingRequests.CancelCount.class);

        RaceResult<?> race = runBlockedRace(order,
                () -> closingTransactions.submitAttempt(sessionId, prefix + "-attempt",
                        attempt, request(operatorId)),
                () -> closingTransactions.cancelCount(sessionId, prefix + "-cancel",
                        cancel, request(operatorId)),
                true);

        JsonNode facts = freshFactsForC(sessionId);
        logAndAssertCommonC("ATTEMPT_CANCEL", order, race, facts);
        assertThat(race.right().succeeded()).isTrue();
        if (order == StartOrder.LEFT_FIRST) {
            assertThat(race.left().succeeded()).isTrue();
            assertThat(facts.path("attempts")).hasSize(1);
            assertNineLinesPerAttempt(facts);
            assertThat(facts.path("attempts").get(0).path("counted_total").asLong())
                    .isEqualTo(900L);
        } else {
            assertThat(race.left().businessCode()).isEqualTo("CASH_COUNT_SESSION_TERMINAL");
            assertThat(facts.path("attempts")).isEmpty();
            assertThat(facts.path("lines")).isEmpty();
            assertThat(facts.path("lineCounts")).isEmpty();
        }
        assertCancelledTerminal(facts);
    }

    /**
     * Break caught: completion and cancellation must not both create terminal evidence when their
     * real service commands race on the final, expectation-matching attempt.
     */
    @ParameterizedTest(name = "completing attempt/cancel: {0}")
    @EnumSource(StartOrder.class)
    void completingAttemptAndCancelHaveOneTerminal(StartOrder order) throws Exception {
        String prefix = unique("c-complete-" + order.name().toLowerCase());
        long operatorId = insertOperator(prefix + "-operator", "OPERATOR", "1234");
        UUID sessionId = startPettyCountingSession(prefix, operatorId);
        CashClosingRequests.CountAttempt completing =
                countAttempt(0, 0, 1, 0, 0, 0, 0, 0, 0);
        CashClosingRequests.CancelCount cancel = objectMapper.readValue(
                "{\"reason\":\"完了点検との並行取消\"}",
                CashClosingRequests.CancelCount.class);

        RaceResult<?> race = runBlockedRace(order,
                () -> closingTransactions.submitAttempt(sessionId, prefix + "-complete",
                        completing, request(operatorId)),
                () -> closingTransactions.cancelCount(sessionId, prefix + "-cancel",
                        cancel, request(operatorId)),
                true);

        JsonNode facts = freshFactsForC(sessionId);
        logAndAssertCommonC("COMPLETE_CANCEL", order, race, facts);
        if (order == StartOrder.LEFT_FIRST) {
            assertThat(race.left().succeeded()).isTrue();
            assertThat(race.right().businessCode()).isEqualTo("CASH_COUNT_SESSION_TERMINAL");
            assertThat(facts.path("attempts")).hasSize(1);
            assertNineLinesPerAttempt(facts);
            assertThat(facts.path("attempts").get(0).path("counted_total").asLong())
                    .isEqualTo(1000L);
            JsonNode action = facts.path("actions").get(0);
            assertThat(action.path("action_type").asText()).isEqualTo("COMPLETED");
            assertThat(action.path("selected_attempt_id").asLong())
                    .isEqualTo(facts.path("attempts").get(0).path("id").asLong());
            assertThat(action.path("approval_id").isNull()).isTrue();
            assertThat(facts.path("closes")).hasSize(1);
            long closeId = facts.path("closes").get(0).path("id").asLong();
            assertThat(facts.path("closes").get(0).path("selected_attempt_id").asLong())
                    .isEqualTo(action.path("selected_attempt_id").asLong());
            assertThat(facts.path("closes").get(0).path("count_session_id").asText())
                    .isEqualTo(facts.path("session").path("id").asText());
            assertThat(facts.path("closes").get(0).path("state").asText())
                    .isEqualTo("CLOSED_OK");
            assertThat(facts.path("period").path("state").asText()).isEqualTo("CLOSED_OK");
            assertThat(facts.path("period").path("active_close_version_id").asLong())
                    .isEqualTo(closeId);
        } else {
            assertThat(race.right().succeeded()).isTrue();
            assertThat(race.left().businessCode()).isEqualTo("CASH_COUNT_SESSION_TERMINAL");
            assertThat(facts.path("attempts")).isEmpty();
            assertThat(facts.path("lines")).isEmpty();
            assertThat(facts.path("closes")).isEmpty();
            assertCancelledTerminal(facts);
        }
    }

    /**
     * Break caught: an exact settlement replay must wait for the winner's account/period graph,
     * then return that graph's immutable IDs instead of trying to create a second root.
     */
    @ParameterizedTest(name = "same settlement key: {0}")
    @EnumSource(StartOrder.class)
    void sameKeySettlementReplaysUnderObservedBlocker(StartOrder order) throws Exception {
        String prefix = unique("d-" + order.name().toLowerCase());
        SettlementFixture fixture = terminalPurchaseShortage(prefix);
        String rawKey = prefix + "-settlement";
        CashClosingRequests.VarianceSettlement command = shortageSettlement();

        RaceResult<?> race = runBlockedRace(order,
                () -> closingTransactions.settleVariance(fixture.sessionId(), rawKey,
                        command, request(fixture.adminId(), "ADMIN")),
                () -> closingTransactions.settleVariance(fixture.sessionId(), rawKey,
                        command, request(fixture.adminId(), "ADMIN")),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(race.left().succeeded()).isTrue();
        assertThat(race.right().succeeded()).isTrue();
        assertThat(race.left().value()).isInstanceOf(CashClosingViews.VarianceSettlementResult.class);
        assertThat(race.right().value()).isEqualTo(race.left().value());

        CashClosingViews.VarianceSettlementResult result =
                (CashClosingViews.VarianceSettlementResult) race.left().value();
        JsonNode facts = freshSettlementFacts(fixture.sessionId());
        System.out.printf("B8-D order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s result=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), result, facts);
        assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        assertThat(result.sessionId()).isEqualTo(fixture.sessionId());
        assertThat(result.nextTask()).isEqualTo(CashClosingViews.NextTask.CLOSED);
        assertThat(result.closeVersionId()).isEqualTo(facts.path("closes").get(0).path("id").asLong());
        assertThat(result.varianceCaseId())
                .isEqualTo(facts.path("varianceCases").get(0).path("id").asLong());
        assertCompleteShortageSettlementGraph(facts, fixture, rawKey);
    }

    /**
     * Break caught: a different settlement root that loses after the real period lock must return
     * the stable terminal-source conflict without leaving any child of its idempotency root.
     */
    @ParameterizedTest(name = "different settlement keys: {0}")
    @EnumSource(StartOrder.class)
    void differentKeySettlementHasOneGraphAndStableLoser(StartOrder order) throws Exception {
        String prefix = unique("e-" + order.name().toLowerCase());
        SettlementFixture fixture = terminalPurchaseShortage(prefix);
        String leftKey = prefix + "-left-settlement";
        String rightKey = prefix + "-right-settlement";
        CashClosingRequests.VarianceSettlement command = shortageSettlement();

        RaceResult<?> race = runBlockedRace(order,
                () -> closingTransactions.settleVariance(fixture.sessionId(), leftKey,
                        command, request(fixture.adminId(), "ADMIN")),
                () -> closingTransactions.settleVariance(fixture.sessionId(), rightKey,
                        command, request(fixture.adminId(), "ADMIN")),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        WorkerOutcome<?> winner = order == StartOrder.LEFT_FIRST ? race.left() : race.right();
        WorkerOutcome<?> loser = order == StartOrder.LEFT_FIRST ? race.right() : race.left();
        String winnerKey = order == StartOrder.LEFT_FIRST ? leftKey : rightKey;
        String loserKey = order == StartOrder.LEFT_FIRST ? rightKey : leftKey;
        assertThat(winner.succeeded()).isTrue();
        assertThat(winner.value()).isInstanceOf(CashClosingViews.VarianceSettlementResult.class);
        assertThat(loser.businessCode()).isEqualTo("CASH_COUNT_SESSION_NOT_WRITABLE");

        CashClosingViews.VarianceSettlementResult result =
                (CashClosingViews.VarianceSettlementResult) winner.value();
        JsonNode facts = freshSettlementFacts(fixture.sessionId());
        System.out.printf("B8-E order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s winnerKey=%s loserKey=%s result=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), winnerKey, loserKey, result, facts);
        assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        assertThat(result.sessionId()).isEqualTo(fixture.sessionId());
        assertThat(result.nextTask()).isEqualTo(CashClosingViews.NextTask.CLOSED);
        assertThat(result.closeVersionId()).isEqualTo(facts.path("closes").get(0).path("id").asLong());
        assertThat(result.varianceCaseId())
                .isEqualTo(facts.path("varianceCases").get(0).path("id").asLong());
        assertCompleteShortageSettlementGraph(facts, fixture, winnerKey);
        assertThat(facts.path("rootKeys").get(0).asText())
                .isNotEqualTo(commandKey("variance-settlement", loserKey));
    }

    /**
     * Break caught: an exact reopen replay must lock behind the first transition, then recover the
     * original approval before the ordinary already-reopened cutoff is evaluated.
     */
    @ParameterizedTest(name = "same reopen key: {0}")
    @EnumSource(StartOrder.class)
    void sameKeyReopenReplaysUnderObservedBlocker(StartOrder order) throws Exception {
        String prefix = unique("f-" + order.name().toLowerCase());
        ReopenFixture fixture = settledShortageReopenFixture(prefix);
        String rawKey = prefix + "-reopen";
        CashClosingRequests.Reopen command = reopenCommand();

        RaceResult<?> race = runBlockedRace(order,
                () -> closingTransactions.reopen(fixture.closeId(), rawKey, command,
                        request(fixture.adminId(), "ADMIN")),
                () -> closingTransactions.reopen(fixture.closeId(), rawKey, command,
                        request(fixture.adminId(), "ADMIN")),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(race.left().succeeded()).isTrue();
        assertThat(race.right().succeeded()).isTrue();
        assertThat(race.left().value()).isInstanceOf(CashClosingViews.ReopenResult.class);
        assertThat(race.right().value()).isEqualTo(race.left().value());

        CashClosingViews.ReopenResult result = (CashClosingViews.ReopenResult) race.left().value();
        FreshReopenFacts fresh = freshReopenFacts(fixture);
        System.out.printf("B8-F order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s result=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), result, fresh.facts());
        assertThat(fresh.facts().path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        assertReopenResult(result, fixture);
        assertCompleteReopenFacts(fresh, fixture, rawKey);
    }

    /**
     * Break caught: a different reopen root must lose with the stable cutoff after waiting, while
     * the immutable old graph remains byte-for-byte unchanged and gains no loser approval.
     */
    @ParameterizedTest(name = "different reopen keys: {0}")
    @EnumSource(StartOrder.class)
    void differentKeyReopenHasOneApprovalAndCutoffLoser(StartOrder order) throws Exception {
        String prefix = unique("g-" + order.name().toLowerCase());
        ReopenFixture fixture = settledShortageReopenFixture(prefix);
        String leftKey = prefix + "-left-reopen";
        String rightKey = prefix + "-right-reopen";
        CashClosingRequests.Reopen command = reopenCommand();

        RaceResult<?> race = runBlockedRace(order,
                () -> closingTransactions.reopen(fixture.closeId(), leftKey, command,
                        request(fixture.adminId(), "ADMIN")),
                () -> closingTransactions.reopen(fixture.closeId(), rightKey, command,
                        request(fixture.adminId(), "ADMIN")),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        WorkerOutcome<?> winner = order == StartOrder.LEFT_FIRST ? race.left() : race.right();
        WorkerOutcome<?> loser = order == StartOrder.LEFT_FIRST ? race.right() : race.left();
        String winnerKey = order == StartOrder.LEFT_FIRST ? leftKey : rightKey;
        String loserKey = order == StartOrder.LEFT_FIRST ? rightKey : leftKey;
        assertThat(winner.succeeded()).isTrue();
        assertThat(winner.value()).isInstanceOf(CashClosingViews.ReopenResult.class);
        assertThat(loser.businessCode()).isEqualTo("REOPEN_CUTOFF_PASSED");

        CashClosingViews.ReopenResult result = (CashClosingViews.ReopenResult) winner.value();
        FreshReopenFacts fresh = freshReopenFacts(fixture);
        System.out.printf("B8-G order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s winnerKey=%s loserKey=%s result=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), winnerKey, loserKey, result, fresh.facts());
        assertThat(fresh.facts().path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        assertReopenResult(result, fixture);
        assertCompleteReopenFacts(fresh, fixture, winnerKey);
        assertThat(fresh.facts().path("approvals").get(0).path("idempotency_key").asText())
                .isNotEqualTo(commandKey("close-reopen", loserKey));
    }

    /**
     * Break caught: a release must serialize with SAFE freeze on the shared account/period/custody
     * lock order, so the session captures either the complete release or the exact earlier horizon.
     */
    @ParameterizedTest(name = "envelope release/SAFE start: {0}")
    @EnumSource(StartOrder.class)
    void releaseAndSafeStartFreezeExactHorizon(StartOrder order) throws Exception {
        String prefix = unique("h-" + order.name().toLowerCase());
        SafeEnvelopeFixture fixture = sealedSafeEnvelopeFixture(prefix);
        CashClosingRequests.StartCount start = startCountCommand();

        RaceResult<?> race = runBlockedRace(order,
                () -> releaseEnvelopeSql(fixture, prefix + "-release"),
                () -> closingTransactions.startCount("SAFE_RESERVE", prefix + "-safe-start",
                        start, request(fixture.counterId())),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(race.left().succeeded()).isTrue();
        assertThat(race.right().succeeded()).isTrue();
        assertThat(race.left().value()).isInstanceOf(EnvelopeReleaseResult.class);
        assertThat(race.right().value()).isInstanceOf(CashClosingViews.ActiveCountSession.class);

        JsonNode facts = freshSafeEnvelopeFacts(fixture.envelopeId());
        System.out.printf("B8-H order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s release=%s start=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), race.left().value(), race.right().value(), facts);
        assertFreshObserverPid(facts, race);
        assertExactReleaseGraph(facts, fixture);
        assertThat(facts.path("safePeriod").path("state").asText()).isEqualTo("COUNTING");
        assertThat(facts.path("safePeriod").path("version").asLong()).isEqualTo(1L);
        assertThat(facts.path("safePeriod").path("active_close_version_id").isNull()).isTrue();
        assertThat(facts.path("safeSessions")).hasSize(1);
        assertThat(facts.path("attempts")).isEmpty();
        assertThat(facts.path("countLines")).isEmpty();
        assertThat(facts.path("terminalActions")).isEmpty();
        assertThat(facts.path("safeCloses")).isEmpty();
        assertThat(facts.path("verifications")).isEmpty();
        JsonNode session = facts.path("safeSessions").get(0);
        CashClosingViews.ActiveCountSession startResult =
                (CashClosingViews.ActiveCountSession) race.right().value();
        assertThat(session.path("id").asText()).isEqualTo(startResult.sessionId().toString());
        assertThat(session.path("period_version_at_open").asLong()).isZero();
        if (order == StartOrder.LEFT_FIRST) {
            assertThat(session.path("frozen_event_seq").asLong()).isEqualTo(1L);
            assertThat(session.path("frozen_custody_seq").asLong()).isEqualTo(2L);
            assertThat(session.path("frozen_expected_total").asLong()).isEqualTo(1100L);
            assertThat(facts.path("eligibleAtFrozen")).isEmpty();
        } else {
            assertThat(session.path("frozen_event_seq").asLong()).isZero();
            assertThat(session.path("frozen_custody_seq").asLong()).isEqualTo(1L);
            assertThat(session.path("frozen_expected_total").asLong()).isEqualTo(1000L);
            assertEligibleFrozenEnvelope(facts, fixture);
        }
    }

    /**
     * Break caught: SAFE finalize and release must share the same horizon mutex; a changed custody
     * set fails with its stable code, while a committed close retains its exact verification set.
     */
    @ParameterizedTest(name = "envelope release/SAFE finalize: {0}")
    @EnumSource(StartOrder.class)
    void releaseAndSafeFinalizeSerializeBothOrders(StartOrder order) throws Exception {
        String prefix = unique("i-" + order.name().toLowerCase());
        SafeFinalizeFixture fixture = terminalSafeEnvelopeFixture(prefix);

        RaceResult<?> race = runBlockedRace(order,
                () -> releaseEnvelopeSql(fixture.envelope(), prefix + "-release"),
                () -> closingTransactions.finalizeSafe(fixture.sessionId(),
                        prefix + "-safe-finalize", fixture.command(),
                        request(fixture.envelope().adminId(), "ADMIN")),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(race.left().succeeded()).isTrue();
        assertThat(race.left().value()).isInstanceOf(EnvelopeReleaseResult.class);

        JsonNode facts = freshSafeEnvelopeFacts(fixture.envelope().envelopeId());
        System.out.printf("B8-I order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s release=%s finalize=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), race.left().value(), race.right().value(), facts);
        assertFreshObserverPid(facts, race);
        assertExactReleaseGraph(facts, fixture.envelope());
        assertThat(facts.path("safeSessions")).hasSize(1);
        JsonNode session = facts.path("safeSessions").get(0);
        assertThat(session).isEqualTo(objectMapper.readTree(fixture.sessionJson()));
        assertThat(session.path("frozen_event_seq").asLong()).isZero();
        assertThat(session.path("frozen_custody_seq").asLong()).isEqualTo(1L);
        assertThat(session.path("frozen_expected_total").asLong()).isEqualTo(1000L);
        assertEligibleFrozenEnvelope(facts, fixture.envelope());
        assertThat(facts.path("attempts")).hasSize(1);
        assertThat(facts.path("countLines")).hasSize(9);
        assertThat(facts.path("terminalActions")).hasSize(1);
        assertThat(facts.path("terminalActions").get(0).path("action_type").asText())
                .isEqualTo("COMPLETED");

        if (order == StartOrder.LEFT_FIRST) {
            assertThat(race.right().businessCode()).isEqualTo("CASH_SAFE_ENVELOPE_SET_CHANGED");
            assertThat(facts.path("safePeriod").path("state").asText()).isEqualTo("COUNTING");
            assertThat(facts.path("safePeriod").path("version").asLong()).isEqualTo(1L);
            assertThat(facts.path("safePeriod").path("active_close_version_id").isNull()).isTrue();
            assertThat(facts.path("safeCloses")).isEmpty();
            assertThat(facts.path("verifications")).isEmpty();
        } else {
            assertThat(race.right().succeeded()).isTrue();
            assertThat(race.right().value()).isInstanceOf(CashClosingViews.SafeFinalizeResult.class);
            CashClosingViews.SafeFinalizeResult result =
                    (CashClosingViews.SafeFinalizeResult) race.right().value();
            assertThat(result.sessionId()).isEqualTo(fixture.sessionId());
            assertThat(result.closeState()).isEqualTo("CLOSED_OK");
            assertThat(result.nextTask()).isEqualTo(CashClosingViews.NextTask.CLOSED);
            assertThat(facts.path("safePeriod").path("state").asText()).isEqualTo("CLOSED_OK");
            assertThat(facts.path("safePeriod").path("version").asLong()).isEqualTo(2L);
            assertThat(facts.path("safePeriod").path("active_close_version_id").asLong())
                    .isEqualTo(result.closeVersionId());
            assertFinalizedSafeGraph(facts, fixture, result.closeVersionId());
        }
    }

    /**
     * Break caught: concurrent first operational writes must retain the shared account-state locks
     * while lazily creating periods, or they can duplicate a period or assign the same account seq.
     */
    @ParameterizedTest(name = "concurrent first operational writes: {0}")
    @EnumSource(StartOrder.class)
    void concurrentFirstOperationalWritesCreateOnePeriodAndOrderedSeqs(StartOrder order)
            throws Exception {
        String prefix = unique("j-" + order.name().toLowerCase());
        long operatorId = insertOperator(prefix + "-operator", "ADMIN", "1234", true);
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                PRIOR_MONTH_END, prefix + "-baseline");
        long pettyBaselineClose = latestClose("PETTY_CASH");
        long safeBaselineClose = latestClose("SAFE_RESERVE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods p "
                        + "WHERE (p.account_code='PETTY_CASH' AND p.period_start=?::date) "
                        + "OR (p.account_code='SAFE_RESERVE' AND p.period_start=?::date)",
                Long.class, MONTH_END, MONTH_END.withDayOfMonth(1))).isZero();

        CashControlRequests.Transfer leftTransfer = operationalTransfer(
                prefix + "-left-transfer", 1);
        CashControlRequests.Transfer rightTransfer = operationalTransfer(
                prefix + "-right-transfer", 2);
        RaceResult<?> race = runBlockedRace(order,
                () -> cashControl.transfer(prefix + "-left-key", leftTransfer,
                        request(operatorId, "ADMIN")),
                () -> cashControl.transfer(prefix + "-right-key", rightTransfer,
                        request(operatorId, "ADMIN")),
                true);

        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(race.left().succeeded()).isTrue();
        assertThat(race.right().succeeded()).isTrue();

        JsonNode facts = freshFactsForJ();
        System.out.printf("B8-J order=%s leftPid=%d rightPid=%d observerPid=%d blocker=%s "
                        + "leftCode=%s rightCode=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), facts);
        assertFreshObserverPid(facts, race);

        assertThat(facts.path("periods")).hasSize(2);
        JsonNode pettyPeriod = facts.path("periods").get(0);
        assertThat(pettyPeriod.path("account_code").asText()).isEqualTo("PETTY_CASH");
        assertThat(pettyPeriod.path("period_start").asText()).isEqualTo("2026-08-31");
        assertThat(pettyPeriod.path("period_end").asText()).isEqualTo("2026-08-31");
        assertThat(pettyPeriod.path("cadence").asText()).isEqualTo("DAILY");
        assertThat(pettyPeriod.path("state").asText()).isEqualTo("OPEN");
        assertThat(pettyPeriod.path("opened_from_close_version_id").asLong())
                .isEqualTo(pettyBaselineClose);
        JsonNode safePeriod = facts.path("periods").get(1);
        assertThat(safePeriod.path("account_code").asText()).isEqualTo("SAFE_RESERVE");
        assertThat(safePeriod.path("period_start").asText()).isEqualTo("2026-08-01");
        assertThat(safePeriod.path("period_end").asText()).isEqualTo("2026-08-31");
        assertThat(safePeriod.path("cadence").asText()).isEqualTo("MONTHLY");
        assertThat(safePeriod.path("state").asText()).isEqualTo("OPEN");
        assertThat(safePeriod.path("opened_from_close_version_id").asLong())
                .isEqualTo(safeBaselineClose);

        assertThat(facts.path("transfers")).hasSize(2);
        assertThat(facts.path("events")).hasSize(2);
        assertThat(facts.path("postings")).hasSize(4);
        assertThat(facts.path("denominations")).hasSize(18);
        assertThat(facts.path("approvals")).hasSize(2);
        assertThat(facts.path("netPosting").asLong()).isZero();
        assertThat(facts.path("rootShapes")).hasSize(2).allSatisfy(root -> {
            assertThat(root.path("fromAccount").asText()).isEqualTo("SAFE_RESERVE");
            assertThat(root.path("toAccount").asText()).isEqualTo("PETTY_CASH");
            assertThat(root.path("eventCount").asLong()).isEqualTo(1L);
            assertThat(root.path("matchingEventCount").asLong()).isEqualTo(1L);
            assertThat(root.path("postingCount").asLong()).isEqualTo(2L);
            assertThat(root.path("denominationCount").asLong()).isEqualTo(9L);
            assertThat(root.path("approvalCount").asLong()).isEqualTo(1L);
        });
        assertThat(facts.path("rootShapes").get(0).path("amount").asLong()).isEqualTo(100L);
        assertThat(facts.path("rootShapes").get(1).path("amount").asLong()).isEqualTo(200L);
        assertThat(facts.path("transfers").get(0).path("id").asText())
                .isNotEqualTo(facts.path("transfers").get(1).path("id").asText());
        assertThat(facts.path("transfers")).allSatisfy(transfer ->
                assertThat(transfer.path("idempotency_key").asText()).isNotBlank());
        assertThat(facts.path("approvals")).allSatisfy(approval -> {
            assertThat(approval.path("decision").asText()).isEqualTo("APPROVED");
            assertThat(approval.path("action_type").asText()).isEqualTo("FUND_MANAGEMENT");
            assertThat(approval.path("aggregate_type").asText()).isEqualTo("CASH_TRANSFER");
        });

        assertThat(facts.path("accountSeqs")).hasSize(2);
        assertThat(facts.path("accounts")).hasSize(2);
        for (int index = 0; index < 2; index++) {
            JsonNode seqRow = facts.path("accountSeqs").get(index);
            JsonNode account = facts.path("accounts").get(index);
            assertThat(seqRow.path("accountCode").asText())
                    .isEqualTo(account.path("account_code").asText());
            assertThat(seqRow.path("seqs")).hasSize(2);
            long firstSeq = seqRow.path("seqs").get(0).asLong();
            long secondSeq = seqRow.path("seqs").get(1).asLong();
            assertThat(firstSeq).isPositive().isLessThan(secondSeq);
            assertThat(account.path("last_event_seq").asLong()).isEqualTo(secondSeq);
        }
    }

    /**
     * Expected RED before B8a: SlipService does not yet join the PURCHASE_DRAWER account-state
     * mutex, so SAFE can freeze a month while the outstanding-order predicate changes unseen.
     */
    @ParameterizedTest(name = "outstanding mutation/SAFE start: {0}")
    @EnumSource(StartOrder.class)
    void outstandingOrderMutationAndSafeStartSerializeBothOrders(StartOrder order)
            throws Exception {
        String prefix = unique("k-start-" + order.name().toLowerCase());
        long operatorId = insertOperator(prefix + "-operator", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                PRIOR_MONTH_END, prefix + "-baseline");
        long customerId = jdbc.queryForObject("INSERT INTO customers(name,total_transactions,"
                        + "total_amount) VALUES (?,0,0) RETURNING id",
                Long.class, prefix + "-customer");
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,"
                        + "customer_name,operator_name,total_net_weight,total_amount,tax_amount,"
                        + "slip_type,status,payment_method,version) VALUES (?,?::date + time '11:00',"
                        + "?,?,'並行担当',1,1000,0,'SALE','SAVED','CASH',0) RETURNING id",
                Long.class, 980000 + SEQUENCE.incrementAndGet(), MONTH_END, customerId,
                prefix + "-customer");
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_name,gross_weight,empty_weight,"
                        + "dust_rate,dust_deduction,weight_deduction,net_weight,unit_price,amount) "
                        + "VALUES (?,1,'並行テスト品',1,0,0,0,0,1,1000,1000)",
                slipId);
        JsonNode before = freshSlipGraph(slipId, customerId);

        CashClosingRequests.StartCount start = objectMapper.readValue(
                "{\"countState\":\"COUNT_STARTED\"}", CashClosingRequests.StartCount.class);
        RaceResult<?> race = runBlockedRace(order,
                () -> slipService.correctSlipType(slipId, "PURCHASE", 0, "並行テスト担当"),
                () -> closingTransactions.startCount("SAFE_RESERVE",
                        prefix + "-safe-start", start, request(operatorId)),
                false);

        JsonNode facts = freshFactsForK(slipId, customerId);
        System.out.printf("B8-K order=%s leftPid=%d rightPid=%d observerPid=%d "
                        + "blocker=%s leftCode=%s rightCode=%s before=%s facts=%s%n",
                order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), before, facts);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());

        SoftAssertions softly = new SoftAssertions();
        softly.assertThat(race.left().pid()).isNotEqualTo(race.right().pid());
        softly.assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        softly.assertThat(race.observation())
                .as("a real PostgreSQL blocker must exist before either winner commits")
                .isPresent();
        race.observation().ifPresent(observation -> {
            softly.assertThat(observation.waitEventType()).isEqualTo("Lock");
            softly.assertThat(observation.blockingPids()).contains(race.winnerPid());
        });
        softly.assertThat(facts.path("drawerPeriods")).as("Slip mutation creates no cash period")
                .isEmpty();

        if (order == StartOrder.LEFT_FIRST) {
            softly.assertThat(race.left().succeeded()).isTrue();
            softly.assertThat(race.right().businessCode())
                    .isEqualTo("CASH_SAFE_DAILY_CLOSE_INCOMPLETE");
            softly.assertThat(facts.path("outstandingCount").asLong()).isEqualTo(1L);
            softly.assertThat(facts.path("outstandingIds")).hasSize(1);
            softly.assertThat(facts.path("outstandingIds").get(0).asLong()).isEqualTo(slipId);
            softly.assertThat(facts.path("safePeriod").isNull()).isTrue();
            softly.assertThat(facts.path("safeSessions")).isEmpty();
            softly.assertThat(facts.path("slipGraph").path("slip").path("slip_type").asText())
                    .isEqualTo("PURCHASE");
            softly.assertThat(facts.path("slipGraph").path("slip").path("version").asInt())
                    .isEqualTo(1);
            softly.assertThat(facts.path("slipGraph").path("audit")).hasSize(1);
            softly.assertThat(facts.path("slipGraph").path("customer")
                    .path("total_transactions").asInt()).isEqualTo(1);
            softly.assertThat(facts.path("slipGraph").path("customer")
                    .path("total_amount").asLong()).isEqualTo(1000L);
        } else {
            softly.assertThat(race.right().succeeded()).isTrue();
            softly.assertThat(race.left().businessCode()).isEqualTo("CASH_ORDER_CLOSE_LOCKED");
            softly.assertThat(facts.path("safePeriod").path("state").asText())
                    .isEqualTo("COUNTING");
            softly.assertThat(facts.path("safeSessions")).hasSize(1);
            softly.assertThat(facts.path("outstandingCount").asLong()).isZero();
            softly.assertThat(facts.path("outstandingIds")).isEmpty();
            softly.assertThat(facts.path("slipGraph")).isEqualTo(before);
        }
        softly.assertAll();
    }

    private RaceResult<?> runBlockedRace(StartOrder order, WorkerCommand<?> leftCommand,
                                          WorkerCommand<?> rightCommand,
                                          boolean blockerRequired) throws Exception {
        try (Connection observer = newPhysicalConnection()) {
            observer.setAutoCommit(true);
            int observerPid = backendPid(observer);
            CountDownLatch firstReturned = new CountDownLatch(1);
            CountDownLatch releaseFirst = new CountDownLatch(1);
            AtomicInteger leftPid = new AtomicInteger();
            AtomicInteger rightPid = new AtomicInteger();
            ExecutorService workers = Executors.newFixedThreadPool(2);
            Future<WorkerOutcome<?>> leftFuture = null;
            Future<WorkerOutcome<?>> rightFuture = null;
            try {
                if (order == StartOrder.LEFT_FIRST) {
                    leftFuture = workers.submit(() -> transactionalWorker(
                            leftCommand, leftPid, firstReturned, releaseFirst));
                    awaitSuccessfulFirst(firstReturned, leftFuture);
                    rightFuture = workers.submit(() -> transactionalWorker(
                            rightCommand, rightPid, null, null));
                } else {
                    rightFuture = workers.submit(() -> transactionalWorker(
                            rightCommand, rightPid, firstReturned, releaseFirst));
                    awaitSuccessfulFirst(firstReturned, rightFuture);
                    leftFuture = workers.submit(() -> transactionalWorker(
                            leftCommand, leftPid, null, null));
                }

                awaitPublishedPid(order == StartOrder.LEFT_FIRST ? rightPid : leftPid);
                int winnerPid = order == StartOrder.LEFT_FIRST ? leftPid.get() : rightPid.get();
                int waiterPid = order == StartOrder.LEFT_FIRST ? rightPid.get() : leftPid.get();
                assertThat(winnerPid).isPositive();
                assertThat(waiterPid).isPositive();
                assertThat(observerPid).isNotIn(winnerPid, waiterPid);
                assertThat(winnerPid).isNotEqualTo(waiterPid);

                Optional<BlockObservation> observation = awaitActualBlocker(
                        observer, winnerPid, waiterPid, BLOCK_OBSERVATION_TIMEOUT);
                if (blockerRequired && observation.isEmpty()) {
                    releaseFirst.countDown();
                    WorkerOutcome<?> left = leftFuture.get(30, TimeUnit.SECONDS);
                    WorkerOutcome<?> right = rightFuture.get(30, TimeUnit.SECONDS);
                    throw new AssertionError("Expected PostgreSQL blocker winner=" + winnerPid
                            + " waiter=" + waiterPid + " but none was observed; left=" + left
                            + " right=" + right);
                }

                releaseFirst.countDown();
                WorkerOutcome<?> left = leftFuture.get(30, TimeUnit.SECONDS);
                WorkerOutcome<?> right = rightFuture.get(30, TimeUnit.SECONDS);
                return new RaceResult<>(left, right, observerPid, winnerPid, waiterPid,
                        observation);
            } finally {
                releaseFirst.countDown();
                workers.shutdownNow();
                assertThat(workers.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
            }
        }
    }

    private WorkerOutcome<?> transactionalWorker(WorkerCommand<?> command, AtomicInteger pidSink,
                                                   CountDownLatch returned,
                                                   CountDownLatch release) {
        AtomicInteger actualPid = new AtomicInteger();
        try {
            TransactionTemplate transaction = new TransactionTemplate(transactionManager);
            transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            Object value = transaction.execute(status -> {
                jdbc.execute("SET LOCAL lock_timeout = '10s'");
                jdbc.execute("SET LOCAL statement_timeout = '25s'");
                int pid = jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class);
                actualPid.set(pid);
                pidSink.set(pid);
                try {
                    Object result = command.run();
                    if (returned != null) returned.countDown();
                    if (release != null && !release.await(30, TimeUnit.SECONDS)) {
                        throw new AssertionError("winner release latch timed out for PID " + pid);
                    }
                    return result;
                } catch (RuntimeException | Error exception) {
                    throw exception;
                } catch (Exception exception) {
                    throw new WorkerCommandException(exception);
                }
            });
            return new WorkerOutcome<>(actualPid.get(), value, null, null);
        } catch (Throwable failure) {
            Throwable root = unwrap(failure);
            String code = root instanceof CashControlException cash ? cash.code() : null;
            return new WorkerOutcome<>(actualPid.get(), null, code, root);
        }
    }

    private Optional<BlockObservation> awaitActualBlocker(Connection observer, int winnerPid,
                                                           int waiterPid, Duration timeout)
            throws Exception {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (System.nanoTime() < deadline) {
            try (PreparedStatement statement = observer.prepareStatement("""
                    SELECT wait_event_type,pg_blocking_pids(pid)
                    FROM pg_stat_activity WHERE pid=?
                    """)) {
                statement.setInt(1, waiterPid);
                try (ResultSet rows = statement.executeQuery()) {
                    if (rows.next()) {
                        String waitEventType = rows.getString(1);
                        List<Integer> blockers = sqlIntegerArray(rows.getArray(2));
                        if ("Lock".equals(waitEventType) && blockers.contains(winnerPid)) {
                            return Optional.of(new BlockObservation(waitEventType, blockers));
                        }
                    }
                }
            }
            LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
        }
        return Optional.empty();
    }

    private JsonNode freshFactsForA(String description) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'account',(SELECT to_jsonb(a) FROM cash_account_states a
                                 WHERE a.account_code='PETTY_CASH'),
                      'period',(SELECT to_jsonb(p) FROM cash_control_periods p
                                WHERE p.account_code='PETTY_CASH' AND p.period_start=?::date),
                      'sessions',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]'::jsonb)
                                  FROM cash_count_sessions s JOIN cash_control_periods p ON p.id=s.period_id
                                  WHERE p.account_code='PETTY_CASH' AND p.period_start=?::date),
                      'attempts',(SELECT count(*) FROM cash_count_attempts a
                                  JOIN cash_count_sessions s ON s.id=a.session_id
                                  JOIN cash_control_periods p ON p.id=s.period_id
                                  WHERE p.account_code='PETTY_CASH' AND p.period_start=?::date),
                      'expenses',(SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb)
                                  FROM cash_expenses x WHERE x.description=?),
                      'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb)
                                FROM cash_events e JOIN cash_expenses x
                                  ON e.source_type='CASH_EXPENSE' AND e.source_id=x.id::text
                                WHERE x.description=?),
                      'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb)
                                  FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                                  JOIN cash_expenses x
                                    ON e.source_type='CASH_EXPENSE' AND e.source_id=x.id::text
                                  WHERE x.description=?))::text
                    """, String.class, MONTH_END, MONTH_END, MONTH_END,
                    description, description, description);
            return objectMapper.readTree(json);
        }
    }

    private JsonNode freshFactsForB() throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'accounts',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.account_code),'[]'::jsonb)
                          FROM cash_account_states a
                          WHERE a.account_code IN ('PETTY_CASH','SAFE_RESERVE')),
                      'pettyPeriod',(SELECT to_jsonb(p) FROM cash_control_periods p
                          WHERE p.account_code='PETTY_CASH' AND p.period_start=?::date),
                      'safePeriod',(SELECT to_jsonb(p) FROM cash_control_periods p
                          WHERE p.account_code='SAFE_RESERVE' AND p.period_start=?::date),
                      'sessions',(SELECT COALESCE(jsonb_agg(to_jsonb(s)
                          ORDER BY s.id),'[]'::jsonb)
                          FROM cash_count_sessions s
                          JOIN cash_control_periods p ON p.id=s.period_id
                          WHERE p.account_code='PETTY_CASH' AND p.period_start=?::date),
                      'attempts',(SELECT count(*) FROM cash_count_attempts a
                          JOIN cash_count_sessions s ON s.id=a.session_id
                          JOIN cash_control_periods p ON p.id=s.period_id
                          WHERE p.account_code='PETTY_CASH' AND p.period_start=?::date),
                      'transfers',(SELECT COALESCE(jsonb_agg(to_jsonb(t)
                          ORDER BY t.id),'[]'::jsonb) FROM cash_transfers t
                          WHERE t.business_date=?),
                      'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e)
                          ORDER BY e.id),'[]'::jsonb) FROM cash_events e
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                          ORDER BY p.account_code,p.id),'[]'::jsonb)
                          FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'netPosting',(SELECT COALESCE(sum(p.signed_amount),0)
                          FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'denominations',(SELECT COALESCE(jsonb_agg(to_jsonb(d)
                          ORDER BY d.denomination_value DESC),'[]'::jsonb)
                          FROM cash_event_denomination_lines d
                          JOIN cash_events e ON e.id=d.event_id
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.id),'[]'::jsonb) FROM cash_action_approvals a
                          WHERE a.action_type='FUND_MANAGEMENT'
                            AND a.aggregate_type='CASH_TRANSFER'))::text
                    """, String.class, MONTH_END, MONTH_END.withDayOfMonth(1),
                    MONTH_END, MONTH_END, MONTH_END, MONTH_END, MONTH_END,
                    MONTH_END, MONTH_END);
            return objectMapper.readTree(json);
        }
    }

    private JsonNode freshFactsForJ() throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'periods',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                          ORDER BY p.account_code,p.id),'[]'::jsonb)
                          FROM cash_control_periods p
                          WHERE (p.account_code='PETTY_CASH'
                              AND p.period_start=?::date AND p.period_end=?::date)
                             OR (p.account_code='SAFE_RESERVE'
                              AND p.period_start=?::date AND p.period_end=?::date)),
                      'accounts',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.account_code),'[]'::jsonb)
                          FROM cash_account_states a
                          WHERE a.account_code IN ('PETTY_CASH','SAFE_RESERVE')),
                      'transfers',(SELECT COALESCE(jsonb_agg(to_jsonb(t)
                          ORDER BY t.amount,t.id),'[]'::jsonb)
                          FROM cash_transfers t WHERE t.business_date=?),
                      'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e)
                          ORDER BY e.id),'[]'::jsonb)
                          FROM cash_events e WHERE e.business_date=?
                            AND e.event_type='INTERNAL_TRANSFER'),
                      'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                          ORDER BY p.account_code,p.account_seq),'[]'::jsonb)
                          FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'netPosting',(SELECT COALESCE(sum(p.signed_amount),0)
                          FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'denominations',(SELECT COALESCE(jsonb_agg(to_jsonb(d)
                          ORDER BY d.event_id,d.denomination_value DESC),'[]'::jsonb)
                          FROM cash_event_denomination_lines d
                          JOIN cash_events e ON e.id=d.event_id
                          WHERE e.business_date=? AND e.event_type='INTERNAL_TRANSFER'),
                      'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.id),'[]'::jsonb)
                          FROM cash_action_approvals a JOIN cash_transfers t
                            ON a.aggregate_type='CASH_TRANSFER'
                           AND a.aggregate_id=t.id::text
                          WHERE t.business_date=? AND a.action_type='FUND_MANAGEMENT'),
                      'rootShapes',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
                          'transferId',t.id,
                          'amount',t.amount,
                          'fromAccount',t.from_account,
                          'toAccount',t.to_account,
                          'eventCount',(SELECT count(*) FROM cash_events e
                            WHERE e.source_type='CASH_TRANSFER' AND e.source_id=t.id::text),
                          'matchingEventCount',(SELECT count(*) FROM cash_events e
                            WHERE e.source_type='CASH_TRANSFER' AND e.source_id=t.id::text
                              AND e.transfer_id=t.id AND e.event_type='INTERNAL_TRANSFER'),
                          'postingCount',(SELECT count(*) FROM cash_postings p
                            JOIN cash_events e ON e.id=p.event_id
                            WHERE e.source_type='CASH_TRANSFER' AND e.source_id=t.id::text),
                          'denominationCount',(SELECT count(*)
                            FROM cash_event_denomination_lines d
                            JOIN cash_events e ON e.id=d.event_id
                            WHERE e.source_type='CASH_TRANSFER' AND e.source_id=t.id::text),
                          'approvalCount',(SELECT count(*) FROM cash_action_approvals a
                            WHERE a.action_type='FUND_MANAGEMENT'
                              AND a.aggregate_type='CASH_TRANSFER'
                              AND a.aggregate_id=t.id::text)) ORDER BY t.amount,t.id),'[]'::jsonb)
                          FROM cash_transfers t WHERE t.business_date=?),
                      'accountSeqs',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
                          'accountCode',ordered.account_code,'seqs',ordered.seqs)
                          ORDER BY ordered.account_code),'[]'::jsonb)
                          FROM (SELECT p.account_code,
                                  jsonb_agg(p.account_seq ORDER BY p.account_seq) AS seqs
                                FROM cash_postings p
                                JOIN cash_events e ON e.id=p.event_id
                                WHERE e.business_date=?
                                  AND e.event_type='INTERNAL_TRANSFER'
                                  AND p.account_code IN ('PETTY_CASH','SAFE_RESERVE')
                                GROUP BY p.account_code) ordered))::text
                    """, String.class,
                    MONTH_END, MONTH_END, MONTH_END.withDayOfMonth(1), MONTH_END,
                    MONTH_END, MONTH_END, MONTH_END, MONTH_END,
                    MONTH_END, MONTH_END, MONTH_END, MONTH_END);
            return objectMapper.readTree(json);
        }
    }

    private JsonNode freshFactsForC(UUID sessionId) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'session',(SELECT to_jsonb(s) FROM cash_count_sessions s WHERE s.id=?),
                      'period',(SELECT to_jsonb(p) FROM cash_control_periods p
                          JOIN cash_count_sessions s ON s.period_id=p.id WHERE s.id=?),
                      'attempts',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.attempt_no),'[]'::jsonb)
                          FROM cash_count_attempts a WHERE a.session_id=?),
                      'lines',(SELECT COALESCE(jsonb_agg(to_jsonb(l)
                          ORDER BY a.attempt_no,l.denomination_value DESC),'[]'::jsonb)
                          FROM cash_count_denomination_lines l
                          JOIN cash_count_attempts a ON a.id=l.attempt_id
                          WHERE a.session_id=?),
                      'lineCounts',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
                          'attemptId',a.id,'count',(
                            SELECT count(*) FROM cash_count_denomination_lines l
                            WHERE l.attempt_id=a.id)) ORDER BY a.attempt_no),'[]'::jsonb)
                          FROM cash_count_attempts a WHERE a.session_id=?),
                      'actions',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.id),'[]'::jsonb)
                          FROM cash_count_session_actions a WHERE a.session_id=?),
                      'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                          ORDER BY p.id),'[]'::jsonb)
                          FROM cash_action_approvals p
                          WHERE p.id IN (SELECT a.approval_id FROM cash_count_session_actions a
                            WHERE a.session_id=? AND a.approval_id IS NOT NULL)
                            OR (p.aggregate_type='CASH_COUNT_SESSION'
                              AND p.aggregate_id=?::text)),
                      'closes',(SELECT COALESCE(jsonb_agg(to_jsonb(c)
                          ORDER BY c.revision),'[]'::jsonb)
                          FROM cash_close_versions c WHERE c.count_session_id=?),
                      'orphanLines',(SELECT count(*) FROM cash_count_denomination_lines l
                          WHERE NOT EXISTS (SELECT 1 FROM cash_count_attempts a
                            WHERE a.id=l.attempt_id)),
                      'orphanActions',(SELECT count(*) FROM cash_count_session_actions a
                          WHERE NOT EXISTS (SELECT 1 FROM cash_count_sessions s
                            WHERE s.id=a.session_id)),
                      'orphanApprovalPointers',(SELECT count(*) FROM cash_count_session_actions a
                          WHERE a.approval_id IS NOT NULL
                            AND NOT EXISTS (SELECT 1 FROM cash_action_approvals p
                              WHERE p.id=a.approval_id)),
                      'orphanSessionApprovals',(SELECT count(*) FROM cash_action_approvals p
                          WHERE p.action_type='MANUAL_COUNT_ADJUDICATION'
                            AND p.aggregate_type='CASH_COUNT_SESSION'
                            AND p.aggregate_id=?::text
                            AND NOT EXISTS (SELECT 1 FROM cash_count_session_actions a
                              WHERE a.session_id=? AND a.approval_id=p.id)))::text
                    """, String.class, sessionId, sessionId, sessionId, sessionId, sessionId,
                    sessionId, sessionId, sessionId, sessionId, sessionId, sessionId);
            return objectMapper.readTree(json);
        }
    }

    private void logAndAssertCommonC(String scenario, StartOrder order, RaceResult<?> race,
                                     JsonNode facts) {
        System.out.printf("B8-C scenario=%s order=%s leftPid=%d rightPid=%d observerPid=%d "
                        + "blocker=%s leftCode=%s rightCode=%s facts=%s%n",
                scenario, order, race.left().pid(), race.right().pid(), race.observerPid(),
                race.observation().orElse(null), race.left().businessCode(),
                race.right().businessCode(), facts);
        assertObservedBlocker(race);
        assertNoRawSqlFailure(race.left());
        assertNoRawSqlFailure(race.right());
        assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
        assertThat(facts.path("attempts").size()).isLessThanOrEqualTo(3);
        assertThat(facts.path("actions")).hasSize(1);
        assertThat(facts.path("actions").get(0).path("session_id").asText())
                .isEqualTo(facts.path("session").path("id").asText());
        assertThat(facts.path("actions").get(0).path("idempotency_key").asText())
                .isNotBlank();
        assertThat(facts.path("approvals")).isEmpty();
        assertThat(facts.path("period").path("version").asLong()).isEqualTo(2L);
        assertThat(facts.path("orphanLines").asLong()).isZero();
        assertThat(facts.path("orphanActions").asLong()).isZero();
        assertThat(facts.path("orphanApprovalPointers").asLong()).isZero();
        assertThat(facts.path("orphanSessionApprovals").asLong()).isZero();
    }

    private void assertNineLinesPerAttempt(JsonNode facts) {
        assertThat(facts.path("lineCounts")).hasSameSizeAs(facts.path("attempts"));
        facts.path("lineCounts").forEach(row -> assertThat(row.path("count").asInt())
                .isEqualTo(9));
        assertThat(facts.path("lines")).hasSize(facts.path("attempts").size() * 9);
    }

    private void assertCancelledTerminal(JsonNode facts) {
        JsonNode action = facts.path("actions").get(0);
        assertThat(action.path("action_type").asText()).isEqualTo("CANCELLED");
        assertThat(action.path("selected_attempt_id").isNull()).isTrue();
        assertThat(action.path("approval_id").isNull()).isTrue();
        assertThat(facts.path("closes")).isEmpty();
        assertThat(facts.path("period").path("state").asText()).isEqualTo("OPEN");
        assertThat(facts.path("period").path("active_close_version_id").isNull()).isTrue();
    }

    private SettlementFixture terminalPurchaseShortage(String prefix) throws Exception {
        long adminId = insertOperator(prefix + "-admin", "ADMIN", "1234");
        long handlerId = insertOperator(prefix + "-handler", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, adminId,
                PRIOR_MONTH_END, prefix + "-baseline");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", handlerId);
        insertOpenPeriod("PURCHASE_DRAWER", MONTH_END, MONTH_END, "DAILY");

        CashClosingRequests.StartCount start = objectMapper.readValue(
                "{\"countState\":\"COUNT_STARTED\"}", CashClosingRequests.StartCount.class);
        closingTransactions.startCount("PURCHASE_DRAWER", prefix + "-start", start,
                request(handlerId));
        UUID sessionId = jdbc.queryForObject("SELECT s.id FROM cash_count_sessions s "
                        + "JOIN cash_control_periods p ON p.id=s.period_id "
                        + "WHERE p.account_code='PURCHASE_DRAWER' AND p.period_start=?",
                UUID.class, MONTH_END);
        CashClosingRequests.CountAttempt shortage =
                countAttempt(0, 0, 0, 1, 4, 0, 0, 0, 0);
        closingTransactions.submitAttempt(sessionId, prefix + "-attempt-1", shortage,
                request(handlerId));
        Object terminal = closingTransactions.submitAttempt(sessionId,
                prefix + "-attempt-2", shortage, request(handlerId));
        assertThat(terminal).isInstanceOf(CashClosingViews.CountTerminalResult.class);
        CashClosingViews.CountTerminalResult result =
                (CashClosingViews.CountTerminalResult) terminal;
        assertThat(result.nextTask())
                .isEqualTo(CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED);
        assertThat(result.expectedTotal()).isEqualTo(1000L);
        assertThat(result.actualTotal()).isEqualTo(900L);
        assertThat(result.variance()).isEqualTo(-100L);
        assertThat(jdbc.queryForObject("SELECT p.state FROM cash_control_periods p "
                        + "JOIN cash_count_sessions s ON s.period_id=p.id WHERE s.id=?",
                String.class, sessionId)).isEqualTo("VARIANCE_PENDING");
        return new SettlementFixture(sessionId, adminId, handlerId);
    }

    private CashClosingRequests.VarianceSettlement shortageSettlement() throws Exception {
        return objectMapper.readValue("""
                {"settlementDenominations":{"yen10000":0,"yen5000":0,"yen1000":0,
                  "yen500":0,"yen100":1,"yen50":0,"yen10":0,"yen5":0,"yen1":0},
                 "finalDenominations":{"yen10000":0,"yen5000":0,"yen1000":0,
                  "yen500":1,"yen100":5,"yen50":0,"yen10":0,"yen5":0,"yen1":0},
                 "fundsProviderName":"外部補填者","reason":"並行不足補填","pin":"1234"}
                """, CashClosingRequests.VarianceSettlement.class);
    }

    private JsonNode freshSettlementFacts(UUID sessionId) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    WITH target_session AS (
                      SELECT s.*,p.account_code FROM cash_count_sessions s
                      JOIN cash_control_periods p ON p.id=s.period_id WHERE s.id=?
                    ), target_close AS (
                      SELECT c.* FROM cash_close_versions c
                      JOIN target_session s ON s.id=c.count_session_id
                    ), target_case AS (
                      SELECT v.* FROM cash_variance_cases v
                      JOIN target_close c ON c.id=v.close_version_id
                    ), target_event AS (
                      SELECT e.* FROM cash_events e
                      JOIN target_case v ON v.id=e.variance_case_id
                    ), selected AS (
                      SELECT a.selected_attempt_id FROM cash_count_session_actions a
                      JOIN target_session s ON s.id=a.session_id
                      WHERE a.action_type IN ('COMPLETED','ADJUDICATED')
                    ), denoms(denomination_value) AS (
                      VALUES (10000),(5000),(1000),(500),(100),(50),(10),(5),(1)
                    )
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'account',(SELECT to_jsonb(a) FROM cash_account_states a
                        JOIN target_session s ON s.account_code=a.account_code),
                      'period',(SELECT to_jsonb(p) FROM cash_control_periods p
                        JOIN target_session s ON s.period_id=p.id),
                      'session',(SELECT to_jsonb(s) FROM target_session s),
                      'attempts',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.attempt_no),'[]'::jsonb) FROM cash_count_attempts a
                        JOIN target_session s ON s.id=a.session_id),
                      'countLines',(SELECT COALESCE(jsonb_agg(to_jsonb(l)
                        ORDER BY a.attempt_no,l.denomination_value DESC),'[]'::jsonb)
                        FROM cash_count_denomination_lines l
                        JOIN cash_count_attempts a ON a.id=l.attempt_id
                        JOIN target_session s ON s.id=a.session_id),
                      'terminalActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.id),'[]'::jsonb) FROM cash_count_session_actions a
                        JOIN target_session s ON s.id=a.session_id),
                      'closes',(SELECT COALESCE(jsonb_agg(to_jsonb(c)
                        ORDER BY c.revision),'[]'::jsonb) FROM target_close c),
                      'varianceCases',(SELECT COALESCE(jsonb_agg(to_jsonb(v)
                        ORDER BY v.id),'[]'::jsonb) FROM target_case v),
                      'caseCurrentState',(SELECT cs.current_state
                        FROM cash_variance_case_current_state cs
                        JOIN target_case v ON v.id=cs.id),
                      'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.id),'[]'::jsonb) FROM cash_action_approvals a
                        JOIN target_case v ON a.aggregate_type='CASH_VARIANCE_CASE'
                          AND a.aggregate_id=v.id::text),
                      'caseActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.id),'[]'::jsonb) FROM cash_variance_case_actions a
                        JOIN target_case v ON v.id=a.variance_case_id),
                      'settlements',(SELECT COALESCE(jsonb_agg(to_jsonb(x)
                        ORDER BY x.id),'[]'::jsonb) FROM cash_variance_settlements x
                        JOIN target_case v ON v.id=x.variance_case_id),
                      'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e)
                        ORDER BY e.id),'[]'::jsonb) FROM target_event e),
                      'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                        ORDER BY p.id),'[]'::jsonb) FROM cash_postings p
                        JOIN target_event e ON e.id=p.event_id),
                      'eventDenominations',(SELECT COALESCE(jsonb_agg(to_jsonb(d)
                        ORDER BY d.denomination_value DESC),'[]'::jsonb)
                        FROM cash_event_denomination_lines d
                        JOIN target_event e ON e.id=d.event_id),
                      'envelopes',(SELECT COALESCE(jsonb_agg(to_jsonb(e)
                        ORDER BY e.id),'[]'::jsonb) FROM restricted_cash_envelopes e
                        JOIN target_case v ON v.id=e.variance_case_id),
                      'custody',(SELECT to_jsonb(c) FROM cash_restricted_custody_state c),
                      'rootKeys',(SELECT COALESCE(jsonb_agg(x.idempotency_key
                        ORDER BY x.id),'[]'::jsonb) FROM cash_variance_settlements x
                        JOIN target_case v ON v.id=x.variance_case_id),
                      'finalVector',(SELECT jsonb_agg(jsonb_build_object(
                        'denomination',d.denomination_value,
                        'quantity',COALESCE((SELECT l.quantity
                          FROM cash_count_denomination_lines l,selected s
                          WHERE l.attempt_id=s.selected_attempt_id
                            AND l.denomination_value=d.denomination_value),0)
                          + COALESCE((SELECT sum(m.quantity)
                          FROM cash_event_denomination_lines m
                          JOIN target_event e ON e.id=m.event_id
                          WHERE m.denomination_value=d.denomination_value),0))
                        ORDER BY d.denomination_value DESC) FROM denoms d),
                      'orphanTargetPointers',(SELECT count(*)
                        FROM cash_variance_settlements x
                        JOIN target_case v ON v.id=x.variance_case_id
                        LEFT JOIN cash_variance_case_actions a ON a.id=x.case_action_id
                          AND a.variance_case_id=x.variance_case_id
                        LEFT JOIN target_event e ON e.id=x.event_id
                        WHERE a.id IS NULL OR e.id IS NULL))::text
                    """, String.class, sessionId);
            return objectMapper.readTree(json);
        }
    }

    private void assertCompleteShortageSettlementGraph(JsonNode facts,
                                                        SettlementFixture fixture,
                                                        String winnerRawKey) {
        assertThat(facts.path("attempts")).hasSize(2);
        assertThat(facts.path("countLines")).hasSize(18);
        assertThat(facts.path("terminalActions")).hasSize(1);
        JsonNode terminal = facts.path("terminalActions").get(0);
        assertThat(terminal.path("action_type").asText()).isEqualTo("COMPLETED");
        assertThat(terminal.path("selected_attempt_id").asLong())
                .isEqualTo(facts.path("attempts").get(1).path("id").asLong());
        assertThat(terminal.path("approval_id").isNull()).isTrue();

        assertThat(facts.path("closes")).hasSize(1);
        JsonNode close = facts.path("closes").get(0);
        assertThat(close.path("count_session_id").asText())
                .isEqualTo(fixture.sessionId().toString());
        assertThat(close.path("selected_attempt_id").asLong())
                .isEqualTo(terminal.path("selected_attempt_id").asLong());
        assertThat(close.path("state").asText()).isEqualTo("CLOSED_VARIANCE_SETTLED");
        assertThat(close.path("revision").asInt()).isEqualTo(1);
        assertThat(close.path("frozen_event_seq").asLong()).isZero();
        assertThat(close.path("final_event_seq").asLong()).isEqualTo(1L);
        assertThat(close.path("frozen_expected_total").asLong()).isEqualTo(1000L);
        assertThat(close.path("initial_actual_total").asLong()).isEqualTo(900L);
        assertThat(close.path("original_variance").asLong()).isEqualTo(-100L);
        assertThat(close.path("settlement_total").asLong()).isEqualTo(100L);
        assertThat(close.path("final_actual_total").asLong()).isEqualTo(1000L);
        assertThat(close.path("final_difference").asLong()).isZero();
        assertThat(close.path("next_opening_total").asLong()).isEqualTo(1000L);
        assertThat(close.path("closed_by_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(close.path("approved_by_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(close.path("idempotency_key").asText())
                .isEqualTo(commandKey("variance-close", winnerRawKey));

        assertThat(facts.path("varianceCases")).hasSize(1);
        JsonNode variance = facts.path("varianceCases").get(0);
        assertThat(variance.path("close_version_id").asLong()).isEqualTo(close.path("id").asLong());
        assertThat(variance.path("kind").asText()).isEqualTo("SHORTAGE");
        assertThat(variance.path("original_expected").asLong()).isEqualTo(1000L);
        assertThat(variance.path("initial_actual").asLong()).isEqualTo(900L);
        assertThat(variance.path("original_variance").asLong()).isEqualTo(-100L);
        assertThat(variance.path("status").asText()).isEqualTo("OPEN");
        assertThat(facts.path("caseCurrentState").asText()).isEqualTo("TEMP_SETTLED");

        assertThat(facts.path("approvals")).hasSize(1);
        JsonNode approval = facts.path("approvals").get(0);
        assertThat(approval.path("action_type").asText()).isEqualTo("VARIANCE_SETTLEMENT");
        assertThat(approval.path("aggregate_id").asText()).isEqualTo(variance.path("id").asText());
        assertThat(approval.path("decision").asText()).isEqualTo("APPROVED");
        assertThat(approval.path("actor_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(approval.path("approver_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(approval.path("idempotency_key").asText())
                .isEqualTo(commandKey("variance-approval", winnerRawKey));

        assertThat(facts.path("caseActions")).hasSize(1);
        JsonNode action = facts.path("caseActions").get(0);
        assertThat(action.path("variance_case_id").asLong()).isEqualTo(variance.path("id").asLong());
        assertThat(action.path("action_type").asText()).isEqualTo("TEMP_SETTLED");
        assertThat(action.path("approval_id").asLong()).isEqualTo(approval.path("id").asLong());
        assertThat(action.path("idempotency_key").asText())
                .isEqualTo(commandKey("variance-action", winnerRawKey));

        assertThat(facts.path("events")).hasSize(1);
        JsonNode event = facts.path("events").get(0);
        assertThat(event.path("event_type").asText()).isEqualTo("SHORTAGE_TOPUP_IN");
        assertThat(event.path("amount").asLong()).isEqualTo(100L);
        assertThat(event.path("source_type").asText()).isEqualTo("VARIANCE");
        assertThat(event.path("source_id").asText()).isEqualTo(variance.path("id").asText());
        assertThat(event.path("source_version").asLong()).isEqualTo(1L);
        assertThat(event.path("variance_case_id").asLong()).isEqualTo(variance.path("id").asLong());
        assertThat(event.path("envelope_id").isNull()).isTrue();
        assertThat(event.path("idempotency_key").asText())
                .isEqualTo(commandKey("variance-event", winnerRawKey));

        assertThat(facts.path("postings")).hasSize(1);
        JsonNode posting = facts.path("postings").get(0);
        assertThat(posting.path("event_id").asLong()).isEqualTo(event.path("id").asLong());
        assertThat(posting.path("account_code").asText()).isEqualTo("PURCHASE_DRAWER");
        assertThat(posting.path("account_seq").asLong()).isEqualTo(1L);
        assertThat(posting.path("signed_amount").asLong()).isEqualTo(100L);
        assertThat(posting.path("affects_operating_expected").asBoolean()).isFalse();
        assertThat(facts.path("eventDenominations")).hasSize(1);
        assertThat(facts.path("eventDenominations").get(0).path("denomination_value").asInt())
                .isEqualTo(100);
        assertThat(facts.path("eventDenominations").get(0).path("quantity").asInt()).isEqualTo(1);

        assertThat(facts.path("settlements")).hasSize(1);
        JsonNode settlement = facts.path("settlements").get(0);
        assertThat(settlement.path("variance_case_id").asLong()).isEqualTo(variance.path("id").asLong());
        assertThat(settlement.path("settlement_type").asText()).isEqualTo("SHORTAGE_TOPUP");
        assertThat(settlement.path("amount").asLong()).isEqualTo(100L);
        assertThat(settlement.path("event_id").asLong()).isEqualTo(event.path("id").asLong());
        assertThat(settlement.path("case_action_id").asLong()).isEqualTo(action.path("id").asLong());
        assertThat(settlement.path("envelope_id").isNull()).isTrue();
        assertThat(settlement.path("funds_provider_name").asText()).isEqualTo("外部補填者");
        assertThat(settlement.path("cash_handler_operator_id").asLong())
                .isEqualTo(fixture.handlerId());
        assertThat(settlement.path("approved_by_operator_id").asLong())
                .isEqualTo(fixture.adminId());
        assertThat(settlement.path("idempotency_key").asText())
                .isEqualTo(commandKey("variance-settlement", winnerRawKey));

        assertThat(facts.path("period").path("state").asText())
                .isEqualTo("CLOSED_VARIANCE_SETTLED");
        assertThat(facts.path("period").path("version").asLong()).isEqualTo(3L);
        assertThat(facts.path("period").path("active_close_version_id").asLong())
                .isEqualTo(close.path("id").asLong());
        assertThat(facts.path("account").path("last_event_seq").asLong())
                .isEqualTo(posting.path("account_seq").asLong());
        assertThat(facts.path("account").path("version").asLong()).isEqualTo(1L);
        assertThat(facts.path("account").path("current_custodian_operator_id").asLong())
                .isEqualTo(fixture.handlerId());
        assertThat(facts.path("envelopes")).isEmpty();
        assertThat(facts.path("custody").path("last_custody_seq").asLong()).isZero();
        assertThat(facts.path("rootKeys")).hasSize(1);
        assertThat(facts.path("rootKeys").get(0).asText()).isNotBlank();
        assertThat(facts.path("orphanTargetPointers").asLong()).isZero();

        int[] expectedFinal = {0, 0, 0, 1, 5, 0, 0, 0, 0};
        assertThat(facts.path("finalVector")).hasSize(9);
        for (int index = 0; index < expectedFinal.length; index++) {
            assertThat(facts.path("finalVector").get(index).path("quantity").asInt())
                    .isEqualTo(expectedFinal[index]);
        }
    }

    private SafeEnvelopeFixture sealedSafeEnvelopeFixture(String prefix) throws Exception {
        long adminId = insertOperator(prefix + "-admin", "ADMIN", "1234");
        long handlerId = insertOperator(prefix + "-handler", "OPERATOR", "1234");
        long counterId = insertOperator(prefix + "-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, adminId,
                PRIOR_MONTH_END, prefix + "-baseline");

        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", handlerId);
        insertOpenPeriod("PURCHASE_DRAWER", MONTH_END, MONTH_END, "DAILY");
        CashClosingViews.ActiveCountSession purchaseStart =
                (CashClosingViews.ActiveCountSession) closingTransactions.startCount(
                        "PURCHASE_DRAWER", prefix + "-purchase-start", startCountCommand(),
                        request(handlerId));
        CashClosingRequests.CountAttempt overage =
                countAttempt(0, 0, 1, 0, 1, 0, 0, 0, 0);
        closingTransactions.submitAttempt(purchaseStart.sessionId(),
                prefix + "-purchase-attempt-1", overage, request(handlerId));
        Object overageTerminal = closingTransactions.submitAttempt(purchaseStart.sessionId(),
                prefix + "-purchase-attempt-2", overage, request(handlerId));
        assertThat(overageTerminal).isInstanceOf(CashClosingViews.CountTerminalResult.class);
        assertThat(((CashClosingViews.CountTerminalResult) overageTerminal).nextTask())
                .isEqualTo(CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED);

        String sealNo = "B8-" + prefix.substring(0, Math.min(prefix.length(), 72));
        CashClosingViews.VarianceSettlementResult settlement = closingTransactions.settleVariance(
                purchaseStart.sessionId(), prefix + "-purchase-settlement",
                overageSettlement(sealNo), request(adminId, "ADMIN"));
        assertThat(settlement.nextTask()).isEqualTo(CashClosingViews.NextTask.CLOSED);
        long envelopeId = jdbc.queryForObject(
                "SELECT id FROM restricted_cash_envelopes WHERE seal_no=?",
                Long.class, sealNo);

        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", handlerId);
        insertOpenPeriod("PETTY_CASH", MONTH_END, MONTH_END, "DAILY");
        CashClosingViews.ActiveCountSession pettyStart =
                (CashClosingViews.ActiveCountSession) closingTransactions.startCount(
                        "PETTY_CASH", prefix + "-petty-start", startCountCommand(),
                        request(handlerId));
        Object pettyTerminal = closingTransactions.submitAttempt(pettyStart.sessionId(),
                prefix + "-petty-attempt", countAttempt(0, 0, 1, 0, 0, 0, 0, 0, 0),
                request(handlerId));
        assertThat(pettyTerminal).isInstanceOf(CashClosingViews.CountTerminalResult.class);
        assertThat(((CashClosingViews.CountTerminalResult) pettyTerminal).nextTask())
                .isEqualTo(CashClosingViews.NextTask.CLOSED);

        insertOpenPeriod("SAFE_RESERVE", MONTH_END.withDayOfMonth(1), MONTH_END, "MONTHLY");

        assertThat(jdbc.queryForObject("SELECT current_state FROM "
                        + "restricted_cash_envelope_current_state WHERE id=?",
                String.class, envelopeId)).isEqualTo("SEALED");
        assertThat(jdbc.queryForObject("SELECT last_custody_seq FROM "
                        + "cash_restricted_custody_state WHERE singleton_id=TRUE",
                Long.class)).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT last_event_seq FROM cash_account_states "
                        + "WHERE account_code='SAFE_RESERVE'", Long.class)).isZero();
        String envelopeJson = jdbc.queryForObject(
                "SELECT to_jsonb(e)::text FROM restricted_cash_envelopes e WHERE e.id=?",
                String.class, envelopeId);
        return new SafeEnvelopeFixture(envelopeId, sealNo, 100L, adminId, counterId,
                envelopeJson);
    }

    private SafeFinalizeFixture terminalSafeEnvelopeFixture(String prefix) throws Exception {
        SafeEnvelopeFixture envelope = sealedSafeEnvelopeFixture(prefix);
        CashClosingViews.ActiveCountSession started =
                (CashClosingViews.ActiveCountSession) closingTransactions.startCount(
                        "SAFE_RESERVE", prefix + "-safe-start", startCountCommand(),
                        request(envelope.counterId()));
        Object terminal = closingTransactions.submitAttempt(started.sessionId(),
                prefix + "-safe-attempt", countAttempt(0, 0, 1, 0, 0, 0, 0, 0, 0),
                request(envelope.counterId()));
        assertThat(terminal).isInstanceOf(CashClosingViews.CountTerminalResult.class);
        assertThat(((CashClosingViews.CountTerminalResult) terminal).nextTask())
                .isEqualTo(CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED);
        String sessionJson = jdbc.queryForObject(
                "SELECT to_jsonb(s)::text FROM cash_count_sessions s WHERE s.id=?",
                String.class, started.sessionId());
        CashClosingRequests.SafeFinalize command = objectMapper.readValue("""
                {"envelopes":[{"envelopeId":%d,"sealNo":"%s"}],
                 "reason":"並行 SAFE 確定","pin":"1234"}
                """.formatted(envelope.envelopeId(), envelope.sealNo()),
                CashClosingRequests.SafeFinalize.class);
        return new SafeFinalizeFixture(envelope, started.sessionId(), sessionJson, command);
    }

    private CashClosingRequests.StartCount startCountCommand() throws Exception {
        return objectMapper.readValue("{\"countState\":\"COUNT_STARTED\"}",
                CashClosingRequests.StartCount.class);
    }

    private CashClosingRequests.VarianceSettlement overageSettlement(String sealNo)
            throws Exception {
        return objectMapper.readValue("""
                {"settlementDenominations":{"yen10000":0,"yen5000":0,"yen1000":0,
                  "yen500":0,"yen100":1,"yen50":0,"yen10":0,"yen5":0,"yen1":0},
                 "finalDenominations":{"yen10000":0,"yen5000":0,"yen1000":1,
                  "yen500":0,"yen100":0,"yen50":0,"yen10":0,"yen5":0,"yen1":0},
                 "sealNo":"%s","reason":"並行過剰封印","pin":"1234"}
                """.formatted(sealNo), CashClosingRequests.VarianceSettlement.class);
    }

    private EnvelopeReleaseResult releaseEnvelopeSql(SafeEnvelopeFixture fixture, String prefix) {
        List<String> accountLocks = jdbc.queryForList("""
                SELECT account_code FROM cash_account_states
                WHERE account_code IN ('PETTY_CASH','PURCHASE_DRAWER','SAFE_RESERVE')
                ORDER BY account_code FOR UPDATE
                """, String.class);
        assertThat(accountLocks)
                .containsExactly("PETTY_CASH", "PURCHASE_DRAWER", "SAFE_RESERVE");
        List<Long> periodLocks = jdbc.queryForList("""
                SELECT id
                FROM cash_control_periods period
                WHERE account_code IN ('PETTY_CASH','PURCHASE_DRAWER','SAFE_RESERVE')
                  AND (
                   state IN ('BASELINE_REQUIRED','OPEN','COUNTING','VARIANCE_PENDING','REOPENED')
                   OR period_start IN (?,?) OR id IN (
                     SELECT prior.id FROM (
                       SELECT DISTINCT ON (account_code) id
                       FROM cash_control_periods
                       WHERE account_code IN ('PETTY_CASH','PURCHASE_DRAWER','SAFE_RESERVE')
                         AND period_end<?
                         AND state IN ('BASELINE_CLOSED','CLOSED_OK',
                           'CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
                       ORDER BY account_code,period_end DESC,id DESC
                     ) prior)
                  )
                ORDER BY account_code,period_start,id
                FOR UPDATE
                """, Long.class, MONTH_END.withDayOfMonth(1), MONTH_END,
                MONTH_END.withDayOfMonth(1));
        assertThat(periodLocks).isNotEmpty();
        long custodyBefore = jdbc.queryForObject("SELECT last_custody_seq "
                        + "FROM cash_restricted_custody_state WHERE singleton_id=TRUE FOR UPDATE",
                Long.class);
        assertThat(jdbc.queryForObject("SELECT current_state FROM "
                        + "restricted_cash_envelope_current_state WHERE id=?",
                String.class, fixture.envelopeId())).isEqualTo("SEALED");

        String eventKey = prefix + "-event";
        long eventId = jdbc.queryForObject("""
                INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,
                  envelope_id,idempotency_key,actor_operator_id,reason)
                SELECT 'SEALED_RELEASE_TO_SAFE_IN',?,amount,'ENVELOPE',?,id,?,?,
                  '並行封印解除'
                FROM restricted_cash_envelopes WHERE id=? RETURNING id
                """, Long.class, MONTH_END, prefix, eventKey, fixture.adminId(),
                fixture.envelopeId());
        jdbc.update("""
                INSERT INTO cash_postings(event_id,account_code,signed_amount,
                  affects_operating_expected)
                SELECT ?,'SAFE_RESERVE',amount,TRUE
                FROM restricted_cash_envelopes WHERE id=?
                """, eventId, fixture.envelopeId());
        jdbc.update("""
                INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity)
                SELECT ?,100,amount/100 FROM restricted_cash_envelopes WHERE id=?
                """, eventId, fixture.envelopeId());
        jdbc.update("""
                INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,amount,
                  event_id,actor_operator_id,approved_by_operator_id,reason,idempotency_key)
                SELECT id,'RELEASED_TO_AVAILABLE',amount,?,?,?,'並行封印解除',?
                FROM restricted_cash_envelopes WHERE id=?
                """, eventId, fixture.adminId(), fixture.adminId(), prefix + "-action",
                fixture.envelopeId());
        long accountSeq = jdbc.queryForObject(
                "SELECT account_seq FROM cash_postings WHERE event_id=?",
                Long.class, eventId);
        long custodySeq = jdbc.queryForObject("SELECT custody_seq FROM "
                        + "restricted_cash_envelope_actions WHERE event_id=?",
                Long.class, eventId);
        assertThat(custodySeq).isEqualTo(custodyBefore + 1);
        return new EnvelopeReleaseResult(eventId, accountSeq, custodySeq);
    }

    private JsonNode freshSafeEnvelopeFacts(long envelopeId) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    WITH target_period AS (
                      SELECT * FROM cash_control_periods
                      WHERE account_code='SAFE_RESERVE' AND period_start=?
                    ), target_session AS (
                      SELECT s.* FROM cash_count_sessions s
                      JOIN target_period p ON p.id=s.period_id
                    ), target_close AS (
                      SELECT c.* FROM cash_close_versions c
                      JOIN target_session s ON s.id=c.count_session_id
                    )
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'safeAccount',(SELECT to_jsonb(a) FROM cash_account_states a
                        WHERE a.account_code='SAFE_RESERVE'),
                      'custody',(SELECT to_jsonb(c) FROM cash_restricted_custody_state c
                        WHERE c.singleton_id=TRUE),
                      'safePeriod',(SELECT to_jsonb(p) FROM target_period p),
                      'safeSessions',(SELECT COALESCE(jsonb_agg(to_jsonb(s)
                        ORDER BY s.id),'[]'::jsonb) FROM target_session s),
                      'attempts',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.attempt_no),'[]'::jsonb) FROM cash_count_attempts a
                        JOIN target_session s ON s.id=a.session_id),
                      'countLines',(SELECT COALESCE(jsonb_agg(to_jsonb(l)
                        ORDER BY a.attempt_no,l.denomination_value DESC),'[]'::jsonb)
                        FROM cash_count_denomination_lines l
                        JOIN cash_count_attempts a ON a.id=l.attempt_id
                        JOIN target_session s ON s.id=a.session_id),
                      'terminalActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.id),'[]'::jsonb) FROM cash_count_session_actions a
                        JOIN target_session s ON s.id=a.session_id),
                      'safeCloses',(SELECT COALESCE(jsonb_agg(to_jsonb(c)
                        ORDER BY c.id),'[]'::jsonb) FROM target_close c),
                      'safeVarianceCases',(SELECT COALESCE(jsonb_agg(to_jsonb(v)
                        ORDER BY v.id),'[]'::jsonb) FROM cash_variance_cases v
                        JOIN target_close c ON c.id=v.close_version_id),
                      'verifications',(SELECT COALESCE(jsonb_agg(to_jsonb(v)
                        ORDER BY v.id),'[]'::jsonb)
                        FROM cash_close_envelope_verifications v
                        JOIN target_close c ON c.id=v.close_version_id),
                      'envelopeRaw',(SELECT to_jsonb(e) FROM restricted_cash_envelopes e
                        WHERE e.id=?),
                      'envelopeProjection',(SELECT to_jsonb(e)
                        FROM restricted_cash_envelope_current_state e WHERE e.id=?),
                      'releaseActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.id),'[]'::jsonb)
                        FROM restricted_cash_envelope_actions a WHERE a.envelope_id=?),
                      'releaseEvents',(SELECT COALESCE(jsonb_agg(to_jsonb(e)
                        ORDER BY e.id),'[]'::jsonb) FROM cash_events e
                        WHERE e.envelope_id=? AND e.event_type='SEALED_RELEASE_TO_SAFE_IN'),
                      'releasePostings',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                        ORDER BY p.id),'[]'::jsonb) FROM cash_postings p
                        JOIN cash_events e ON e.id=p.event_id
                        WHERE e.envelope_id=? AND e.event_type='SEALED_RELEASE_TO_SAFE_IN'),
                      'releaseDenominations',(SELECT COALESCE(jsonb_agg(to_jsonb(d)
                        ORDER BY d.denomination_value DESC),'[]'::jsonb)
                        FROM cash_event_denomination_lines d
                        JOIN cash_events e ON e.id=d.event_id
                        WHERE e.envelope_id=? AND e.event_type='SEALED_RELEASE_TO_SAFE_IN'),
                      'eligibleAtFrozen',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'envelopeId',e.id,'sealNo',e.seal_no,'amount',e.amount)
                        ORDER BY e.id),'[]'::jsonb)
                        FROM restricted_cash_envelopes e,target_session s
                        WHERE e.seal_custody_seq<=s.frozen_custody_seq
                          AND NOT EXISTS (SELECT 1 FROM restricted_cash_envelope_actions a
                            WHERE a.envelope_id=e.id
                              AND a.custody_seq<=s.frozen_custody_seq)))::text
                    """, String.class, MONTH_END.withDayOfMonth(1), envelopeId, envelopeId,
                    envelopeId, envelopeId, envelopeId, envelopeId);
            return objectMapper.readTree(json);
        }
    }

    private void assertFreshObserverPid(JsonNode facts, RaceResult<?> race) {
        assertThat(facts.path("observerPid").asInt())
                .isNotIn(race.left().pid(), race.right().pid(), race.observerPid());
    }

    private void assertExactReleaseGraph(JsonNode facts, SafeEnvelopeFixture fixture)
            throws Exception {
        assertThat(facts.path("safeAccount").path("last_event_seq").asLong()).isEqualTo(1L);
        assertThat(facts.path("safeAccount").path("version").asLong()).isEqualTo(1L);
        assertThat(facts.path("custody").path("last_custody_seq").asLong()).isEqualTo(2L);
        assertThat(facts.path("envelopeRaw"))
                .isEqualTo(objectMapper.readTree(fixture.envelopeJson()));
        assertThat(facts.path("envelopeProjection").path("current_state").asText())
                .isEqualTo("RELEASED");
        assertThat(facts.path("releaseActions")).hasSize(1);
        JsonNode action = facts.path("releaseActions").get(0);
        assertThat(action.path("envelope_id").asLong()).isEqualTo(fixture.envelopeId());
        assertThat(action.path("action_type").asText()).isEqualTo("RELEASED_TO_AVAILABLE");
        assertThat(action.path("amount").asLong()).isEqualTo(fixture.amount());
        assertThat(action.path("custody_seq").asLong()).isEqualTo(2L);
        assertThat(action.path("actor_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(action.path("approved_by_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(action.path("reason").asText()).isEqualTo("並行封印解除");

        assertThat(facts.path("releaseEvents")).hasSize(1);
        JsonNode event = facts.path("releaseEvents").get(0);
        assertThat(event.path("event_type").asText()).isEqualTo("SEALED_RELEASE_TO_SAFE_IN");
        assertThat(event.path("business_date").asText()).isEqualTo(MONTH_END.toString());
        assertThat(event.path("amount").asLong()).isEqualTo(fixture.amount());
        assertThat(event.path("source_type").asText()).isEqualTo("ENVELOPE");
        assertThat(event.path("source_id").asText()).isNotBlank();
        assertThat(event.path("envelope_id").asLong()).isEqualTo(fixture.envelopeId());
        assertThat(event.path("actor_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(event.path("reason").asText()).isEqualTo("並行封印解除");
        assertThat(action.path("event_id").asLong()).isEqualTo(event.path("id").asLong());
        assertThat(facts.path("envelopeProjection").path("effective_event_id").asLong())
                .isEqualTo(event.path("id").asLong());

        assertThat(facts.path("releasePostings")).hasSize(1);
        JsonNode posting = facts.path("releasePostings").get(0);
        assertThat(posting.path("event_id").asLong()).isEqualTo(event.path("id").asLong());
        assertThat(posting.path("account_code").asText()).isEqualTo("SAFE_RESERVE");
        assertThat(posting.path("account_seq").asLong()).isEqualTo(1L);
        assertThat(posting.path("signed_amount").asLong()).isEqualTo(fixture.amount());
        assertThat(posting.path("affects_operating_expected").asBoolean()).isTrue();
        assertThat(facts.path("releaseDenominations")).hasSize(1);
        assertThat(facts.path("releaseDenominations").get(0).path("denomination_value").asInt())
                .isEqualTo(100);
        assertThat(facts.path("releaseDenominations").get(0).path("quantity").asInt())
                .isEqualTo(1);
    }

    private void assertEligibleFrozenEnvelope(JsonNode facts, SafeEnvelopeFixture fixture) {
        assertThat(facts.path("eligibleAtFrozen")).hasSize(1);
        JsonNode eligible = facts.path("eligibleAtFrozen").get(0);
        assertThat(eligible.path("envelopeId").asLong()).isEqualTo(fixture.envelopeId());
        assertThat(eligible.path("sealNo").asText()).isEqualTo(fixture.sealNo());
        assertThat(eligible.path("amount").asLong()).isEqualTo(fixture.amount());
    }

    private void assertFinalizedSafeGraph(JsonNode facts, SafeFinalizeFixture fixture,
                                          long closeId) {
        assertThat(facts.path("safeCloses")).hasSize(1);
        JsonNode close = facts.path("safeCloses").get(0);
        assertThat(close.path("id").asLong()).isEqualTo(closeId);
        assertThat(close.path("count_session_id").asText())
                .isEqualTo(fixture.sessionId().toString());
        assertThat(close.path("state").asText()).isEqualTo("CLOSED_OK");
        assertThat(close.path("revision").asLong()).isEqualTo(1L);
        assertThat(close.path("frozen_event_seq").asLong()).isZero();
        assertThat(close.path("final_event_seq").asLong()).isZero();
        assertThat(close.path("frozen_custody_seq").asLong()).isEqualTo(1L);
        assertThat(close.path("frozen_expected_total").asLong()).isEqualTo(1000L);
        assertThat(close.path("initial_actual_total").asLong()).isEqualTo(1000L);
        assertThat(close.path("original_variance").asLong()).isZero();
        assertThat(close.path("final_actual_total").asLong()).isEqualTo(1000L);
        assertThat(close.path("final_difference").asLong()).isZero();
        assertThat(close.path("sealed_verified_total").asLong())
                .isEqualTo(fixture.envelope().amount());
        assertThat(close.path("closed_by_operator_id").asLong())
                .isEqualTo(fixture.envelope().adminId());
        assertThat(close.path("approved_by_operator_id").asLong())
                .isEqualTo(fixture.envelope().adminId());
        assertThat(facts.path("safeVarianceCases")).isEmpty();
        assertThat(facts.path("verifications")).hasSize(1);
        JsonNode verification = facts.path("verifications").get(0);
        assertThat(verification.path("close_version_id").asLong()).isEqualTo(closeId);
        assertThat(verification.path("envelope_id").asLong())
                .isEqualTo(fixture.envelope().envelopeId());
        assertThat(verification.path("verified_amount").asLong())
                .isEqualTo(fixture.envelope().amount());
        assertThat(verification.path("verified_by_operator_id").asLong())
                .isEqualTo(fixture.envelope().adminId());
    }

    private String commandKey(String namespace, String rawKey) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(rawKey.trim().getBytes(StandardCharsets.UTF_8));
            return namespace + ":" + java.util.HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private ReopenFixture settledShortageReopenFixture(String prefix) throws Exception {
        SettlementFixture settlementFixture = terminalPurchaseShortage(prefix + "-settled");
        CashClosingViews.VarianceSettlementResult settled = closingTransactions.settleVariance(
                settlementFixture.sessionId(), prefix + "-settlement", shortageSettlement(),
                request(settlementFixture.adminId(), "ADMIN"));
        long closeId = settled.closeVersionId();
        JsonNode period = objectMapper.readTree(jdbc.queryForObject("SELECT to_jsonb(p)::text "
                        + "FROM cash_control_periods p JOIN cash_close_versions c ON c.period_id=p.id "
                        + "WHERE c.id=?", String.class, closeId));
        assertThat(period.path("state").asText()).isEqualTo("CLOSED_VARIANCE_SETTLED");
        OldGraphSnapshot oldGraph = oldGraphSnapshot(jdbc, closeId);
        JsonNode oldGraphJson = objectMapper.readTree(oldGraph.json());
        assertThat(oldGraphJson.path("close").path("id").asLong()).isEqualTo(closeId);
        assertThat(oldGraphJson.path("session").isObject()).isTrue();
        assertThat(oldGraphJson.path("attempts")).hasSize(2);
        assertThat(oldGraphJson.path("lines")).hasSize(18);
        assertThat(oldGraphJson.path("terminal").path("action_type").asText())
                .isEqualTo("COMPLETED");
        assertThat(oldGraphJson.path("cases")).hasSize(1);
        assertThat(oldGraphJson.path("caseActions")).hasSize(1);
        assertThat(oldGraphJson.path("settlements")).hasSize(1);
        assertThat(oldGraphJson.path("events")).hasSize(1);
        assertThat(oldGraphJson.path("postings")).hasSize(1);
        assertThat(oldGraphJson.path("eventLines")).hasSize(1);
        assertThat(oldGraphJson.path("envelopes")).isEmpty();
        assertThat(oldGraphJson.path("verifications")).isEmpty();
        return new ReopenFixture(closeId, settlementFixture.adminId(),
                period.path("id").asLong(), period.path("version").asLong(), oldGraph);
    }

    private CashClosingRequests.Reopen reopenCommand() throws Exception {
        return objectMapper.readValue("""
                {"reason":"並行再開確認","pin":"1234"}
                """, CashClosingRequests.Reopen.class);
    }

    private FreshReopenFacts freshReopenFacts(ReopenFixture fixture) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            String json = fresh.queryForObject("""
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'period',(SELECT to_jsonb(p) FROM cash_control_periods p
                        WHERE p.id=?),
                      'account',(SELECT to_jsonb(a) FROM cash_account_states a
                        JOIN cash_control_periods p ON p.account_code=a.account_code
                        WHERE p.id=?),
                      'custody',(SELECT to_jsonb(c) FROM cash_restricted_custody_state c
                        WHERE c.singleton_id=TRUE),
                      'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                        ORDER BY a.id),'[]'::jsonb) FROM cash_action_approvals a
                        WHERE a.action_type='REOPEN'
                          AND a.aggregate_type='CASH_CLOSE_VERSION'
                          AND a.aggregate_id=?))::text
                    """, String.class, fixture.periodId(), fixture.periodId(),
                    Long.toString(fixture.closeId()));
            String oldGraphAfter = oldGraphJson(fresh, fixture.oldGraph().closeId(),
                    fixture.oldGraph().envelopeIds(), fixture.oldGraph().eventIds(),
                    fixture.oldGraph().approvalIds());
            return new FreshReopenFacts(objectMapper.readTree(json), oldGraphAfter);
        }
    }

    private void assertReopenResult(CashClosingViews.ReopenResult result,
                                    ReopenFixture fixture) {
        assertThat(result.closeVersionId()).isEqualTo(fixture.closeId());
        assertThat(result.accountCode()).isEqualTo("PURCHASE_DRAWER");
        assertThat(result.nextTask()).isEqualTo(CashClosingViews.NextTask.REOPENED);
        assertThat(result.allowedActions()).isEmpty();
    }

    private void assertCompleteReopenFacts(FreshReopenFacts fresh, ReopenFixture fixture,
                                           String winnerRawKey) throws Exception {
        JsonNode facts = fresh.facts();
        assertThat(facts.path("period").path("id").asLong()).isEqualTo(fixture.periodId());
        assertThat(facts.path("period").path("state").asText()).isEqualTo("REOPENED");
        assertThat(facts.path("period").path("version").asLong())
                .isEqualTo(fixture.periodVersionBefore() + 1);
        assertThat(facts.path("period").path("active_close_version_id").asLong())
                .isEqualTo(fixture.closeId());
        assertThat(facts.path("approvals")).hasSize(1);
        JsonNode approval = facts.path("approvals").get(0);
        assertThat(approval.path("action_type").asText()).isEqualTo("REOPEN");
        assertThat(approval.path("aggregate_type").asText()).isEqualTo("CASH_CLOSE_VERSION");
        assertThat(approval.path("aggregate_id").asText())
                .isEqualTo(Long.toString(fixture.closeId()));
        assertThat(approval.path("decision").asText()).isEqualTo("APPROVED");
        assertThat(approval.path("actor_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(approval.path("approver_operator_id").asLong()).isEqualTo(fixture.adminId());
        assertThat(approval.path("reason").asText()).isEqualTo("並行再開確認");
        assertThat(approval.path("idempotency_key").asText())
                .isEqualTo(commandKey("close-reopen", winnerRawKey));

        assertThat(fresh.oldGraphAfter()).isEqualTo(fixture.oldGraph().json());
        JsonNode oldGraph = objectMapper.readTree(fixture.oldGraph().json());
        assertThat(facts.path("account")).isEqualTo(oldGraph.path("accountState"));
        assertThat(facts.path("custody")).isEqualTo(oldGraph.path("restrictedCustody"));
        assertThat(oldGraph.path("close").path("id").asLong()).isEqualTo(fixture.closeId());
        assertThat(oldGraph.path("attempts")).hasSize(2);
        assertThat(oldGraph.path("lines")).hasSize(18);
        assertThat(oldGraph.path("cases")).hasSize(1);
        assertThat(oldGraph.path("settlements")).hasSize(1);
        assertThat(oldGraph.path("events")).hasSize(1);
        assertThat(oldGraph.path("postings")).hasSize(1);
        assertThat(oldGraph.path("envelopes")).isEmpty();
        assertThat(oldGraph.path("verifications")).isEmpty();
    }

    private OldGraphSnapshot oldGraphSnapshot(JdbcTemplate source, long closeId) {
        List<Long> envelopeIds = source.queryForList("""
                SELECT envelope_id FROM (
                  SELECT envelope.id AS envelope_id
                  FROM restricted_cash_envelopes envelope
                  JOIN cash_variance_cases variance_case
                    ON variance_case.id=envelope.variance_case_id
                  WHERE variance_case.close_version_id=?
                  UNION
                  SELECT verification.envelope_id
                  FROM cash_close_envelope_verifications verification
                  WHERE verification.close_version_id=?
                ) related ORDER BY envelope_id
                """, Long.class, closeId, closeId);
        List<Long> approvalIds = source.queryForList("""
                SELECT approval_id FROM (
                  SELECT terminal.approval_id
                  FROM cash_count_session_actions terminal
                  JOIN cash_close_versions close_version
                    ON close_version.count_session_id=terminal.session_id
                  WHERE close_version.id=? AND terminal.approval_id IS NOT NULL
                  UNION
                  SELECT action.approval_id
                  FROM cash_variance_case_actions action
                  JOIN cash_variance_cases variance_case
                    ON variance_case.id=action.variance_case_id
                  WHERE variance_case.close_version_id=? AND action.approval_id IS NOT NULL
                  UNION
                  SELECT approval.id
                  FROM cash_action_approvals approval
                  WHERE approval.aggregate_type='CASH_CLOSE_VERSION'
                    AND approval.aggregate_id=?
                ) related ORDER BY approval_id
                """, Long.class, closeId, closeId, Long.toString(closeId));
        String envelopeIdsSql = idList(envelopeIds);
        List<Long> eventIds = source.queryForList("""
                SELECT event_id FROM (
                  SELECT event.id AS event_id
                  FROM cash_events event
                  JOIN cash_variance_cases variance_case
                    ON variance_case.id=event.variance_case_id
                  WHERE variance_case.close_version_id=?
                  UNION
                  SELECT event.id FROM cash_events event
                  WHERE event.envelope_id IN (%s)
                  UNION
                  SELECT action.event_id FROM restricted_cash_envelope_actions action
                  WHERE action.envelope_id IN (%s) AND action.event_id IS NOT NULL
                ) related ORDER BY event_id
                """.formatted(envelopeIdsSql, envelopeIdsSql), Long.class, closeId);
        return new OldGraphSnapshot(closeId, envelopeIds, eventIds, approvalIds,
                oldGraphJson(source, closeId, envelopeIds, eventIds, approvalIds));
    }

    private String oldGraphJson(JdbcTemplate source, long closeId, List<Long> envelopeIds,
                                List<Long> eventIds, List<Long> approvalIds) {
        String envelopeIdsSql = idList(envelopeIds);
        String eventIdsSql = idList(eventIds);
        String approvalIdsSql = idList(approvalIds);
        String sql = """
                SELECT jsonb_build_object(
                  'close',(SELECT to_jsonb(c) FROM cash_close_versions c WHERE c.id=?),
                  'session',(SELECT to_jsonb(s) FROM cash_count_sessions s
                    JOIN cash_close_versions c ON c.count_session_id=s.id WHERE c.id=?),
                  'attempts',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                    FROM cash_count_attempts a JOIN cash_close_versions c
                      ON c.count_session_id=a.session_id WHERE c.id=?),
                  'lines',(SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id),'[]'::jsonb)
                    FROM cash_count_denomination_lines l JOIN cash_count_attempts a
                      ON a.id=l.attempt_id JOIN cash_close_versions c
                      ON c.count_session_id=a.session_id WHERE c.id=?),
                  'terminal',(SELECT to_jsonb(t) FROM cash_count_session_actions t
                    JOIN cash_close_versions c ON c.count_session_id=t.session_id WHERE c.id=?),
                  'cases',(SELECT COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]'::jsonb)
                    FROM cash_variance_cases v WHERE v.close_version_id=?),
                  'caseActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                    FROM cash_variance_case_actions a JOIN cash_variance_cases v
                      ON v.id=a.variance_case_id WHERE v.close_version_id=?),
                  'settlements',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]'::jsonb)
                    FROM cash_variance_settlements s JOIN cash_variance_cases v
                      ON v.id=s.variance_case_id WHERE v.close_version_id=?),
                  'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb)
                    FROM cash_events e WHERE e.id IN (%s)),
                  'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb)
                    FROM cash_postings p WHERE p.event_id IN (%s)),
                  'eventLines',(SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id),'[]'::jsonb)
                    FROM cash_event_denomination_lines l WHERE l.event_id IN (%s)),
                  'envelopes',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb)
                    FROM restricted_cash_envelopes e WHERE e.id IN (%s)),
                  'envelopeActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                    FROM restricted_cash_envelope_actions a
                    JOIN restricted_cash_envelopes e ON e.id=a.envelope_id
                    WHERE e.id IN (%s)),
                  'verifications',(SELECT COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]'::jsonb)
                    FROM cash_close_envelope_verifications v WHERE v.close_version_id=?),
                  'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                    FROM cash_action_approvals a WHERE a.id IN (%s)),
                  'accountState',(SELECT to_jsonb(s) FROM cash_account_states s
                    JOIN cash_control_periods p ON p.account_code=s.account_code
                    JOIN cash_close_versions c ON c.period_id=p.id WHERE c.id=?),
                  'restrictedCustody',(SELECT to_jsonb(s) FROM cash_restricted_custody_state s
                    WHERE singleton_id=TRUE))::text
                """.formatted(eventIdsSql, eventIdsSql, eventIdsSql,
                envelopeIdsSql, envelopeIdsSql, approvalIdsSql);
        return source.queryForObject(sql, String.class, closeId, closeId, closeId, closeId,
                closeId, closeId, closeId, closeId, closeId, closeId);
    }

    private String idList(List<Long> ids) {
        return ids.isEmpty() ? "NULL"
                : ids.stream().map(String::valueOf)
                .collect(java.util.stream.Collectors.joining(","));
    }

    private JsonNode freshSlipGraph(long slipId, long customerId) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            return slipGraph(fresh, slipId, customerId);
        }
    }

    private JsonNode freshFactsForK(long slipId, long customerId) throws Exception {
        try (Connection freshConnection = newPhysicalConnection()) {
            freshConnection.setAutoCommit(true);
            JdbcTemplate fresh = new JdbcTemplate(
                    new SingleConnectionDataSource(freshConnection, true));
            JsonNode slipGraph = slipGraph(fresh, slipId, customerId);
            String json = fresh.queryForObject("""
                    WITH baseline AS (
                      SELECT p.account_code,min(p.period_end) AS period_end
                      FROM cash_control_periods p
                      JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
                      WHERE cv.state='BASELINE_CLOSED'
                      GROUP BY p.account_code
                    ), horizon AS (
                      SELECT CASE WHEN count(*)=3 AND min(period_end)=max(period_end)
                                  THEN min(period_end)+1 ELSE NULL END AS first_day
                      FROM baseline
                    ), outstanding AS (
                      SELECT s.id FROM slips s CROSS JOIN horizon
                      WHERE s.transaction_date::date=?
                        AND horizon.first_day IS NOT NULL
                        AND s.transaction_date::date>=horizon.first_day
                        AND s.slip_type='PURCHASE'
                        AND s.payment_method='CASH'
                        AND s.status<>'VOID'
                        AND s.total_amount>0
                        AND NOT EXISTS (
                          SELECT 1 FROM cash_events e
                          WHERE e.event_type='CASH_ORDER_PAID_OUT'
                            AND e.source_type='CASH_ORDER'
                            AND e.source_id=s.id::text
                            AND e.source_version=1)
                    )
                    SELECT jsonb_build_object(
                      'observerPid',pg_backend_pid(),
                      'accountStates',(SELECT COALESCE(jsonb_agg(to_jsonb(a)
                          ORDER BY a.account_code),'[]'::jsonb) FROM cash_account_states a),
                      'safePeriod',(SELECT to_jsonb(p) FROM cash_control_periods p
                          WHERE p.account_code='SAFE_RESERVE'
                            AND p.period_start=?::date AND p.period_end=?::date),
                      'safeSessions',(SELECT COALESCE(jsonb_agg(to_jsonb(s)
                          ORDER BY s.id),'[]'::jsonb)
                          FROM cash_count_sessions s
                          JOIN cash_control_periods p ON p.id=s.period_id
                          WHERE p.account_code='SAFE_RESERVE'
                            AND p.period_start=?::date AND p.period_end=?::date),
                      'drawerPeriods',(SELECT COALESCE(jsonb_agg(to_jsonb(p)
                          ORDER BY p.account_code,p.id),'[]'::jsonb)
                          FROM cash_control_periods p
                          WHERE p.account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                            AND p.period_start=?::date AND p.period_end=?::date),
                      'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb)
                          FROM cash_events e WHERE e.business_date=?),
                      'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb)
                          FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                          WHERE e.business_date=?),
                      'outstandingCount',(SELECT count(*) FROM outstanding),
                      'outstandingIds',(SELECT COALESCE(jsonb_agg(id ORDER BY id),'[]'::jsonb)
                          FROM outstanding))::text
                    """, String.class, MONTH_END,
                    MONTH_END.withDayOfMonth(1), MONTH_END,
                    MONTH_END.withDayOfMonth(1), MONTH_END,
                    MONTH_END, MONTH_END, MONTH_END, MONTH_END);
            com.fasterxml.jackson.databind.node.ObjectNode result =
                    (com.fasterxml.jackson.databind.node.ObjectNode) objectMapper.readTree(json);
            result.set("slipGraph", slipGraph);
            return result;
        }
    }

    private JsonNode slipGraph(JdbcTemplate source, long slipId, long customerId)
            throws Exception {
        String json = source.queryForObject("""
                SELECT jsonb_build_object(
                  'slip',(SELECT to_jsonb(s) FROM slips s WHERE s.id=?),
                  'items',(SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]'::jsonb)
                           FROM slip_items i WHERE i.slip_id=?),
                  'audit',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                           FROM slip_audit_log a WHERE a.slip_id=?),
                  'customer',(SELECT to_jsonb(c) FROM customers c WHERE c.id=?),
                  'outboundShipments',(SELECT COALESCE(jsonb_agg(to_jsonb(o)
                           ORDER BY o.id),'[]'::jsonb) FROM outbound_shipments o WHERE o.slip_id=?),
                  'shipments',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]'::jsonb)
                           FROM shipments s WHERE s.slip_id=?),
                  'payables',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb)
                           FROM purchase_payables p WHERE p.slip_id=?),
                  'ledger',(SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id),'[]'::jsonb)
                           FROM cash_ledger_entries l WHERE l.slip_id=?),
                  'inventory',(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb)
                           FROM inventory_transactions t WHERE t.slip_id=?))::text
                """, String.class, slipId, slipId, slipId, customerId, slipId, slipId,
                slipId, slipId, slipId);
        return objectMapper.readTree(json);
    }

    private void assertObservedBlocker(RaceResult<?> race) {
        assertThat(race.observation()).isPresent();
        assertThat(race.observation().orElseThrow().waitEventType()).isEqualTo("Lock");
        assertThat(race.observation().orElseThrow().blockingPids()).contains(race.winnerPid());
    }

    private void assertNoRawSqlFailure(WorkerOutcome<?> outcome) {
        if (outcome.failure() != null && outcome.businessCode() == null) {
            throw new AssertionError("Unexpected worker failure for PID " + outcome.pid(),
                    outcome.failure());
        }
    }

    private void awaitSuccessfulFirst(CountDownLatch returned, Future<WorkerOutcome<?>> future)
            throws Exception {
        if (!returned.await(10, TimeUnit.SECONDS)) {
            if (future.isDone()) {
                WorkerOutcome<?> outcome = future.get(1, TimeUnit.SECONDS);
                throw new AssertionError("Designated first command was not a legal winner: " + outcome,
                        outcome.failure());
            }
            throw new AssertionError("Designated first command did not return within 10 seconds");
        }
    }

    private void awaitPublishedPid(AtomicInteger pid) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (pid.get() == 0 && System.nanoTime() < deadline) {
            LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(5));
        }
        assertThat(pid.get()).as("worker backend PID").isPositive();
    }

    private int backendPid(Connection connection) throws Exception {
        try (PreparedStatement statement = connection.prepareStatement("SELECT pg_backend_pid()");
             ResultSet row = statement.executeQuery()) {
            assertThat(row.next()).isTrue();
            return row.getInt(1);
        }
    }

    private Connection newPhysicalConnection() throws Exception {
        return DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private List<Integer> sqlIntegerArray(Array array) throws Exception {
        if (array == null) return List.of();
        try {
            Object raw = array.getArray();
            List<Integer> result = new ArrayList<>();
            if (raw instanceof Integer[] integers) {
                result.addAll(List.of(integers));
            } else if (raw instanceof Object[] values) {
                for (Object value : values) result.add(((Number) value).intValue());
            }
            return List.copyOf(result);
        } finally {
            array.free();
        }
    }

    private Throwable unwrap(Throwable failure) {
        Throwable current = failure;
        while ((current instanceof WorkerCommandException
                || current instanceof java.util.concurrent.ExecutionException)
                && current.getCause() != null) {
            current = current.getCause();
        }
        return current;
    }

    private MockHttpServletRequest request(long operatorId) {
        return request(operatorId, "OPERATOR");
    }

    private MockHttpServletRequest request(long operatorId, String role) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setAttribute("operatorId", operatorId);
        request.setAttribute("role", role);
        request.setAttribute("operatorName", "stale-token-name");
        return request;
    }

    private long insertOperator(String suffix, String role, String pin) {
        return insertOperator(suffix, role, pin, false);
    }

    private long insertOperator(String suffix, String role, String pin,
                                boolean fundManagementCapability) {
        String loginCode = "cc-" + SEQUENCE.incrementAndGet() + "-"
                + UUID.randomUUID().toString().substring(0, 8);
        long operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('並行テスト担当',?,?,TRUE,?) RETURNING id",
                Long.class, loginCode, role, new BCryptPasswordEncoder().encode(pin));
        if (fundManagementCapability) {
            jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) "
                            + "VALUES (?,'CASH_FUND_MANAGE','B8 transfer concurrency')",
                    loginCode);
        }
        return operatorId;
    }

    private void insertOpenPeriod(String accountCode, LocalDate start, LocalDate end,
                                  String cadence) {
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,"
                        + "cadence,state,opened_from_close_version_id) "
                        + "VALUES (?,?,?,?,'OPEN',?)",
                accountCode, start, end, cadence, latestClose(accountCode));
    }

    private CashControlRequests.Transfer operationalTransfer(String reason, int yen100Quantity) {
        CashControlRequests.Transfer transfer = new CashControlRequests.Transfer();
        transfer.setToAccount("PETTY_CASH");
        transfer.setDenominations(new CashDenominationQuantities(
                0, 0, 0, 0, yen100Quantity, 0, 0, 0, 0));
        transfer.setPin("1234");
        transfer.setReason(reason);
        return transfer;
    }

    private UUID startPettyCountingSession(String prefix, long operatorId) throws Exception {
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                PRIOR_MONTH_END, prefix + "-baseline");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", operatorId);
        insertOpenPeriod("PETTY_CASH", MONTH_END, MONTH_END, "DAILY");
        CashClosingRequests.StartCount start = objectMapper.readValue(
                "{\"countState\":\"COUNT_STARTED\"}", CashClosingRequests.StartCount.class);
        closingTransactions.startCount("PETTY_CASH", prefix + "-start", start,
                request(operatorId));
        return jdbc.queryForObject("SELECT s.id FROM cash_count_sessions s "
                        + "JOIN cash_control_periods p ON p.id=s.period_id "
                        + "WHERE p.account_code='PETTY_CASH' AND p.period_start=?",
                UUID.class, MONTH_END);
    }

    private CashClosingRequests.CountAttempt countAttempt(
            int yen10000, int yen5000, int yen1000, int yen500, int yen100,
            int yen50, int yen10, int yen5, int yen1) throws Exception {
        return objectMapper.readValue("""
                {"countState":"COUNT_CONFIRMED","denominations":{
                  "yen10000":%d,"yen5000":%d,"yen1000":%d,"yen500":%d,
                  "yen100":%d,"yen50":%d,"yen10":%d,"yen5":%d,"yen1":%d}}
                """.formatted(yen10000, yen5000, yen1000, yen500, yen100,
                yen50, yen10, yen5, yen1), CashClosingRequests.CountAttempt.class);
    }

    private long latestClose(String accountCode) {
        return jdbc.queryForObject("SELECT active_close_version_id FROM cash_control_periods "
                        + "WHERE account_code=? AND active_close_version_id IS NOT NULL "
                        + "ORDER BY period_end DESC LIMIT 1",
                Long.class, accountCode);
    }

    private String unique(String prefix) {
        return prefix + "-" + SEQUENCE.incrementAndGet() + "-" + UUID.randomUUID();
    }

    private enum StartOrder { LEFT_FIRST, RIGHT_FIRST }

    @FunctionalInterface
    private interface WorkerCommand<T> {
        T run() throws Exception;
    }

    private record WorkerOutcome<T>(int pid, T value, String businessCode, Throwable failure) {
        boolean succeeded() { return failure == null; }
    }

    private record BlockObservation(String waitEventType, List<Integer> blockingPids) { }

    private record RaceResult<T>(WorkerOutcome<?> left, WorkerOutcome<?> right,
                                 int observerPid, int winnerPid, int waiterPid,
                                 Optional<BlockObservation> observation) { }

    private record SettlementFixture(UUID sessionId, long adminId, long handlerId) { }

    private record OldGraphSnapshot(long closeId, List<Long> envelopeIds, List<Long> eventIds,
                                    List<Long> approvalIds, String json) { }

    private record ReopenFixture(long closeId, long adminId, long periodId,
                                 long periodVersionBefore, OldGraphSnapshot oldGraph) { }

    private record FreshReopenFacts(JsonNode facts, String oldGraphAfter) { }

    private record SafeEnvelopeFixture(long envelopeId, String sealNo, long amount,
                                       long adminId, long counterId, String envelopeJson) { }

    private record SafeFinalizeFixture(SafeEnvelopeFixture envelope, UUID sessionId,
                                       String sessionJson,
                                       CashClosingRequests.SafeFinalize command) { }

    private record EnvelopeReleaseResult(long eventId, long accountSeq, long custodySeq) { }

    private static final class WorkerCommandException extends RuntimeException {
        WorkerCommandException(Throwable cause) { super(cause); }
    }

    @TestConfiguration
    static class FixedClockConfiguration {
        @Bean
        @Primary
        MutableClock cashCloseConcurrencyClock() {
            return new MutableClock(MONTH_END.atStartOfDay(ZoneOffset.UTC).toInstant());
        }
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> instant;
        MutableClock(Instant initial) { this.instant = new AtomicReference<>(initial); }
        void set(Instant next) { instant.set(next); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return instant.get(); }
    }
}
