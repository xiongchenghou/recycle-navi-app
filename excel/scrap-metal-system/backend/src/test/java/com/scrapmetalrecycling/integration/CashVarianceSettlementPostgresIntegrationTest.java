package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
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
import org.springframework.transaction.PlatformTransactionManager;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-variance-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(CashVarianceSettlementPostgresIntegrationTest.FixedClockConfiguration.class)
class CashVarianceSettlementPostgresIntegrationTest {

    private static final LocalDate BUSINESS_DATE = LocalDate.of(2026, 8, 31);
    private static final AtomicInteger SEQUENCE = new AtomicInteger();

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_variance_settlement")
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
        clock.set(BUSINESS_DATE.atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant());
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,"
                + "cash_action_approvals,slips,cash_custody_handover_actions,"
                + "cash_custody_handovers,cash_account_states,"
                + "cash_restricted_custody_state RESTART IDENTITY CASCADE");
        jdbc.update("INSERT INTO cash_account_states(account_code) SELECT account_code FROM cash_accounts");
        jdbc.update("INSERT INTO cash_restricted_custody_state(singleton_id) VALUES(TRUE)");
    }

    @Test
    void adminContextReturnsTheAcceptedVarianceFactsAndNoRetiredDenomination() throws Exception {
        long admin = insertOperator("context-admin", "ADMIN", "1234");
        long custodian = insertOperator("context-custodian", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(custodian,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "context-shortage");

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/variance-settlement-context",
                        sessionId)
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.accountCode").value("PURCHASE_DRAWER"))
                .andExpect(jsonPath("$.varianceKind").value("SHORTAGE"))
                .andExpect(jsonPath("$.expectedTotal").value(1000))
                .andExpect(jsonPath("$.actualTotal").value(900))
                .andExpect(jsonPath("$.absoluteVariance").value(100))
                .andExpect(jsonPath("$.acceptedDenominations.yen10000").value(0))
                .andExpect(jsonPath("$.acceptedDenominations.yen500").value(1))
                .andExpect(jsonPath("$.acceptedDenominations.yen100").value(4))
                .andExpect(jsonPath("$.acceptedDenominations.yen2000").doesNotExist())
                .andExpect(jsonPath("$.currentCustodian.operatorId").value(custodian))
                .andExpect(jsonPath("$.allowedActions[0]").value("SETTLE_VARIANCE"))
                .andExpect(jsonPath("$.blockingReason").doesNotExist());
    }

    @Test
    void varianceContextKeepsFactsButRemovesActionWhenFrozenEventSequenceIsStale() throws Exception {
        long admin = insertOperator("context-stale-admin", "ADMIN", "1234");
        long custodian = insertOperator("context-stale-custodian", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(custodian,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "context-overage");
        jdbc.update("UPDATE cash_account_states SET last_event_seq=last_event_seq+1 "
                + "WHERE account_code='PURCHASE_DRAWER'");

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/variance-settlement-context",
                        sessionId)
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.varianceKind").value("OVERAGE"))
                .andExpect(jsonPath("$.absoluteVariance").value(100))
                .andExpect(jsonPath("$.allowedActions").isEmpty())
                .andExpect(jsonPath("$.blockingReason").isNotEmpty());
    }

    @Test
    void varianceContextRejectsNonAdminEvenWhenTheyAreTheCurrentCustodian() throws Exception {
        long custodian = insertOperator("context-ordinary", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(custodian,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "context-forbidden");

        mvc.perform(get("/cash-control/count-sessions/{sessionId}/variance-settlement-context",
                        sessionId)
                        .requestAttr("operatorId", custodian).requestAttr("role", "OPERATOR"))
                .andExpect(status().isForbidden());
    }

    @Test
    void shortagePersistsExactVectorAndAuditGraph() throws Exception {
        long admin = insertOperator("shortage-admin", "ADMIN", "1234");
        long purchaseCustodian = insertOperator("shortage-purchase", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(purchaseCustodian,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "shortage");

        String response = mvc.perform(post(
                        "/cash-control/count-sessions/{sessionId}/variance-settlement", sessionId)
                        .header("Idempotency-Key", "shortage-settlement")
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(settlementBody(
                                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                                vector(0, 0, 0, 1, 5, 0, 0, 0, 0),
                                null, "  外部補填者  ", null, "  不足補填  ")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.closeVersionId").isNumber())
                .andExpect(jsonPath("$.varianceCaseId").isNumber())
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andReturn().getResponse().getContentAsString();
        JsonNode result = objectMapper.readTree(response);
        long closeId = result.path("closeVersionId").asLong();
        long varianceCaseId = result.path("varianceCaseId").asLong();

        Map<String, Object> close = jdbc.queryForMap("SELECT period_id,revision,"
                        + "previous_close_version_id,count_session_id,selected_attempt_id,state,opening_total,"
                        + "frozen_event_seq,final_event_seq,frozen_custody_seq,frozen_expected_total,"
                        + "initial_actual_total,original_variance,settlement_total,final_actual_total,"
                        + "final_difference,next_opening_total,loose_cash_total,sealed_verified_total,"
                        + "counted_by_operator_id,closed_by_operator_id,approved_by_operator_id "
                        + "FROM cash_close_versions WHERE id=?", closeId);
        assertThat(close).containsEntry("revision", 1)
                .containsEntry("previous_close_version_id", null)
                .containsEntry("count_session_id", sessionId)
                .containsEntry("state", "CLOSED_VARIANCE_SETTLED")
                .containsEntry("opening_total", BigDecimal.valueOf(1000))
                .containsEntry("frozen_event_seq", 0L)
                .containsEntry("final_event_seq", 1L)
                .containsEntry("frozen_custody_seq", null)
                .containsEntry("frozen_expected_total", BigDecimal.valueOf(1000))
                .containsEntry("initial_actual_total", BigDecimal.valueOf(900))
                .containsEntry("original_variance", BigDecimal.valueOf(-100))
                .containsEntry("settlement_total", BigDecimal.valueOf(100))
                .containsEntry("final_actual_total", BigDecimal.valueOf(1000))
                .containsEntry("final_difference", BigDecimal.ZERO)
                .containsEntry("next_opening_total", BigDecimal.valueOf(1000))
                .containsEntry("loose_cash_total", null)
                .containsEntry("sealed_verified_total", null)
                .containsEntry("counted_by_operator_id", purchaseCustodian)
                .containsEntry("closed_by_operator_id", admin)
                .containsEntry("approved_by_operator_id", admin);

        Map<String, Object> varianceCase = jdbc.queryForMap("SELECT account_code,period_id,"
                        + "close_version_id,kind,original_expected,initial_actual,original_variance,status,"
                        + "cause_code,next_review_at FROM cash_variance_cases WHERE id=?", varianceCaseId);
        assertThat(varianceCase).containsEntry("account_code", "PURCHASE_DRAWER")
                .containsEntry("period_id", close.get("period_id"))
                .containsEntry("close_version_id", closeId)
                .containsEntry("kind", "SHORTAGE")
                .containsEntry("original_expected", BigDecimal.valueOf(1000))
                .containsEntry("initial_actual", BigDecimal.valueOf(900))
                .containsEntry("original_variance", BigDecimal.valueOf(-100))
                .containsEntry("status", "OPEN")
                .containsEntry("cause_code", null)
                .containsEntry("next_review_at", null);

        Map<String, Object> approval = jdbc.queryForMap("SELECT action_type,aggregate_type,"
                        + "aggregate_id,decision,actor_operator_id,approver_operator_id,reason "
                        + "FROM cash_action_approvals WHERE aggregate_type='CASH_VARIANCE_CASE'");
        assertThat(approval).containsEntry("action_type", "VARIANCE_SETTLEMENT")
                .containsEntry("aggregate_type", "CASH_VARIANCE_CASE")
                .containsEntry("aggregate_id", Long.toString(varianceCaseId))
                .containsEntry("decision", "APPROVED")
                .containsEntry("actor_operator_id", admin)
                .containsEntry("approver_operator_id", admin)
                .containsEntry("reason", "不足補填");

        Map<String, Object> action = jdbc.queryForMap("SELECT variance_case_id,action_type,"
                        + "approval_id,liability_decision,liable_operator_id,resolution_code,"
                        + "actor_operator_id,reason FROM cash_variance_case_actions");
        assertThat(action).containsEntry("variance_case_id", varianceCaseId)
                .containsEntry("action_type", "TEMP_SETTLED")
                .containsEntry("approval_id", approvalId())
                .containsEntry("liability_decision", null)
                .containsEntry("liable_operator_id", null)
                .containsEntry("resolution_code", null)
                .containsEntry("actor_operator_id", admin)
                .containsEntry("reason", "不足補填");

        Map<String, Object> event = jdbc.queryForMap("SELECT id,event_type,business_date,amount,"
                        + "source_type,source_id,source_version,variance_case_id,envelope_id,"
                        + "actor_operator_id,reason FROM cash_events");
        long eventId = ((Number) event.get("id")).longValue();
        assertThat(event).containsEntry("event_type", "SHORTAGE_TOPUP_IN")
                .containsEntry("business_date", java.sql.Date.valueOf(BUSINESS_DATE))
                .containsEntry("amount", BigDecimal.valueOf(100))
                .containsEntry("source_type", "VARIANCE")
                .containsEntry("source_id", Long.toString(varianceCaseId))
                .containsEntry("source_version", 1L)
                .containsEntry("variance_case_id", varianceCaseId)
                .containsEntry("envelope_id", null)
                .containsEntry("actor_operator_id", admin)
                .containsEntry("reason", "不足補填");
        assertThat(jdbc.queryForMap("SELECT event_id,account_code,account_seq,signed_amount,"
                        + "affects_operating_expected FROM cash_postings"))
                .containsEntry("event_id", eventId)
                .containsEntry("account_code", "PURCHASE_DRAWER")
                .containsEntry("account_seq", 1L)
                .containsEntry("signed_amount", BigDecimal.valueOf(100))
                .containsEntry("affects_operating_expected", false);
        assertThat(jdbc.queryForList("SELECT denomination_value,quantity FROM "
                        + "cash_event_denomination_lines ORDER BY denomination_value DESC"))
                .containsExactly(Map.of("denomination_value", 100, "quantity", 1));

        Map<String, Object> settlement = jdbc.queryForMap("SELECT variance_case_id,settlement_type,"
                        + "amount,event_id,case_action_id,envelope_id,funds_provider_operator_id,"
                        + "funds_provider_name,cash_handler_operator_id,approved_by_operator_id,reason "
                        + "FROM cash_variance_settlements");
        assertThat(settlement).containsEntry("variance_case_id", varianceCaseId)
                .containsEntry("settlement_type", "SHORTAGE_TOPUP")
                .containsEntry("amount", BigDecimal.valueOf(100))
                .containsEntry("event_id", eventId)
                .containsEntry("case_action_id", actionId())
                .containsEntry("envelope_id", null)
                .containsEntry("funds_provider_operator_id", null)
                .containsEntry("funds_provider_name", "外部補填者")
                .containsEntry("cash_handler_operator_id", purchaseCustodian)
                .containsEntry("approved_by_operator_id", admin)
                .containsEntry("reason", "不足補填");

        assertThat(jdbc.queryForMap("SELECT state,version,active_close_version_id FROM "
                        + "cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                        + "AND period_start=?", BUSINESS_DATE))
                .containsEntry("state", "CLOSED_VARIANCE_SETTLED")
                .containsEntry("version", 3L)
                .containsEntry("active_close_version_id", closeId);
        assertThat(jdbc.queryForMap("SELECT last_event_seq,version FROM cash_account_states "
                        + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("last_event_seq", 1L)
                .containsEntry("version", 1L);
        assertThat(jdbc.queryForMap("SELECT last_event_seq,version FROM cash_account_states "
                        + "WHERE account_code='SAFE_RESERVE'"))
                .containsEntry("last_event_seq", 0L)
                .containsEntry("version", 0L);
        assertThat(jdbc.queryForObject("SELECT last_custody_seq FROM cash_restricted_custody_state",
                Long.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT current_state FROM cash_variance_case_current_state "
                + "WHERE id=?", String.class, varianceCaseId)).isEqualTo("TEMP_SETTLED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM restricted_cash_envelopes",
                Integer.class)).isZero();
    }

    @Test
    void nextDayVarianceSettlementBelongsToTheFrozenPeriodEndAndReplaysWithoutDuplicates()
            throws Exception {
        long admin = insertOperator("late-shortage-admin", "ADMIN", "1234");
        long purchaseCustodian = insertOperator("late-shortage-purchase", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(purchaseCustodian,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "late-shortage");
        Instant nextDay = BUSINESS_DATE.plusDays(1).atTime(12, 0)
                .atZone(ZoneId.of("Asia/Tokyo")).toInstant();
        clock.set(nextDay);

        String key = "late-shortage-settlement";
        String first = performSettlement(sessionId, admin, key,
                        vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                        vector(0, 0, 0, 1, 5, 0, 0, 0, 0),
                        null, "翌日補填者", null, "前日不足の翌日補填", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andReturn().getResponse().getContentAsString();

        assertThat(jdbc.queryForObject("SELECT business_date FROM cash_events "
                        + "WHERE variance_case_id IS NOT NULL", LocalDate.class))
                .isEqualTo(BUSINESS_DATE);
        Instant eventOccurredAt = jdbc.queryForObject("SELECT occurred_at FROM cash_events "
                        + "WHERE variance_case_id IS NOT NULL",
                (rs, row) -> rs.getObject(1, java.time.OffsetDateTime.class).toInstant());
        assertThat(eventOccurredAt).isEqualTo(nextDay);
        int events = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int settlements = jdbc.queryForObject("SELECT count(*) FROM cash_variance_settlements",
                Integer.class);
        String replay = performSettlement(sessionId, admin, key,
                        vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                        vector(0, 0, 0, 1, 5, 0, 0, 0, 0),
                        null, "翌日補填者", null, "前日不足の翌日補填", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(replay).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(events);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_settlements",
                Integer.class)).isEqualTo(settlements);
    }

    @Test
    void sameTotalDifferentFinalVectorIsRejectedWithoutWrites() throws Exception {
        long admin = insertOperator("final-vector-admin", "ADMIN", "1234");
        long handler = insertOperator("final-vector-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "final-vector");
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "final-vector-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), null, "外部補填者", null,
                "金種再確認", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_FINAL_COUNT_MISMATCH"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest(name = "movement mismatch: {0}")
    @ValueSource(strings = {"partial", "wrong"})
    void wrongOrPartialMovementIsRejectedWithoutWrites(String variant) throws Exception {
        long admin = insertOperator("movement-admin-" + variant, "ADMIN", "1234");
        long handler = insertOperator("movement-handler-" + variant, "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "movement-" + variant);
        String movement = variant.equals("partial")
                ? vector(0, 0, 0, 0, 0, 1, 0, 0, 0)
                : vector(0, 0, 0, 0, 1, 0, 0, 0, 1);
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "movement-key-" + variant, movement,
                vector(0, 0, 0, 1, 5, 0, 0, 0, 0), null, "外部補填者", null,
                "移動額再確認", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_VARIANCE_SETTLEMENT_MISMATCH"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest(name = "invalid provider: {0}")
    @ValueSource(strings = {"missing", "both", "blank", "inactive"})
    void invalidShortageProviderIsRejectedWithoutWrites(String variant) throws Exception {
        long admin = insertOperator("provider-admin-" + variant, "ADMIN", "1234");
        long handler = insertOperator("provider-handler-" + variant, "OPERATOR", "1234");
        Long providerId = null;
        String providerName = null;
        if (variant.equals("both")) {
            providerId = handler;
            providerName = "外部補填者";
        } else if (variant.equals("blank")) {
            providerName = "   ";
        } else if (variant.equals("inactive")) {
            providerId = insertOperator("provider-inactive", "OPERATOR", "1234");
            jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", providerId);
        }
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "provider-" + variant);
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "provider-key-" + variant,
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 0, 1, 5, 0, 0, 0, 0), providerId, providerName, null,
                "補填者確認", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_VARIANCE_PROVIDER_INVALID"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest(name = "operator provider may equal {0}")
    @ValueSource(strings = {"admin", "handler"})
    void activeOperatorProviderMayEqualAdminOrHandler(String providerRole) throws Exception {
        long admin = insertOperator("same-person-admin-" + providerRole, "ADMIN", "1234");
        long handler = insertOperator("same-person-handler-" + providerRole, "OPERATOR", "1234");
        long providerId = providerRole.equals("admin") ? admin : handler;
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "same-person-" + providerRole);

        performSettlement(sessionId, admin, "same-person-key-" + providerRole,
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 0, 1, 5, 0, 0, 0, 0), providerId, null, null,
                "同一人物でも役割別", "1234")
                .andExpect(status().isOk());
        assertThat(jdbc.queryForMap("SELECT funds_provider_operator_id,funds_provider_name,"
                        + "cash_handler_operator_id,approved_by_operator_id "
                        + "FROM cash_variance_settlements"))
                .containsEntry("funds_provider_operator_id", providerId)
                .containsEntry("funds_provider_name", null)
                .containsEntry("cash_handler_operator_id", handler)
                .containsEntry("approved_by_operator_id", admin);
    }

    @Test
    void overageMovesOnlyRestrictedCustody() throws Exception {
        long admin = insertOperator("overage-admin", "ADMIN", "1234");
        long handler = insertOperator("overage-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "overage");

        String response = performSettlement(sessionId, admin, "overage-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), null, null, "  OV-0001  ",
                "  過剰金封印  ", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(sessionId.toString()))
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andReturn().getResponse().getContentAsString();
        JsonNode result = objectMapper.readTree(response);
        long closeId = result.path("closeVersionId").asLong();
        long varianceCaseId = result.path("varianceCaseId").asLong();

        assertThat(jdbc.queryForMap("SELECT state,frozen_expected_total,initial_actual_total,"
                        + "original_variance,settlement_total,final_actual_total,final_difference,"
                        + "next_opening_total,final_event_seq,counted_by_operator_id,"
                        + "closed_by_operator_id,approved_by_operator_id,loose_cash_total,"
                        + "sealed_verified_total FROM cash_close_versions WHERE id=?", closeId))
                .containsEntry("state", "CLOSED_VARIANCE_SETTLED")
                .containsEntry("frozen_expected_total", BigDecimal.valueOf(1000))
                .containsEntry("initial_actual_total", BigDecimal.valueOf(1100))
                .containsEntry("original_variance", BigDecimal.valueOf(100))
                .containsEntry("settlement_total", BigDecimal.valueOf(100))
                .containsEntry("final_actual_total", BigDecimal.valueOf(1000))
                .containsEntry("final_difference", BigDecimal.ZERO)
                .containsEntry("next_opening_total", BigDecimal.valueOf(1000))
                .containsEntry("final_event_seq", 1L)
                .containsEntry("counted_by_operator_id", handler)
                .containsEntry("closed_by_operator_id", admin)
                .containsEntry("approved_by_operator_id", admin)
                .containsEntry("loose_cash_total", null)
                .containsEntry("sealed_verified_total", null);
        assertThat(jdbc.queryForMap("SELECT kind,original_expected,initial_actual,"
                        + "original_variance FROM cash_variance_cases WHERE id=?", varianceCaseId))
                .containsEntry("kind", "OVERAGE")
                .containsEntry("original_expected", BigDecimal.valueOf(1000))
                .containsEntry("initial_actual", BigDecimal.valueOf(1100))
                .containsEntry("original_variance", BigDecimal.valueOf(100));

        Map<String, Object> envelope = jdbc.queryForMap("SELECT id,seal_no,variance_case_id,"
                        + "amount,storage_account,state,sealed_by_operator_id,received_by_operator_id,"
                        + "seal_event_id,seal_custody_seq,released_at,release_event_id "
                        + "FROM restricted_cash_envelopes");
        long envelopeId = ((Number) envelope.get("id")).longValue();
        long eventId = ((Number) envelope.get("seal_event_id")).longValue();
        assertThat(envelope).containsEntry("seal_no", "OV-0001")
                .containsEntry("variance_case_id", varianceCaseId)
                .containsEntry("amount", BigDecimal.valueOf(100))
                .containsEntry("storage_account", "SAFE_RESERVE")
                .containsEntry("state", "SEALED")
                .containsEntry("sealed_by_operator_id", handler)
                .containsEntry("received_by_operator_id", admin)
                .containsEntry("seal_custody_seq", 1L)
                .containsEntry("released_at", null)
                .containsEntry("release_event_id", null);
        assertThat(jdbc.queryForMap("SELECT event_type,amount,source_type,source_id,"
                        + "source_version,variance_case_id,envelope_id,actor_operator_id,reason "
                        + "FROM cash_events WHERE id=?", eventId))
                .containsEntry("event_type", "OVERAGE_SEAL")
                .containsEntry("amount", BigDecimal.valueOf(100))
                .containsEntry("source_type", "VARIANCE")
                .containsEntry("source_id", Long.toString(varianceCaseId))
                .containsEntry("source_version", 1L)
                .containsEntry("variance_case_id", varianceCaseId)
                .containsEntry("envelope_id", envelopeId)
                .containsEntry("actor_operator_id", admin)
                .containsEntry("reason", "過剰金封印");
        assertThat(jdbc.queryForMap("SELECT account_code,account_seq,signed_amount,"
                        + "affects_operating_expected FROM cash_postings WHERE event_id=?", eventId))
                .containsEntry("account_code", "PURCHASE_DRAWER")
                .containsEntry("account_seq", 1L)
                .containsEntry("signed_amount", BigDecimal.valueOf(-100))
                .containsEntry("affects_operating_expected", false);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings "
                + "WHERE account_code='SAFE_RESERVE'", Integer.class)).isZero();
        assertThat(jdbc.queryForList("SELECT denomination_value,quantity FROM "
                        + "cash_event_denomination_lines WHERE event_id=?", eventId))
                .containsExactly(Map.of("denomination_value", 100, "quantity", 1));
        assertThat(jdbc.queryForMap("SELECT settlement_type,amount,event_id,envelope_id,"
                        + "funds_provider_operator_id,funds_provider_name,cash_handler_operator_id,"
                        + "approved_by_operator_id,reason FROM cash_variance_settlements"))
                .containsEntry("settlement_type", "OVERAGE_SEALED")
                .containsEntry("amount", BigDecimal.valueOf(100))
                .containsEntry("event_id", eventId)
                .containsEntry("envelope_id", envelopeId)
                .containsEntry("funds_provider_operator_id", null)
                .containsEntry("funds_provider_name", null)
                .containsEntry("cash_handler_operator_id", handler)
                .containsEntry("approved_by_operator_id", admin)
                .containsEntry("reason", "過剰金封印");
        assertThat(jdbc.queryForMap("SELECT last_event_seq,version FROM cash_account_states "
                        + "WHERE account_code='SAFE_RESERVE'"))
                .containsEntry("last_event_seq", 0L)
                .containsEntry("version", 0L);
        assertThat(jdbc.queryForObject("SELECT last_custody_seq FROM cash_restricted_custody_state",
                Long.class)).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods "
                + "WHERE account_code='SAFE_RESERVE' AND state IN ('COUNTING','VARIANCE_PENDING')",
                Integer.class)).isZero();
    }

    @Test
    void overageDenominationCannotSubtractBelowZeroEvenWhenMovementTotalMatches() throws Exception {
        long admin = insertOperator("negative-admin", "ADMIN", "1234");
        long handler = insertOperator("negative-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "negative");
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "negative-key",
                vector(0, 0, 0, 0, 0, 2, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), null, null, "OV-NEGATIVE",
                "負数禁止", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_VARIANCE_SETTLEMENT_MISMATCH"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest(name = "invalid overage input: {0}")
    @ValueSource(strings = {"blank-seal", "operator-provider", "named-provider"})
    void overageRejectsBlankSealAndEitherProviderField(String variant) throws Exception {
        long admin = insertOperator("overage-input-admin-" + variant, "ADMIN", "1234");
        long handler = insertOperator("overage-input-handler-" + variant, "OPERATOR", "1234");
        Long providerId = variant.equals("operator-provider") ? handler : null;
        String providerName = variant.equals("named-provider") ? "外部提供者" : null;
        String seal = variant.equals("blank-seal") ? "   " : "OV-INPUT-" + variant;
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "overage-input-" + variant);
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "overage-input-key-" + variant,
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), providerId, providerName, seal,
                "過剰入力確認", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_VARIANCE_SEAL_INVALID"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest(name = "custodian drift: {0}")
    @ValueSource(strings = {"changed", "missing"})
    void changedOrMissingCustodianRejectsWithoutWrites(String variant) throws Exception {
        long admin = insertOperator("custodian-admin-" + variant, "ADMIN", "1234");
        long handler = insertOperator("custodian-handler-" + variant, "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "custodian-" + variant);
        Long replacement = variant.equals("changed")
                ? insertOperator("custodian-replacement", "OPERATOR", "1234") : null;
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", replacement);
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "custodian-key-" + variant,
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), null, null, "OV-CUSTODY-" + variant,
                "管理者変化", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_NOT_WRITABLE"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void safeCountingRejectsOverageWithoutWrites() throws Exception {
        long admin = insertOperator("safe-count-admin", "ADMIN", "1234");
        long handler = insertOperator("safe-count-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "safe-count");
        long safeSource = jdbc.queryForObject("SELECT active_close_version_id FROM "
                + "cash_control_periods WHERE account_code='SAFE_RESERVE'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,version,opened_from_close_version_id) VALUES ('SAFE_RESERVE',?,?,"
                        + "'MONTHLY','COUNTING',1,?)", BUSINESS_DATE.withDayOfMonth(1),
                BUSINESS_DATE, safeSource);
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "safe-count-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), null, null, "OV-SAFE-COUNT",
                "金庫点検中", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_SAFE_COUNT_IN_PROGRESS"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void purchaseBaselineTerminalIsNotWritableAndWritesNothing() throws Exception {
        long admin = insertOperator("purchase-baseline-admin", "ADMIN", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), "purchase-null-e-" + SEQUENCE.incrementAndGet());
        UUID sessionId = baselineSession("PURCHASE_DRAWER");
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "purchase-null-e-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), null, "外部補填者", null,
                "baseline is not variance", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_SESSION_NOT_WRITABLE"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void safeBaselineTerminalUsesAccountInvalidAndWritesNothing() throws Exception {
        long admin = insertOperator("safe-baseline-admin", "ADMIN", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), "safe-null-e-" + SEQUENCE.incrementAndGet());
        UUID sessionId = baselineSession("SAFE_RESERVE");
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "safe-null-e-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), null, null, null,
                "SAFE is not a drawer", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_VARIANCE_ACCOUNT_INVALID"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void settledKeyAgainstPurchaseBaselineIsCanonicalConflictWithoutWrites() throws Exception {
        long admin = insertOperator("purchase-baseline-replay-admin", "ADMIN", "1234");
        long handler = insertOperator("purchase-baseline-replay-handler", "OPERATOR", "1234");
        UUID settledSession = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900,
                "purchase-baseline-replay");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);
        performSettlement(settledSession, admin, "baseline-replay-key", movement, finalVector,
                null, "外部補填者", null, "baseline replay winner", "1234")
                .andExpect(status().isOk());

        UUID baselineSession = baselineSession("PURCHASE_DRAWER");
        String before = businessSnapshot();
        performSettlement(baselineSession, admin, "baseline-replay-key", movement, finalVector,
                null, "外部補填者", null, "baseline replay winner", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void settledKeyAgainstSafeBaselineIsCanonicalConflictWithoutWrites() throws Exception {
        long admin = insertOperator("safe-baseline-replay-admin", "ADMIN", "1234");
        long handler = insertOperator("safe-baseline-replay-handler", "OPERATOR", "1234");
        UUID settledSession = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900,
                "safe-baseline-replay");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);
        performSettlement(settledSession, admin, "safe-baseline-replay-key", movement, finalVector,
                null, "外部補填者", null, "SAFE baseline replay winner", "1234")
                .andExpect(status().isOk());

        UUID baselineSession = baselineSession("SAFE_RESERVE");
        String before = businessSnapshot();
        performSettlement(baselineSession, admin, "safe-baseline-replay-key", movement,
                finalVector, null, "外部補填者", null, "SAFE baseline replay winner", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void exactReplayReturnsPersistedIdsWithoutAdditionalFactsOrSequences() throws Exception {
        long admin = insertOperator("replay-admin", "ADMIN", "1234");
        long handler = insertOperator("replay-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "replay");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);

        String first = performSettlement(sessionId, admin, "replay-key", movement, finalVector,
                null, "  外部補填者  ", null, "  exact replay  ", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String afterFirst = businessSnapshot();
        String second = performSettlement(sessionId, admin, "replay-key", movement, finalVector,
                null, "外部補填者", null, "exact replay", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();

        assertThat(objectMapper.readTree(second)).isEqualTo(objectMapper.readTree(first));
        assertThat(businessSnapshot()).isEqualTo(afterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_settlements",
                Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void variancePostingUsesTheLockedNextAccountSequenceNotAConstant() throws Exception {
        long admin = insertOperator("sequence-admin", "ADMIN", "1234");
        long handler = insertOperator("sequence-handler", "OPERATOR", "1234");
        long baselineActor = insertOperator("sequence-baseline", "ADMIN", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, baselineActor,
                LocalDate.of(2026, 7, 31), "sequence-baseline-" + SEQUENCE.incrementAndGet());
        appendTransferToPurchase(baselineActor, 100, "sequence-transfer");
        UUID sessionId = terminalDrawerVarianceOnCurrentBaseline("PURCHASE_DRAWER", handler,
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), 1000, 1100, "sequence");

        String response = performSettlement(sessionId, admin, "sequence-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), null, "外部補填者", null,
                "連番はロック値から", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        long closeId = objectMapper.readTree(response).path("closeVersionId").asLong();

        assertThat(jdbc.queryForObject("SELECT final_event_seq FROM cash_close_versions WHERE id=?",
                Long.class, closeId)).isEqualTo(2L);
        assertThat(jdbc.queryForObject("SELECT account_seq FROM cash_postings WHERE "
                        + "account_code='PURCHASE_DRAWER' AND affects_operating_expected=FALSE",
                Long.class)).isEqualTo(2L);
        assertThat(jdbc.queryForObject("SELECT last_event_seq FROM cash_account_states WHERE "
                + "account_code='PURCHASE_DRAWER'", Long.class)).isEqualTo(2L);
    }

    @Test
    void replayStillRequiresOwnPinBeforeReturningPersistedResult() throws Exception {
        long admin = insertOperator("replay-pin-admin", "ADMIN", "1234");
        long handler = insertOperator("replay-pin-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "replay-pin");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);
        performSettlement(sessionId, admin, "replay-pin-key", movement, finalVector,
                null, "外部補填者", null, "PIN先行", "1234").andExpect(status().isOk());
        String afterFirst = businessSnapshot();

        performSettlement(sessionId, admin, "replay-pin-key", movement, finalVector,
                null, "外部補填者", null, "PIN先行", "9999")
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        assertThat(businessSnapshot()).isEqualTo(afterFirst);
    }

    @Test
    void exactOverageReplayDoesNotAdvanceRestrictedOrDrawerSequences() throws Exception {
        long admin = insertOperator("overage-replay-admin", "ADMIN", "1234");
        long handler = insertOperator("overage-replay-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "overage-replay");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        String first = performSettlement(sessionId, admin, "overage-replay-key", movement,
                finalVector, null, null, "  OV-EXACT-REPLAY  ", "  overage replay  ", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String afterFirst = businessSnapshot();

        String second = performSettlement(sessionId, admin, "overage-replay-key", movement,
                finalVector, null, null, "OV-EXACT-REPLAY", "overage replay", "1234")
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(objectMapper.readTree(second)).isEqualTo(objectMapper.readTree(first));
        assertThat(businessSnapshot()).isEqualTo(afterFirst);
        assertThat(jdbc.queryForObject("SELECT last_custody_seq FROM "
                + "cash_restricted_custody_state", Long.class)).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT last_event_seq FROM cash_account_states WHERE "
                + "account_code='PURCHASE_DRAWER'", Long.class)).isEqualTo(1L);
    }

    @ParameterizedTest(name = "canonical conflict: {0}")
    @ValueSource(strings = {"actor", "reason", "provider", "movement", "final"})
    void sameKeyChangedShortageCanonicalPayloadConflictsWithoutWrites(String variant)
            throws Exception {
        long admin = insertOperator("canonical-admin-" + variant, "ADMIN", "1234");
        long otherAdmin = insertOperator("canonical-other-" + variant, "ADMIN", "1234");
        long handler = insertOperator("canonical-handler-" + variant, "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "canonical-" + variant);
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);
        performSettlement(sessionId, admin, "canonical-key", movement, finalVector,
                null, "外部補填者", null, "canonical reason", "1234")
                .andExpect(status().isOk());
        String afterFirst = businessSnapshot();

        long replayActor = variant.equals("actor") ? otherAdmin : admin;
        String replayReason = variant.equals("reason") ? "changed reason" : "canonical reason";
        String replayProvider = variant.equals("provider") ? "別の補填者" : "外部補填者";
        String replayMovement = variant.equals("movement")
                ? vector(0, 0, 0, 0, 0, 2, 0, 0, 0) : movement;
        String replayFinal = variant.equals("final")
                ? vector(0, 0, 1, 0, 0, 0, 0, 0, 0) : finalVector;
        performSettlement(sessionId, replayActor, "canonical-key", replayMovement, replayFinal,
                null, replayProvider, null, replayReason, "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(businessSnapshot()).isEqualTo(afterFirst);
    }

    @Test
    void sameKeyChangedOverageSealConflictsWithoutWrites() throws Exception {
        long admin = insertOperator("seal-replay-admin", "ADMIN", "1234");
        long handler = insertOperator("seal-replay-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "seal-replay");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        performSettlement(sessionId, admin, "seal-replay-key", movement, finalVector,
                null, null, "OV-REPLAY-1", "封印 replay", "1234").andExpect(status().isOk());
        String afterFirst = businessSnapshot();

        performSettlement(sessionId, admin, "seal-replay-key", movement, finalVector,
                null, null, "OV-REPLAY-2", "封印 replay", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(businessSnapshot()).isEqualTo(afterFirst);
    }

    @Test
    void pendingCustodyUsesStableConflictAndWritesNothing() throws Exception {
        long admin = insertOperator("pending-admin", "ADMIN", "1234");
        long handler = insertOperator("pending-handler", "OPERATOR", "1234");
        long incoming = insertOperator("pending-incoming", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "pending");
        new org.springframework.transaction.support.TransactionTemplate(transactionManager)
                .executeWithoutResult(status -> {
                    UUID handoverId = jdbc.queryForObject("INSERT INTO cash_custody_handovers("
                                    + "account_code,outgoing_operator_id,proposed_incoming_operator_id,"
                                    + "reason,idempotency_key) VALUES ('PURCHASE_DRAWER',?,?,?,?) "
                                    + "RETURNING id", UUID.class,
                            handler, incoming, "未完了", "pending-handover");
                    jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=? "
                            + "WHERE account_code='PURCHASE_DRAWER'", handoverId);
                });
        String before = businessSnapshot();

        performSettlement(sessionId, admin, "pending-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 0, 1, 5, 0, 0, 0, 0), null, "外部補填者", null,
                "引継確認", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CUSTODY_HANDOVER_PENDING"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void duplicateSealAcrossDrawersIsRejectedWithoutPartialGraph() throws Exception {
        long admin = insertOperator("duplicate-seal-admin", "ADMIN", "1234");
        long purchaseHandler = insertOperator("duplicate-seal-purchase", "OPERATOR", "1234");
        long pettyHandler = insertOperator("duplicate-seal-petty", "OPERATOR", "1234");
        UUID purchaseSession = terminalDrawerVariance(purchaseHandler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "duplicate-seal-purchase");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        performSettlement(purchaseSession, admin, "duplicate-seal-first", movement, finalVector,
                null, null, "OV-DUPLICATE", "最初の封印", "1234").andExpect(status().isOk());

        UUID pettySession = terminalDrawerVarianceOnCurrentBaseline("PETTY_CASH", pettyHandler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "duplicate-seal-petty");
        String before = businessSnapshot();
        performSettlement(pettySession, admin, "duplicate-seal-second", movement, finalVector,
                null, null, "OV-DUPLICATE", "重複封印", "1234")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_VARIANCE_SEAL_INVALID"));
        assertThat(businessSnapshot()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM restricted_cash_envelopes",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void consecutiveOveragesUseTheLockedNextRestrictedCustodySequence() throws Exception {
        long admin = insertOperator("custody-seq-admin", "ADMIN", "1234");
        long purchaseHandler = insertOperator("custody-seq-purchase", "OPERATOR", "1234");
        long pettyHandler = insertOperator("custody-seq-petty", "OPERATOR", "1234");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        UUID purchaseSession = terminalDrawerVariance(purchaseHandler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "custody-seq-purchase");
        performSettlement(purchaseSession, admin, "custody-seq-first", movement, finalVector,
                null, null, "OV-CUSTODY-SEQ-1", "第一封印", "1234").andExpect(status().isOk());

        UUID pettySession = terminalDrawerVarianceOnCurrentBaseline("PETTY_CASH", pettyHandler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "custody-seq-petty");
        performSettlement(pettySession, admin, "custody-seq-second", movement, finalVector,
                null, null, "OV-CUSTODY-SEQ-2", "第二封印", "1234").andExpect(status().isOk());

        assertThat(jdbc.queryForList("SELECT seal_custody_seq FROM restricted_cash_envelopes "
                        + "ORDER BY seal_custody_seq"))
                .containsExactly(Map.of("seal_custody_seq", 1L), Map.of("seal_custody_seq", 2L));
        assertThat(jdbc.queryForObject("SELECT last_custody_seq FROM "
                + "cash_restricted_custody_state", Long.class)).isEqualTo(2L);
        assertThat(jdbc.queryForMap("SELECT last_event_seq,version FROM cash_account_states "
                        + "WHERE account_code='SAFE_RESERVE'"))
                .containsEntry("last_event_seq", 0L).containsEntry("version", 0L);
    }

    @Test
    void sameKeyChangedSessionIsCanonicalConflictWithoutWrites() throws Exception {
        long admin = insertOperator("session-conflict-admin", "ADMIN", "1234");
        long purchaseHandler = insertOperator("session-conflict-purchase", "OPERATOR", "1234");
        long pettyHandler = insertOperator("session-conflict-petty", "OPERATOR", "1234");
        UUID purchaseSession = terminalDrawerVariance(purchaseHandler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "session-conflict-purchase");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);
        performSettlement(purchaseSession, admin, "session-conflict-key", movement, finalVector,
                null, "外部補填者", null, "session canonical", "1234")
                .andExpect(status().isOk());

        UUID pettySession = terminalDrawerVarianceOnCurrentBaseline("PETTY_CASH", pettyHandler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "session-conflict-petty");
        String before = businessSnapshot();
        performSettlement(pettySession, admin, "session-conflict-key", movement, finalVector,
                null, "外部補填者", null, "session canonical", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void overageReplayAgainstDifferentShapeShortageSessionIsCanonicalConflictWithoutWrites()
            throws Exception {
        long admin = insertOperator("cross-shape-admin", "ADMIN", "1234");
        long purchaseHandler = insertOperator("cross-shape-purchase", "OPERATOR", "1234");
        long pettyHandler = insertOperator("cross-shape-petty", "OPERATOR", "1234");
        UUID overageSession = terminalDrawerVariance(purchaseHandler,
                vector(0, 0, 1, 0, 1, 0, 0, 0, 0), 1100, "cross-shape-overage");
        performSettlement(overageSession, admin, "cross-shape-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0), null, null,
                "OV-CROSS-SHAPE", "overage winner", "1234")
                .andExpect(status().isOk());

        UUID shortageSession = terminalDrawerVarianceOnCurrentBaseline("PETTY_CASH", pettyHandler,
                vector(0, 0, 0, 1, 0, 8, 0, 0, 0), 900,
                "cross-shape-shortage");
        String before = businessSnapshot();
        performSettlement(shortageSession, admin, "cross-shape-key",
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 0, 1, 1, 8, 0, 0, 0), null, "外部補填者", null,
                "different signed effect", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @Test
    void differentKeysCompetingForOneTerminalSourceHaveExactlyOneCompleteWinner()
            throws Exception {
        long admin = insertOperator("race-admin", "ADMIN", "1234");
        long handler = insertOperator("race-handler", "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "race");
        String movement = vector(0, 0, 0, 0, 1, 0, 0, 0, 0);
        String finalVector = vector(0, 0, 0, 1, 5, 0, 0, 0, 0);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch fire = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            java.util.function.Function<String, java.util.concurrent.Callable<org.springframework.test.web.servlet.MvcResult>>
                    command = key -> () -> {
                        ready.countDown();
                        assertThat(fire.await(10, TimeUnit.SECONDS)).isTrue();
                        return performSettlement(sessionId, admin, key, movement, finalVector,
                                null, "外部補填者", null, "同時精算", "1234")
                                .andReturn();
                    };
            Future<org.springframework.test.web.servlet.MvcResult> first =
                    pool.submit(command.apply("race-key-a"));
            Future<org.springframework.test.web.servlet.MvcResult> second =
                    pool.submit(command.apply("race-key-b"));
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            fire.countDown();
            List<org.springframework.test.web.servlet.MvcResult> results =
                    List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS));

            assertThat(results.stream().map(result -> result.getResponse().getStatus()).sorted())
                    .containsExactly(200, 409);
            JsonNode conflict = results.stream()
                    .filter(result -> result.getResponse().getStatus() == 409)
                    .map(result -> {
                        try {
                            return objectMapper.readTree(result.getResponse().getContentAsString());
                        } catch (Exception exception) {
                            throw new AssertionError(exception);
                        }
                    }).findFirst().orElseThrow();
            assertThat(conflict.path("code").asText()).isEqualTo("CASH_COUNT_SESSION_NOT_WRITABLE");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions "
                    + "WHERE count_session_id=?", Integer.class, sessionId)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_cases",
                    Integer.class)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_settlements",
                    Integer.class)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                    + "WHERE variance_case_id IS NOT NULL", Integer.class)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings",
                    Integer.class)).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }
    }

    @ParameterizedTest(name = "rollback after {0}")
    @MethodSource("settlementFailurePoints")
    void everyFactAndCommitFailureRollsBackTheWholeSettlement(
            String point, boolean overage, String triggerTable, boolean afterUpdate,
            boolean deferred) throws Exception {
        long admin = insertOperator("rollback-admin-" + point, "ADMIN", "1234");
        long handler = insertOperator("rollback-handler-" + point, "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                overage ? vector(0, 0, 1, 0, 1, 0, 0, 0, 0)
                        : vector(0, 0, 0, 1, 4, 0, 0, 0, 0),
                overage ? 1100 : 900, "rollback-" + point);
        String before = businessSnapshot();
        FailureTrigger trigger = installFailureTrigger(point, triggerTable, afterUpdate, deferred);
        try {
            var result = performSettlement(sessionId, admin, "rollback-key-" + point,
                    vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                    overage ? vector(0, 0, 1, 0, 0, 0, 0, 0, 0)
                            : vector(0, 0, 0, 1, 5, 0, 0, 0, 0),
                    null, overage ? null : "外部補填者",
                    overage ? "OV-ROLLBACK-" + point : null,
                    "全体 rollback " + point, "1234")
                    .andExpect(status().is5xxServerError()).andReturn();
            String body = result.getResponse().getContentAsString();
            assertThat(body).doesNotContain(triggerTable).doesNotContain("cash_variance_fail");
        } finally {
            removeFailureTrigger(trigger);
        }
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest(name = "fresh identity: {0}")
    @ValueSource(strings = {"inactive", "downgraded"})
    void freshDatabaseIdentityPrecedesAggregateLookupAndWritesNothing(String variant)
            throws Exception {
        long admin = insertOperator("identity-admin-" + variant, "ADMIN", "1234");
        long handler = insertOperator("identity-handler-" + variant, "OPERATOR", "1234");
        UUID sessionId = terminalDrawerVariance(handler,
                vector(0, 0, 0, 1, 4, 0, 0, 0, 0), 900, "identity-" + variant);
        jdbc.update(variant.equals("inactive")
                        ? "UPDATE operators SET active=FALSE WHERE id=?"
                        : "UPDATE operators SET role='OPERATOR' WHERE id=?", admin);
        String before = businessSnapshot();

        var result = performSettlement(sessionId, admin, "identity-key-" + variant,
                vector(0, 0, 0, 0, 1, 0, 0, 0, 0),
                vector(0, 0, 0, 1, 5, 0, 0, 0, 0), null, "外部補填者", null,
                "identity", "1234");
        if (variant.equals("inactive")) {
            result.andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_AUTH_REQUIRED"));
        } else {
            result.andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("CASH_ADMIN_REQUIRED"));
        }
        assertThat(businessSnapshot()).isEqualTo(before);
    }

    static Stream<Arguments> settlementFailurePoints() {
        return Stream.of(
                Arguments.of("close", false, "cash_variance_cases", false, false),
                Arguments.of("case", false, "cash_action_approvals", false, false),
                Arguments.of("approval", false, "cash_variance_case_actions", false, false),
                Arguments.of("action", false, "cash_events", false, false),
                Arguments.of("envelope", true, "cash_events", false, false),
                Arguments.of("event", false, "cash_postings", false, false),
                Arguments.of("posting", false, "cash_event_denomination_lines", false, false),
                Arguments.of("denomination", false, "cash_variance_settlements", false, false),
                Arguments.of("settlement", false, "cash_control_periods", false, false),
                Arguments.of("period-update", false, "cash_control_periods", true, false),
                Arguments.of("deferred-commit", false, "cash_variance_settlements", false, true));
    }

    private FailureTrigger installFailureTrigger(String point, String table,
                                                  boolean afterUpdate, boolean deferred) {
        String suffix = Integer.toString(SEQUENCE.incrementAndGet());
        String function = "cash_variance_fail_" + suffix;
        String trigger = "trg_cash_variance_fail_" + suffix;
        jdbc.execute("CREATE FUNCTION " + function + "() RETURNS trigger LANGUAGE plpgsql AS "
                + "'BEGIN RAISE EXCEPTION ''B5 injected failure at " + point
                + "''; END'");
        if (deferred) {
            jdbc.execute("CREATE CONSTRAINT TRIGGER " + trigger + " AFTER INSERT ON " + table
                    + " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "
                    + function + "()");
        } else {
            String timing = afterUpdate ? "AFTER UPDATE" : "BEFORE "
                    + (table.equals("cash_control_periods") ? "UPDATE" : "INSERT");
            jdbc.execute("CREATE TRIGGER " + trigger + " " + timing + " ON " + table
                    + " FOR EACH ROW EXECUTE FUNCTION " + function + "()");
        }
        return new FailureTrigger(trigger, function, table);
    }

    private void removeFailureTrigger(FailureTrigger trigger) {
        jdbc.execute("DROP TRIGGER IF EXISTS " + trigger.trigger() + " ON " + trigger.table());
        jdbc.execute("DROP FUNCTION IF EXISTS " + trigger.function() + "()");
    }

    private record FailureTrigger(String trigger, String function, String table) { }

    private UUID terminalDrawerVariance(long purchaseCustodian, String actualVector,
                                        long actualTotal, String prefix)
            throws Exception {
        long baselineActor = insertOperator(prefix + "-baseline", "ADMIN", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, baselineActor,
                LocalDate.of(2026, 7, 31), prefix + "-baseline-" + SEQUENCE.incrementAndGet());
        return terminalDrawerVarianceOnCurrentBaseline("PURCHASE_DRAWER", purchaseCustodian,
                actualVector, actualTotal, prefix);
    }

    private UUID terminalDrawerVarianceOnCurrentBaseline(String accountCode, long custodian,
                                                          String actualVector, long actualTotal,
                                                          String prefix) throws Exception {
        return terminalDrawerVarianceOnCurrentBaseline(accountCode, custodian, actualVector,
                actualTotal, 1000, prefix);
    }

    private UUID terminalDrawerVarianceOnCurrentBaseline(String accountCode, long custodian,
                                                          String actualVector, long actualTotal,
                                                          long expectedTotal, String prefix)
            throws Exception {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code=?", custodian, accountCode);
        long sourceCloseId = jdbc.queryForObject("SELECT active_close_version_id FROM "
                        + "cash_control_periods WHERE account_code=? "
                        + "AND active_close_version_id IS NOT NULL ORDER BY period_end DESC LIMIT 1",
                Long.class, accountCode);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES (?,?,?,'DAILY','OPEN',?)",
                accountCode, BUSINESS_DATE, BUSINESS_DATE, sourceCloseId);

        String started = mvc.perform(post("/cash-control/accounts/{accountCode}/count-sessions",
                        accountCode)
                        .header("Idempotency-Key", prefix + "-start")
                        .requestAttr("operatorId", custodian).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        UUID sessionId = UUID.fromString(objectMapper.readTree(started).path("sessionId").asText());
        submitAttempt(sessionId, custodian, prefix + "-attempt-1", actualVector)
                .andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        submitAttempt(sessionId, custodian, prefix + "-attempt-2", actualVector)
                .andExpect(jsonPath("$.nextTask").value("VARIANCE_SETTLEMENT_REQUIRED"))
                .andExpect(jsonPath("$.expectedTotal").value(expectedTotal))
                .andExpect(jsonPath("$.actualTotal").value(actualTotal))
                .andExpect(jsonPath("$.variance").value(actualTotal - expectedTotal));
        assertThat(jdbc.queryForObject("SELECT state FROM cash_control_periods WHERE "
                + "account_code=? AND period_start=?", String.class, accountCode, BUSINESS_DATE))
                .isEqualTo("VARIANCE_PENDING");
        return sessionId;
    }

    private void appendTransferToPurchase(long actor, long amount, String key) {
        new org.springframework.transaction.support.TransactionTemplate(transactionManager)
                .executeWithoutResult(status -> {
                    UUID transferId = UUID.randomUUID();
                    jdbc.update("INSERT INTO cash_transfers(id,from_account,to_account,amount,"
                                    + "business_date,actor_operator_id,idempotency_key) VALUES (?,"
                                    + "'SAFE_RESERVE','PURCHASE_DRAWER',?,?,?,?)",
                            transferId, amount, BUSINESS_DATE, actor, key + "-root");
                    long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,"
                                    + "business_date,amount,source_type,source_id,source_version,"
                                    + "transfer_id,idempotency_key,actor_operator_id,reason) VALUES "
                                    + "('INTERNAL_TRANSFER',?,?,'CASH_TRANSFER',?,1,?,?,?,?) RETURNING id",
                            Long.class, BUSINESS_DATE, amount, transferId.toString(), transferId,
                            key + "-event", actor, "sequence fixture");
                    jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                    + "affects_operating_expected) VALUES (?, 'SAFE_RESERVE',?,TRUE),"
                                    + "(?,'PURCHASE_DRAWER',?,TRUE)",
                            eventId, -amount, eventId, amount);
                    for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
                        jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,"
                                        + "denomination_value,quantity) VALUES (?,?,?)",
                                eventId, denomination, denomination == 100 ? 1 : 0);
                    }
                });
    }

    private org.springframework.test.web.servlet.ResultActions submitAttempt(
            UUID sessionId, long actor, String key, String denominations) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/attempts", sessionId)
                        .header("Idempotency-Key", key)
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":"
                                + denominations + "}"))
                .andExpect(status().isOk());
    }

    private org.springframework.test.web.servlet.ResultActions performSettlement(
            UUID sessionId, long actor, String key, String movement, String finalVector,
            Long providerOperatorId, String providerName, String sealNo, String reason, String pin)
            throws Exception {
        var root = objectMapper.createObjectNode();
        root.set("settlementDenominations", objectMapper.readTree(movement));
        root.set("finalDenominations", objectMapper.readTree(finalVector));
        if (providerOperatorId != null) root.put("fundsProviderOperatorId", providerOperatorId);
        if (providerName != null) root.put("fundsProviderName", providerName);
        if (sealNo != null) root.put("sealNo", sealNo);
        root.put("reason", reason);
        root.put("pin", pin);
        return mvc.perform(post("/cash-control/count-sessions/{sessionId}/variance-settlement",
                        sessionId)
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", actor).requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(root)));
    }

    private String businessSnapshot() {
        List<String> tables = List.of(
                "cash_account_states", "cash_restricted_custody_state", "cash_control_periods",
                "cash_transfers", "cash_custody_handovers", "cash_custody_handover_actions",
                "cash_count_sessions", "cash_count_attempts", "cash_count_denomination_lines",
                "cash_count_session_actions", "cash_close_versions", "cash_variance_cases",
                "cash_action_approvals", "cash_variance_case_actions", "cash_events",
                "cash_postings", "cash_event_denomination_lines", "cash_variance_settlements",
                "restricted_cash_envelopes", "restricted_cash_envelope_actions",
                "cash_close_envelope_verifications");
        StringBuilder snapshot = new StringBuilder();
        for (String table : tables) {
            snapshot.append(table).append('=').append(jdbc.queryForObject(
                    "SELECT COALESCE(jsonb_agg(to_jsonb(row_data) ORDER BY to_jsonb(row_data)::text),"
                            + "'[]'::jsonb)::text FROM " + table + " row_data", String.class)).append('\n');
        }
        return snapshot.toString();
    }

    private long insertOperator(String suffix, String role, String pin) {
        String login = "variance-" + SEQUENCE.incrementAndGet();
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('差異精算担当',?,?,TRUE,?) RETURNING id", Long.class,
                login, role, new BCryptPasswordEncoder().encode(pin));
    }

    private UUID baselineSession(String accountCode) {
        return jdbc.queryForObject("SELECT session.id FROM cash_count_sessions session "
                        + "JOIN cash_control_periods period ON period.id=session.period_id "
                        + "WHERE period.account_code=? AND session.frozen_expected_total IS NULL",
                UUID.class, accountCode);
    }

    private long approvalId() {
        return jdbc.queryForObject("SELECT id FROM cash_action_approvals "
                + "WHERE aggregate_type='CASH_VARIANCE_CASE'", Long.class);
    }

    private long actionId() {
        return jdbc.queryForObject("SELECT id FROM cash_variance_case_actions", Long.class);
    }

    private String settlementBody(String movement, String finalVector, Long providerOperatorId,
                                  String providerName, String sealNo, String reason) throws Exception {
        var root = objectMapper.createObjectNode();
        root.set("settlementDenominations", objectMapper.readTree(movement));
        root.set("finalDenominations", objectMapper.readTree(finalVector));
        if (providerOperatorId != null) root.put("fundsProviderOperatorId", providerOperatorId);
        if (providerName != null) root.put("fundsProviderName", providerName);
        if (sealNo != null) root.put("sealNo", sealNo);
        root.put("reason", reason);
        root.put("pin", "1234");
        return objectMapper.writeValueAsString(root);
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
        MutableClock cashVarianceClock() {
            return new MutableClock(BUSINESS_DATE.atTime(12, 0)
                    .atZone(ZoneId.of("Asia/Tokyo")).toInstant());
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
