package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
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
import java.math.BigDecimal;
import java.util.UUID;
import java.util.HashSet;
import java.util.Set;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-blind-count-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(CashBlindCountPostgresIntegrationTest.FixedClockConfiguration.class)
class CashBlindCountPostgresIntegrationTest {

    private static final LocalDate MONTH_END = LocalDate.of(2026, 8, 31);
    private static final AtomicInteger SEQUENCE = new AtomicInteger();

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_blind_count")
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
    ObjectMapper objectMapper;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Autowired
    MutableClock clock;

    @BeforeEach
    void resetCashFacts() {
        clock.set(MONTH_END.atTime(12, 0).atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,"
                + "cash_action_approvals,slips,cash_custody_handover_actions,"
                + "cash_custody_handovers,cash_account_states,"
                + "cash_restricted_custody_state RESTART IDENTITY CASCADE");
        jdbc.update("INSERT INTO cash_account_states(account_code) "
                + "SELECT account_code FROM cash_accounts");
        jdbc.update("INSERT INTO cash_restricted_custody_state(singleton_id) VALUES(TRUE)");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_account_states", Integer.class))
                .isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT current_custodian_operator_id "
                + "FROM cash_account_states WHERE account_code='SAFE_RESERVE'", Long.class))
                .isNull();
    }

    @Test
    void baselineDrawerRequiresTwoMatchingBlindVectorsThenClosesAtomicallyAndReplays()
            throws Exception {
        long admin = insertOperator("baseline-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("baseline-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("baseline-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);

        String started = mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "blind-baseline-start")
                        .requestAttr("operatorId", purchase)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attemptCount").value(0))
                .andExpect(jsonPath("$.nextTask").value("SUBMIT_COUNT"))
                .andExpect(jsonPath("$.allowedActions").isArray())
                .andExpect(jsonPath("$.expectedTotal").doesNotExist())
                .andExpect(jsonPath("$.variance").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        UUID sessionId = UUID.fromString(objectMapper.readTree(started).path("sessionId").asText());

        assertThat(jdbc.queryForMap("SELECT frozen_event_seq,frozen_expected_total,"
                        + "period_version_at_open,opened_by_operator_id FROM cash_count_sessions WHERE id=?",
                sessionId)).containsEntry("frozen_event_seq", 0L)
                .containsEntry("frozen_expected_total", null)
                .containsEntry("period_version_at_open", 0L)
                .containsEntry("opened_by_operator_id", purchase);
        assertThat(jdbc.queryForMap("SELECT state,version FROM cash_control_periods "
                        + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("state", "COUNTING")
                .containsEntry("version", 1L);

        String first = mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", "blind-baseline-attempt-1")
                        .requestAttr("operatorId", purchase)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(attemptBody(vector(0, 0, 1, 0, 0, 0, 0, 0, 0))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attemptNoAccepted").value(1))
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"))
                .andExpect(jsonPath("$.expectedTotal").doesNotExist())
                .andExpect(jsonPath("$.actualTotal").doesNotExist())
                .andExpect(jsonPath("$.denominations").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        assertThat(jsonKeys(first)).containsExactlyInAnyOrder(
                "sessionId", "attemptNoAccepted", "nextTask", "allowedActions");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions", Integer.class))
                .isZero();

        String second = mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", "blind-baseline-attempt-2")
                        .requestAttr("operatorId", purchase)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(attemptBody(vector(0, 0, 1, 0, 0, 0, 0, 0, 0))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andExpect(jsonPath("$.expectedTotal").doesNotExist())
                .andExpect(jsonPath("$.actualTotal").value(1000))
                .andReturn().getResponse().getContentAsString();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines", Integer.class))
                .isEqualTo(18);
        assertThat(jdbc.queryForMap("SELECT action_type,selected_attempt_id FROM "
                        + "cash_count_session_actions WHERE session_id=?", sessionId))
                .containsEntry("action_type", "COMPLETED")
                .containsKey("selected_attempt_id");
        assertThat(jdbc.queryForMap("SELECT state,opening_total,frozen_expected_total,"
                        + "initial_actual_total,final_actual_total,next_opening_total FROM cash_close_versions"))
                .containsEntry("state", "BASELINE_CLOSED")
                .containsEntry("opening_total", BigDecimal.ZERO)
                .containsEntry("frozen_expected_total", null)
                .containsEntry("initial_actual_total", BigDecimal.valueOf(1000))
                .containsEntry("final_actual_total", BigDecimal.valueOf(1000))
                .containsEntry("next_opening_total", BigDecimal.valueOf(1000));
        assertThat(jdbc.queryForMap("SELECT state,active_close_version_id FROM cash_control_periods "
                        + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("state", "BASELINE_CLOSED")
                .containsKey("active_close_version_id");

        int attemptsBeforeReplay = jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_attempts", Integer.class);
        assertThat(mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", "blind-baseline-attempt-2")
                        .requestAttr("operatorId", purchase)
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(attemptBody(vector(0, 0, 1, 0, 0, 0, 0, 0, 0))))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).isEqualTo(second);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isEqualTo(attemptsBeforeReplay);
        assertThat(mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "blind-baseline-start")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .isEqualTo(started);
        assertThat(mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", "blind-baseline-attempt-1")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(attemptBody(vector(0, 0, 1, 0, 0, 0, 0, 0, 0))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .isEqualTo(first);
    }

    @Test
    void sameTotalDifferentVectorsRequireThirdAndMatchingThirdIsSelectedDeterministically()
            throws Exception {
        long admin = insertOperator("third-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("third-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("third-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "third-start");

        submitAttempt(sessionId, purchase, "third-1", vector(0, 0, 1, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        String second = submitAttempt(sessionId, purchase, "third-2",
                vector(0, 0, 0, 2, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_THIRD"))
                .andReturn().getResponse().getContentAsString();
        assertThat(jsonKeys(second)).containsExactlyInAnyOrder(
                "sessionId", "attemptNoAccepted", "nextTask", "allowedActions");

        submitAttempt(sessionId, purchase, "third-3",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andExpect(jsonPath("$.actualTotal").value(1000));

        long thirdId = jdbc.queryForObject("SELECT id FROM cash_count_attempts "
                + "WHERE session_id=? AND attempt_no=3", Long.class, sessionId);
        assertThat(jdbc.queryForObject("SELECT selected_attempt_id FROM cash_count_session_actions "
                + "WHERE session_id=?", Long.class, sessionId)).isEqualTo(thirdId);
    }

    @Test
    void threeDifferentVectorsRequireAdminPinAdjudicationAndBindApprovalActionAndClose()
            throws Exception {
        long admin = insertOperator("judge-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("judge-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("judge-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "judge-start");
        submitAttempt(sessionId, purchase, "judge-1", vector(0, 0, 1, 0, 0, 0, 0, 0, 0));
        submitAttempt(sessionId, purchase, "judge-2", vector(0, 0, 0, 2, 0, 0, 0, 0, 0));
        String third = submitAttempt(sessionId, purchase, "judge-3",
                vector(0, 0, 0, 0, 10, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("ADMIN_ADJUDICATION_REQUIRED"))
                .andReturn().getResponse().getContentAsString();
        assertThat(jsonKeys(third)).containsExactlyInAnyOrder(
                "sessionId", "attemptNoAccepted", "nextTask", "allowedActions");

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/adjudication", sessionId)
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attempts.length()").value(3))
                .andExpect(jsonPath("$.expectedTotal").doesNotExist())
                .andExpect(jsonPath("$.variance").doesNotExist())
                .andExpect(jsonPath("$.attempts[0].denominations.yen1000").value(1))
                .andExpect(jsonPath("$.allowedActions[0]").value("ADJUDICATE_COUNT"))
                .andExpect(jsonPath("$.allowedActions[1]").doesNotExist());

        long selected = jdbc.queryForObject("SELECT id FROM cash_count_attempts "
                + "WHERE session_id=? AND attempt_no=2", Long.class, sessionId);
        long lockedAdmin = insertOperator("judge-locked-admin", "ADMIN", false, "1234");
        int approvalsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals",
                Integer.class);
        for (int attempt = 1; attempt <= 5; attempt++) {
            mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                            .header("Idempotency-Key", "judge-wrong-pin-" + attempt)
                            .requestAttr("operatorId", lockedAdmin).requestAttr("role", "ADMIN")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"selectedAttemptId\":" + selected
                                    + ",\"reason\":\"誤PIN\",\"pin\":\"9999\"}"))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        }
        mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                        .header("Idempotency-Key", "judge-locked-pin")
                        .requestAttr("operatorId", lockedAdmin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"selectedAttemptId\":" + selected
                                + ",\"reason\":\"ロック確認\",\"pin\":\"1234\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class))
                .isEqualTo(approvalsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions", Integer.class))
                .isZero();

        clock.set(MONTH_END.plusDays(1).atTime(12, 0).atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        String judged = mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                        .header("Idempotency-Key", "judge-final")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"selectedAttemptId\":" + selected
                                + ",\"reason\":\"二人確認済み\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andExpect(jsonPath("$.actualTotal").value(1000))
                .andReturn().getResponse().getContentAsString();

        assertThat(jdbc.queryForMap("SELECT action.action_type,action.actor_operator_id,"
                        + "action.reason,approval.actor_operator_id AS approval_actor,"
                        + "approval.approver_operator_id AS approver,approval.reason AS approval_reason "
                        + "FROM cash_count_session_actions action JOIN cash_action_approvals approval "
                        + "ON approval.id=action.approval_id WHERE action.session_id=?", sessionId))
                .containsEntry("action_type", "ADJUDICATED")
                .containsEntry("actor_operator_id", admin)
                .containsEntry("reason", "二人確認済み")
                .containsEntry("approval_actor", admin)
                .containsEntry("approver", admin)
                .containsEntry("approval_reason", "二人確認済み");
        int facts = jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions", Integer.class);
        int approvals = jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class);
        int closes = jdbc.queryForObject("SELECT count(*) FROM cash_close_versions", Integer.class);
        clock.set(MONTH_END.plusDays(1).atTime(12, 0).atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                        .header("Idempotency-Key", "judge-final")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"selectedAttemptId\":" + selected
                                + ",\"reason\":\"二人確認済み\",\"pin\":\"9999\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions", Integer.class))
                .isEqualTo(facts);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class))
                .isEqualTo(approvals);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions", Integer.class))
                .isEqualTo(closes);
        assertThat(mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                        .header("Idempotency-Key", "judge-final")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"selectedAttemptId\":" + selected
                                + ",\"reason\":\"二人確認済み\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .isEqualTo(judged);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions", Integer.class))
                .isEqualTo(facts);
        mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                        .header("Idempotency-Key", "judge-terminal-new-key")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"selectedAttemptId\":" + selected
                                + ",\"reason\":\"別キー裁定\",\"pin\":\"1234\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_TERMINAL"));
        submitAttempt(sessionId, purchase, "judge-3",
                vector(0, 0, 0, 0, 10, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("ADMIN_ADJUDICATION_REQUIRED"));
    }

    @Test
    void cancelAllowsFrozenSequenceDriftRestoresOriginalStateAndRetainsAttempts() throws Exception {
        long admin = insertOperator("cancel-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("cancel-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("cancel-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "cancel-start");
        submitAttempt(sessionId, purchase, "cancel-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0));
        jdbc.update("UPDATE cash_account_states SET last_event_seq=last_event_seq+1 "
                + "WHERE account_code='PURCHASE_DRAWER'");

        String cancelled = mvc.perform(post("/cash-control/count-sessions/{sessionId}/cancel", sessionId)
                        .header("Idempotency-Key", "cancel-final")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"担当交代のため中止\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.nextTask").value("BASELINE_COUNT_REQUIRED"))
                .andReturn().getResponse().getContentAsString();
        assertThat(jdbc.queryForMap("SELECT state,version FROM cash_control_periods "
                        + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("state", "BASELINE_REQUIRED")
                .containsEntry("version", 2L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts WHERE session_id=?",
                Integer.class, sessionId)).isOne();
        assertThat(jdbc.queryForMap("SELECT action_type,reason FROM cash_count_session_actions "
                        + "WHERE session_id=?", sessionId))
                .containsEntry("action_type", "CANCELLED")
                .containsEntry("reason", "担当交代のため中止");

        assertThat(mvc.perform(post("/cash-control/count-sessions/{sessionId}/cancel", sessionId)
                        .header("Idempotency-Key", "cancel-final")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"担当交代のため中止\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .isEqualTo(cancelled);
        submitAttempt(sessionId, purchase, "cancel-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        cancelCount(sessionId, purchase, "cancel-terminal-new-key", "別キー取消")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_TERMINAL"));
    }

    @Test
    void cancelHandlesZeroAndThreeAttemptsWithoutDeletingBlindEvidence() throws Exception {
        long admin = insertOperator("cancel-matrix-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("cancel-matrix-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("cancel-matrix-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);

        UUID zeroSession = startCount("PURCHASE_DRAWER", purchase, "cancel-zero-start");
        cancelCount(zeroSession, purchase, "cancel-zero", "未点検取消")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attemptCount").value(0))
                .andExpect(jsonPath("$.nextTask").value("BASELINE_COUNT_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts WHERE session_id=?",
                Integer.class, zeroSession)).isZero();

        UUID threeSession = startCount("PURCHASE_DRAWER", purchase, "cancel-three-start");
        requireAdjudication(threeSession, purchase, "cancel-three-attempt");
        int linesBefore = jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines "
                + "WHERE attempt_id IN (SELECT id FROM cash_count_attempts WHERE session_id=?)",
                Integer.class, threeSession);
        cancelCount(threeSession, purchase, "cancel-three", "三回不一致取消")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.attemptCount").value(3))
                .andExpect(jsonPath("$.nextTask").value("BASELINE_COUNT_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts WHERE session_id=?",
                Integer.class, threeSession)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines "
                + "WHERE attempt_id IN (SELECT id FROM cash_count_attempts WHERE session_id=?)",
                Integer.class, threeSession)).isEqualTo(linesBefore).isEqualTo(27);
        assertThat(jdbc.queryForMap("SELECT state,active_close_version_id FROM cash_control_periods "
                + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("state", "BASELINE_REQUIRED")
                .containsEntry("active_close_version_id", null);
    }

    @Test
    void cancelRestoresOpenAndReopenedWhilePreservingActiveClosePointer() throws Exception {
        long admin = insertOperator("cancel-state-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("cancel-state-purchase", "OPERATOR", false, "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), "cancel-state-" + SEQUENCE.incrementAndGet());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", purchase);
        mvc.perform(post("/cash-control/transfers")
                        .header("Idempotency-Key", "cancel-state-transfer")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"toAccount\":\"PURCHASE_DRAWER\",\"denominations\":"
                                + vector(0, 0, 1, 0, 0, 0, 0, 0, 0)
                                + ",\"pin\":\"1234\",\"reason\":\"取消状態試験\"}"))
                .andExpect(status().isCreated());

        UUID openSession = startCount("PURCHASE_DRAWER", purchase, "cancel-open-start");
        cancelCount(openSession, purchase, "cancel-open", "OPEN取消")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("READY"));
        assertThat(jdbc.queryForMap("SELECT state,active_close_version_id FROM cash_control_periods "
                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=?", MONTH_END))
                .containsEntry("state", "OPEN")
                .containsEntry("active_close_version_id", null);

        UUID closingSession = startCount("PURCHASE_DRAWER", purchase, "cancel-close-start");
        submitAttempt(closingSession, purchase, "cancel-close-attempt",
                vector(0, 0, 2, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
        long closeId = jdbc.queryForObject("SELECT active_close_version_id FROM cash_control_periods "
                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=?", Long.class, MONTH_END);
        jdbc.update("UPDATE cash_control_periods SET state='REOPENED',version=version+1 "
                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=?", MONTH_END);

        UUID reopenedSession = startCount("PURCHASE_DRAWER", purchase, "cancel-reopened-start");
        cancelCount(reopenedSession, purchase, "cancel-reopened", "REOPENED取消")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("REOPENED"));
        assertThat(jdbc.queryForMap("SELECT state,active_close_version_id FROM cash_control_periods "
                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=?", MONTH_END))
                .containsEntry("state", "REOPENED")
                .containsEntry("active_close_version_id", closeId);
    }

    @Test
    void operationalExpectedUsesOpeningPlusRealTransferAndExactFirstAttemptCloses() throws Exception {
        long admin = insertOperator("normal-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("normal-purchase", "OPERATOR", false, "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), "blind-normal-" + SEQUENCE.incrementAndGet());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", purchase);

        mvc.perform(post("/cash-control/transfers")
                        .header("Idempotency-Key", "blind-normal-transfer")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"toAccount\":\"PURCHASE_DRAWER\",\"denominations\":"
                                + vector(0, 0, 1, 0, 0, 0, 0, 0, 0)
                                + ",\"pin\":\"1234\",\"reason\":\"営業資金\"}"))
                .andExpect(status().isCreated());
        assertThat(jdbc.queryForMap("SELECT period_start,period_end FROM cash_control_periods "
                        + "WHERE account_code='PURCHASE_DRAWER' AND period_start=?", MONTH_END))
                .containsEntry("period_start", java.sql.Date.valueOf(MONTH_END))
                .containsEntry("period_end", java.sql.Date.valueOf(MONTH_END));
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "blind-normal-start");
        assertThat(jdbc.queryForMap("SELECT frozen_event_seq,frozen_expected_total "
                        + "FROM cash_count_sessions WHERE id=?", sessionId))
                .containsEntry("frozen_event_seq", 1L)
                .containsEntry("frozen_expected_total", BigDecimal.valueOf(2000));

        submitAttempt(sessionId, purchase, "blind-normal-attempt",
                vector(0, 0, 2, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andExpect(jsonPath("$.expectedTotal").value(2000))
                .andExpect(jsonPath("$.actualTotal").value(2000))
                .andExpect(jsonPath("$.variance").value(0));
        assertThat(jdbc.queryForMap("SELECT state,opening_total,frozen_event_seq,"
                        + "frozen_expected_total,initial_actual_total,original_variance "
                        + "FROM cash_close_versions WHERE count_session_id=?", sessionId))
                .containsEntry("state", "CLOSED_OK")
                .containsEntry("opening_total", BigDecimal.valueOf(1000))
                .containsEntry("frozen_event_seq", 1L)
                .containsEntry("frozen_expected_total", BigDecimal.valueOf(2000))
                .containsEntry("initial_actual_total", BigDecimal.valueOf(2000))
                .containsEntry("original_variance", BigDecimal.ZERO);
    }

    @Test
    void safeBaselineWaitsForBothDrawerClosesThenKeepsTerminalEvidenceForAdminApproval()
            throws Exception {
        long admin = insertOperator("safe-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("safe-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("safe-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);

        mvc.perform(post("/cash-control/accounts/SAFE_RESERVE/count-sessions")
                        .header("Idempotency-Key", "safe-too-early")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_SAFE_DAILY_CLOSE_INCOMPLETE"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_sessions", Integer.class))
                .isZero();

        closeBaselineDrawer("PURCHASE_DRAWER", purchase, "safe-purchase");
        closeBaselineDrawer("PETTY_CASH", petty, "safe-petty");
        UUID sessionId = startCount("SAFE_RESERVE", purchase, "safe-start");
        submitAttempt(sessionId, purchase, "safe-attempt-1", vector(0, 0, 0, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        String terminal = submitAttempt(sessionId, purchase, "safe-attempt-2",
                vector(0, 0, 0, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"))
                .andExpect(jsonPath("$.closeVersionId").doesNotExist())
                .andExpect(jsonPath("$.expectedTotal").doesNotExist())
                .andExpect(jsonPath("$.actualTotal").value(0))
                .andReturn().getResponse().getContentAsString();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                + "WHERE count_session_id=?", Integer.class, sessionId)).isZero();
        assertThat(jdbc.queryForMap("SELECT action_type,selected_attempt_id "
                        + "FROM cash_count_session_actions WHERE session_id=?", sessionId))
                .containsEntry("action_type", "COMPLETED")
                .containsKey("selected_attempt_id");
        assertThat(jdbc.queryForMap("SELECT state,version FROM cash_control_periods "
                        + "WHERE account_code='SAFE_RESERVE'"))
                .containsEntry("state", "COUNTING")
                .containsEntry("version", 1L);
        assertThat(submitAttempt(sessionId, purchase, "safe-attempt-2",
                vector(0, 0, 0, 0, 0, 0, 0, 0, 0))
                .andReturn().getResponse().getContentAsString()).isEqualTo(terminal);
    }

    @Test
    void concurrentStartsWithOneGlobalKeyProduceOneSessionAndOneStableConflict() throws Exception {
        long admin = insertOperator("race-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("race-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("race-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> purchaseResult = executor.submit(() -> concurrentStart(
                    "PURCHASE_DRAWER", purchase, "cross-account-start-key", ready, start));
            Future<MvcResult> pettyResult = executor.submit(() -> concurrentStart(
                    "PETTY_CASH", petty, "cross-account-start-key", ready, start));
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            List<MvcResult> results = List.of(purchaseResult.get(10, TimeUnit.SECONDS),
                    pettyResult.get(10, TimeUnit.SECONDS));

            assertThat(results.stream().map(result -> result.getResponse().getStatus()).sorted().toList())
                    .containsExactly(200, 409);
            MvcResult conflict = results.stream()
                    .filter(result -> result.getResponse().getStatus() == 409).findFirst().orElseThrow();
            assertThat(objectMapper.readTree(conflict.getResponse().getContentAsString()).path("code").asText())
                    .isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_sessions", Integer.class))
                    .isOne();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void concurrentAttemptsWithOneGlobalKeyProduceOneVectorAndOneStableConflict() throws Exception {
        long admin = insertOperator("attempt-race-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("attempt-race-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("attempt-race-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID purchaseSession = startCount("PURCHASE_DRAWER", purchase, "attempt-race-purchase-start");
        UUID pettySession = startCount("PETTY_CASH", petty, "attempt-race-petty-start");

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> purchaseResult = executor.submit(() -> concurrentAttempt(
                    purchaseSession, purchase, "cross-session-attempt-key", ready, start));
            Future<MvcResult> pettyResult = executor.submit(() -> concurrentAttempt(
                    pettySession, petty, "cross-session-attempt-key", ready, start));
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            List<MvcResult> results = List.of(purchaseResult.get(10, TimeUnit.SECONDS),
                    pettyResult.get(10, TimeUnit.SECONDS));

            assertThat(results.stream().map(result -> result.getResponse().getStatus()).sorted().toList())
                    .containsExactly(200, 409);
            MvcResult conflict = results.stream()
                    .filter(result -> result.getResponse().getStatus() == 409).findFirst().orElseThrow();
            assertThat(objectMapper.readTree(conflict.getResponse().getContentAsString()).path("code").asText())
                    .isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                    .isOne();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines",
                    Integer.class)).isEqualTo(9);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void concurrentCancelsWithOneGlobalKeyProduceOneActionAndOneStableConflict() throws Exception {
        long admin = insertOperator("cancel-race-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("cancel-race-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("cancel-race-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID purchaseSession = startCount("PURCHASE_DRAWER", purchase, "cancel-race-purchase-start");
        UUID pettySession = startCount("PETTY_CASH", petty, "cancel-race-petty-start");

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> purchaseResult = executor.submit(() -> concurrentCancel(
                    purchaseSession, purchase, "cross-session-cancel-key", ready, start));
            Future<MvcResult> pettyResult = executor.submit(() -> concurrentCancel(
                    pettySession, petty, "cross-session-cancel-key", ready, start));
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            List<MvcResult> results = List.of(purchaseResult.get(10, TimeUnit.SECONDS),
                    pettyResult.get(10, TimeUnit.SECONDS));

            assertThat(results.stream().map(result -> result.getResponse().getStatus()).sorted().toList())
                    .containsExactly(200, 409);
            MvcResult conflict = results.stream()
                    .filter(result -> result.getResponse().getStatus() == 409).findFirst().orElseThrow();
            assertThat(objectMapper.readTree(conflict.getResponse().getContentAsString()).path("code").asText())
                    .isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions",
                    Integer.class)).isOne();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void concurrentAdjudicationsWithOneGlobalKeyLeaveOneApprovalActionAndNoOrphan()
            throws Exception {
        long admin = insertOperator("judge-race-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("judge-race-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("judge-race-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID purchaseSession = startCount("PURCHASE_DRAWER", purchase, "judge-race-purchase-start");
        UUID pettySession = startCount("PETTY_CASH", petty, "judge-race-petty-start");
        long purchaseSelected = requireAdjudication(purchaseSession, purchase, "judge-race-purchase");
        long pettySelected = requireAdjudication(pettySession, petty, "judge-race-petty");

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> purchaseResult = executor.submit(() -> concurrentAdjudicate(
                    purchaseSession, purchaseSelected, admin, "cross-session-judge-key", ready, start));
            Future<MvcResult> pettyResult = executor.submit(() -> concurrentAdjudicate(
                    pettySession, pettySelected, admin, "cross-session-judge-key", ready, start));
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            List<MvcResult> results = List.of(purchaseResult.get(10, TimeUnit.SECONDS),
                    pettyResult.get(10, TimeUnit.SECONDS));

            assertThat(results.stream().map(result -> result.getResponse().getStatus()).sorted().toList())
                    .containsExactly(200, 409);
            MvcResult conflict = results.stream()
                    .filter(result -> result.getResponse().getStatus() == 409).findFirst().orElseThrow();
            assertThat(objectMapper.readTree(conflict.getResponse().getContentAsString()).path("code").asText())
                    .isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals "
                    + "WHERE action_type='MANUAL_COUNT_ADJUDICATION'", Integer.class)).isOne();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions "
                    + "WHERE action_type='ADJUDICATED'", Integer.class)).isOne();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals approval "
                    + "LEFT JOIN cash_count_session_actions action ON action.approval_id=approval.id "
                    + "WHERE approval.action_type='MANUAL_COUNT_ADJUDICATION' AND action.id IS NULL",
                    Integer.class)).isZero();
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void attemptReplayPrecedesChangedCustodianButNewAndDifferentPayloadsReauthorize()
            throws Exception {
        long admin = insertOperator("reauth-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("reauth-purchase", "OPERATOR", false, "1234");
        long replacement = insertOperator("reauth-replacement", "OPERATOR", false, "1234");
        long petty = insertOperator("reauth-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "reauth-start");
        String vector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        submitAttempt(sessionId, purchase, "reauth-attempt", vector);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", replacement);

        String replay = submitAttempt(sessionId, purchase, "reauth-attempt", vector)
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.attemptNoAccepted").value(1))
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"))
                .andExpect(jsonPath("$.allowedActions.length()").value(0))
                .andReturn().getResponse().getContentAsString();
        assertThat(jsonKeys(replay)).containsExactlyInAnyOrder(
                "sessionId", "attemptNoAccepted", "nextTask", "allowedActions");
        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "reauth-start")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.attemptCount").value(0))
                .andExpect(jsonPath("$.nextTask").value("SUBMIT_COUNT"))
                .andExpect(jsonPath("$.allowedActions.length()").value(0));
        performAttempt(sessionId, purchase, "reauth-attempt",
                vector(0, 0, 0, 2, 0, 0, 0, 0, 0))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performAttempt(sessionId, replacement, "reauth-attempt", vector)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        performAttempt(sessionId, purchase, "reauth-new-attempt", vector)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_CUSTODIAN_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines",
                Integer.class)).isEqualTo(9);
    }

    @Test
    void frozenSequenceAndVersionStillRejectNextDayButUnchangedSessionClosesAndReplays()
            throws Exception {
        long admin = insertOperator("stale-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("stale-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("stale-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "stale-start");
        String zero = vector(0, 0, 0, 0, 0, 0, 0, 0, 0);
        clock.set(MONTH_END.plusDays(1).atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());

        jdbc.update("UPDATE cash_account_states SET last_event_seq=1 "
                + "WHERE account_code='PURCHASE_DRAWER'");
        performAttempt(sessionId, purchase, "stale-seq", zero)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_STALE"));
        jdbc.update("UPDATE cash_account_states SET last_event_seq=0 "
                + "WHERE account_code='PURCHASE_DRAWER'");

        jdbc.update("UPDATE cash_control_periods SET version=version+1 "
                + "WHERE account_code='PURCHASE_DRAWER'");
        performAttempt(sessionId, purchase, "stale-version", zero)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_STALE"));
        jdbc.update("UPDATE cash_control_periods SET version=version-1 "
                + "WHERE account_code='PURCHASE_DRAWER'");

        String first = performAttempt(sessionId, purchase, "late-attempt-1", zero)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"))
                .andReturn().getResponse().getContentAsString();
        assertThat(performAttempt(sessionId, purchase, "late-attempt-1", zero)
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isOne();

        submitAttempt(sessionId, purchase, "late-attempt-2", zero)
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
        performAttempt(sessionId, purchase, "terminal-new-key", zero)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_TERMINAL"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void nextDayCancelCanRestartTheSameOldPeriodAndUsesItsOrderDateBarrier()
            throws Exception {
        long admin = insertOperator("late-restart-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("late-restart-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("late-restart-petty", "OPERATOR", false, "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), "late-restart-" + SEQUENCE.incrementAndGet());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", purchase);
        mvc.perform(post("/cash-control/transfers")
                        .header("Idempotency-Key", "late-restart-transfer")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"toAccount\":\"PURCHASE_DRAWER\",\"denominations\":"
                                + vector(0, 0, 1, 0, 0, 0, 0, 0, 0)
                                + ",\"pin\":\"1234\",\"reason\":\"翌日再開試験資金\"}"))
                .andExpect(status().isCreated());
        UUID first = startCount("PURCHASE_DRAWER", purchase, "late-restart-first");
        long periodId = jdbc.queryForObject("SELECT period_id FROM cash_count_sessions WHERE id=?",
                Long.class, first);

        clock.set(MONTH_END.plusDays(1).atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        cancelCount(first, purchase, "late-restart-cancel", "翌日取消")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("READY"));
        UUID restarted = startCount("PURCHASE_DRAWER", purchase, "late-restart-second");
        assertThat(jdbc.queryForObject("SELECT period_id FROM cash_count_sessions WHERE id=?",
                Long.class, restarted)).isEqualTo(periodId);
        cancelCount(restarted, purchase, "late-restart-second-cancel", "注文確認のため再取消")
                .andExpect(status().isOk());

        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (?,?::date + time '10:00','跨日未交付客','担当',1,1000,0,"
                        + "'PURCHASE','PRINTED','CASH',0)",
                895000 + SEQUENCE.incrementAndGet(), MONTH_END);
        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "late-restart-order-barrier")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_ORDER_HANDOVER_OUTSTANDING"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_sessions WHERE period_id=?",
                Integer.class, periodId)).isEqualTo(2);
    }

    @Test
    void wrongCustodianAndPendingHandoverBlockStartWithoutSession() throws Exception {
        long admin = insertOperator("custody-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("custody-purchase", "OPERATOR", false, "1234");
        long replacement = insertOperator("custody-replacement", "OPERATOR", false, "1234");
        long petty = insertOperator("custody-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);

        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "wrong-custodian-start")
                        .requestAttr("operatorId", replacement).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_CUSTODIAN_REQUIRED"));

        String pending = mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/custody-handovers")
                        .header("Idempotency-Key", "pending-before-count")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"incomingOperatorId\":" + replacement
                                + ",\"reason\":\"交代予定\"}"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        UUID handoverId = UUID.fromString(objectMapper.readTree(pending).path("handoverId").asText());
        mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/count-sessions")
                        .header("Idempotency-Key", "pending-custody-start")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CUSTODY_HANDOVER_PENDING"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_sessions", Integer.class))
                .isZero();
        mvc.perform(post("/cash-control/custody-handovers/{handoverId}/cancel", handoverId)
                        .header("Idempotency-Key", "pending-after-count-cleanup")
                        .requestAttr("operatorId", purchase).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"テスト終了\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void inactiveActorAndPendingHandoverBlockAttemptWithoutAppendingBlindFacts() throws Exception {
        long admin = insertOperator("attempt-guard-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("attempt-guard-purchase", "OPERATOR", false, "1234");
        long replacement = insertOperator("attempt-guard-replacement", "OPERATOR", false, "1234");
        long petty = insertOperator("attempt-guard-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "attempt-guard-start");
        String vector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);

        jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", purchase);
        performAttempt(sessionId, purchase, "attempt-inactive", vector)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_AUTH_REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isZero();
        jdbc.update("UPDATE operators SET active=TRUE WHERE id=?", purchase);

        new TransactionTemplate(transactionManager).executeWithoutResult(ignored -> {
            UUID handover = jdbc.queryForObject("INSERT INTO cash_custody_handovers"
                            + "(account_code,outgoing_operator_id,proposed_incoming_operator_id,"
                            + "reason,idempotency_key) VALUES ('PURCHASE_DRAWER',?,?,?,?) RETURNING id",
                    UUID.class, purchase, replacement, "点検中制御競合", "attempt-pending-handover");
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", handover);
        });
        performAttempt(sessionId, purchase, "attempt-pending", vector)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CUSTODY_HANDOVER_PENDING"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines",
                Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions",
                Integer.class)).isZero();
    }

    @Test
    void injectedCloseFailureRollsBackAttemptLinesTerminalActionAndPeriodTransition()
            throws Exception {
        long admin = insertOperator("rollback-admin", "ADMIN", true, "1234");
        long purchase = insertOperator("rollback-purchase", "OPERATOR", false, "1234");
        long petty = insertOperator("rollback-petty", "OPERATOR", false, "1234");
        startBaseline(admin, purchase, petty);
        UUID sessionId = startCount("PURCHASE_DRAWER", purchase, "rollback-start");
        String zero = vector(0, 0, 0, 0, 0, 0, 0, 0, 0);
        submitAttempt(sessionId, purchase, "rollback-attempt-1", zero)
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));

        jdbc.execute("CREATE FUNCTION test_fail_cash_close() RETURNS trigger AS $$ "
                + "BEGIN RAISE EXCEPTION 'injected close failure'; END; $$ LANGUAGE plpgsql");
        jdbc.execute("CREATE TRIGGER test_fail_cash_close BEFORE INSERT ON cash_close_versions "
                + "FOR EACH ROW EXECUTE FUNCTION test_fail_cash_close()");
        try {
            performAttempt(sessionId, purchase, "rollback-attempt-2", zero)
                    .andExpect(status().is5xxServerError());
        } finally {
            jdbc.execute("DROP TRIGGER test_fail_cash_close ON cash_close_versions");
            jdbc.execute("DROP FUNCTION test_fail_cash_close()");
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts WHERE session_id=?",
                Integer.class, sessionId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines "
                + "WHERE attempt_id IN (SELECT id FROM cash_count_attempts WHERE session_id=?)",
                Integer.class, sessionId)).isEqualTo(9);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions "
                + "WHERE session_id=?", Integer.class, sessionId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                + "WHERE count_session_id=?", Integer.class, sessionId)).isZero();
        assertThat(jdbc.queryForMap("SELECT state,version FROM cash_control_periods "
                + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("state", "COUNTING")
                .containsEntry("version", 1L);

        submitAttempt(sessionId, purchase, "rollback-attempt-2", zero)
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts WHERE session_id=?",
                Integer.class, sessionId)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_denomination_lines "
                + "WHERE attempt_id IN (SELECT id FROM cash_count_attempts WHERE session_id=?)",
                Integer.class, sessionId)).isEqualTo(18);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_count_session_actions "
                + "WHERE session_id=?", Integer.class, sessionId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                + "WHERE count_session_id=?", Integer.class, sessionId)).isOne();
    }

    private void startBaseline(long admin, long purchase, long petty) throws Exception {
        mvc.perform(post("/cash-control/cutover/baseline-start")
                        .header("Idempotency-Key", "blind-baseline-" + SEQUENCE.incrementAndGet())
                        .requestAttr("operatorId", admin)
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"purchaseCustodianOperatorId\":" + purchase
                                + ",\"pettyCustodianOperatorId\":" + petty
                                + ",\"reason\":\"盲点検基準\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk());
    }

    private void closeBaselineDrawer(String account, long actor, String prefix) throws Exception {
        UUID sessionId = startCount(account, actor, prefix + "-start");
        String zero = vector(0, 0, 0, 0, 0, 0, 0, 0, 0);
        submitAttempt(sessionId, actor, prefix + "-attempt-1", zero)
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        submitAttempt(sessionId, actor, prefix + "-attempt-2", zero)
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
    }

    private MvcResult concurrentStart(String account, long actor, String key,
                                      CountDownLatch ready, CountDownLatch start) throws Exception {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent count start gate timed out");
        }
        return mvc.perform(post("/cash-control/accounts/{account}/count-sessions", account)
                        .header("Idempotency-Key", key)
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andReturn();
    }

    private MvcResult concurrentAttempt(UUID sessionId, long actor, String key,
                                        CountDownLatch ready, CountDownLatch start) throws Exception {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent count attempt gate timed out");
        }
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", key)
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(attemptBody(vector(0, 0, 1, 0, 0, 0, 0, 0, 0))))
                .andReturn();
    }

    private MvcResult concurrentCancel(UUID sessionId, long actor, String key,
                                       CountDownLatch ready, CountDownLatch start) throws Exception {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent count cancel gate timed out");
        }
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/cancel", sessionId)
                        .header("Idempotency-Key", key)
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"同時取消テスト\"}"))
                .andReturn();
    }

    private org.springframework.test.web.servlet.ResultActions cancelCount(
            UUID sessionId, long actor, String key, String reason) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/cancel", sessionId)
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"" + reason + "\"}"));
    }

    private long requireAdjudication(UUID sessionId, long actor, String prefix) throws Exception {
        submitAttempt(sessionId, actor, prefix + "-1", vector(0, 0, 1, 0, 0, 0, 0, 0, 0));
        submitAttempt(sessionId, actor, prefix + "-2", vector(0, 0, 0, 2, 0, 0, 0, 0, 0));
        submitAttempt(sessionId, actor, prefix + "-3", vector(0, 0, 0, 0, 10, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("ADMIN_ADJUDICATION_REQUIRED"));
        return jdbc.queryForObject("SELECT id FROM cash_count_attempts "
                + "WHERE session_id=? AND attempt_no=2", Long.class, sessionId);
    }

    private MvcResult concurrentAdjudicate(UUID sessionId, long selectedAttemptId, long admin,
                                           String key, CountDownLatch ready,
                                           CountDownLatch start) throws Exception {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent adjudication gate timed out");
        }
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/adjudicate", sessionId)
                        .header("Idempotency-Key", key)
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"selectedAttemptId\":" + selectedAttemptId
                                + ",\"reason\":\"同時裁定テスト\",\"pin\":\"1234\"}"))
                .andReturn();
    }

    private UUID startCount(String account, long actor, String key) throws Exception {
        String body = mvc.perform(post("/cash-control/accounts/{account}/count-sessions", account)
                        .header("Idempotency-Key", key)
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(objectMapper.readTree(body).path("sessionId").asText());
    }

    private org.springframework.test.web.servlet.ResultActions submitAttempt(
            UUID sessionId, long actor, String key, String denominations) throws Exception {
        return performAttempt(sessionId, actor, key, denominations).andExpect(status().isOk());
    }

    private org.springframework.test.web.servlet.ResultActions performAttempt(
            UUID sessionId, long actor, String key, String denominations) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content(attemptBody(denominations)));
    }

    private Set<String> jsonKeys(String json) throws Exception {
        Set<String> result = new HashSet<>();
        objectMapper.readTree(json).fieldNames().forEachRemaining(result::add);
        return result;
    }

    private long insertOperator(String suffix, String role, boolean fundCapability, String pin) {
        String login = "blind-" + suffix + "-" + SEQUENCE.incrementAndGet();
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('盲点検担当',?,?,TRUE,?) RETURNING id",
                Long.class, login, role, new BCryptPasswordEncoder().encode(pin));
        if (fundCapability) {
            jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) "
                            + "VALUES (?,'CASH_FUND_MANAGE','Task4 blind count integration')", login);
        }
        return id;
    }

    private String attemptBody(String denominations) {
        return "{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":" + denominations + "}";
    }

    private String vector(int yen10000, int yen5000, int yen1000, int yen500,
                          int yen100, int yen50, int yen10, int yen5, int yen1) {
        return "{\"yen10000\":" + yen10000 + ",\"yen5000\":" + yen5000
                + ",\"yen1000\":" + yen1000 + ",\"yen500\":" + yen500
                + ",\"yen100\":" + yen100 + ",\"yen50\":" + yen50
                + ",\"yen10\":" + yen10 + ",\"yen5\":" + yen5
                + ",\"yen1\":" + yen1 + "}";
    }

    @TestConfiguration
    static class FixedClockConfiguration {
        @Bean
        @Primary
        MutableClock cashBlindCountClock() {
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
