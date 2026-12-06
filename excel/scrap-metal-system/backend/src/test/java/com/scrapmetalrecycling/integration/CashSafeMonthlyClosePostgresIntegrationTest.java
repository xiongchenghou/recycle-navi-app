package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CashClosingRequests;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import com.scrapmetalrecycling.service.CashClosingTransactionService;
import com.scrapmetalrecycling.service.CashControlService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.Environment;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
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
        "app.auth.jwt-secret=cash-safe-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(CashSafeMonthlyClosePostgresIntegrationTest.FixedClockConfiguration.class)
class CashSafeMonthlyClosePostgresIntegrationTest {

    private static final LocalDate MONTH_END = LocalDate.of(2026, 8, 31);
    private static final AtomicInteger SEQUENCE = new AtomicInteger();

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_safe_monthly_close")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper objectMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired MutableClock clock;
    @Autowired CashControlService cashControl;
    @Autowired CashClosingRepository closingRepository;
    @Autowired Environment environment;

    @BeforeEach
    void resetCashFacts() {
        clock.set(MONTH_END.atStartOfDay(ZoneOffset.UTC).toInstant());
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,"
                + "cash_action_approvals,slips,cash_custody_handover_actions,"
                + "cash_custody_handovers,cash_account_states,"
                + "cash_restricted_custody_state RESTART IDENTITY CASCADE");
        jdbc.update("INSERT INTO cash_account_states(account_code) SELECT account_code FROM cash_accounts");
        jdbc.update("INSERT INTO cash_restricted_custody_state(singleton_id) VALUES(TRUE)");
    }

    @Test
    void adminSafeContextReturnsTheCompleteFrozenEnvelopeSet() throws Exception {
        long admin = insertOperator("context-admin", "ADMIN", "1234");
        long purchase = insertOperator("context-purchase", "OPERATOR", "1234");
        long petty = insertOperator("context-petty", "OPERATOR", "1234");
        long counter = insertOperator("context-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("context-baseline"));
        long purchaseEnvelope = terminalDrawerOverage("PURCHASE_DRAWER", purchase, admin,
                "SAFE-CONTEXT-P", "context-purchase");
        long pettyEnvelope = terminalDrawerOverage("PETTY_CASH", petty, admin,
                "SAFE-CONTEXT-T", "context-petty");
        UUID sessionId = terminalSafeCount(counter, "context-safe", false);

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/safe-finalize-context", sessionId)
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.accountCode").value("SAFE_RESERVE"))
                .andExpect(jsonPath("$.closeMode").value("NO_VARIANCE"))
                .andExpect(jsonPath("$.nextReviewRequired").value(false))
                .andExpect(jsonPath("$.eligibleEnvelopes.length()").value(2))
                .andExpect(jsonPath("$.eligibleEnvelopes[0].envelopeId")
                        .value(Math.min(purchaseEnvelope, pettyEnvelope)))
                .andExpect(jsonPath("$.eligibleEnvelopes[1].envelopeId")
                        .value(Math.max(purchaseEnvelope, pettyEnvelope)))
                .andExpect(jsonPath("$.allowedActions[0]").value("APPROVE_SAFE_CLOSE"))
                .andExpect(jsonPath("$.blockingReason").doesNotExist());
    }

    @Test
    void safeContextRequiresReviewForMismatchAndRemovesActionAfterCustodySequenceDrift()
            throws Exception {
        long admin = insertOperator("context-drift-admin", "ADMIN", "1234");
        long purchase = insertOperator("context-drift-purchase", "OPERATOR", "1234");
        long petty = insertOperator("context-drift-petty", "OPERATOR", "1234");
        long counter = insertOperator("context-drift-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("context-drift-baseline"));
        terminalDrawerExact("PURCHASE_DRAWER", purchase, "context-drift-purchase");
        terminalDrawerExact("PETTY_CASH", petty, "context-drift-petty");
        UUID sessionId = terminalSafeAmount(counter, "context-drift-safe", 900);
        jdbc.update("UPDATE cash_restricted_custody_state SET last_custody_seq=last_custody_seq+1 "
                + "WHERE singleton_id=TRUE");

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/safe-finalize-context", sessionId)
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closeMode").value("OPEN_VARIANCE"))
                .andExpect(jsonPath("$.nextReviewRequired").value(true))
                .andExpect(jsonPath("$.eligibleEnvelopes").isEmpty())
                .andExpect(jsonPath("$.allowedActions").isEmpty())
                .andExpect(jsonPath("$.blockingReason").isNotEmpty());
    }

    @Test
    void safeContextRejectsNonAdmin() throws Exception {
        long admin = insertOperator("context-forbidden-admin", "ADMIN", "1234");
        long purchase = insertOperator("context-forbidden-purchase", "OPERATOR", "1234");
        long petty = insertOperator("context-forbidden-petty", "OPERATOR", "1234");
        long counter = insertOperator("context-forbidden-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("context-forbidden-baseline"));
        terminalDrawerExact("PURCHASE_DRAWER", purchase, "context-forbidden-purchase");
        terminalDrawerExact("PETTY_CASH", petty, "context-forbidden-petty");
        UUID sessionId = terminalSafeCount(counter, "context-forbidden-safe", false);

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/safe-finalize-context", sessionId)
                        .requestAttr("operatorId", counter).requestAttr("role", "OPERATOR"))
                .andExpect(status().isForbidden());
    }

    @Test
    void zeroEventMonthEndCreatesExplicitSafePeriodAndSessionOnly() throws Exception {
        long baselineActor = insertOperator("zero-event-baseline", "ADMIN", "1234");
        long counter = insertOperator("zero-event-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, baselineActor,
                LocalDate.of(2026, 7, 31), unique("zero-event-baseline"));
        long previousSafeClose = latestClose("SAFE_RESERVE");

        JsonNode beforeWorkspace = workspace(counter, "OPERATOR");
        JsonNode beforeSafe = account(beforeWorkspace, "SAFE_RESERVE");
        assertThat(beforeSafe.path("nextTask").asText()).isEqualTo("START_COUNT");
        assertThat(beforeSafe.path("allowedActions")).hasSize(1);
        assertThat(beforeSafe.path("allowedActions").get(0).asText()).isEqualTo("START_COUNT");

        UUID sessionId = startCount("SAFE_RESERVE", counter, "zero-event-start");

        assertThat(jdbc.queryForMap("SELECT period_start,period_end,cadence,state,version,"
                        + "active_close_version_id,opened_from_close_version_id "
                        + "FROM cash_control_periods WHERE account_code='SAFE_RESERVE' "
                        + "AND period_start=?", MONTH_END.withDayOfMonth(1)))
                .containsEntry("period_start", java.sql.Date.valueOf(MONTH_END.withDayOfMonth(1)))
                .containsEntry("period_end", java.sql.Date.valueOf(MONTH_END))
                .containsEntry("cadence", "MONTHLY")
                .containsEntry("state", "COUNTING")
                .containsEntry("version", 1L)
                .containsEntry("active_close_version_id", null)
                .containsEntry("opened_from_close_version_id", previousSafeClose);
        assertThat(jdbc.queryForMap("SELECT frozen_event_seq,frozen_expected_total,"
                        + "frozen_custody_seq,period_version_at_open,opened_by_operator_id "
                        + "FROM cash_count_sessions WHERE id=?", sessionId))
                .containsEntry("frozen_event_seq", 0L)
                .containsEntry("frozen_expected_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("frozen_custody_seq", 0L)
                .containsEntry("period_version_at_open", 0L)
                .containsEntry("opened_by_operator_id", counter);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods "
                + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH') "
                + "AND period_start=?", Integer.class, MONTH_END)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                + "WHERE count_session_id=?", Integer.class, sessionId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class))
                .isZero();
    }

    @Test
    void terminalSafeSessionSurvivesWorkspaceReload() throws Exception {
        long admin = insertOperator("reload-admin", "ADMIN", "1234");
        long counter = insertOperator("reload-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("reload-baseline"));
        long sourceClose = latestClose("SAFE_RESERVE");
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES "
                        + "('SAFE_RESERVE',?,?,'MONTHLY','OPEN',?)",
                MONTH_END.withDayOfMonth(1), MONTH_END, sourceClose);
        UUID normalSession = terminalSafeCount(counter, "reload-normal", false);

        JsonNode ordinary = workspace(counter, "OPERATOR");
        JsonNode ordinarySafe = account(ordinary, "SAFE_RESERVE");
        assertThat(ordinarySafe.path("nextTask").asText())
                .isEqualTo("SAFE_ADMIN_APPROVAL_REQUIRED");
        assertThat(ordinarySafe.path("activeCountSession").path("sessionId").asText())
                .isEqualTo(normalSession.toString());
        assertThat(ordinarySafe.path("activeCountSession").path("attemptCount").asInt()).isEqualTo(1);
        assertThat(ordinarySafe.path("allowedActions").toString())
                .doesNotContain("APPROVE_SAFE_CLOSE")
                .doesNotContain("SUBMIT_COUNT")
                .doesNotContain("CANCEL_COUNT")
                .doesNotContain("ADJUDICATE_COUNT");
        assertThat(ordinarySafe.has("expectedTotal")).isFalse();
        assertThat(ordinarySafe.has("actualTotal")).isFalse();
        assertThat(ordinarySafe.has("variance")).isFalse();

        JsonNode adminSafe = account(workspace(admin, "ADMIN"), "SAFE_RESERVE");
        assertThat(adminSafe.path("nextTask").asText())
                .isEqualTo("SAFE_ADMIN_APPROVAL_REQUIRED");
        assertThat(adminSafe.path("activeCountSession").path("sessionId").asText())
                .isEqualTo(normalSession.toString());
        assertThat(adminSafe.path("allowedActions")).hasSize(1);
        assertThat(adminSafe.path("allowedActions").get(0).asText())
                .isEqualTo("APPROVE_SAFE_CLOSE");

        resetCashFacts();
        long baselineAdmin = insertOperator("reload-baseline-admin", "ADMIN", "1234");
        grantFundCapability(baselineAdmin);
        long purchase = insertOperator("reload-baseline-purchase", "OPERATOR", "1234");
        long petty = insertOperator("reload-baseline-petty", "OPERATOR", "1234");
        startBaseline(baselineAdmin, purchase, petty, "reload-baseline");
        closeBaselineDrawer("PURCHASE_DRAWER", purchase, "reload-baseline-purchase");
        closeBaselineDrawer("PETTY_CASH", petty, "reload-baseline-petty");
        UUID baselineSession = terminalSafeCount(purchase, "reload-baseline-safe", true);

        JsonNode baselineSafe = account(workspace(baselineAdmin, "ADMIN"), "SAFE_RESERVE");
        assertThat(baselineSafe.path("nextTask").asText())
                .isEqualTo("SAFE_ADMIN_APPROVAL_REQUIRED");
        assertThat(baselineSafe.path("activeCountSession").path("sessionId").asText())
                .isEqualTo(baselineSession.toString());
        assertThat(baselineSafe.path("allowedActions")).hasSize(1);
        assertThat(baselineSafe.path("allowedActions").get(0).asText())
                .isEqualTo("APPROVE_SAFE_CLOSE");
    }

    @Test
    void zeroVarianceUsesExactFrozenEnvelopeSet() throws Exception {
        long admin = insertOperator("exact-admin", "ADMIN", "1234");
        long purchase = insertOperator("exact-purchase", "OPERATOR", "1234");
        long petty = insertOperator("exact-petty", "OPERATOR", "1234");
        long safeCounter = insertOperator("exact-safe-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("exact-baseline"));
        long purchaseEnvelope = terminalDrawerOverage(
                "PURCHASE_DRAWER", purchase, admin, "SAFE-EXACT-P", "exact-purchase");
        long pettyEnvelope = terminalDrawerOverage(
                "PETTY_CASH", petty, admin, "SAFE-EXACT-T", "exact-petty");
        UUID safeSession = terminalSafeCount(safeCounter, "exact-safe", false);
        long selectedAttempt = jdbc.queryForObject("SELECT selected_attempt_id FROM "
                + "cash_count_session_actions WHERE session_id=?", Long.class, safeSession);
        int approvalsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals",
                Integer.class);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);
        int settlementsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_variance_settlements",
                Integer.class);

        String response = mvc.perform(post(
                        "/cash-control/count-sessions/{sessionId}/safe-finalize", safeSession)
                        .header("Idempotency-Key", "exact-safe-finalize")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(safeFinalizeBody(List.of(
                                Map.entry(pettyEnvelope, "SAFE-EXACT-T"),
                                Map.entry(purchaseEnvelope, "SAFE-EXACT-P")),
                                null, "  月末金庫確認  ", "1234")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(safeSession.toString()))
                .andExpect(jsonPath("$.closeState").value("CLOSED_OK"))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andReturn().getResponse().getContentAsString();
        long closeId = objectMapper.readTree(response).path("closeVersionId").asLong();

        assertThat(jdbc.queryForMap("SELECT state,opening_total,frozen_event_seq,final_event_seq,"
                        + "frozen_custody_seq,frozen_expected_total,initial_actual_total,"
                        + "original_variance,settlement_total,final_actual_total,final_difference,"
                        + "next_opening_total,loose_cash_total,sealed_verified_total,"
                        + "selected_attempt_id,counted_by_operator_id,closed_by_operator_id,"
                        + "approved_by_operator_id,idempotency_key FROM cash_close_versions WHERE id=?",
                closeId))
                .containsEntry("state", "CLOSED_OK")
                .containsEntry("opening_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("frozen_event_seq", 0L)
                .containsEntry("final_event_seq", 0L)
                .containsEntry("frozen_custody_seq", 2L)
                .containsEntry("frozen_expected_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("initial_actual_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("original_variance", java.math.BigDecimal.ZERO)
                .containsEntry("settlement_total", java.math.BigDecimal.ZERO)
                .containsEntry("final_actual_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("final_difference", java.math.BigDecimal.ZERO)
                .containsEntry("next_opening_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("loose_cash_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("sealed_verified_total", java.math.BigDecimal.valueOf(200))
                .containsEntry("selected_attempt_id", selectedAttempt)
                .containsEntry("counted_by_operator_id", safeCounter)
                .containsEntry("closed_by_operator_id", admin)
                .containsEntry("approved_by_operator_id", admin);
        assertThat(jdbc.queryForList("SELECT envelope_id,verified_amount,verified_by_operator_id "
                        + "FROM cash_close_envelope_verifications WHERE close_version_id=? "
                        + "ORDER BY envelope_id", closeId))
                .containsExactly(
                        Map.of("envelope_id", Math.min(purchaseEnvelope, pettyEnvelope),
                                "verified_amount", java.math.BigDecimal.valueOf(100),
                                "verified_by_operator_id", admin),
                        Map.of("envelope_id", Math.max(purchaseEnvelope, pettyEnvelope),
                                "verified_amount", java.math.BigDecimal.valueOf(100),
                                "verified_by_operator_id", admin));
        assertThat(jdbc.queryForMap("SELECT state,active_close_version_id FROM cash_control_periods "
                        + "WHERE account_code='SAFE_RESERVE' AND period_start=?",
                MONTH_END.withDayOfMonth(1)))
                .containsEntry("state", "CLOSED_OK")
                .containsEntry("active_close_version_id", closeId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class))
                .isEqualTo(approvalsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_settlements", Integer.class))
                .isEqualTo(settlementsBefore);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_cases "
                + "WHERE close_version_id=?", Integer.class, closeId)).isZero();
        assertThat(jdbc.queryForObject("SELECT last_custody_seq FROM cash_restricted_custody_state",
                Long.class)).isEqualTo(2L);
        assertThat(jdbc.queryForMap("SELECT last_event_seq,version FROM cash_account_states "
                        + "WHERE account_code='SAFE_RESERVE'"))
                .containsEntry("last_event_seq", 0L).containsEntry("version", 0L);
    }

    /**
     * 🔴 月末でない日にも金庫を数え始められる（大王の裁定 2026-09-01
     * 「我盘点以后就要立刻输入新现金数」）。旧実装は 409 CASH_SAFE_MONTH_END_REQUIRED で
     * 拒んでいたので、金庫だけは月に一度しか実際の残高を確かめられなかった。
     *
     * <p>期間は月中に開いても<b>完全な自然月</b>（ck_cash_period_cadence の要求）。
     * businessDate を period_end に入れると CHECK に落ちるので、そこも一緒に固定する。</p>
     */
    @Test
    void safeCountStartsOnAnyDayAndOpensAFullCalendarMonthPeriod() throws Exception {
        long admin = insertOperator("mid-month-admin", "ADMIN", "1234");
        long counter = insertOperator("mid-month-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("mid-month-baseline"));
        clock.set(Instant.parse("2026-08-30T00:00:00Z"));   // 月末ではない日
        int sessions = count("cash_count_sessions");

        mvc.perform(post("/cash-control/accounts/SAFE_RESERVE/count-sessions")
                        .header("Idempotency-Key", unique("mid-month"))
                        .requestAttr("operatorId", counter).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk());

        assertThat(count("cash_count_sessions")).isEqualTo(sessions + 1);
        // 8/30 に開いても期間は 8/1〜8/31（部分月では CHECK が通らない）
        assertThat(jdbc.queryForMap("SELECT period_start,period_end,cadence,state "
                        + "FROM cash_control_periods WHERE account_code='SAFE_RESERVE' "
                        + "AND state='COUNTING'"))
                .containsEntry("period_start", java.sql.Date.valueOf(LocalDate.of(2026, 8, 1)))
                .containsEntry("period_end", java.sql.Date.valueOf(LocalDate.of(2026, 8, 31)))
                .containsEntry("cadence", "MONTHLY");
    }

    /**
     * 実査（V72）の本体。大王の裁定 2026-09-01「盘点以后就要立刻输入新现金数」。
     *
     * <p>数えた結果で帳簿を動かすが<b>期間は閉じない</b>。閉じてしまうと SAFE は月次口座なので
     * その月の残り日数の収付が全部 409 になる。だからここで固定するのは
     * 「金は動いた・月は閉じていない」の二つ。</p>
     */
    @Test
    void midMonthSpotCountMovesTheBookAndLeavesThePeriodOpen() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));   // 月中
        NormalSafe setup = normalSafe("spot-short", 900);   // 帳簿 1000 に対して実際 900
        grantFundCapability(setup.adminId());
        int closesBefore = count("cash_close_versions");

        spotSettle(setup.sessionId(), setup.adminId(), "spot-short-settle")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.expectedTotal").value(1000))
                .andExpect(jsonPath("$.countedTotal").value(900))
                .andExpect(jsonPath("$.variance").value(-100))
                .andExpect(jsonPath("$.adjustmentEventId").isNumber())
                .andExpect(jsonPath("$.nextTask").value("READY"));

        // 締めていない: close は 1 件も増えず、期間は OPEN のまま自然月を保つ
        assertThat(count("cash_close_versions")).isEqualTo(closesBefore);
        assertThat(jdbc.queryForMap("SELECT state,period_start,period_end "
                        + "FROM cash_control_periods WHERE account_code='SAFE_RESERVE' "
                        + "ORDER BY period_end DESC LIMIT 1"))
                .containsEntry("state", "OPEN")
                .containsEntry("period_start", java.sql.Date.valueOf(LocalDate.of(2026, 8, 1)))
                .containsEntry("period_end", java.sql.Date.valueOf(LocalDate.of(2026, 8, 31)));

        // 帳簿を動かしたのは調整 1 件だけ。符号付き −100 で、次の期待額の計算に効く
        assertThat(count("cash_spot_counts")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                        + "WHERE event_type IN ('SAFE_SPOT_ADJUST_IN','SAFE_SPOT_ADJUST_OUT')",
                Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_events "
                + "WHERE event_type='SAFE_SPOT_ADJUST_OUT'", Long.class)).isEqualTo(100L);
        assertThat(jdbc.queryForMap("SELECT p.signed_amount,p.affects_operating_expected,"
                        + "p.account_code FROM cash_postings p JOIN cash_events e ON e.id=p.event_id "
                        + "WHERE e.event_type='SAFE_SPOT_ADJUST_OUT'"))
                .containsEntry("affects_operating_expected", true)
                .containsEntry("account_code", "SAFE_RESERVE");
        assertThat(jdbc.queryForObject("SELECT p.signed_amount FROM cash_postings p "
                + "JOIN cash_events e ON e.id=p.event_id "
                + "WHERE e.event_type='SAFE_SPOT_ADJUST_OUT'", Long.class)).isEqualTo(-100L);
    }

    /**
     * 確定した実査は「承認待ち」から出る。⚠️ 実査は close を作らないので、点検の終わりを
     * close の有無だけで判定していると、確定済みの実査が永久に承認待ちに見えて
     * 金庫がその状態から出られなくなる（2026-09-01 のブラウザ実測で踏んだ）。
     */
    @Test
    void aSettledSpotCountLeavesTheApprovalWaitingState() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-clears", 900);
        grantFundCapability(setup.adminId());
        assertThat(account(workspace(setup.adminId(), "ADMIN"), "SAFE_RESERVE")
                .path("nextTask").asText()).isEqualTo("SAFE_ADMIN_APPROVAL_REQUIRED");

        spotSettle(setup.sessionId(), setup.adminId(), "spot-clears-settle")
                .andExpect(status().isOk());

        JsonNode safe = account(workspace(setup.adminId(), "ADMIN"), "SAFE_RESERVE");
        assertThat(safe.path("nextTask").asText()).isEqualTo("READY");
        // 出口のボタンは消え、代わりに「また数える」導線が戻る
        List<String> actions = new java.util.ArrayList<>();
        safe.path("allowedActions").forEach(node -> actions.add(node.asText()));
        assertThat(actions).doesNotContain("SETTLE_SAFE_SPOT_COUNT", "APPROVE_SAFE_CLOSE")
                .contains("START_COUNT");
    }

    /**
     * 実査の意味は「次に数えたとき帳簿がその額になっている」に尽きる。
     * 同じ月のうちにもう一度数えられること（＝期間が使えるままであること）も同時に固定する。
     */
    @Test
    void theBookEqualsWhatWasCountedAndTheSafeStaysCountableTheSameMonth() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-again", 900);
        grantFundCapability(setup.adminId());
        spotSettle(setup.sessionId(), setup.adminId(), "spot-again-settle")
                .andExpect(status().isOk());

        clock.set(Instant.parse("2026-08-20T01:00:00Z"));   // 同じ月の別の日にもう一度数える
        UUID second = startCount("SAFE_RESERVE", setup.counterId(), "spot-again-restart");
        assertThat(jdbc.queryForObject("SELECT frozen_expected_total FROM cash_count_sessions "
                + "WHERE id=?::uuid", Long.class, second.toString())).isEqualTo(900L);
        // 900 が帳簿どおりなら 1 回目の申告で承認待ちへ進む（不一致なら RECOUNT_SECOND になる）
        submitAttempt(second, setup.counterId(), "spot-again-attempt", vector(0, 0, 0, 1, 4, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
    }

    /**
     * 実査の一番大事な性質: <b>数えた後もその日の商売が続けられる</b>。
     * 月次締めを流用していたら、締めた瞬間その月の残り日数の金庫の収付が全部 409 になっていた。
     */
    @Test
    void theSafeStillTakesMoneyOnTheSameDayAfterASpotCount() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-writable", 900);
        grantFundCapability(setup.adminId());
        spotSettle(setup.sessionId(), setup.adminId(), "spot-writable-settle")
                .andExpect(status().isOk());

        // 銀行から 1 万円入れる —— 実査の直後、同じ日、同じ期間の中で
        mvc.perform(post("/cash-control/safe/external-cash")
                        .header("Idempotency-Key", unique("spot-writable-in"))
                        .requestAttr("operatorId", setup.adminId()).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"direction\":\"IN\",\"source\":\"BANK\","
                                + "\"externalReference\":\"spot-writable\","
                                + "\"reason\":\"実査の後の入金\",\"pin\":\"1234\","
                                + "\"denominations\":" + vector(1, 0, 0, 0, 0, 0, 0, 0, 0) + "}"))
                .andExpect(status().isCreated());

        // 帳簿は 900（実査で合わせた額）＋ 10,000
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                + "WHERE event_type='BANK_TO_SAFE_IN'", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForMap("SELECT state,period_start,period_end "
                        + "FROM cash_control_periods WHERE account_code='SAFE_RESERVE' "
                        + "ORDER BY period_end DESC LIMIT 1"))
                .containsEntry("state", "OPEN")
                .containsEntry("period_end", java.sql.Date.valueOf(LocalDate.of(2026, 8, 31)));
    }

    /** 差異ゼロなら帳簿を動かすイベントを作らない（DB の ck_spot_adjustment_presence と同じ約束） */
    @Test
    void spotCountWithoutVarianceWritesNoAdjustment() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-exact", 1000);
        grantFundCapability(setup.adminId());
        int eventsBefore = count("cash_events");

        spotSettle(setup.sessionId(), setup.adminId(), "spot-exact-settle")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.variance").value(0))
                .andExpect(jsonPath("$.adjustmentEventId").doesNotExist());

        assertThat(count("cash_events")).isEqualTo(eventsBefore);
        assertThat(count("cash_spot_counts")).isEqualTo(1);
    }

    /** 同じ点検セッションから二度確定させない（二重計上は現金がその場で狂う） */
    @Test
    void theSameCountSessionCannotBeSettledAsASpotCountTwice() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-twice", 900);
        grantFundCapability(setup.adminId());
        spotSettle(setup.sessionId(), setup.adminId(), "spot-twice-settle")
                .andExpect(status().isOk());
        int events = count("cash_events");

        spotSettle(setup.sessionId(), setup.adminId(), "spot-twice-again")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_NOT_WRITABLE"));

        assertThat(count("cash_events")).isEqualTo(events);
        assertThat(count("cash_spot_counts")).isEqualTo(1);
    }

    /**
     * 月をまたいだ実査は確定させない。翌月の日付の調整が前月の期間へ入り、しかも実査は
     * 締めないので前月が開いたまま残る。月をまたいで確定してよいのは月次確定のほうだけ。
     */
    @Test
    void aSpotCountCannotBeSettledAfterItsPeriodHasEnded() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-late", 900);
        grantFundCapability(setup.adminId());
        int events = count("cash_events");

        clock.set(Instant.parse("2026-09-01T01:00:00Z"));   // 期間（8月）を過ぎた日
        spotSettle(setup.sessionId(), setup.adminId(), "spot-late-settle")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_NOT_WRITABLE"));

        assertThat(count("cash_events")).isEqualTo(events);
        assertThat(count("cash_spot_counts")).isZero();
    }

    /** 帳簿の金額を動かす操作なので現金管理権限が要る（ADMIN だけでは通さない） */
    @Test
    void spotCountRequiresTheCashFundCapability() throws Exception {
        clock.set(Instant.parse("2026-08-14T01:00:00Z"));
        NormalSafe setup = normalSafe("spot-cap", 900);
        int events = count("cash_events");

        spotSettle(setup.sessionId(), setup.adminId(), "spot-cap-settle")
                .andExpect(status().isForbidden());

        assertThat(count("cash_events")).isEqualTo(events);
        assertThat(count("cash_spot_counts")).isZero();
    }

    @Test
    void envelopeProofMustBeExactAndWellFormed() throws Exception {
        NormalSafe setup = normalSafeWithOneEnvelope("proof");
        assertFinalizeFailure(setup, "proof-missing", List.of(),
                "CASH_SAFE_ENVELOPE_SET_CHANGED", 409);
        assertFinalizeFailure(setup, "proof-extra",
                List.of(Map.entry(setup.envelopeId(), setup.sealNo()), Map.entry(999999L, "EXTRA")),
                "CASH_SAFE_ENVELOPE_SET_CHANGED", 409);
        assertFinalizeFailure(setup, "proof-wrong-seal",
                List.of(Map.entry(setup.envelopeId(), "WRONG")),
                "CASH_SAFE_ENVELOPE_SET_CHANGED", 409);
        assertFinalizeFailure(setup, "proof-duplicate-id",
                List.of(Map.entry(setup.envelopeId(), setup.sealNo()),
                        Map.entry(setup.envelopeId(), "ANOTHER")),
                "CASH_SAFE_ENVELOPE_PROOF_INVALID", 422);
        assertFinalizeFailure(setup, "proof-duplicate-seal",
                List.of(Map.entry(setup.envelopeId(), setup.sealNo()),
                        Map.entry(999999L, setup.sealNo())),
                "CASH_SAFE_ENVELOPE_PROOF_INVALID", 422);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                + "WHERE count_session_id=?", Integer.class, setup.sessionId())).isZero();
        assertThat(count("cash_close_envelope_verifications")).isZero();
    }

    @Test
    void mismatchCreatesOnlyOpenCaseAndRequiresFutureReview() throws Exception {
        NormalSafe setup = normalSafe("mismatch", 900);
        assertFinalizeFailure(setup, "mismatch-no-review", List.of(),
                "CASH_SAFE_REVIEW_INVALID", 422);
        assertFinalizeFailure(setup, "mismatch-past", List.of(),
                "CASH_SAFE_REVIEW_INVALID", 422, "2026-08-30T23:59:59Z");
        String review = "2026-09-10T09:00:00+09:00";
        String response = finalizeSafe(setup, "mismatch-ok", List.of(), review,
                "月末差異を調査継続", "1234").andExpect(status().isOk())
                .andExpect(jsonPath("$.closeState").value("CLOSED_WITH_OPEN_VARIANCE"))
                .andReturn().getResponse().getContentAsString();
        long closeId = objectMapper.readTree(response).path("closeVersionId").asLong();
        assertThat(jdbc.queryForMap("SELECT state,frozen_expected_total,initial_actual_total,"
                        + "original_variance,settlement_total,final_actual_total,final_difference,"
                        + "next_opening_total,loose_cash_total FROM cash_close_versions WHERE id=?",
                closeId)).containsEntry("state", "CLOSED_WITH_OPEN_VARIANCE")
                .containsEntry("frozen_expected_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("initial_actual_total", java.math.BigDecimal.valueOf(900))
                .containsEntry("original_variance", java.math.BigDecimal.valueOf(-100))
                .containsEntry("settlement_total", java.math.BigDecimal.ZERO)
                .containsEntry("final_actual_total", java.math.BigDecimal.valueOf(900))
                .containsEntry("final_difference", java.math.BigDecimal.valueOf(-100))
                .containsEntry("next_opening_total", java.math.BigDecimal.valueOf(900))
                .containsEntry("loose_cash_total", java.math.BigDecimal.valueOf(900));
        assertThat(jdbc.queryForMap("SELECT account_code,kind,status,original_expected,"
                        + "initial_actual,original_variance,next_review_at FROM cash_variance_cases "
                        + "WHERE close_version_id=?", closeId))
                .containsEntry("account_code", "SAFE_RESERVE")
                .containsEntry("kind", "SHORTAGE").containsEntry("status", "OPEN")
                .containsEntry("original_expected", java.math.BigDecimal.valueOf(1000))
                .containsEntry("initial_actual", java.math.BigDecimal.valueOf(900))
                .containsEntry("original_variance", java.math.BigDecimal.valueOf(-100));
        assertThat(count("cash_variance_case_actions")).isZero();
        assertThat(count("cash_variance_settlements")).isZero();
        assertThat(count("cash_events")).isZero();
        assertThat(count("cash_postings")).isZero();
    }

    @Test
    void baselineCloseUsesTruthfulCompositeAndRejectsReview() throws Exception {
        long admin = insertOperator("baseline-final-admin", "ADMIN", "1234");
        grantFundCapability(admin);
        long purchase = insertOperator("baseline-final-purchase", "OPERATOR", "1234");
        long petty = insertOperator("baseline-final-petty", "OPERATOR", "1234");
        startBaseline(admin, purchase, petty, "baseline-final");
        closeBaselineDrawer("PURCHASE_DRAWER", purchase, "baseline-final-purchase");
        closeBaselineDrawer("PETTY_CASH", petty, "baseline-final-petty");
        UUID session = terminalSafeCount(purchase, "baseline-final-safe", true);
        NormalSafe setup = new NormalSafe(admin, purchase, session, 0, "");
        assertFinalizeFailure(setup, "baseline-review", List.of(),
                "CASH_SAFE_REVIEW_INVALID", 422, "2026-09-02T00:00:00Z");

        String response = finalizeSafe(setup, "baseline-finalize", List.of(), null,
                "初期 SAFE 基準確定", "1234").andExpect(status().isOk())
                .andExpect(jsonPath("$.closeState").value("BASELINE_CLOSED"))
                .andReturn().getResponse().getContentAsString();
        long closeId = objectMapper.readTree(response).path("closeVersionId").asLong();
        Map<String, Object> close = jdbc.queryForMap("SELECT opening_total,frozen_expected_total,"
                + "initial_actual_total,original_variance,final_difference,next_opening_total,"
                + "loose_cash_total,approved_by_operator_id FROM cash_close_versions WHERE id=?", closeId);
        assertThat(close).containsEntry("opening_total", java.math.BigDecimal.ZERO)
                .containsEntry("frozen_expected_total", null)
                .containsEntry("initial_actual_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("original_variance", null).containsEntry("final_difference", null)
                .containsEntry("next_opening_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("loose_cash_total", java.math.BigDecimal.valueOf(1000))
                .containsEntry("approved_by_operator_id", admin);
        assertThat(count("cash_action_approvals")).isEqualTo(1); // baseline-start only
    }

    @Test
    void currentAdminOwnPinIsRequiredEvenForReplay() throws Exception {
        NormalSafe setup = normalSafe("auth", 1000);
        long fundOnly = insertOperator("auth-fund-only", "OPERATOR", "1234");
        grantFundCapability(fundOnly);
        finalizeSafe(new NormalSafe(fundOnly, setup.counterId(), setup.sessionId(), 0, ""),
                "auth-fund", List.of(), null, "権限確認", "1234")
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE "
                + "count_session_id=?", Integer.class, setup.sessionId())).isZero();
        finalizeSafe(setup, "auth-wrong-pin", List.of(), null, "権限確認", "9999")
                .andExpect(status().isUnauthorized());
        jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", setup.adminId());
        finalizeSafe(setup, "auth-inactive", List.of(), null, "権限確認", "1234")
                .andExpect(status().isUnauthorized());
        jdbc.update("UPDATE operators SET active=TRUE,role='OPERATOR' WHERE id=?", setup.adminId());
        finalizeSafe(setup, "auth-downgraded", List.of(), null, "権限確認", "1234")
                .andExpect(status().isForbidden());
        jdbc.update("UPDATE operators SET role='ADMIN' WHERE id=?", setup.adminId());
        long lockedAdmin = insertOperator("auth-locked-admin", "ADMIN", "1234");
        NormalSafe lockedSetup = new NormalSafe(lockedAdmin, setup.counterId(),
                setup.sessionId(), 0, "");
        for (int attempt = 0; attempt < 4; attempt++) {
            finalizeSafe(lockedSetup, "auth-lock-" + attempt, List.of(), null,
                    "権限確認", "9999").andExpect(status().isUnauthorized());
        }
        finalizeSafe(lockedSetup, "auth-lock-final", List.of(), null,
                "権限確認", "9999").andExpect(status().isUnauthorized());
        finalizeSafe(lockedSetup, "auth-lock-correct", List.of(), null,
                "権限確認", "1234").andExpect(status().isTooManyRequests());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE "
                + "count_session_id=?", Integer.class, setup.sessionId())).isZero();
        String key = "auth-replay";
        String first = finalizeSafe(setup, key, List.of(), null, "権限確認", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        finalizeSafe(setup, key, List.of(), null, "権限確認", "9999")
                .andExpect(status().isUnauthorized());
        String replay = finalizeSafe(setup, key, List.of(), null, "権限確認", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(objectMapper.readTree(replay).path("closeVersionId").asLong())
                .isEqualTo(objectMapper.readTree(first).path("closeVersionId").asLong());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE "
                + "count_session_id=?", Integer.class, setup.sessionId())).isEqualTo(1);
    }

    @Test
    void monthEndSafeCanBeFinalizedNextMonthAndReplayDoesNotDuplicateTheClose()
            throws Exception {
        NormalSafe setup = normalSafe("late-finalize", 1000);
        clock.set(MONTH_END.plusDays(1).atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        String key = "late-finalize-key";
        String first = finalizeSafe(setup, key, List.of(), null,
                        "前月末 SAFE の翌月確定", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closeState").value("CLOSED_OK"))
                .andReturn().getResponse().getContentAsString();
        long closeId = objectMapper.readTree(first).path("closeVersionId").asLong();
        assertThat(jdbc.queryForMap("SELECT period.period_end,close.closed_at "
                        + "FROM cash_close_versions close JOIN cash_control_periods period "
                        + "ON period.id=close.period_id WHERE close.id=?", closeId))
                .containsEntry("period_end", java.sql.Date.valueOf(MONTH_END));

        clock.set(MONTH_END.plusDays(2).atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        String replay = finalizeSafe(setup, key, List.of(), null,
                        "前月末 SAFE の翌月確定", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(replay).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                + "WHERE count_session_id=?", Integer.class, setup.sessionId())).isOne();
    }

    @Test
    void custodyHorizonChangeNeverRefreezesSession() throws Exception {
        NormalSafe setup = normalSafe("horizon", 1000);
        Long frozen = jdbc.queryForObject("SELECT frozen_custody_seq FROM cash_count_sessions "
                + "WHERE id=?", Long.class, setup.sessionId());
        clock.set(MONTH_END.plusDays(1).atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        jdbc.update("UPDATE cash_restricted_custody_state SET last_custody_seq=last_custody_seq+1");
        assertFinalizeFailure(setup, "horizon-finalize", List.of(),
                "CASH_SAFE_ENVELOPE_SET_CHANGED", 409);
        assertThat(jdbc.queryForObject("SELECT frozen_custody_seq FROM cash_count_sessions "
                + "WHERE id=?", Long.class, setup.sessionId())).isEqualTo(frozen);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE "
                + "count_session_id=?", Integer.class, setup.sessionId())).isZero();
    }

    @Test
    void canonicalReplayNormalizesProofOrderAndReviewOffsetAndRejectsChanges() throws Exception {
        NormalSafe setup = normalSafeWithTwoEnvelopes("canonical", 900);
        List<Map.Entry<Long, String>> reverse = List.of(
                Map.entry(setup.secondEnvelopeId(), setup.secondSealNo()),
                Map.entry(setup.envelopeId(), setup.sealNo()));
        String key = "canonical-key";
        String first = finalizeSafe(setup, key, reverse, "2026-09-10T09:00:00+09:00",
                "  継続調査  ", "1234").andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        List<Map.Entry<Long, String>> ordered = List.of(
                Map.entry(setup.envelopeId(), setup.sealNo()),
                Map.entry(setup.secondEnvelopeId(), setup.secondSealNo()));
        String replay = finalizeSafe(setup, key, ordered, "2026-09-10T00:00:00Z",
                "継続調査", "1234").andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(objectMapper.readTree(replay).path("closeVersionId").asLong())
                .isEqualTo(objectMapper.readTree(first).path("closeVersionId").asLong());
        var beanFactory = new org.springframework.beans.factory.support.DefaultListableBeanFactory();
        beanFactory.registerSingleton("cashSafeReplayClock", clock);
        CashClosingTransactionService fresh = new CashClosingTransactionService(
                cashControl, closingRepository, environment, beanFactory.getBeanProvider(Clock.class));
        CashClosingRequests.SafeFinalize command = objectMapper.readValue(
                safeFinalizeBody(ordered, "2026-09-10T00:00:00Z", "継続調査", "1234"),
                CashClosingRequests.SafeFinalize.class);
        MockHttpServletRequest freshRequest = new MockHttpServletRequest();
        freshRequest.setAttribute("operatorId", setup.adminId());
        freshRequest.setAttribute("role", "ADMIN");
        assertThat(fresh.finalizeSafe(setup.sessionId(), key, command, freshRequest).closeVersionId())
                .isEqualTo(objectMapper.readTree(first).path("closeVersionId").asLong());
        finalizeSafe(setup, key, ordered, "2026-09-10T00:00:00Z",
                "変更理由", "1234").andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE "
                + "count_session_id=?", Integer.class, setup.sessionId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_envelope_verifications",
                Integer.class)).isEqualTo(2);
    }

    @Test
    void drawerPrerequisitesRejectIncompleteOutstandingAndPendingCustody() throws Exception {
        long admin = insertOperator("prereq-admin", "ADMIN", "1234");
        long counter = insertOperator("prereq-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("prereq-baseline"));
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?)",
                MONTH_END, MONTH_END, latestClose("PURCHASE_DRAWER"));
        assertSafeStartFailure(counter, "prereq-open", "CASH_SAFE_DAILY_CLOSE_INCOMPLETE");

        resetCashFacts();
        admin = insertOperator("prereq-order-admin", "ADMIN", "1234");
        counter = insertOperator("prereq-order-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("prereq-order-baseline"));
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (?,?::date + time '11:00','未引渡客','担当',1,1000,0,"
                        + "'PURCHASE','PRINTED','CASH',0)",
                990000 + SEQUENCE.incrementAndGet(), MONTH_END);
        assertSafeStartFailure(counter, "prereq-order", "CASH_SAFE_DAILY_CLOSE_INCOMPLETE");

        resetCashFacts();
        admin = insertOperator("prereq-pending-admin", "ADMIN", "1234");
        counter = insertOperator("prereq-pending-counter", "OPERATOR", "1234");
        long incoming = insertOperator("prereq-pending-incoming", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("prereq-pending-baseline"));
        long outgoing = admin;
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", outgoing);
        new org.springframework.transaction.support.TransactionTemplate(transactionManager)
                .executeWithoutResult(status -> {
                    UUID handover = jdbc.queryForObject("INSERT INTO cash_custody_handovers("
                                    + "account_code,outgoing_operator_id,proposed_incoming_operator_id,"
                                    + "reason,idempotency_key) VALUES ('PETTY_CASH',?,?,?,?) RETURNING id",
                            UUID.class, outgoing, incoming, "月末未完了",
                            unique("prereq-handover"));
                    jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=? "
                            + "WHERE account_code='PETTY_CASH'", handover);
                });
        assertSafeStartFailure(counter, "prereq-pending", "CUSTODY_HANDOVER_PENDING");
    }

    @Test
    void terminalPurchaseDrawerStillRejectsNewOutstandingOrderAtStartAndFinalize() throws Exception {
        long admin = insertOperator("terminal-order-start-admin", "ADMIN", "1234");
        long purchase = insertOperator("terminal-order-start-purchase", "OPERATOR", "1234");
        long counter = insertOperator("terminal-order-start-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("terminal-order-start-baseline"));
        terminalDrawerExact("PURCHASE_DRAWER", purchase, "terminal-order-start-purchase");
        insertOutstandingPurchase("terminal-order-start");
        CashFactsSnapshot beforeStart = cashFactsSnapshot();

        assertSafeStartFailure(counter, "terminal-order-start", "CASH_SAFE_DAILY_CLOSE_INCOMPLETE");
        assertThat(cashFactsSnapshot()).isEqualTo(beforeStart);

        resetCashFacts();
        admin = insertOperator("terminal-order-finalize-admin", "ADMIN", "1234");
        purchase = insertOperator("terminal-order-finalize-purchase", "OPERATOR", "1234");
        counter = insertOperator("terminal-order-finalize-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("terminal-order-finalize-baseline"));
        terminalDrawerExact("PURCHASE_DRAWER", purchase, "terminal-order-finalize-purchase");
        UUID safeSession = terminalSafeAmount(counter, "terminal-order-finalize-safe", 1000);
        insertOutstandingPurchase("terminal-order-finalize");
        NormalSafe setup = new NormalSafe(admin, counter, safeSession, 0, "");
        CashFactsSnapshot beforeFinalize = cashFactsSnapshot();

        assertFinalizeFailure(setup, "terminal-order-finalize", List.of(),
                "CASH_SAFE_DAILY_CLOSE_INCOMPLETE", 409);
        assertThat(cashFactsSnapshot()).isEqualTo(beforeFinalize);
    }

    @Test
    void terminalSafeReloadRevokesAdminFinalizeWhenPrerequisitesDrift() throws Exception {
        for (String scenario : List.of("PENDING_CUSTODY", "OUTSTANDING_ORDER", "DRAWER_INCOMPLETE")) {
            resetCashFacts();
            NormalSafe setup = normalSafe("terminal-drift-" + scenario.toLowerCase(), 1000);
            if (scenario.equals("PENDING_CUSTODY")) {
                long incoming = insertOperator("terminal-drift-incoming", "OPERATOR", "1234");
                jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                        + "WHERE account_code='PETTY_CASH'", setup.adminId());
                new org.springframework.transaction.support.TransactionTemplate(transactionManager)
                        .executeWithoutResult(status -> {
                            UUID handover = jdbc.queryForObject("INSERT INTO cash_custody_handovers("
                                            + "account_code,outgoing_operator_id,"
                                            + "proposed_incoming_operator_id,reason,idempotency_key) "
                                            + "VALUES ('PETTY_CASH',?,?,?,?) RETURNING id",
                                    UUID.class, setup.adminId(), incoming, "終端後引継ぎ",
                                    unique("terminal-drift-handover"));
                            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=? "
                                    + "WHERE account_code='PETTY_CASH'", handover);
                        });
            } else if (scenario.equals("OUTSTANDING_ORDER")) {
                insertOutstandingPurchase("terminal-drift-order");
            } else {
                jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,"
                                + "cadence,state,opened_from_close_version_id) VALUES "
                                + "('PETTY_CASH',?,?,'DAILY','OPEN',?)",
                        MONTH_END, MONTH_END, latestClose("PETTY_CASH"));
            }

            assertTerminalSafeBlindWithoutFinalizeAction(setup);
            CashFactsSnapshot before = cashFactsSnapshot();
            String code = scenario.equals("PENDING_CUSTODY")
                    ? "CUSTODY_HANDOVER_PENDING" : "CASH_SAFE_DAILY_CLOSE_INCOMPLETE";
            assertFinalizeFailure(setup, "terminal-drift-finalize-" + scenario.toLowerCase(),
                    List.of(), code, 409);
            assertThat(cashFactsSnapshot()).isEqualTo(before);
        }
    }

    @Test
    void pettyTerminalAndPurchaseNoCloseAreTruthfulSafePrerequisites() throws Exception {
        long admin = insertOperator("reverse-admin", "ADMIN", "1234");
        long petty = insertOperator("reverse-petty", "OPERATOR", "1234");
        long counter = insertOperator("reverse-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("reverse-baseline"));
        terminalDrawerExact("PETTY_CASH", petty, "reverse-petty");

        UUID session = terminalSafeAmount(counter, "reverse-safe", 1000);
        NormalSafe setup = new NormalSafe(admin, counter, session, 0, "");
        assertThat(account(workspace(admin, "ADMIN"), "SAFE_RESERVE").path("allowedActions")
                .toString()).contains("APPROVE_SAFE_CLOSE");
        finalizeSafe(setup, "reverse-finalize", List.of(), null,
                "小口日結・仕入無取引", "1234").andExpect(status().isOk());
    }

    @Test
    void differentHeadersSerializeToOneCompleteGraph() throws Exception {
        NormalSafe setup = normalSafe("race", 1000);
        var pool = Executors.newFixedThreadPool(2);
        try {
            Callable<Integer> first = () -> finalizeSafe(setup, "race-a", List.of(), null,
                    "同時確定", "1234").andReturn().getResponse().getStatus();
            Callable<Integer> second = () -> finalizeSafe(setup, "race-b", List.of(), null,
                    "同時確定", "1234").andReturn().getResponse().getStatus();
            var results = pool.invokeAll(List.of(first, second)).stream().map(future -> {
                try { return future.get(); } catch (Exception exception) {
                    throw new AssertionError(exception);
                }
            }).sorted().toList();
            assertThat(results).containsExactly(200, 409);
        } finally {
            pool.shutdownNow();
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE "
                + "count_session_id=?", Integer.class, setup.sessionId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods WHERE "
                + "account_code='SAFE_RESERVE' AND active_close_version_id IS NOT NULL",
                Integer.class)).isEqualTo(2); // prior baseline + one operational close
    }

    @Test
    void triggerFailpointsRollbackWholeGraphAndSameKeyRetrySucceeds() throws Exception {
        for (String stage : List.of("CLOSE_AFTER", "CASE_AFTER", "VERIFY_FIRST",
                "VERIFY_MIDDLE", "VERIFY_LAST", "PERIOD_BEFORE", "PERIOD_AFTER", "DEFERRED")) {
            resetCashFacts();
            FailFixture fixture = stage.startsWith("VERIFY")
                    ? normalSafeWithThreeEnvelopes("fail-" + stage.toLowerCase(), 1000)
                    : new FailFixture(stage.equals("CASE_AFTER")
                            ? normalSafe("fail-case", 900) : normalSafe("fail-" + stage.toLowerCase(), 1000),
                            List.of());
            String review = stage.equals("CASE_AFTER") ? "2026-09-10T00:00:00Z" : null;
            CashFactsSnapshot before = cashFactsSnapshot();
            installFailpoint(stage, fixture.proofs());
            String key = "retry-" + stage.toLowerCase();
            String body = finalizeSafe(fixture.setup(), key, fixture.proofs(), review,
                    "障害時原子性", "1234").andExpect(status().is5xxServerError())
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).doesNotContain("cash_close_versions")
                    .doesNotContain("cash_variance_cases").doesNotContain("SQL");
            assertThat(cashFactsSnapshot()).isEqualTo(before);
            dropFailpoint();
            finalizeSafe(fixture.setup(), key, fixture.proofs(), review,
                    "障害時原子性", "1234").andExpect(status().isOk());
        }
    }

    private record NormalSafe(long adminId, long counterId, UUID sessionId,
                              long envelopeId, String sealNo,
                              long secondEnvelopeId, String secondSealNo) {
        NormalSafe(long adminId, long counterId, UUID sessionId,
                   long envelopeId, String sealNo) {
            this(adminId, counterId, sessionId, envelopeId, sealNo, 0, "");
        }
    }

    private record FailFixture(NormalSafe setup, List<Map.Entry<Long, String>> proofs) { }

    private record CashFactsSnapshot(List<Map<String, Object>> accountStates,
                                     Map<String, Object> restrictedCustody,
                                     List<Map<String, Object>> periods,
                                     Map<String, Integer> factCounts) { }

    private NormalSafe normalSafe(String prefix, long actual) throws Exception {
        long admin = insertOperator(prefix + "-admin", "ADMIN", "1234");
        long counter = insertOperator(prefix + "-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        UUID session = terminalSafeAmount(counter, prefix + "-safe", actual);
        return new NormalSafe(admin, counter, session, 0, "");
    }

    private NormalSafe normalSafeWithOneEnvelope(String prefix) throws Exception {
        long admin = insertOperator(prefix + "-admin", "ADMIN", "1234");
        long purchase = insertOperator(prefix + "-purchase", "OPERATOR", "1234");
        long counter = insertOperator(prefix + "-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        String seal = "SAFE-" + prefix.toUpperCase(java.util.Locale.ROOT);
        long envelope = terminalDrawerOverage("PURCHASE_DRAWER", purchase, admin,
                seal, prefix + "-purchase");
        UUID session = terminalSafeAmount(counter, prefix + "-safe", 1000);
        return new NormalSafe(admin, counter, session, envelope, seal);
    }

    private NormalSafe normalSafeWithTwoEnvelopes(String prefix, long actual) throws Exception {
        long admin = insertOperator(prefix + "-admin", "ADMIN", "1234");
        long purchase = insertOperator(prefix + "-purchase", "OPERATOR", "1234");
        long petty = insertOperator(prefix + "-petty", "OPERATOR", "1234");
        long counter = insertOperator(prefix + "-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        String firstSeal = "SAFE-" + prefix.toUpperCase(java.util.Locale.ROOT) + "-P";
        String secondSeal = "SAFE-" + prefix.toUpperCase(java.util.Locale.ROOT) + "-T";
        long first = terminalDrawerOverage("PURCHASE_DRAWER", purchase, admin,
                firstSeal, prefix + "-purchase");
        long second = terminalDrawerOverage("PETTY_CASH", petty, admin,
                secondSeal, prefix + "-petty");
        UUID session = terminalSafeAmount(counter, prefix + "-safe", actual);
        if (first < second) {
            return new NormalSafe(admin, counter, session, first, firstSeal, second, secondSeal);
        }
        return new NormalSafe(admin, counter, session, second, secondSeal, first, firstSeal);
    }

    private FailFixture normalSafeWithThreeEnvelopes(String prefix, long actual) throws Exception {
        long admin = insertOperator(prefix + "-admin", "ADMIN", "1234");
        long purchase = insertOperator(prefix + "-purchase", "OPERATOR", "1234");
        long counter = insertOperator(prefix + "-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        List<Map.Entry<Long, String>> proofs = new java.util.ArrayList<>();
        for (int day : List.of(29, 30, 31)) {
            LocalDate date = LocalDate.of(2026, 8, day);
            String seal = "SAFE-" + prefix.toUpperCase(java.util.Locale.ROOT) + "-" + day;
            proofs.add(Map.entry(terminalDrawerOverage("PURCHASE_DRAWER", purchase, admin,
                    seal, prefix + "-purchase-" + day, date), seal));
        }
        clock.set(MONTH_END.atStartOfDay(ZoneOffset.UTC).toInstant());
        UUID session = terminalSafeAmount(counter, prefix + "-safe", actual);
        proofs.sort(Map.Entry.comparingByKey());
        return new FailFixture(new NormalSafe(admin, counter, session, 0, ""), List.copyOf(proofs));
    }

    private UUID terminalSafeCount(long counter, String prefix, boolean baseline) throws Exception {
        UUID session = startCount("SAFE_RESERVE", counter, prefix + "-start");
        String oneThousand = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        var first = submitAttempt(session, counter, prefix + "-attempt-1", oneThousand);
        if (baseline) {
            first.andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
            submitAttempt(session, counter, prefix + "-attempt-2", oneThousand)
                    .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        } else {
            first.andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        }
        return session;
    }

    private UUID terminalSafeAmount(long counter, String prefix, long amount) throws Exception {
        UUID session = startCount("SAFE_RESERVE", counter, prefix + "-start");
        String denominations = amount == 1000
                ? vector(0, 0, 1, 0, 0, 0, 0, 0, 0)
                : amount == 900 ? vector(0, 0, 0, 1, 4, 0, 0, 0, 0)
                : throwUnsupportedAmount(amount);
        var first = submitAttempt(session, counter, prefix + "-attempt-1", denominations);
        if (amount == 1000) {
            first.andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        } else {
            first.andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
            submitAttempt(session, counter, prefix + "-attempt-2", denominations)
                    .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        }
        return session;
    }

    private String throwUnsupportedAmount(long amount) {
        throw new IllegalArgumentException("Unsupported test amount " + amount);
    }

    private long terminalDrawerOverage(String accountCode, long custodian, long admin,
                                       String sealNo, String prefix) throws Exception {
        return terminalDrawerOverage(accountCode, custodian, admin, sealNo, prefix, MONTH_END);
    }

    private long terminalDrawerOverage(String accountCode, long custodian, long admin,
                                       String sealNo, String prefix, LocalDate businessDate) throws Exception {
        clock.set(businessDate.atStartOfDay(ZoneOffset.UTC).toInstant());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code=?", custodian, accountCode);
        long sourceClose = latestClose(accountCode);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES (?,?,?,'DAILY','OPEN',?)",
                accountCode, businessDate, businessDate, sourceClose);
        UUID session = startCount(accountCode, custodian, prefix + "-start");
        String elevenHundred = vector(0, 0, 1, 0, 1, 0, 0, 0, 0);
        submitAttempt(session, custodian, prefix + "-attempt-1", elevenHundred)
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        submitAttempt(session, custodian, prefix + "-attempt-2", elevenHundred)
                .andExpect(jsonPath("$.nextTask").value("VARIANCE_SETTLEMENT_REQUIRED"));
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        mvc.perform(post("/cash-control/count-sessions/{sessionId}/variance-settlement", session)
                        .header("Idempotency-Key", unique(prefix + "-settlement"))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"settlementDenominations\":" + movement
                                + ",\"finalDenominations\":" + finalVector
                                + ",\"sealNo\":\"" + sealNo
                                + "\",\"reason\":\"月末過剰封印\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk());
        return jdbc.queryForObject("SELECT id FROM restricted_cash_envelopes WHERE seal_no=?",
                Long.class, sealNo);
    }

    private void terminalDrawerExact(String accountCode, long custodian, String prefix)
            throws Exception {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code=?", custodian, accountCode);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES (?,?,?,'DAILY','OPEN',?)",
                accountCode, MONTH_END, MONTH_END, latestClose(accountCode));
        UUID session = startCount(accountCode, custodian, prefix + "-start");
        submitAttempt(session, custodian, prefix + "-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
    }

    private void insertOutstandingPurchase(String prefix) {
        jdbc.update("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (?,?::date + time '11:00','未引渡客','担当',1,1000,0,"
                        + "'PURCHASE','PRINTED','CASH',0)",
                990000 + SEQUENCE.incrementAndGet(), MONTH_END);
    }

    private void assertTerminalSafeBlindWithoutFinalizeAction(NormalSafe setup) throws Exception {
        JsonNode ordinarySafe = account(workspace(setup.counterId(), "OPERATOR"), "SAFE_RESERVE");
        assertThat(ordinarySafe.path("nextTask").asText())
                .isEqualTo("SAFE_ADMIN_APPROVAL_REQUIRED");
        assertThat(ordinarySafe.path("activeCountSession").path("sessionId").asText())
                .isEqualTo(setup.sessionId().toString());
        assertThat(ordinarySafe.path("allowedActions").toString())
                .doesNotContain("APPROVE_SAFE_CLOSE")
                .doesNotContain("SUBMIT_COUNT")
                .doesNotContain("CANCEL_COUNT")
                .doesNotContain("ADJUDICATE_COUNT");
        assertThat(ordinarySafe.has("expectedTotal")).isFalse();
        assertThat(ordinarySafe.has("actualTotal")).isFalse();
        assertThat(ordinarySafe.has("variance")).isFalse();

        JsonNode adminSafe = account(workspace(setup.adminId(), "ADMIN"), "SAFE_RESERVE");
        assertThat(adminSafe.path("nextTask").asText())
                .isEqualTo("SAFE_ADMIN_APPROVAL_REQUIRED");
        assertThat(adminSafe.path("activeCountSession").path("sessionId").asText())
                .isEqualTo(setup.sessionId().toString());
        assertThat(adminSafe.path("allowedActions").toString())
                .doesNotContain("APPROVE_SAFE_CLOSE");
    }

    private CashFactsSnapshot cashFactsSnapshot() {
        List<Map<String, Object>> accountStates = jdbc.queryForList("SELECT account_code,"
                + "last_event_seq,version,current_custodian_operator_id,pending_custody_handover_id "
                + "FROM cash_account_states ORDER BY account_code");
        Map<String, Object> restrictedCustody = jdbc.queryForMap("SELECT singleton_id,"
                + "last_custody_seq FROM cash_restricted_custody_state WHERE singleton_id=TRUE");
        List<Map<String, Object>> periods = jdbc.queryForList("SELECT id,account_code,period_start,"
                + "period_end,cadence,state,version,active_close_version_id,"
                + "opened_from_close_version_id FROM cash_control_periods "
                + "ORDER BY account_code,period_start,period_end,id");
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (String table : List.of("cash_control_periods", "cash_count_sessions",
                "cash_count_attempts", "cash_count_denomination_lines",
                "cash_count_session_actions", "cash_close_versions", "cash_variance_cases",
                "cash_variance_case_actions", "cash_variance_settlements",
                "restricted_cash_envelopes", "restricted_cash_envelope_actions",
                "cash_close_envelope_verifications", "cash_events",
                "cash_event_denomination_lines", "cash_postings",
                "cash_transfers", "cash_action_approvals", "cash_custody_handovers",
                "cash_custody_handover_actions")) {
            counts.put(table, count(table));
        }
        return new CashFactsSnapshot(accountStates, restrictedCustody, periods, counts);
    }

    private void installFailpoint(String stage, List<Map.Entry<Long, String>> proofs) {
        dropFailpoint();
        jdbc.execute("CREATE FUNCTION b6_failpoint() RETURNS trigger LANGUAGE plpgsql AS $$ "
                + "BEGIN RAISE EXCEPTION 'B6_FAILPOINT'; END $$");
        switch (stage) {
            case "CLOSE_AFTER" -> jdbc.execute("CREATE TRIGGER b6_failpoint_trigger AFTER INSERT "
                    + "ON cash_close_versions FOR EACH ROW EXECUTE FUNCTION b6_failpoint()");
            case "CASE_AFTER" -> jdbc.execute("CREATE TRIGGER b6_failpoint_trigger AFTER INSERT "
                    + "ON cash_variance_cases FOR EACH ROW EXECUTE FUNCTION b6_failpoint()");
            case "VERIFY_FIRST", "VERIFY_MIDDLE", "VERIFY_LAST" -> {
                int index = stage.equals("VERIFY_FIRST") ? 0
                        : stage.equals("VERIFY_MIDDLE") ? 1 : proofs.size() - 1;
                long envelopeId = proofs.get(index).getKey();
                jdbc.execute("CREATE TRIGGER b6_failpoint_trigger AFTER INSERT ON "
                        + "cash_close_envelope_verifications FOR EACH ROW WHEN "
                        + "(NEW.envelope_id=" + envelopeId + ") EXECUTE FUNCTION b6_failpoint()");
            }
            case "PERIOD_BEFORE" -> jdbc.execute("CREATE TRIGGER b6_failpoint_trigger BEFORE UPDATE "
                    + "ON cash_control_periods FOR EACH ROW WHEN (NEW.active_close_version_id IS NOT NULL "
                    + "AND OLD.active_close_version_id IS DISTINCT FROM NEW.active_close_version_id) "
                    + "EXECUTE FUNCTION b6_failpoint()");
            case "PERIOD_AFTER" -> jdbc.execute("CREATE TRIGGER b6_failpoint_trigger AFTER UPDATE "
                    + "ON cash_control_periods FOR EACH ROW WHEN (NEW.active_close_version_id IS NOT NULL "
                    + "AND OLD.active_close_version_id IS DISTINCT FROM NEW.active_close_version_id) "
                    + "EXECUTE FUNCTION b6_failpoint()");
            case "DEFERRED" -> jdbc.execute("CREATE CONSTRAINT TRIGGER b6_failpoint_trigger "
                    + "AFTER INSERT ON cash_close_versions DEFERRABLE INITIALLY DEFERRED "
                    + "FOR EACH ROW EXECUTE FUNCTION b6_failpoint()");
            default -> throw new IllegalArgumentException(stage);
        }
    }

    private void dropFailpoint() {
        for (String table : List.of("cash_close_versions", "cash_variance_cases",
                "cash_close_envelope_verifications", "cash_control_periods")) {
            jdbc.execute("DROP TRIGGER IF EXISTS b6_failpoint_trigger ON " + table);
        }
        jdbc.execute("DROP FUNCTION IF EXISTS b6_failpoint()");
    }

    private String safeFinalizeBody(List<Map.Entry<Long, String>> proofs,
                                    String nextReviewAt, String reason, String pin) {
        String envelopes = proofs.stream()
                .map(proof -> "{\"envelopeId\":" + proof.getKey()
                        + ",\"sealNo\":\"" + proof.getValue() + "\"}")
                .collect(java.util.stream.Collectors.joining(","));
        String review = nextReviewAt == null ? "" : ",\"nextReviewAt\":\"" + nextReviewAt + "\"";
        return "{\"envelopes\":[" + envelopes + "]" + review
                + ",\"reason\":\"" + reason + "\",\"pin\":\"" + pin + "\"}";
    }

    private org.springframework.test.web.servlet.ResultActions finalizeSafe(
            NormalSafe setup, String key, List<Map.Entry<Long, String>> proofs,
            String reviewAt, String reason, String pin) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/safe-finalize",
                        setup.sessionId())
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", setup.adminId()).requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(safeFinalizeBody(proofs, reviewAt, reason, pin)));
    }

    /** 実査の確定（V72）。月末確定と違い封印袋の照合も日結証跡も渡さない */
    private org.springframework.test.web.servlet.ResultActions spotSettle(
            UUID sessionId, long admin, String key) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/safe-spot-count", sessionId)
                .header("Idempotency-Key", unique(key))
                .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"金庫を数え直しました\",\"pin\":\"1234\"}"));
    }

    private void assertFinalizeFailure(NormalSafe setup, String key,
                                       List<Map.Entry<Long, String>> proofs,
                                       String code, int statusCode) throws Exception {
        assertFinalizeFailure(setup, key, proofs, code, statusCode, null);
    }

    private void assertFinalizeFailure(NormalSafe setup, String key,
                                       List<Map.Entry<Long, String>> proofs,
                                       String code, int statusCode, String reviewAt) throws Exception {
        finalizeSafe(setup, key, proofs, reviewAt, "SAFE 確認", "1234")
                .andExpect(status().is(statusCode)).andExpect(jsonPath("$.code").value(code));
    }

    private void startBaseline(long admin, long purchase, long petty, String prefix) throws Exception {
        mvc.perform(post("/cash-control/cutover/baseline-start")
                        .header("Idempotency-Key", unique(prefix + "-start"))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"purchaseCustodianOperatorId\":" + purchase
                                + ",\"pettyCustodianOperatorId\":" + petty
                                + ",\"reason\":\"SAFE baseline\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk());
    }

    private void closeBaselineDrawer(String account, long counter, String prefix) throws Exception {
        UUID session = startCount(account, counter, prefix + "-start");
        String oneThousand = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        submitAttempt(session, counter, prefix + "-attempt-1", oneThousand)
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        submitAttempt(session, counter, prefix + "-attempt-2", oneThousand)
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
    }

    private UUID startCount(String accountCode, long actor, String key) throws Exception {
        String response = mvc.perform(post("/cash-control/accounts/{accountCode}/count-sessions", accountCode)
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(objectMapper.readTree(response).path("sessionId").asText());
    }

    private void assertSafeStartFailure(long actor, String key, String code) throws Exception {
        int periods = count("cash_control_periods");
        int sessions = count("cash_count_sessions");
        mvc.perform(post("/cash-control/accounts/SAFE_RESERVE/count-sessions")
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(code));
        assertThat(count("cash_control_periods")).isEqualTo(periods);
        assertThat(count("cash_count_sessions")).isEqualTo(sessions);
    }

    private org.springframework.test.web.servlet.ResultActions submitAttempt(
            UUID sessionId, long actor, String key, String denominations) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":"
                                + denominations + "}"))
                .andExpect(status().isOk());
    }

    private JsonNode workspace(long actor, String role) throws Exception {
        String response = mvc.perform(get("/cash-control/workspace")
                        .requestAttr("operatorId", actor).requestAttr("role", role))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(response);
    }

    private JsonNode account(JsonNode workspace, String accountCode) {
        for (JsonNode account : workspace.path("accounts")) {
            if (accountCode.equals(account.path("accountCode").asText())) return account;
        }
        throw new AssertionError("Missing account " + accountCode);
    }

    private long latestClose(String accountCode) {
        return jdbc.queryForObject("SELECT active_close_version_id FROM cash_control_periods "
                + "WHERE account_code=? AND active_close_version_id IS NOT NULL "
                + "ORDER BY period_end DESC LIMIT 1", Long.class, accountCode);
    }

    private long insertOperator(String suffix, String role, String pin) {
        String login = unique("safe-" + suffix);
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('SAFE担当',?,?,TRUE,?) RETURNING id",
                Long.class, login, role, new BCryptPasswordEncoder().encode(pin));
    }

    private int count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class);
    }

    private void grantFundCapability(long operatorId) {
        String login = jdbc.queryForObject("SELECT login_code FROM operators WHERE id=?",
                String.class, operatorId);
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) "
                + "VALUES (?,'CASH_FUND_MANAGE','SAFE integration baseline only')", login);
    }

    private String vector(int yen10000, int yen5000, int yen1000, int yen500,
                          int yen100, int yen50, int yen10, int yen5, int yen1) {
        return "{\"yen10000\":" + yen10000 + ",\"yen5000\":" + yen5000
                + ",\"yen1000\":" + yen1000 + ",\"yen500\":" + yen500
                + ",\"yen100\":" + yen100 + ",\"yen50\":" + yen50
                + ",\"yen10\":" + yen10 + ",\"yen5\":" + yen5
                + ",\"yen1\":" + yen1 + "}";
    }

    private String unique(String prefix) {
        return prefix + "-" + SEQUENCE.incrementAndGet();
    }

    @TestConfiguration
    static class FixedClockConfiguration {
        @Bean
        @Primary
        MutableClock cashSafeClock() {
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
