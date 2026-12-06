package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CashClosingRequests;
import com.scrapmetalrecycling.service.CashClosingTransactionService;
import com.scrapmetalrecycling.service.CashControlException;
import com.scrapmetalrecycling.service.CashManagementService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.TemporalAdjusters;
import java.math.BigDecimal;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-cutover-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(CashCutoverBaselinePostgresIntegrationTest.FixedClockConfiguration.class)
class CashCutoverBaselinePostgresIntegrationTest {

    private static final AtomicInteger SEQUENCE = new AtomicInteger();
    private static final AtomicBoolean VBA_ENABLED = new AtomicBoolean(false);
    private static final LocalDate MONTH_END = LocalDate.of(2026, 8, 31);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_cutover")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
        registry.add("app.sync-health.vba-enabled", VBA_ENABLED::get);
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    ObjectMapper objectMapper;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Autowired
    CashManagementService cashManagement;

    @Autowired
    CashClosingTransactionService closingTransactions;

    @Autowired
    MutableClock clock;

    @BeforeEach
    void resetCashFacts() {
        VBA_ENABLED.set(false);
        clock.set(MONTH_END.atTime(12, 0).atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL");
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,"
                + "cash_action_approvals,slips,daily_cash_counts,cash_deposits,cash_audit_log "
                + "RESTART IDENTITY CASCADE");
        jdbc.update("UPDATE cash_account_states SET last_event_seq=0,version=0,"
                + "current_custodian_operator_id=NULL,pending_custody_handover_id=NULL");
    }

    /**
     * Break caught: once the three-account baseline exists, any legacy mutation would create a
     * second mutable cash truth.  Historical reads must remain available for reconciliation.
     */
    @Test
    void legacyDepositAndCountWritesReturnStableGoneAfterBaselineWhileReadsRemainAvailable()
            throws Exception {
        long admin = insertPinOperator("legacy-retired-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("legacy-retired-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("legacy-retired-petty", "OPERATOR", false, "1234");

        mvc.perform(post("/cash/deposits")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"date":"2026-08-31","amount":10000,
                                 "depositType":"ADDITIONAL","operatorName":"旧担当"}
                                """))
                .andExpect(status().isCreated());
        long depositId = jdbc.queryForObject("SELECT id FROM cash_deposits", Long.class);
        mvc.perform(post("/cash/count")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"countDate":"2026-08-31","yen10000":1,"closedBy":"旧担当"}
                                """))
                .andExpect(status().isOk());

        performBaseline("legacy-retirement", admin, purchase, petty,
                "三口座へ切替", "1234").andExpect(status().isOk());
        int depositsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_deposits", Integer.class);
        int countsBefore = jdbc.queryForObject("SELECT count(*) FROM daily_cash_counts", Integer.class);
        int auditsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_audit_log", Integer.class);

        expectLegacyWriteGone(mvc.perform(post("/cash/deposits")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"date":"2026-08-31","amount":5000,
                         "depositType":"ADDITIONAL","operatorName":"旧担当"}
                        """)));
        expectLegacyWriteGone(mvc.perform(put("/cash/deposits/{id}", depositId)
                .requestAttr("operatorId", admin)
                .requestAttr("operatorName", "基準担当")
                .requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"date":"2026-08-31","amount":20000,"notes":"二重帳簿になる訂正"}
                        """)));
        expectLegacyWriteGone(mvc.perform(delete("/cash/deposits/{id}", depositId)
                .requestAttr("operatorId", admin)
                .requestAttr("operatorName", "基準担当")
                .requestAttr("role", "ADMIN")));
        expectLegacyWriteGone(mvc.perform(post("/cash/count")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"countDate":"2026-08-31","yen10000":2,"closedBy":"旧担当"}
                        """)));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_deposits", Integer.class))
                .isEqualTo(depositsBefore);
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_deposits WHERE id=?",
                Long.class, depositId)).isEqualTo(10_000L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM daily_cash_counts", Integer.class))
                .isEqualTo(countsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log", Integer.class))
                .isEqualTo(auditsBefore);

        mvc.perform(get("/cash/deposits").param("date", "2026-08-31"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].amount").value(10000));
        mvc.perform(get("/cash/count").param("date", "2026-08-31"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.countedTotal").value(10000));
    }

    /**
     * Break caught: a baseline transaction must not overtake a legacy write after its cutover
     * guard but before that legacy row commits, otherwise the baseline can miss committed cash.
     */
    @Test
    void legacyWriteHoldsTheSameThreeAccountMutexUntilCommitSoBaselineCannotOvertakeIt()
            throws Exception {
        long admin = insertPinOperator("legacy-race-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("legacy-race-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("legacy-race-petty", "OPERATOR", false, "1234");
        CountDownLatch legacyInserted = new CountDownLatch(1);
        CountDownLatch releaseLegacyCommit = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> legacy = pool.submit(() -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> {
                        cashManagement.addDeposit(MONTH_END, BigDecimal.valueOf(10_000),
                                "ADDITIONAL", "旧担当", "切替直前");
                        legacyInserted.countDown();
                        await(releaseLegacyCommit, "legacy commit release");
                    }));
            assertThat(legacyInserted.await(10, TimeUnit.SECONDS)).isTrue();

            CashClosingRequests.BaselineStart command = baselineCommand(
                    purchase, petty, "並行切替", "1234");
            Future<?> baseline = pool.submit(() -> closingTransactions.startBaseline(
                    "legacy-baseline-race", command, actorRequest(admin, "ADMIN")));

            assertThatThrownBy(() -> baseline.get(750, TimeUnit.MILLISECONDS))
                    .isInstanceOf(TimeoutException.class);
            releaseLegacyCommit.countDown();
            legacy.get(10, TimeUnit.SECONDS);
            baseline.get(10, TimeUnit.SECONDS);
        } finally {
            releaseLegacyCommit.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_deposits", Integer.class)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                .isEqualTo(3);
    }

    /**
     * Break caught: legacy count and theory endpoints can reveal the amount being blindly counted.
     * Dates outside the active COUNTING period remain valid historical reads.
     */
    @Test
    void legacyCountAndSummaryFailClosedOnlyForDatesCoveredByV60Counting() throws Exception {
        LocalDate historicalDate = MONTH_END.minusDays(1);
        long operatorId = insertOperator("legacy-blind-drift");
        seedLegacyClose(historicalDate, 111_111);
        seedLegacyClose(MONTH_END, 987_654);
        long periodId = jdbc.queryForObject(
                "INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PURCHASE_DRAWER',?,?,'DAILY','COUNTING') RETURNING id",
                Long.class, MONTH_END, MONTH_END);

        expectBlindReadBlocked(mvc.perform(get("/cash/count").param("date", MONTH_END.toString())));
        expectBlindReadBlocked(mvc.perform(get("/cash/summary").param("date", MONTH_END.toString())));
        expectBlindReadBlocked(mvc.perform(get("/cash/summary")
                .param("date", historicalDate.toString()).param("dateTo", MONTH_END.toString())));

        mvc.perform(get("/cash/count").param("date", historicalDate.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.countedTotal").value(111111));
        mvc.perform(get("/cash/summary").param("date", historicalDate.toString()))
                .andExpect(status().isOk());

        jdbc.update("UPDATE cash_control_periods SET state='OPEN' WHERE id=?", periodId);
        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                        + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                        + "idempotency_key) VALUES (?::uuid,?,0,987654,0,?,?)",
                UUID.randomUUID().toString(), periodId, operatorId,
                "legacy-blind-drift-" + SEQUENCE.incrementAndGet());
        expectBlindReadBlocked(mvc.perform(get("/cash/count").param("date", MONTH_END.toString())));
        expectBlindReadBlocked(mvc.perform(get("/cash/summary").param("date", MONTH_END.toString())));
    }

    /**
     * Break caught by independent audit: the petty monthly book returned opening, closing and
     * running balances during blind count.  It must remain closed even after midnight and even
     * if the period state drifts back to OPEN while the count session is still unterminated.
     */
    @Test
    void pettyMonthlyLedgerFailsClosedForBlindCountAndStateDriftAcrossMidnight() throws Exception {
        long operatorId = insertOperator("petty-ledger-blind");
        long periodId = jdbc.queryForObject(
                "INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PETTY_CASH',?,?,'DAILY','COUNTING') RETURNING id",
                Long.class, MONTH_END, MONTH_END);

        expectBlindReadBlocked(mvc.perform(get("/cash/petty-cash")
                .param("year", "2026").param("month", "8")));
        mvc.perform(get("/cash/petty-cash").param("year", "2026").param("month", "7"))
                .andExpect(status().isOk());

        jdbc.update("UPDATE cash_control_periods SET state='OPEN' WHERE id=?", periodId);
        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                        + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                        + "idempotency_key) VALUES (?::uuid,?,0,654321,0,?,?)",
                UUID.randomUUID().toString(), periodId, operatorId,
                "petty-ledger-blind-" + SEQUENCE.incrementAndGet());
        clock.set(MONTH_END.plusDays(1).atTime(1, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());

        String body = mvc.perform(get("/cash/petty-cash")
                        .param("year", "2026").param("month", "9"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_BLIND_COUNT_IN_PROGRESS"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("654321");
    }

    /**
     * Break caught: once start-count owns the account mutex, a concurrent legacy summary must wait
     * for the COUNTING fact and then fail closed; it must never return the stale theory amount.
     */
    @Test
    void concurrentLegacySummaryCannotLeakAfterStartCountBegins() throws Exception {
        long operatorId = insertOperator("blind-read-race");
        establishCompletedBaseline(MONTH_END, operatorId);
        long priorClose = jdbc.queryForObject("SELECT active_close_version_id "
                        + "FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                        + "AND state='BASELINE_CLOSED'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?)",
                MONTH_END, MONTH_END, priorClose);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", operatorId);
        seedLegacyClose(MONTH_END, 876_543);
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,amount,"
                            + "source_type,source_id,idempotency_key,actor_operator_id,reason) VALUES "
                            + "('CASH_ORDER_PAID_OUT',?,1000,'CASH_ORDER','blind-read-race',"
                            + "'blind-read-race-event',?,'点検対象の現金移動') RETURNING id",
                    Long.class, MONTH_END, operatorId);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                            + "affects_operating_expected) VALUES "
                            + "(?,'PURCHASE_DRAWER',-1000,TRUE)", eventId);
        });

        CashClosingRequests.StartCount start = objectMapper.readValue(
                "{\"countState\":\"COUNT_STARTED\"}", CashClosingRequests.StartCount.class);
        CountDownLatch countingStarted = new CountDownLatch(1);
        CountDownLatch releaseCountingCommit = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> startFuture = pool.submit(() -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> {
                        closingTransactions.startCount("PURCHASE_DRAWER", "blind-read-start",
                                start, actorRequest(operatorId, "OPERATOR"));
                        countingStarted.countDown();
                        await(releaseCountingCommit, "counting commit release");
                    }));
            assertThat(countingStarted.await(10, TimeUnit.SECONDS)).isTrue();
            Future<Object> legacyRead = pool.submit(() -> cashManagement.getDailySummary(MONTH_END));

            assertThatThrownBy(() -> legacyRead.get(750, TimeUnit.MILLISECONDS))
                    .isInstanceOf(TimeoutException.class);
            releaseCountingCommit.countDown();
            startFuture.get(10, TimeUnit.SECONDS);
            assertFutureCashError(legacyRead, "CASH_BLIND_COUNT_IN_PROGRESS");
        } finally {
            releaseCountingCommit.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }
    }

    private void expectLegacyWriteGone(org.springframework.test.web.servlet.ResultActions action)
            throws Exception {
        action.andExpect(status().isGone())
                .andExpect(jsonPath("$.status").value(410))
                .andExpect(jsonPath("$.code").value("CASH_LEGACY_WRITE_RETIRED"))
                .andExpect(jsonPath("$.message").value(
                        "三口座現金管理の開始後は旧現金画面から更新できません。"
                                + "現金管理ワークスペースを使用してください。"));
    }

    private void expectBlindReadBlocked(org.springframework.test.web.servlet.ResultActions action)
            throws Exception {
        String body = action.andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.code").value("CASH_BLIND_COUNT_IN_PROGRESS"))
                .andExpect(jsonPath("$.message").value(
                        "盲点検中のため、旧現金画面では金額を表示できません。"
                                + "点検完了後にもう一度開いてください。"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("987654").doesNotContain("876543");
    }

    private CashClosingRequests.BaselineStart baselineCommand(
            long purchase, long petty, String reason, String pin) throws Exception {
        return objectMapper.readValue(baselineBody(purchase, petty, reason, pin),
                CashClosingRequests.BaselineStart.class);
    }

    private MockHttpServletRequest actorRequest(long operatorId, String role) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setAttribute("operatorId", operatorId);
        request.setAttribute("role", role);
        request.setAttribute("operatorName", "基準担当");
        return request;
    }

    private void seedLegacyClose(LocalDate date, long countedTotal) {
        jdbc.update("INSERT INTO daily_cash_counts(count_date,yen_10000,yen_5000,yen_1000,"
                        + "yen_500,yen_100,yen_50,yen_10,yen_5,yen_1,counted_total,opening_balance,"
                        + "expected_total,difference,closed_by) VALUES "
                        + "(?,0,0,0,0,0,0,0,0,0,?,123456,654321,333333,'旧担当')",
                date, countedTotal);
    }

    private void await(CountDownLatch latch, String label) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new AssertionError(label + " timed out");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(label + " interrupted", interrupted);
        }
    }

    private void assertFutureCashError(Future<?> future, String code) throws Exception {
        try {
            future.get(10, TimeUnit.SECONDS);
            throw new AssertionError("CashControlException was expected");
        } catch (ExecutionException wrapped) {
            assertThat(wrapped.getCause()).isInstanceOfSatisfying(CashControlException.class,
                    error -> assertThat(error.code()).isEqualTo(code));
        }
    }

    /**
     * 期初基準は「前月末までを封じる」形（2026-09-01 大王の裁定で月末条件を撤去）。
     *
     * <p>3 口座の period_end が前月末で揃うので horizon = 当月 1 日 = <b>実行した当月から使える</b>。
     * 旧実装は「当月1日〜当日」を SAFE に入れており、月末に実行しても horizon が翌月 1 日になる
     * ——月末まで待った上にさらに 1 か月使えないという二重の待ちだった。</p>
     */
    @Test
    void baselineAtomicallyCreatesThreePeriodsOneApprovalAndNoCashFact() throws Exception {
        long admin = insertPinOperator("baseline-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("baseline-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("baseline-petty", "OPERATOR", false, "1234");

        mvc.perform(post("/cash-control/cutover/baseline-start")
                        .header("Idempotency-Key", "baseline-legal")
                        .requestAttr("operatorId", admin)
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(baselineBody(purchase, petty, "月末現金管理開始", "1234")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.operationalHorizon").doesNotExist())
                .andExpect(jsonPath("$.nextTask").value("BASELINE_COUNT_REQUIRED"))
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT"));

        // 前月末で封じる: SAFE は前月の完全な自然月（DB の CHECK が要求）、
        // 現物箱は前月末日ちょうど。3 口座の period_end が揃うことが horizon の前提
        LocalDate priorMonthEnd = MONTH_END.withDayOfMonth(1).minusDays(1);
        assertThat(jdbc.queryForList("SELECT account_code,period_start,period_end,cadence,state "
                        + "FROM cash_control_periods ORDER BY account_code"))
                .containsExactly(
                        period("PETTY_CASH", priorMonthEnd, priorMonthEnd, "DAILY"),
                        period("PURCHASE_DRAWER", priorMonthEnd, priorMonthEnd, "DAILY"),
                        period("SAFE_RESERVE", priorMonthEnd.withDayOfMonth(1), priorMonthEnd, "MONTHLY"));
        assertThat(jdbc.queryForMap("SELECT action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason FROM cash_action_approvals"))
                .containsEntry("action_type", "FUND_MANAGEMENT")
                .containsEntry("aggregate_type", "CASH_CUTOVER_BASELINE")
                .containsEntry("aggregate_id", "v1|date=2026-08-31|purchase=" + purchase
                        + "|petty=" + petty)
                .containsEntry("decision", "APPROVED")
                .containsEntry("actor_operator_id", admin)
                .containsEntry("approver_operator_id", admin)
                .containsEntry("reason", "月末現金管理開始");
        assertThat(jdbc.queryForMap("SELECT "
                        + "max(current_custodian_operator_id) FILTER (WHERE account_code='PURCHASE_DRAWER') purchase,"
                        + "max(current_custodian_operator_id) FILTER (WHERE account_code='PETTY_CASH') petty,"
                        + "max(current_custodian_operator_id) FILTER (WHERE account_code='SAFE_RESERVE') safe "
                        + "FROM cash_account_states"))
                .containsEntry("purchase", purchase)
                .containsEntry("petty", petty)
                .containsEntry("safe", null);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines", Integer.class)).isZero();
    }

    @Test
    void preservedLegacyCloseSnapshotDoesNotBlockBaselineOrChangeHistoricalFields() throws Exception {
        long legacyId = jdbc.queryForObject("INSERT INTO daily_cash_counts(count_date,yen_10000,"
                        + "yen_1000,counted_total,opening_balance,expected_total,difference,closed_by,notes) "
                        + "VALUES (DATE '2025-12-31',1,2,12000,9000,11000,1000,'旧担当','VBA歴史') "
                        + "RETURNING id", Long.class);
        jdbc.update("INSERT INTO cash_legacy_close_snapshots(legacy_daily_cash_count_id,count_date,"
                        + "counted_total,opening_balance,expected_total,difference) "
                        + "VALUES (?,DATE '2025-12-31',12000,9000,11000,1000)", legacyId);
        var legacyBefore = jdbc.queryForMap("SELECT * FROM cash_legacy_close_snapshots "
                + "WHERE legacy_daily_cash_count_id=?", legacyId);
        var liveBefore = jdbc.queryForMap("SELECT * FROM daily_cash_counts WHERE id=?", legacyId);
        long admin = insertPinOperator("legacy-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("legacy-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("legacy-petty", "OPERATOR", false, "1234");

        performBaseline("legacy-preserved", admin, purchase, petty, "歴史保持", "1234")
                .andExpect(status().isOk());

        assertThat(jdbc.queryForMap("SELECT * FROM cash_legacy_close_snapshots "
                + "WHERE legacy_daily_cash_count_id=?", legacyId)).isEqualTo(legacyBefore);
        assertThat(jdbc.queryForMap("SELECT * FROM daily_cash_counts WHERE id=?", legacyId))
                .isEqualTo(liveBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                .isEqualTo(3);
    }

    @Test
    void sameKeyReplayUsesPersistedCanonicalAfterDateAndCustodianChangesButConflictsOnPayload() throws Exception {
        long admin = insertPinOperator("replay-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("replay-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("replay-petty", "OPERATOR", false, "1234");
        long later = insertPinOperator("replay-later", "OPERATOR", false, "1234");
        long otherAdmin = insertPinOperator("replay-other-admin", "ADMIN", true, "1234");

        performBaseline("baseline-replay", admin, purchase, petty, "最初の理由", "1234")
                .andExpect(status().isOk());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", later);
        clock.set(MONTH_END.plusDays(1).atStartOfDay(ZoneId.of("Asia/Tokyo")).toInstant());
        FactCounts before = counts();

        performBaseline("baseline-replay", admin, purchase, petty, "最初の理由", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.operationalHorizon").doesNotExist())
                .andExpect(jsonPath("$.nextTask").value("BASELINE_COUNT_REQUIRED"));
        assertThat(counts()).isEqualTo(before);

        performBaseline("baseline-replay", admin, later, petty, "最初の理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performBaseline("baseline-replay", admin, purchase, petty, "別の理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performBaseline("baseline-replay", otherAdmin, purchase, petty, "最初の理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(counts()).isEqualTo(before);
    }

    @Test
    void baselineReadinessGuardsLeaveAllCashFactsUntouched() throws Exception {
        long admin = insertPinOperator("guard-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("guard-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("guard-petty", "OPERATOR", false, "1234");
        FactCounts empty = counts();

        // 「月末以外は 409」の門はここに在ったが 2026-09-01 に撤去した（大王の裁定）。
        // 月末でない日に通ることは baselineRunsOnAnyDayAndOpensHorizonFromThisMonth が
        // 積極的に固定している —— ここは<b>本物の門</b>（現金事実・期間・担当者）だけを見る。
        clock.set(MONTH_END.atStartOfDay(ZoneId.of("Asia/Tokyo")).toInstant());
        jdbc.update("UPDATE cash_account_states SET last_event_seq=1 WHERE account_code='SAFE_RESERVE'");
        performBaseline("existing-fact", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_CUTOVER_NOT_READY"));
        assertThat(counts()).isEqualTo(empty);
        jdbc.update("UPDATE cash_account_states SET last_event_seq=0 WHERE account_code='SAFE_RESERVE'");

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PETTY_CASH',?,?, 'DAILY','BASELINE_REQUIRED')",
                MONTH_END, MONTH_END);
        FactCounts operationalFact = counts();
        performBaseline("existing-period", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_CUTOVER_NOT_READY"));
        assertThat(counts()).isEqualTo(operationalFact);
        jdbc.update("DELETE FROM cash_control_periods");

        // 「両方を同じ人が持つのは不可」の門も 2026-09-01 に撤去した（大王の裁定:
        // 「每天这些资金都是一个人管理的」）。同一人でも通ることは
        // oneOperatorMayHoldBothPhysicalBoxes が積極的に固定している。
        jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", petty);
        performBaseline("inactive-custodian", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_BASELINE_CUSTODIANS_INVALID"));
        assertThat(counts()).isEqualTo(empty);
    }

    /**
     * 一人が両方の現物箱を持てる — 2026-09-01 大王の裁定
     * 「不用分不同人的管理，所有管理者都同时有权限，不然太麻烦了，每天这些资金都是一个人管理的」。
     *
     * <p>旧実装は職務分離（一人が二つの現金箱を握らない）を前提に別人を強制していた。
     * だがこの会社は毎日ひとりで両方を扱う。実態に無い統制を機械で強制しても
     * 守られるものは無く、初期設定が始められないだけだった —— 「月末だけ」と同じ形。</p>
     */
    @Test
    void oneOperatorMayHoldBothPhysicalBoxes() throws Exception {
        long admin = insertPinOperator("bothbox-admin", "ADMIN", true, "1234");
        long custodian = insertPinOperator("bothbox-custodian", "OPERATOR", false, "1234");

        performBaseline("bothbox", admin, custodian, custodian, "一人で両方の箱を持つ", "1234")
                .andExpect(status().isOk());

        // 3 口座ぶんの期間が揃い、両方の現物箱の担当が同じ人で登録されている
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                .isEqualTo(3);
        assertThat(jdbc.queryForList("SELECT account_code,current_custodian_operator_id "
                        + "FROM cash_account_states WHERE account_code<>'SAFE_RESERVE' "
                        + "ORDER BY account_code"))
                .allSatisfy(row -> assertThat(row.get("current_custodian_operator_id"))
                        .isEqualTo(custodian));
    }

    /**
     * 月末でない日（本番投入日そのもの）に期初基準を開始できる — 2026-09-01 大王の裁定。
     *
     * <p>「我每天都要变更总现金…这些钱随时要操作的，怎么你开发的是月末才可以操作的样子呢」。
     * 旧実装は月の 1 日に本番投入すると月末まで 29 日間まったく使えず、しかも月末に実行しても
     * horizon が翌月になるので<b>さらに 1 か月</b>待たされた。</p>
     *
     * <p>この試験が守るのは 2 点:
     * ①月末以外でも 3 期間が揃って作られる ②horizon が<b>実行した当月の 1 日</b>になる
     * （= 実行したその日から現金業務ができる）。</p>
     */
    @Test
    void baselineRunsOnAnyDayAndOpensHorizonFromThisMonth() throws Exception {
        long admin = insertPinOperator("anyday-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("anyday-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("anyday-petty", "OPERATOR", false, "1234");

        // 月の初日 — 本番投入がこの日だった場合に最も困る条件
        LocalDate firstOfMonth = MONTH_END.withDayOfMonth(1);
        clock.set(firstOfMonth.atTime(9, 0).atZone(ZoneId.of("Asia/Tokyo")).toInstant());

        performBaseline("anyday", admin, purchase, petty, "投入初日に期初設定", "1234")
                .andExpect(status().isOk());

        LocalDate priorMonthEnd = firstOfMonth.minusDays(1);
        assertThat(jdbc.queryForList("SELECT account_code,period_start,period_end,cadence,state "
                        + "FROM cash_control_periods ORDER BY account_code"))
                .containsExactly(
                        period("PETTY_CASH", priorMonthEnd, priorMonthEnd, "DAILY"),
                        period("PURCHASE_DRAWER", priorMonthEnd, priorMonthEnd, "DAILY"),
                        period("SAFE_RESERVE", priorMonthEnd.withDayOfMonth(1), priorMonthEnd, "MONTHLY"));

        // horizon は 3 口座の period_end が揃って初めて出る（= 前月末 + 1 日 = 実行した当日）。
        // 盲点検を 3 口座とも通すまでは BASELINE_CLOSED にならないので、ここでは
        // 「期間の作られ方が horizon の算式と噛み合っている」ことを日付で確かめる
        assertThat(jdbc.queryForObject(
                "SELECT min(period_end)=max(period_end) FROM cash_control_periods", Boolean.class))
                .isTrue();
        assertThat(jdbc.queryForObject(
                "SELECT min(period_end)+1 FROM cash_control_periods", LocalDate.class))
                .isEqualTo(firstOfMonth);
    }

    @Test
    void vbaWritesMustBeDisabledBeforeNewBaselineButSameKeyReplayStillWins() throws Exception {
        long admin = insertPinOperator("vba-admin", "ADMIN", true, "1234");
        long purchase = insertPinOperator("vba-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("vba-petty", "OPERATOR", false, "1234");
        FactCounts empty = counts();

        VBA_ENABLED.set(true);
        performBaseline("vba-new", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_CUTOVER_NOT_READY"));
        assertThat(counts()).isEqualTo(empty);

        VBA_ENABLED.set(false);
        performBaseline("vba-replay", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isOk());
        FactCounts committed = counts();
        VBA_ENABLED.set(true);
        performBaseline("vba-replay", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isOk());
        assertThat(counts()).isEqualTo(committed);

        for (int attempt = 1; attempt <= 5; attempt++) {
            performBaseline("vba-replay", admin, purchase, petty, "理由", "9999")
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        }
        performBaseline("vba-replay", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));
        assertThat(counts()).isEqualTo(committed);
    }

    @Test
    void freshDbAdminFundCapabilityAndOwnPinAreIndependentlyRequiredBeforeWrites() throws Exception {
        long purchase = insertPinOperator("security-purchase", "OPERATOR", false, "1234");
        long petty = insertPinOperator("security-petty", "OPERATOR", false, "1234");
        long adminNoFund = insertPinOperator("admin-no-fund", "ADMIN", false, "1234");
        long operatorWithFund = insertPinOperator("operator-with-fund", "OPERATOR", true, "1234");
        long admin = insertPinOperator("security-admin", "ADMIN", true, "1234");
        FactCounts empty = counts();

        performBaseline("admin-no-fund", adminNoFund, purchase, petty, "理由", "1234")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_FUND_MANAGE_REQUIRED"));
        performBaseline("operator-not-admin", operatorWithFund, purchase, petty, "理由", "1234")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_ADMIN_REQUIRED"));
        performBaseline("wrong-pin", admin, purchase, petty, "理由", "9999")
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        for (int attempt = 2; attempt <= 5; attempt++) {
            performBaseline("wrong-pin-" + attempt, admin, purchase, petty, "理由", "9999")
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        }
        performBaseline("locked-pin", admin, purchase, petty, "理由", "1234")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));
        assertThat(counts()).isEqualTo(empty);
    }

    @Test
    void noActivityStartCountReturnsStableNoCloseAndCreatesNoFact() throws Exception {
        LocalDate today = MONTH_END;
        long actorId = insertOperator("no-activity");
        establishCompletedBaseline(today, actorId);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", actorId);
        FactCounts before = counts();

        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "no-activity-start-" + SEQUENCE.incrementAndGet())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.code").value("CASH_NO_ACTIVITY_NO_CLOSE_REQUIRED"))
                .andExpect(jsonPath("$.message").isString())
                .andExpect(jsonPath("$.details").doesNotExist())
                .andExpect(jsonPath("$.timestamp").isString());

        assertThat(counts()).isEqualTo(before);
    }

    @Test
    void outstandingCashOrderWinsBeforeNoActivityAndStillCreatesNoFact() throws Exception {
        LocalDate today = MONTH_END;
        long actorId = insertOperator("outstanding-order");
        establishCompletedBaseline(today, actorId);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", actorId);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (?,?::date + time '09:00','未交付客','担当',1,1000,0,"
                        + "'PURCHASE','PRINTED','CASH',0) RETURNING id",
                Long.class, 890000 + SEQUENCE.incrementAndGet(), today);
        FactCounts before = counts();

        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "outstanding-start-" + SEQUENCE.incrementAndGet())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_ORDER_HANDOVER_OUTSTANDING"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='CASH_ORDER' "
                + "AND source_id=?", Integer.class, Long.toString(slipId))).isZero();
        assertThat(counts()).isEqualTo(before);
    }

    @Test
    void outstandingCashOrderAlsoBlocksWhenCurrentPeriodAlreadyExists() throws Exception {
        LocalDate today = MONTH_END;
        long actorId = insertOperator("outstanding-open-period");
        establishCompletedBaseline(today, actorId);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", actorId);
        long previousClose = jdbc.queryForObject("SELECT active_close_version_id "
                        + "FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                        + "AND state='BASELINE_CLOSED'",
                Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,"
                        + "cadence,state,opened_from_close_version_id) "
                        + "VALUES ('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?)",
                today, today, previousClose);
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (?,?::date + time '10:00','営業中未交付客','担当',1,1500,0,"
                        + "'PURCHASE','PRINTED','CASH',0)",
                890000 + SEQUENCE.incrementAndGet(), today);
        FactCounts before = counts();

        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "outstanding-open-period-" + SEQUENCE.incrementAndGet())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_ORDER_HANDOVER_OUTSTANDING"));

        assertThat(counts()).isEqualTo(before);
    }

    @Test
    void outstandingCashOrderConflictBoundsIdentifiersAndExposesExactTruncationMetadata()
            throws Exception {
        LocalDate today = MONTH_END;
        long actorId = insertOperator("outstanding-bounded-details");
        establishCompletedBaseline(today, actorId);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", actorId);
        for (int index = 1; index <= 101; index++) {
            jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,"
                            + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                            + "VALUES (?,?::date + time '10:00',?,'担当',1,?,0,"
                            + "'PURCHASE','PRINTED','CASH',0)",
                    891000 + index, today, "機密顧客" + index, 10_000 + index);
        }
        FactCounts before = counts();

        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "outstanding-bounded-details-"
                                + SEQUENCE.incrementAndGet())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.code").value("CASH_ORDER_HANDOVER_OUTSTANDING"))
                .andExpect(jsonPath("$.details.count").value(101))
                .andExpect(jsonPath("$.details.slipIds.length()").value(100))
                .andExpect(jsonPath("$.details.truncated").value(true))
                .andExpect(jsonPath("$.details.customerName").doesNotExist())
                .andExpect(jsonPath("$.details.amount").doesNotExist());

        assertThat(counts()).isEqualTo(before);
    }

    private void establishCompletedBaseline(LocalDate today, long actorId) {
        LocalDate baselineDate = today.minusMonths(1).with(TemporalAdjusters.lastDayOfMonth());
        createBaselineClose("SAFE_RESERVE", baselineDate.withDayOfMonth(1), baselineDate,
                "MONTHLY", actorId, "cutover-safe-" + SEQUENCE.incrementAndGet());
        createBaselineClose("PURCHASE_DRAWER", baselineDate, baselineDate,
                "DAILY", actorId, "cutover-purchase-" + SEQUENCE.incrementAndGet());
        createBaselineClose("PETTY_CASH", baselineDate, baselineDate,
                "DAILY", actorId, "cutover-petty-" + SEQUENCE.incrementAndGet());
    }

    private void createBaselineClose(String account, LocalDate start, LocalDate end,
                                     String cadence, long actorId, String prefix) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state) VALUES (?,?,?,?,'BASELINE_REQUIRED') "
                            + "RETURNING id",
                    Long.class, account, start, end, cadence);
            UUID sessionId = UUID.randomUUID();
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                            + "frozen_expected_total,frozen_custody_seq,period_version_at_open,"
                            + "opened_by_operator_id,idempotency_key) VALUES (?,?,0,NULL,?,0,?,?)",
                    sessionId, periodId, account.equals("SAFE_RESERVE") ? 0L : null,
                    actorId, prefix + "-session");
            long firstAttempt = insertAttempt(sessionId, 1, actorId, prefix + "-attempt-1");
            insertAttempt(sessionId, 2, actorId, prefix + "-attempt-2");
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                            + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'COMPLETED',?,?,'matching baseline vectors',?)",
                    sessionId, firstAttempt, actorId, prefix + "-completed");
            long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            if (account.equals("SAFE_RESERVE")) {
                jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                + "frozen_custody_seq,initial_actual_total,settlement_total,final_actual_total,"
                                + "next_opening_total,loose_cash_total,sealed_verified_total,"
                                + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                                + "(?,?,1,?,?,'BASELINE_CLOSED',0,0,0,0,1000,0,1000,1000,1000,0,?,?,?)",
                        closeId, periodId, sessionId, firstAttempt, actorId, actorId, prefix + "-close");
            } else {
                jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                + "initial_actual_total,settlement_total,final_actual_total,next_opening_total,"
                                + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                                + "(?,?,1,?,?,'BASELINE_CLOSED',0,0,0,1000,0,1000,1000,?,?,?)",
                        closeId, periodId, sessionId, firstAttempt, actorId, actorId, prefix + "-close");
            }
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',"
                    + "active_close_version_id=? WHERE id=?", closeId, periodId);
        });
    }

    private long insertAttempt(UUID sessionId, int attemptNo, long actorId, String key) {
        long attemptId = jdbc.queryForObject("INSERT INTO cash_count_attempts(session_id,attempt_no,"
                        + "counted_total,counted_by_operator_id,idempotency_key) VALUES (?, ?,1000,?,?) "
                        + "RETURNING id",
                Long.class, sessionId, attemptNo, actorId, key);
        for (int denomination : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
            jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                            + "VALUES (?,?,?)",
                    attemptId, denomination, denomination == 1_000 ? 1 : 0);
        }
        return attemptId;
    }

    private long insertOperator(String suffix) {
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                        + "VALUES ('点検担当',?,'OPERATOR',TRUE) RETURNING id",
                Long.class, "cutover-" + suffix + "-" + SEQUENCE.incrementAndGet());
    }

    private long insertPinOperator(String suffix, String role, boolean fundCapability, String pin) {
        String login = "cutover-" + suffix + "-" + SEQUENCE.incrementAndGet();
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('基準担当',?,?,TRUE,?) RETURNING id",
                Long.class, login, role, new BCryptPasswordEncoder().encode(pin));
        if (fundCapability) {
            jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) "
                            + "VALUES (?,'CASH_FUND_MANAGE','Task4 baseline integration')",
                    login);
        }
        return id;
    }

    private org.springframework.test.web.servlet.ResultActions performBaseline(
            String key, long actor, long purchase, long petty, String reason, String pin) throws Exception {
        return mvc.perform(post("/cash-control/cutover/baseline-start")
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", actor)
                .requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(baselineBody(purchase, petty, reason, pin)));
    }

    private String baselineBody(long purchase, long petty, String reason, String pin) {
        return "{\"purchaseCustodianOperatorId\":" + purchase
                + ",\"pettyCustodianOperatorId\":" + petty
                + ",\"reason\":\"" + reason + "\",\"pin\":\"" + pin + "\"}";
    }

    private java.util.Map<String, Object> period(String account, LocalDate start,
                                                  LocalDate end, String cadence) {
        return java.util.Map.of("account_code", account, "period_start", java.sql.Date.valueOf(start),
                "period_end", java.sql.Date.valueOf(end), "cadence", cadence,
                "state", "BASELINE_REQUIRED");
    }

    private FactCounts counts() {
        return new FactCounts(
                jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_count_sessions", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class));
    }

    private record FactCounts(int periods, int sessions, int attempts, int approvals,
                              int events, int postings) { }

    @TestConfiguration
    static class FixedClockConfiguration {
        @Bean
        @Primary
        MutableClock cashClosingClock() {
            return new MutableClock(MONTH_END.atStartOfDay(ZoneOffset.UTC).toInstant());
        }
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> instant;

        MutableClock(Instant initial) {
            this.instant = new AtomicReference<>(initial);
        }

        void set(Instant next) {
            instant.set(next);
        }

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return instant.get(); }
    }
}
