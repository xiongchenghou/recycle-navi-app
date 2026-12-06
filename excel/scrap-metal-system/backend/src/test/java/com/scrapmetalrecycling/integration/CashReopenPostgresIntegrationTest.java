package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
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
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-reopen-test-only-secret-do-not-use",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(CashReopenPostgresIntegrationTest.FixedClockConfiguration.class)
class CashReopenPostgresIntegrationTest {

    private static final LocalDate BUSINESS_DATE = LocalDate.of(2026, 8, 31);
    private static final AtomicInteger SEQUENCE = new AtomicInteger();

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_reopen")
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

    @BeforeEach
    void resetCashFacts() {
        dropReopenFailpoint();
        dropMismatchedCloseApprovalTrigger();
        dropMismatchedSettlementEventTrigger();
        dropSafeBaselineApprovalTrigger();
        dropEqualTimestampEmergencyTrigger();
        clock.set(BUSINESS_DATE.atStartOfDay(ZoneOffset.UTC).toInstant());
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,"
                + "cash_action_approvals,slips,cash_custody_handover_actions,"
                + "cash_custody_handovers,cash_account_states,"
                + "cash_restricted_custody_state RESTART IDENTITY CASCADE");
        jdbc.update("INSERT INTO cash_account_states(account_code) SELECT account_code FROM cash_accounts");
        jdbc.update("INSERT INTO cash_restricted_custody_state(singleton_id) VALUES(TRUE)");
    }

    @Test
    void latestSamePeriodCloseReopensWithoutMutatingFacts() throws Exception {
        long admin = insertOperator("drawer-admin", "ADMIN", "1234");
        long custodian = insertOperator("drawer-custodian", "OPERATOR", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian, "drawer");
        OldGraphSnapshot oldGraph = oldGraph(closeId);
        Map<String, Object> beforePeriod = period(closeId);

        String response = reopen(closeId, admin, "drawer-reopen", "  棚卸し再確認  ", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closeVersionId").value(closeId))
                .andExpect(jsonPath("$.accountCode").value("PURCHASE_DRAWER"))
                .andExpect(jsonPath("$.nextTask").value("REOPENED"))
                .andReturn().getResponse().getContentAsString();
        assertThat(objectMapper.readTree(response).path("allowedActions")).isEmpty();

        assertThat(jdbc.queryForMap("SELECT action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason FROM cash_action_approvals "
                        + "WHERE action_type='REOPEN'"))
                .containsEntry("action_type", "REOPEN")
                .containsEntry("aggregate_type", "CASH_CLOSE_VERSION")
                .containsEntry("aggregate_id", Long.toString(closeId))
                .containsEntry("decision", "APPROVED")
                .containsEntry("actor_operator_id", admin)
                .containsEntry("approver_operator_id", admin)
                .containsEntry("reason", "棚卸し再確認");
        assertThat(period(closeId))
                .containsEntry("state", "REOPENED")
                .containsEntry("version", ((Number) beforePeriod.get("version")).longValue() + 1)
                .containsEntry("active_close_version_id", closeId);
        assertOldGraphUnchanged(oldGraph);
    }

    @Test
    void closedOkWithUnprovedFinalEventHorizonIsRejected() throws Exception {
        long admin = insertOperator("incomplete-horizon-admin", "ADMIN", "1234");
        long custodian = insertOperator("incomplete-horizon-custodian", "OPERATOR", "1234");
        long closeId = committedClosedOkWithUnprovedFinalEvent(admin, custodian);
        Map<String, Object> beforePeriod = period(closeId);
        int approvals = count("cash_action_approvals");

        reopen(closeId, admin, "incomplete-horizon-reopen", "証拠不足", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REOPEN_CUTOFF_PASSED"));

        assertThat(count("cash_action_approvals")).isEqualTo(approvals);
        assertThat(period(closeId)).isEqualTo(beforePeriod);
    }

    @ParameterizedTest(name = "SAFE approval composite cutoff: {0}")
    @ValueSource(strings = {"MISSING", "MISMATCH"})
    void safeOpenVarianceWithBrokenApprovalCompositeIsRejectedEvenWithEmptyEnvelopeSet(
            String scenario) throws Exception {
        long admin = insertOperator("missing-safe-approval-admin", "ADMIN", "1234");
        long counter = insertOperator("missing-safe-approval-counter", "OPERATOR", "1234");
        long closeId = committedSafeOpenVarianceWithBrokenApproval(admin, counter, scenario);
        Map<String, Object> beforePeriod = period(closeId);
        int approvals = count("cash_action_approvals");

        reopen(closeId, admin, "missing-safe-approval-reopen", "承認証拠不足", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REOPEN_CUTOFF_PASSED"));

        assertThat(count("cash_action_approvals")).isEqualTo(approvals);
        assertThat(period(closeId)).isEqualTo(beforePeriod);
    }

    @Test
    void settledDrawerCloseWithMismatchedApprovalCompositeIsRejected() throws Exception {
        long admin = insertOperator("settled-composite-admin", "ADMIN", "1234");
        long wrongAdmin = insertOperator("settled-composite-wrong-admin", "ADMIN", "5678");
        long custodian = insertOperator("settled-composite-custodian", "OPERATOR", "1234");
        installMismatchedCloseApprovalTrigger(wrongAdmin);
        long closeId;
        try {
            closeId = settledDrawerShortageClose(admin, custodian, "settled-composite");
        } finally {
            dropMismatchedCloseApprovalTrigger();
        }

        reopen(closeId, admin, "settled-composite-reopen", "承認組合せ不整合", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REOPEN_CUTOFF_PASSED"));
    }

    @ParameterizedTest(name = "settled event identity cutoff: {0}")
    @ValueSource(strings = {"SOURCE_TYPE", "SOURCE_ID", "SOURCE_VERSION", "BUSINESS_DATE"})
    void settledDrawerCloseWithMismatchedSettlementEventIdentityIsRejected(String field)
            throws Exception {
        long admin = insertOperator("settled-event-admin", "ADMIN", "1234");
        long custodian = insertOperator("settled-event-custodian", "OPERATOR", "1234");
        installMismatchedSettlementEventTrigger(field);
        long closeId;
        try {
            closeId = settledDrawerShortageClose(admin, custodian, "settled-event-" + field);
        } finally {
            dropMismatchedSettlementEventTrigger();
        }
        Map<String, Object> beforePeriod = period(closeId);
        OldGraphSnapshot graph = oldGraph(closeId);
        int approvals = count("cash_action_approvals");

        reopen(closeId, admin, "settled-event-reopen-" + field,
                        "精算イベント識別不整合", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REOPEN_CUTOFF_PASSED"));

        assertThat(count("cash_action_approvals")).isEqualTo(approvals);
        assertThat(period(closeId)).isEqualTo(beforePeriod);
        assertOldGraphUnchanged(graph);
    }

    @Test
    void reopenedDrawerBaselineStartsNullExpectedAndCancelRestoresReopened() throws Exception {
        long admin = insertOperator("drawer-baseline-admin", "ADMIN", "1234");
        long custodian = insertOperator("drawer-baseline-custodian", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                BUSINESS_DATE, unique("drawer-baseline"));
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", custodian);
        long oldClose = latestClose("PURCHASE_DRAWER");
        reopen(oldClose, admin, "drawer-baseline-reopen", "基準再確認", "1234")
                .andExpect(status().isOk());

        UUID session = startCount("PURCHASE_DRAWER", custodian, "drawer-baseline-start");
        assertThat(jdbc.queryForObject("SELECT frozen_expected_total FROM cash_count_sessions "
                + "WHERE id=?", Long.class, session)).isNull();
        cancelCount(session, custodian, "drawer-baseline-cancel")
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask").value("REOPENED"));

        assertReopenedPeriod(oldClose);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE period_id="
                + "(SELECT period_id FROM cash_close_versions WHERE id=?)", Integer.class, oldClose))
                .isEqualTo(1);

        UUID reclose = startCount("PURCHASE_DRAWER", custodian, "drawer-baseline-reclose-start");
        String oneThousand = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        submitAttempt(reclose, custodian, "drawer-baseline-reclose-1", oneThousand)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        submitAttempt(reclose, custodian, "drawer-baseline-reclose-2", oneThousand)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask").value("CLOSED"));
        assertBaselineReclose(oldClose, latestClose("PURCHASE_DRAWER"));
    }

    @Test
    void reopenedSafeBaselineStartsNullExpectedAndCancelRestoresReopened() throws Exception {
        long admin = insertOperator("safe-baseline-admin", "ADMIN", "1234");
        installSafeBaselineApprovalTrigger(admin);
        try {
            CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                    BUSINESS_DATE, unique("safe-baseline"));
        } finally {
            dropSafeBaselineApprovalTrigger();
        }
        long oldClose = latestClose("SAFE_RESERVE");
        reopen(oldClose, admin, "safe-baseline-reopen", "SAFE 基準再確認", "1234")
                .andExpect(status().isOk());

        UUID session = startCount("SAFE_RESERVE", admin, "safe-baseline-start");
        assertThat(jdbc.queryForObject("SELECT frozen_expected_total FROM cash_count_sessions "
                + "WHERE id=?", Long.class, session)).isNull();
        cancelCount(session, admin, "safe-baseline-cancel")
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask").value("REOPENED"));

        assertReopenedPeriod(oldClose);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_versions WHERE period_id="
                + "(SELECT period_id FROM cash_close_versions WHERE id=?)", Integer.class, oldClose))
                .isEqualTo(1);

        UUID reclose = startCount("SAFE_RESERVE", admin, "safe-baseline-reclose-start");
        String oneThousand = vector(0, 0, 1, 0, 0, 0, 0, 0, 0);
        submitAttempt(reclose, admin, "safe-baseline-reclose-1", oneThousand)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask").value("RECOUNT_SECOND"));
        submitAttempt(reclose, admin, "safe-baseline-reclose-2", oneThousand)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        long newClose = finalizeSafe(reclose, admin, "safe-baseline-reclose-finalize")
                .path("closeVersionId").asLong();
        assertBaselineReclose(oldClose, newClose);
    }

    @Test
    void exactReplayWinsBeforeCutoffButPinAndCanonicalPayloadStillApply() throws Exception {
        long admin = insertOperator("replay-admin", "ADMIN", "1234");
        long custodian = insertOperator("replay-custodian", "OPERATOR", "1234");
        long otherAdmin = insertOperator("replay-other-admin", "ADMIN", "5678");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian, "replay");
        String rawKey = unique("replay-key");

        reopenRaw(closeId, admin, rawKey, "再点検", "1234").andExpect(status().isOk());
        reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk()).andExpect(jsonPath("$.closeVersionId").value(closeId));
        reopenRaw(closeId, admin, rawKey, "変更理由", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        reopenRaw(closeId, otherAdmin, rawKey, "再点検", "5678")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        reopenRaw(closeId, admin, rawKey, "再点検", "9999")
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        for (int attempt = 0; attempt < 4; attempt++) {
            reopenRaw(closeId, admin, rawKey, "再点検", "9999")
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        }
        reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals "
                + "WHERE action_type='REOPEN'", Integer.class)).isEqualTo(1);
        assertReopenedPeriod(closeId);
    }

    @Test
    void drawerReplayRefreshesGuidanceForPendingAndTransferredCustody() throws Exception {
        long admin = insertOperator("replay-history-admin", "ADMIN", "1234");
        long incoming = insertOperator("replay-history-incoming", "OPERATOR", "5678");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, admin, "replay-history");
        String rawKey = unique("replay-history-key");
        JsonNode original = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT")));

        UUID handoverId = initiateCustody(admin, incoming, "replay-history-away-init");
        int approvalsBeforeReplay = count("cash_action_approvals");
        JsonNode pendingReplay = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk()).andExpect(jsonPath("$.allowedActions").isEmpty()));
        assertStableReceipt(original, pendingReplay);
        assertThat(count("cash_action_approvals")).isEqualTo(approvalsBeforeReplay);

        confirmCustody(handoverId, incoming, "5678", "replay-history-away-confirm");

        JsonNode replay = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions").isEmpty()));
        assertStableReceipt(original, replay);
        assertThat(count("cash_action_approvals")).isEqualTo(approvalsBeforeReplay);
    }

    @Test
    void drawerReplayOffersStartCountWhenAdminBecomesCustodianAfterApproval() throws Exception {
        long admin = insertOperator("replay-history-later-admin", "ADMIN", "1234");
        long outgoing = insertOperator("replay-history-outgoing", "OPERATOR", "5678");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, outgoing,
                "replay-history-later");
        String rawKey = unique("replay-history-later-key");
        JsonNode original = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions").isEmpty())
        );

        confirmCustodyChange(outgoing, admin, "1234", "replay-history-to-admin");

        JsonNode replay = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT")));
        assertStableReceipt(original, replay);
    }

    @Test
    void drawerReplayRefreshesGuidanceAcrossEqualTimestampEmergencyTakeover()
            throws Exception {
        long admin = insertOperator("replay-emergency-admin", "ADMIN", "1234");
        long incoming = insertOperator("replay-emergency-incoming", "OPERATOR", "1111");
        long takeoverAdmin = insertOperator("replay-emergency-takeover", "ADMIN", "5678");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, admin,
                "replay-emergency");
        String rawKey = unique("replay-emergency-key");
        JsonNode original = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT")));

        UUID handoverId = initiateCustody(admin, incoming, "replay-emergency-init");
        installEqualTimestampEmergencyTrigger();
        try {
            mvc.perform(post("/cash-control/custody-handovers/{handoverId}/emergency-takeover",
                            handoverId)
                            .header("Idempotency-Key", unique("replay-emergency-takeover"))
                            .requestAttr("operatorId", takeoverAdmin).requestAttr("role", "ADMIN")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"reason\":\"緊急交代\",\"pin\":\"5678\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.state").value("EMERGENCY_TAKEOVER"));
        } finally {
            dropEqualTimestampEmergencyTrigger();
        }
        assertThat(jdbc.queryForObject("SELECT action.acted_at=approval.decided_at "
                        + "FROM cash_custody_handover_actions action CROSS JOIN LATERAL "
                        + "(SELECT decided_at FROM cash_action_approvals "
                        + "WHERE action_type='REOPEN' ORDER BY id DESC LIMIT 1) approval "
                        + "WHERE action.handover_id=?", Boolean.class, handoverId)).isTrue();

        JsonNode replay = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions").isEmpty()));
        assertStableReceipt(original, replay);
    }

    @Test
    void drawerReplayHidesStartCountWhileCountingAndAfterReclose() throws Exception {
        long admin = insertOperator("replay-workflow-admin", "ADMIN", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, admin, "replay-workflow");
        String rawKey = unique("replay-workflow-key");
        JsonNode original = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT")));

        UUID session = startCount("PURCHASE_DRAWER", admin, "replay-workflow-start");
        JsonNode countingReplay = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk()).andExpect(jsonPath("$.allowedActions").isEmpty()));
        assertStableReceipt(original, countingReplay);
        submitAttempt(session, admin, "replay-workflow-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0)).andExpect(status().isOk());

        JsonNode reclosedReplay = responseJson(reopenRaw(closeId, admin, rawKey, "再点検", "1234")
                .andExpect(status().isOk()).andExpect(jsonPath("$.allowedActions").isEmpty()));
        assertStableReceipt(original, reclosedReplay);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals "
                + "WHERE action_type='REOPEN'", Integer.class)).isEqualTo(1);
    }

    @Test
    void safeReplayOffersStartCountOnlyWhileCleanReopened() throws Exception {
        long admin = insertOperator("replay-safe-admin", "ADMIN", "1234");
        long counter = insertOperator("replay-safe-counter", "OPERATOR", "5678");
        long closeId = safeOpenVarianceClose(admin, counter, "replay-safe");
        String rawKey = unique("replay-safe-key");
        JsonNode original = responseJson(reopenRaw(closeId, admin, rawKey, "SAFE 再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT")));
        JsonNode cleanReplay = responseJson(reopenRaw(closeId, admin, rawKey, "SAFE 再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT")));
        assertStableReceipt(original, cleanReplay);

        startCount("SAFE_RESERVE", counter, "replay-safe-start");
        JsonNode countingReplay = responseJson(reopenRaw(closeId, admin, rawKey,
                "SAFE 再点検", "1234").andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions").isEmpty()));
        assertStableReceipt(original, countingReplay);
    }

    @Test
    void replayKeyRejectsDifferentClose() throws Exception {
        long admin = insertOperator("payload-admin", "ADMIN", "1234");
        long purchase = insertOperator("payload-purchase", "OPERATOR", "1234");
        long petty = insertOperator("payload-petty", "OPERATOR", "1234");
        long purchaseClose = normalDrawerClose("PURCHASE_DRAWER", admin, purchase, "payload");
        long pettyClose = normalDrawerCloseOnExistingBaseline("PETTY_CASH", petty,
                "payload-petty");
        String winnerKey = unique("payload-key");
        reopenRaw(purchaseClose, admin, winnerKey, "再点検", "1234")
                .andExpect(status().isOk());
        reopenRaw(pettyClose, admin, winnerKey, "再点検", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
    }

    @ParameterizedTest(name = "malformed reopen winner field: {0}")
    @ValueSource(strings = {"ACTION", "AGGREGATE_TYPE", "AGGREGATE_ID", "DECISION",
            "ACTOR", "APPROVER"})
    void malformedStoredWinnerConflictsForEveryCanonicalField(String field) throws Exception {
        long admin = insertOperator("malformed-admin-" + field, "ADMIN", "1234");
        long other = insertOperator("malformed-other-" + field, "ADMIN", "5678");
        long custodian = insertOperator("malformed-custodian-" + field, "OPERATOR", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian,
                "malformed-" + field.toLowerCase());
        String malformedRaw = unique("malformed-key");
        String action = field.equals("ACTION") ? "EMERGENCY_CUSTODY_TAKEOVER" : "REOPEN";
        String aggregateType = field.equals("AGGREGATE_TYPE")
                ? "CASH_COUNT_SESSION" : "CASH_CLOSE_VERSION";
        String aggregateId = field.equals("AGGREGATE_ID") ? "999999" : Long.toString(closeId);
        String decision = field.equals("DECISION") ? "REJECTED" : "APPROVED";
        long actor = field.equals("ACTOR") ? other : admin;
        long approver = field.equals("APPROVER") ? other : admin;
        jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,"
                        + "decision,actor_operator_id,approver_operator_id,reason,idempotency_key) "
                        + "VALUES (?,?,?,?,?,?,?,?)",
                action, aggregateType, aggregateId, decision, actor, approver, "再点検",
                closingCommandKey("close-reopen", malformedRaw));
        reopenRaw(closeId, admin, malformedRaw, "再点検", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(period(closeId)).containsEntry("state", "CLOSED_OK");
    }

    @Test
    void currentDatabaseRoleAndOwnPinPrecedeLocatorAndReplay() throws Exception {
        long admin = insertOperator("fresh-auth-admin", "ADMIN", "1234");
        long other = insertOperator("fresh-auth-other", "ADMIN", "5678");
        long custodian = insertOperator("fresh-auth-custodian", "OPERATOR", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian, "fresh-auth");
        reopen(closeId, admin, "fresh-auth-winner", "再点検", "1234")
                .andExpect(status().isOk());

        reopen(closeId, admin, "fresh-auth-cross-pin", "再点検", "5678")
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        jdbc.update("UPDATE operators SET role='OPERATOR' WHERE id=?", other);
        reopen(99_999_999L, other, "fresh-auth-missing", "再点検", "5678")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_ADMIN_REQUIRED"));
    }

    @Test
    void currentDrawerCustodianAdminGetsStartCountAction() throws Exception {
        long admin = insertOperator("custodian-admin", "ADMIN", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, admin, "custodian-admin");
        reopen(closeId, admin, "custodian-admin-reopen", "再点検", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT"));
    }

    @Test
    void validActorAndPinSeeStableMissingClose() throws Exception {
        long admin = insertOperator("missing-admin", "ADMIN", "1234");
        reopen(99_999_999L, admin, "missing", "再点検", "1234")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("CASH_CLOSE_VERSION_NOT_FOUND"));
    }

    @ParameterizedTest(name = "new reopen cutoff: {0}")
    @ValueSource(strings = {"OUTSIDE_DATE", "LATER_EVENT", "PENDING_CUSTODY",
            "OPEN_SESSION", "LATER_PERIOD", "DEPENDENT_PERIOD", "OLD_REVISION",
            "ALREADY_REOPENED"})
    void everyNewRequestCutoffRejectsWithoutApprovalOrPeriodMutation(String scenario)
            throws Exception {
        long admin = insertOperator("cutoff-admin-" + scenario, "ADMIN", "1234");
        long custodian = insertOperator("cutoff-custodian-" + scenario, "OPERATOR", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian,
                "cutoff-" + scenario.toLowerCase());
        applyCutoffScenario(scenario, closeId, admin, custodian);
        Map<String, Object> beforePeriod = period(closeId);
        OldGraphSnapshot graph = oldGraph(closeId);
        int approvals = count("cash_action_approvals");

        reopen(closeId, admin, "cutoff-command-" + scenario, "再点検", "1234")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("REOPEN_CUTOFF_PASSED"));

        assertThat(count("cash_action_approvals")).isEqualTo(approvals);
        assertThat(period(closeId)).isEqualTo(beforePeriod);
        assertOldGraphUnchanged(graph);
    }

    @Test
    void completeSafeOpenVarianceIsReopenableAndImmutable() throws Exception {
        long admin = insertOperator("safe-open-admin", "ADMIN", "1234");
        long counter = insertOperator("safe-open-counter", "OPERATOR", "1234");
        long closeId = safeOpenVarianceClose(admin, counter, "safe-open");
        OldGraphSnapshot graph = oldGraph(closeId);

        reopen(closeId, admin, "safe-open-reopen", "SAFE 差異再確認", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT"));

        assertReopenedPeriod(closeId);
        assertOldGraphUnchanged(graph);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_cases "
                + "WHERE close_version_id=? AND status='OPEN'", Integer.class, closeId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_case_actions action "
                + "JOIN cash_variance_cases c ON c.id=action.variance_case_id "
                + "WHERE c.close_version_id=?", Integer.class, closeId)).isZero();
    }

    @Test
    void completeDailyTemporarySettlementIsReopenableAndImmutable() throws Exception {
        long admin = insertOperator("settled-admin", "ADMIN", "1234");
        long custodian = insertOperator("settled-custodian", "OPERATOR", "1234");
        long closeId = settledDrawerShortageClose(admin, custodian, "settled");
        appendLiabilityAndResolutionHistory(closeId, admin);
        OldGraphSnapshot graph = oldGraph(closeId);

        reopen(closeId, admin, "settled-reopen", "精算済差異再確認", "1234")
                .andExpect(status().isOk());

        assertReopenedPeriod(closeId);
        assertOldGraphUnchanged(graph);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_case_actions a "
                + "JOIN cash_variance_cases c ON c.id=a.variance_case_id "
                + "WHERE c.close_version_id=? AND a.action_type='TEMP_SETTLED'", Integer.class,
                closeId)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_variance_case_actions a "
                + "JOIN cash_variance_cases c ON c.id=a.variance_case_id "
                + "WHERE c.close_version_id=? AND a.action_type IN "
                + "('LIABILITY_DECIDED','RESOLVED')", Integer.class, closeId)).isEqualTo(2);
    }

    @Test
    void completeDrawerOverageWithReleasedEnvelopeIsReopenableAndImmutable() throws Exception {
        long admin = insertOperator("overage-admin", "ADMIN", "1234");
        long custodian = insertOperator("overage-custodian", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("overage-baseline"));
        long envelopeId = settledDrawerOverageEnvelope(admin, custodian,
                "B7B-OVERAGE-RELEASED", "overage");
        long closeId = latestClose("PURCHASE_DRAWER");
        releaseEnvelope(envelopeId, admin, "overage-release");
        OldGraphSnapshot graph = oldGraph(closeId);
        JsonNode graphJson = objectMapper.readTree(graph.json());
        assertThat(graphJson.path("envelopes").size()).isEqualTo(1);
        assertThat(graphJson.path("envelopeActions").size()).isEqualTo(1);
        assertThat(graphJson.path("events").size()).isEqualTo(2);
        assertThat(graphJson.path("postings").size()).isEqualTo(2);
        assertThat(graphJson.path("eventLines").size()).isEqualTo(2);

        reopen(closeId, admin, "overage-reopen", "過剰封印再確認", "1234")
                .andExpect(status().isOk());

        assertOldGraphUnchanged(graph);
    }

    @Test
    void safeCloseWithHistoricalEnvelopeVerificationIsReopenableAndImmutable() throws Exception {
        long admin = insertOperator("verified-safe-admin", "ADMIN", "1234");
        long purchase = insertOperator("verified-safe-purchase", "OPERATOR", "1234");
        long counter = insertOperator("verified-safe-counter", "OPERATOR", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("verified-safe-baseline"));
        String sealNo = "B7B-VERIFIED-SAFE";
        long envelopeId = settledDrawerOverageEnvelope(admin, purchase, sealNo,
                "verified-safe-drawer");
        UUID safeSession = startCount("SAFE_RESERVE", counter, "verified-safe-start");
        submitAttempt(safeSession, counter, "verified-safe-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        String finalizeResponse = mvc.perform(post(
                        "/cash-control/count-sessions/{session}/safe-finalize", safeSession)
                        .header("Idempotency-Key", unique("verified-safe-finalize"))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"envelopes\":[{\"envelopeId\":" + envelopeId
                                + ",\"sealNo\":\"" + sealNo + "\"}],"
                                + "\"reason\":\"SAFE 封印確認\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closeState").value("CLOSED_OK"))
                .andReturn().getResponse().getContentAsString();
        long closeId = objectMapper.readTree(finalizeResponse).path("closeVersionId").asLong();
        insertHistoricalCloseTargetApproval(closeId, admin);
        OldGraphSnapshot graph = oldGraph(closeId);
        JsonNode graphJson = objectMapper.readTree(graph.json());
        assertThat(graphJson.path("envelopes").size()).isEqualTo(1);
        assertThat(graphJson.path("verifications").size()).isEqualTo(1);
        assertThat(graphJson.path("approvals").size()).isEqualTo(1);

        reopen(closeId, admin, "verified-safe-reopen", "SAFE 封印再確認", "1234")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.allowedActions[0]").value("START_COUNT"));
        assertOldGraphUnchanged(graph);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_close_envelope_verifications "
                + "WHERE close_version_id=?", Integer.class, closeId)).isEqualTo(1);
    }

    @Test
    void twoDifferentKeysHaveOneFunctionalWinner() throws Exception {
        long admin = insertOperator("winner-admin", "ADMIN", "1234");
        long custodian = insertOperator("winner-custodian", "OPERATOR", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian, "winner");
        CountDownLatch start = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            Future<Integer> first = pool.submit(() -> concurrentReopenStatus(
                    closeId, admin, "winner-a", start));
            Future<Integer> second = pool.submit(() -> concurrentReopenStatus(
                    closeId, admin, "winner-b", start));
            start.countDown();
            assertThat(List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        } finally {
            pool.shutdownNow();
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals "
                + "WHERE action_type='REOPEN' AND aggregate_id=?", Integer.class,
                Long.toString(closeId))).isEqualTo(1);
        assertReopenedPeriod(closeId);
    }

    @Test
    void reopenedDrawerReclosesAsNextImmutableRevision() throws Exception {
        long admin = insertOperator("revision-admin", "ADMIN", "1234");
        long custodian = insertOperator("revision-custodian", "OPERATOR", "1234");
        long oldClose = normalDrawerClose("PURCHASE_DRAWER", admin, custodian, "revision");
        OldGraphSnapshot oldGraph = oldGraph(oldClose);
        reopen(oldClose, admin, "revision-reopen", "再計数", "1234")
                .andExpect(status().isOk());
        UUID newSession = startCount("PURCHASE_DRAWER", custodian, "revision-start");
        submitAttempt(newSession, custodian, "revision-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0)).andExpect(status().isOk());
        long newClose = latestClose("PURCHASE_DRAWER");

        assertThat(newClose).isNotEqualTo(oldClose);
        assertThat(jdbc.queryForMap("SELECT revision,previous_close_version_id,state "
                + "FROM cash_close_versions WHERE id=?", newClose))
                .containsEntry("revision", 2)
                .containsEntry("previous_close_version_id", oldClose)
                .containsEntry("state", "CLOSED_OK");
        assertOldGraphUnchanged(oldGraph);
        assertThat(period(newClose)).containsEntry("active_close_version_id", newClose)
                .containsEntry("state", "CLOSED_OK");
    }

    @ParameterizedTest(name = "reopen rollback and same-key retry: {0}")
    @ValueSource(strings = {"APPROVAL_AFTER", "PERIOD_AFTER", "DEFERRED"})
    void failuresRollbackApprovalAndPeriodAndSameKeyRetries(String stage) throws Exception {
        long admin = insertOperator("rollback-admin-" + stage, "ADMIN", "1234");
        long custodian = insertOperator("rollback-custodian-" + stage, "OPERATOR", "1234");
        long closeId = normalDrawerClose("PURCHASE_DRAWER", admin, custodian,
                "rollback-" + stage.toLowerCase());
        String before = cashSnapshot();
        String key = unique("rollback-key-" + stage);
        installReopenFailpoint(stage);
        try {
            reopenRaw(closeId, admin, key, "障害後再試行", "1234")
                    .andExpect(status().is5xxServerError());
            assertThat(cashSnapshot()).isEqualTo(before);
        } finally {
            dropReopenFailpoint();
        }

        reopenRaw(closeId, admin, key, "障害後再試行", "1234")
                .andExpect(status().isOk());
        assertReopenedPeriod(closeId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals "
                + "WHERE action_type='REOPEN' AND aggregate_id=?", Integer.class,
                Long.toString(closeId))).isEqualTo(1);
    }

    private org.springframework.test.web.servlet.ResultActions reopen(
            long closeId, long actor, String key, String reason, String pin) throws Exception {
        return reopenRaw(closeId, actor, unique(key), reason, pin);
    }

    private org.springframework.test.web.servlet.ResultActions reopenRaw(
            long closeId, long actor, String rawKey, String reason, String pin) throws Exception {
        return mvc.perform(post("/cash-control/close-versions/{closeId}/reopen", closeId)
                .header("Idempotency-Key", rawKey)
                .requestAttr("operatorId", actor).requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"" + reason + "\",\"pin\":\"" + pin + "\"}"));
    }

    private void applyCutoffScenario(String scenario, long closeId, long admin, long custodian)
            throws Exception {
        long periodId = jdbc.queryForObject("SELECT period_id FROM cash_close_versions WHERE id=?",
                Long.class, closeId);
        switch (scenario) {
            case "OUTSIDE_DATE" -> clock.set(BUSINESS_DATE.plusDays(1)
                    .atStartOfDay(ZoneOffset.UTC).toInstant());
            case "LATER_EVENT" -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> {
                        long event = jdbc.queryForObject("INSERT INTO cash_events(event_type,"
                                        + "business_date,amount,source_type,source_id,source_version,"
                                        + "idempotency_key,actor_operator_id,reason) VALUES "
                                        + "('CASH_ORDER_RETURN_IN',?,1,'CASH_ORDER','cutoff',1,?,?,"
                                        + "'later fact') RETURNING id", Long.class, BUSINESS_DATE,
                                unique("cutoff-event"), admin);
                        jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                        + "affects_operating_expected) VALUES "
                                        + "(?,'PURCHASE_DRAWER',1,TRUE)", event);
                    });
            case "PENDING_CUSTODY" -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> {
                        long incoming = insertOperator("cutoff-incoming", "OPERATOR", "1234");
                        UUID handover = jdbc.queryForObject("INSERT INTO cash_custody_handovers("
                                        + "account_code,outgoing_operator_id,proposed_incoming_operator_id,"
                                        + "reason,idempotency_key) VALUES ('PURCHASE_DRAWER',?,?,"
                                        + "'pending cutoff',?) RETURNING id", UUID.class,
                                custodian, incoming, unique("cutoff-handover"));
                        jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=? "
                                + "WHERE account_code='PURCHASE_DRAWER'", handover);
                    });
            case "OPEN_SESSION" -> new TransactionTemplate(transactionManager)
                    .executeWithoutResult(status -> jdbc.update("INSERT INTO cash_count_sessions("
                                    + "period_id,frozen_event_seq,frozen_expected_total,"
                                    + "period_version_at_open,opened_by_operator_id,idempotency_key) "
                                    + "VALUES (?,0,1000,1,?,?)", periodId, custodian,
                            unique("cutoff-open-session")));
            case "LATER_PERIOD" -> jdbc.update("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state) VALUES "
                            + "('PURCHASE_DRAWER',?,?, 'DAILY','OPEN')",
                    BUSINESS_DATE.plusDays(1), BUSINESS_DATE.plusDays(1));
            case "DEPENDENT_PERIOD" -> jdbc.update("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state,opened_from_close_version_id) VALUES "
                            + "('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?)",
                    BUSINESS_DATE.plusDays(1), BUSINESS_DATE.plusDays(1), closeId);
            case "OLD_REVISION" -> {
                reopen(closeId, admin, "old-revision-reopen", "再点検", "1234")
                        .andExpect(status().isOk());
                UUID session = startCount("PURCHASE_DRAWER", custodian, "old-revision-start");
                submitAttempt(session, custodian, "old-revision-attempt",
                        vector(0, 0, 1, 0, 0, 0, 0, 0, 0)).andExpect(status().isOk());
            }
            case "ALREADY_REOPENED" -> reopen(closeId, admin, "already-reopened-first",
                    "再点検", "1234").andExpect(status().isOk());
            default -> throw new IllegalArgumentException(scenario);
        }
    }

    private long safeOpenVarianceClose(long admin, long counter, String prefix) throws Exception {
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        UUID session = startCount("SAFE_RESERVE", counter, prefix + "-start");
        String nineHundred = vector(0, 0, 0, 1, 4, 0, 0, 0, 0);
        submitAttempt(session, counter, prefix + "-attempt-1", nineHundred)
                .andExpect(status().isOk());
        submitAttempt(session, counter, prefix + "-attempt-2", nineHundred)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("SAFE_ADMIN_APPROVAL_REQUIRED"));
        String response = mvc.perform(post(
                        "/cash-control/count-sessions/{session}/safe-finalize", session)
                        .header("Idempotency-Key", unique(prefix + "-finalize"))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"envelopes\":[],\"nextReviewAt\":\"2026-09-10T00:00:00Z\","
                                + "\"reason\":\"SAFE 差異確認\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closeState").value("CLOSED_WITH_OPEN_VARIANCE"))
                .andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(response).path("closeVersionId").asLong();
    }

    private JsonNode finalizeSafe(UUID session, long admin, String key) throws Exception {
        String response = mvc.perform(post(
                        "/cash-control/count-sessions/{session}/safe-finalize", session)
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"envelopes\":[],\"reason\":\"SAFE 基準再確定\","
                                + "\"pin\":\"1234\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closeState").value("BASELINE_CLOSED"))
                .andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(response);
    }

    private int concurrentReopenStatus(long closeId, long admin, String key,
                                       CountDownLatch start) throws Exception {
        start.await(10, TimeUnit.SECONDS);
        return reopen(closeId, admin, key, "同時再開", "1234")
                .andReturn().getResponse().getStatus();
    }

    private JsonNode responseJson(org.springframework.test.web.servlet.ResultActions response)
            throws Exception {
        return objectMapper.readTree(response.andReturn().getResponse().getContentAsString());
    }

    private void assertStableReceipt(JsonNode original, JsonNode replay) {
        assertThat(replay.path("closeVersionId")).isEqualTo(original.path("closeVersionId"));
        assertThat(replay.path("accountCode")).isEqualTo(original.path("accountCode"));
        assertThat(replay.path("nextTask")).isEqualTo(original.path("nextTask"));
    }

    private void confirmCustodyChange(long outgoing, long incoming, String incomingPin,
                                      String prefix) throws Exception {
        UUID handoverId = initiateCustody(outgoing, incoming, prefix + "-init");
        confirmCustody(handoverId, incoming, incomingPin, prefix + "-confirm");
    }

    private void confirmCustody(UUID handoverId, long incoming, String incomingPin,
                                String key) throws Exception {
        mvc.perform(post("/cash-control/custody-handovers/{handoverId}/confirm", handoverId)
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", incoming).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"pin\":\"" + incomingPin + "\"}"))
                .andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT current_custodian_operator_id "
                        + "FROM cash_account_states WHERE account_code='PURCHASE_DRAWER'",
                Long.class)).isEqualTo(incoming);
    }

    private UUID initiateCustody(long outgoing, long incoming, String key) throws Exception {
        String pending = mvc.perform(post(
                        "/cash-control/accounts/PURCHASE_DRAWER/custody-handovers")
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", outgoing).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"incomingOperatorId\":" + incoming
                                + ",\"reason\":\"再開後引継ぎ\"}"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return UUID.fromString(objectMapper.readTree(pending).path("handoverId").asText());
    }

    private long committedClosedOkWithUnprovedFinalEvent(long admin, long custodian) {
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("incomplete-horizon-baseline"));
        return new TransactionTemplate(transactionManager).execute(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", custodian);
            long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state,opened_from_close_version_id) "
                            + "VALUES ('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?) RETURNING id",
                    Long.class, BUSINESS_DATE, BUSINESS_DATE, latestClose("PURCHASE_DRAWER"));
            UUID sessionId = UUID.randomUUID();
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                            + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                            + "idempotency_key) VALUES (?,?,0,1000,0,?,?)",
                    sessionId, periodId, custodian, unique("incomplete-horizon-session"));
            long attemptId = insertDirectAttempt(sessionId, custodian, 1000,
                    unique("incomplete-horizon-attempt"));
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                            + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'COMPLETED',?,?,'count complete',?)",
                    sessionId, attemptId, custodian, unique("incomplete-horizon-terminal"));
            long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,"
                            + "amount,source_type,source_id,source_version,idempotency_key,"
                            + "actor_operator_id,reason) VALUES ('CASH_ORDER_RETURN_IN',?,1,"
                            + "'CASH_ORDER','incomplete-horizon',1,?,?, 'late fact') RETURNING id",
                    Long.class, BUSINESS_DATE, unique("incomplete-horizon-event"), admin);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                    + "affects_operating_expected) VALUES (?,'PURCHASE_DRAWER',1,TRUE)", eventId);
            long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')",
                    Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                            + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                            + "frozen_expected_total,initial_actual_total,original_variance,settlement_total,"
                            + "final_actual_total,final_difference,next_opening_total,counted_by_operator_id,"
                            + "closed_by_operator_id,idempotency_key) VALUES (?,?,1,?,?,'CLOSED_OK',"
                            + "1000,0,1,1000,1000,0,0,1000,0,1000,?,?,?)",
                    closeId, periodId, sessionId, attemptId, custodian, custodian,
                    unique("incomplete-horizon-close"));
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_OK',version=1,"
                    + "active_close_version_id=? WHERE id=?", closeId, periodId);
            return closeId;
        });
    }

    private long committedSafeOpenVarianceWithBrokenApproval(long admin, long counter,
                                                              String scenario) {
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique("missing-safe-approval-baseline"));
        return new TransactionTemplate(transactionManager).execute(status -> {
            long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state,opened_from_close_version_id) "
                            + "VALUES ('SAFE_RESERVE',DATE '2026-08-01',?,'MONTHLY','OPEN',?) RETURNING id",
                    Long.class, BUSINESS_DATE, latestClose("SAFE_RESERVE"));
            UUID sessionId = UUID.randomUUID();
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                            + "frozen_expected_total,frozen_custody_seq,period_version_at_open,"
                            + "opened_by_operator_id,idempotency_key) VALUES (?,?,0,1000,0,0,?,?)",
                    sessionId, periodId, counter, unique("missing-safe-approval-session"));
            long attemptId = insertDirectAttempt(sessionId, counter, 900,
                    unique("missing-safe-approval-attempt"));
            insertDirectAttempt(sessionId, counter, 900, 2,
                    unique("missing-safe-approval-attempt-2"));
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                            + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'COMPLETED',?,?,'count complete',?)",
                    sessionId, attemptId, counter, unique("missing-safe-approval-terminal"));
            long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')",
                    Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                            + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                            + "frozen_custody_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,"
                            + "next_opening_total,loose_cash_total,sealed_verified_total,"
                            + "counted_by_operator_id,closed_by_operator_id,approved_by_operator_id,"
                            + "idempotency_key) VALUES (?,?,1,?,?,'CLOSED_WITH_OPEN_VARIANCE',1000,0,0,0,"
                            + "1000,900,-100,0,900,-100,900,900,0,?,?,?,?)",
                    closeId, periodId, sessionId, attemptId, counter, admin,
                    scenario.equals("MISSING") ? null : counter,
                    unique("missing-safe-approval-close"));
            jdbc.update("INSERT INTO cash_variance_cases(account_code,period_id,close_version_id,"
                            + "kind,original_expected,initial_actual,original_variance,next_review_at) "
                            + "VALUES ('SAFE_RESERVE',?,?,'SHORTAGE',1000,900,-100,"
                            + "TIMESTAMPTZ '2026-09-10 00:00:00+00')",
                    periodId, closeId);
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_WITH_OPEN_VARIANCE',"
                    + "version=1,active_close_version_id=? WHERE id=?", closeId, periodId);
            return closeId;
        });
    }

    private long insertDirectAttempt(UUID sessionId, long actor, long total, String key) {
        return insertDirectAttempt(sessionId, actor, total, 1, key);
    }

    private long insertDirectAttempt(UUID sessionId, long actor, long total,
                                     int attemptNo, String key) {
        long attemptId = jdbc.queryForObject("INSERT INTO cash_count_attempts(session_id,attempt_no,"
                        + "counted_total,counted_by_operator_id,idempotency_key) "
                        + "VALUES (?,?,?,?,?) RETURNING id",
                Long.class, sessionId, attemptNo, total, actor, key);
        int[] denominations = {10000, 5000, 1000, 500, 100, 50, 10, 5, 1};
        for (int denomination : denominations) {
            int quantity = total == 1000 && denomination == 1000 ? 1
                    : total == 900 && denomination == 500 ? 1
                    : total == 900 && denomination == 100 ? 4 : 0;
            jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,"
                            + "denomination_value,quantity) VALUES (?,?,?)",
                    attemptId, denomination, quantity);
        }
        return attemptId;
    }

    private void installReopenFailpoint(String stage) {
        dropReopenFailpoint();
        jdbc.execute("CREATE FUNCTION b7b_failpoint() RETURNS trigger LANGUAGE plpgsql AS $$ "
                + "BEGIN RAISE EXCEPTION 'B7B_FAILPOINT'; END $$");
        switch (stage) {
            case "APPROVAL_AFTER" -> jdbc.execute("CREATE TRIGGER b7b_failpoint_trigger "
                    + "AFTER INSERT ON cash_action_approvals FOR EACH ROW WHEN "
                    + "(NEW.action_type='REOPEN') EXECUTE FUNCTION b7b_failpoint()");
            case "PERIOD_AFTER" -> jdbc.execute("CREATE TRIGGER b7b_failpoint_trigger "
                    + "AFTER UPDATE ON cash_control_periods FOR EACH ROW WHEN "
                    + "(NEW.state='REOPENED') EXECUTE FUNCTION b7b_failpoint()");
            case "DEFERRED" -> jdbc.execute("CREATE CONSTRAINT TRIGGER b7b_failpoint_trigger "
                    + "AFTER UPDATE ON cash_control_periods DEFERRABLE INITIALLY DEFERRED "
                    + "FOR EACH ROW WHEN (NEW.state='REOPENED') EXECUTE FUNCTION b7b_failpoint()");
            default -> throw new IllegalArgumentException(stage);
        }
    }

    private void dropReopenFailpoint() {
        for (String table : List.of("cash_action_approvals", "cash_control_periods")) {
            jdbc.execute("DROP TRIGGER IF EXISTS b7b_failpoint_trigger ON " + table);
        }
        jdbc.execute("DROP FUNCTION IF EXISTS b7b_failpoint()");
    }

    private void installMismatchedCloseApprovalTrigger(long wrongAdmin) {
        dropMismatchedCloseApprovalTrigger();
        jdbc.execute("CREATE FUNCTION b7b_mismatch_close_approval() RETURNS trigger "
                + "LANGUAGE plpgsql AS $$ BEGIN IF NEW.state='CLOSED_VARIANCE_SETTLED' THEN "
                + "NEW.approved_by_operator_id=" + wrongAdmin + "; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER b7b_mismatch_close_approval_trigger BEFORE INSERT "
                + "ON cash_close_versions FOR EACH ROW EXECUTE FUNCTION "
                + "b7b_mismatch_close_approval()");
    }

    private void dropMismatchedCloseApprovalTrigger() {
        jdbc.execute("DROP TRIGGER IF EXISTS b7b_mismatch_close_approval_trigger "
                + "ON cash_close_versions");
        jdbc.execute("DROP FUNCTION IF EXISTS b7b_mismatch_close_approval()");
    }

    private void installMismatchedSettlementEventTrigger(String field) {
        dropMismatchedSettlementEventTrigger();
        String mutation = switch (field) {
            case "SOURCE_TYPE" -> "NEW.source_type='NOT_VARIANCE';";
            case "SOURCE_ID" -> "NEW.source_id='forged-variance-source';";
            case "SOURCE_VERSION" -> "NEW.source_version=2;";
            case "BUSINESS_DATE" -> "NEW.business_date=NEW.business_date-1;";
            default -> throw new IllegalArgumentException(field);
        };
        jdbc.execute("CREATE FUNCTION b7b_mismatch_settlement_event() RETURNS trigger "
                + "LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type IN "
                + "('SHORTAGE_TOPUP_IN','OVERAGE_SEAL') THEN " + mutation
                + " END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER b7b_mismatch_settlement_event_trigger BEFORE INSERT "
                + "ON cash_events FOR EACH ROW EXECUTE FUNCTION "
                + "b7b_mismatch_settlement_event()");
    }

    private void dropMismatchedSettlementEventTrigger() {
        jdbc.execute("DROP TRIGGER IF EXISTS b7b_mismatch_settlement_event_trigger "
                + "ON cash_events");
        jdbc.execute("DROP FUNCTION IF EXISTS b7b_mismatch_settlement_event()");
    }

    private void installSafeBaselineApprovalTrigger(long admin) {
        dropSafeBaselineApprovalTrigger();
        jdbc.execute("CREATE FUNCTION b7b_safe_baseline_approval() RETURNS trigger "
                + "LANGUAGE plpgsql AS $$ BEGIN IF NEW.state='BASELINE_CLOSED' AND "
                + "NEW.frozen_custody_seq IS NOT NULL THEN NEW.approved_by_operator_id="
                + admin + "; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER b7b_safe_baseline_approval_trigger BEFORE INSERT "
                + "ON cash_close_versions FOR EACH ROW EXECUTE FUNCTION "
                + "b7b_safe_baseline_approval()");
    }

    private void dropSafeBaselineApprovalTrigger() {
        jdbc.execute("DROP TRIGGER IF EXISTS b7b_safe_baseline_approval_trigger "
                + "ON cash_close_versions");
        jdbc.execute("DROP FUNCTION IF EXISTS b7b_safe_baseline_approval()");
    }

    private void installEqualTimestampEmergencyTrigger() {
        dropEqualTimestampEmergencyTrigger();
        jdbc.execute("CREATE FUNCTION b7b_equal_emergency_time() RETURNS trigger "
                + "LANGUAGE plpgsql AS $$ BEGIN IF NEW.action_type='EMERGENCY_TAKEOVER' THEN "
                + "SELECT decided_at INTO NEW.acted_at FROM cash_action_approvals "
                + "WHERE action_type='REOPEN' ORDER BY id DESC LIMIT 1; END IF; "
                + "RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER b7b_equal_emergency_time_trigger BEFORE INSERT "
                + "ON cash_custody_handover_actions FOR EACH ROW EXECUTE FUNCTION "
                + "b7b_equal_emergency_time()");
    }

    private void dropEqualTimestampEmergencyTrigger() {
        jdbc.execute("DROP TRIGGER IF EXISTS b7b_equal_emergency_time_trigger "
                + "ON cash_custody_handover_actions");
        jdbc.execute("DROP FUNCTION IF EXISTS b7b_equal_emergency_time()");
    }

    private String cashSnapshot() {
        return jdbc.queryForObject("""
                SELECT jsonb_build_object(
                  'accounts',(SELECT jsonb_agg(to_jsonb(row) ORDER BY row.account_code)
                              FROM cash_account_states row),
                  'restricted',(SELECT to_jsonb(row) FROM cash_restricted_custody_state row),
                  'periods',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                             FROM cash_control_periods row),
                  'sessions',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                              FROM cash_count_sessions row),
                  'attempts',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                              FROM cash_count_attempts row),
                  'lines',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                           FROM cash_count_denomination_lines row),
                  'terminals',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                               FROM cash_count_session_actions row),
                  'closes',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                            FROM cash_close_versions row),
                  'cases',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                           FROM cash_variance_cases row),
                  'caseActions',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                                 FROM cash_variance_case_actions row),
                  'settlements',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                                 FROM cash_variance_settlements row),
                  'envelopes',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                               FROM restricted_cash_envelopes row),
                  'envelopeActions',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                                     FROM restricted_cash_envelope_actions row),
                  'verifications',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                                   FROM cash_close_envelope_verifications row),
                  'events',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                            FROM cash_events row),
                  'eventLines',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                                FROM cash_event_denomination_lines row),
                  'postings',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                              FROM cash_postings row),
                  'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(row) ORDER BY row.id),'[]'::jsonb)
                               FROM cash_action_approvals row))::text
                """, String.class);
    }

    private long normalDrawerClose(String account, long baselineActor, long custodian,
                                   String prefix) throws Exception {
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, baselineActor,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        return normalDrawerCloseOnExistingBaseline(account, custodian, prefix);
    }

    private long normalDrawerCloseOnExistingBaseline(String account, long custodian,
                                                     String prefix) throws Exception {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code=?", custodian, account);
        long source = latestClose(account);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES (?,?,?,'DAILY','OPEN',?)",
                account, BUSINESS_DATE, BUSINESS_DATE, source);
        UUID session = startCount(account, custodian, prefix + "-start");
        submitAttempt(session, custodian, prefix + "-attempt",
                vector(0, 0, 1, 0, 0, 0, 0, 0, 0))
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask").value("CLOSED"));
        return jdbc.queryForObject("SELECT active_close_version_id FROM cash_control_periods "
                + "WHERE account_code=? AND period_start=?", Long.class, account, BUSINESS_DATE);
    }

    private long settledDrawerShortageClose(long admin, long custodian, String prefix)
            throws Exception {
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, admin,
                LocalDate.of(2026, 7, 31), unique(prefix + "-baseline"));
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", custodian);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?)",
                BUSINESS_DATE, BUSINESS_DATE, latestClose("PURCHASE_DRAWER"));
        UUID session = startCount("PURCHASE_DRAWER", custodian, prefix + "-start");
        String nineHundred = vector(0, 0, 0, 1, 4, 0, 0, 0, 0);
        submitAttempt(session, custodian, prefix + "-attempt-1", nineHundred)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask")
                        .value("RECOUNT_SECOND"));
        submitAttempt(session, custodian, prefix + "-attempt-2", nineHundred)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask")
                        .value("VARIANCE_SETTLEMENT_REQUIRED"));
        String response = mvc.perform(post(
                        "/cash-control/count-sessions/{session}/variance-settlement", session)
                        .header("Idempotency-Key", unique(prefix + "-settlement"))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"settlementDenominations\":"
                                + vector(0, 0, 0, 0, 1, 0, 0, 0, 0)
                                + ",\"finalDenominations\":"
                                + vector(0, 0, 0, 1, 5, 0, 0, 0, 0)
                                + ",\"fundsProviderName\":\"外部補填者\","
                                + "\"reason\":\"不足補填\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("CLOSED"))
                .andReturn().getResponse().getContentAsString();
        return objectMapper.readTree(response).path("closeVersionId").asLong();
    }

    private long settledDrawerOverageEnvelope(long admin, long custodian, String sealNo,
                                               String prefix) throws Exception {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", custodian);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                        + "state,opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?)",
                BUSINESS_DATE, BUSINESS_DATE, latestClose("PURCHASE_DRAWER"));
        UUID session = startCount("PURCHASE_DRAWER", custodian, prefix + "-start");
        String elevenHundred = vector(0, 0, 1, 0, 1, 0, 0, 0, 0);
        submitAttempt(session, custodian, prefix + "-attempt-1", elevenHundred)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask")
                        .value("RECOUNT_SECOND"));
        submitAttempt(session, custodian, prefix + "-attempt-2", elevenHundred)
                .andExpect(status().isOk()).andExpect(jsonPath("$.nextTask")
                        .value("VARIANCE_SETTLEMENT_REQUIRED"));
        mvc.perform(post("/cash-control/count-sessions/{session}/variance-settlement", session)
                        .header("Idempotency-Key", unique(prefix + "-settlement"))
                        .requestAttr("operatorId", admin).requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"settlementDenominations\":"
                                + vector(0, 0, 0, 0, 1, 0, 0, 0, 0)
                                + ",\"finalDenominations\":"
                                + vector(0, 0, 1, 0, 0, 0, 0, 0, 0)
                                + ",\"sealNo\":\"" + sealNo + "\","
                                + "\"reason\":\"過剰封印\",\"pin\":\"1234\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextTask").value("CLOSED"));
        return jdbc.queryForObject("SELECT id FROM restricted_cash_envelopes WHERE seal_no=?",
                Long.class, sealNo);
    }

    private void appendLiabilityAndResolutionHistory(long closeId, long admin) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            long caseId = jdbc.queryForObject("SELECT id FROM cash_variance_cases "
                    + "WHERE close_version_id=?", Long.class, closeId);
            long liabilityApproval = insertCaseApproval(caseId, "VARIANCE_LIABILITY", admin,
                    unique("settled-liability-approval"));
            jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,"
                            + "approval_id,liability_decision,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'LIABILITY_DECIDED',?,'NOT_LIABLE',?,'責任なし',?)",
                    caseId, liabilityApproval, admin, unique("settled-liability-action"));
            long resolutionApproval = insertCaseApproval(caseId, "VARIANCE_RESOLUTION", admin,
                    unique("settled-resolution-approval"));
            jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,"
                            + "approval_id,resolution_code,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'RESOLVED',?,'ADMIN_CONFIRMED',?,'解決確認',?)",
                    caseId, resolutionApproval, admin, unique("settled-resolution-action"));
        });
    }

    private long insertCaseApproval(long caseId, String actionType, long admin, String key) {
        return jdbc.queryForObject("INSERT INTO cash_action_approvals(action_type,aggregate_type,"
                        + "aggregate_id,decision,actor_operator_id,approver_operator_id,reason,"
                        + "idempotency_key) VALUES (?,'CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                        + "'履歴確認',?) RETURNING id",
                Long.class, actionType, Long.toString(caseId), admin, admin, key);
    }

    private void releaseEnvelope(long envelopeId, long admin, String prefix) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,"
                            + "amount,source_type,source_id,envelope_id,idempotency_key,"
                            + "actor_operator_id,reason) SELECT 'SEALED_RELEASE_TO_SAFE_IN',?,amount,"
                            + "'ENVELOPE',?,id,?,?, '封印解除' FROM restricted_cash_envelopes "
                            + "WHERE id=? RETURNING id",
                    Long.class, BUSINESS_DATE, prefix, unique(prefix + "-event"), admin, envelopeId);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                            + "affects_operating_expected) SELECT ?,'SAFE_RESERVE',amount,TRUE "
                            + "FROM restricted_cash_envelopes WHERE id=?",
                    eventId, envelopeId);
            jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,"
                            + "denomination_value,quantity) SELECT ?,100,amount/100 "
                            + "FROM restricted_cash_envelopes WHERE id=?",
                    eventId, envelopeId);
            jdbc.update("INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,"
                            + "amount,event_id,actor_operator_id,approved_by_operator_id,reason,"
                            + "idempotency_key) SELECT id,'RELEASED_TO_AVAILABLE',amount,?,?,?,"
                            + "'封印解除',? FROM restricted_cash_envelopes WHERE id=?",
                    eventId, admin, admin, unique(prefix + "-action"), envelopeId);
        });
    }

    private void insertHistoricalCloseTargetApproval(long closeId, long admin) {
        jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,"
                        + "decision,actor_operator_id,approver_operator_id,reason,idempotency_key) "
                        + "VALUES ('ENVELOPE_RELEASE','CASH_CLOSE_VERSION',?,'APPROVED',?,?,"
                        + "'既存 close approval',?)",
                Long.toString(closeId), admin, admin, unique("safe-existing-close-approval"));
    }

    private UUID startCount(String account, long actor, String key) throws Exception {
        String response = mvc.perform(post("/cash-control/accounts/{account}/count-sessions", account)
                        .header("Idempotency-Key", unique(key))
                        .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_STARTED\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return UUID.fromString(objectMapper.readTree(response).path("sessionId").asText());
    }

    private org.springframework.test.web.servlet.ResultActions submitAttempt(
            UUID session, long actor, String key, String denominations) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{session}/attempts", session)
                .header("Idempotency-Key", unique(key))
                .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":"
                        + denominations + "}"));
    }

    private org.springframework.test.web.servlet.ResultActions cancelCount(
            UUID session, long actor, String key) throws Exception {
        return mvc.perform(post("/cash-control/count-sessions/{session}/cancel", session)
                .header("Idempotency-Key", unique(key))
                .requestAttr("operatorId", actor).requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"点検取消\"}"));
    }

    private void assertReopenedPeriod(long oldClose) {
        assertThat(period(oldClose)).containsEntry("state", "REOPENED")
                .containsEntry("active_close_version_id", oldClose);
    }

    private void assertBaselineReclose(long oldClose, long newClose) {
        assertThat(newClose).isNotEqualTo(oldClose);
        assertThat(jdbc.queryForMap("SELECT revision,previous_close_version_id,state,"
                        + "frozen_expected_total,original_variance,final_difference "
                        + "FROM cash_close_versions WHERE id=?", newClose))
                .containsEntry("revision", 2)
                .containsEntry("previous_close_version_id", oldClose)
                .containsEntry("state", "BASELINE_CLOSED")
                .containsEntry("frozen_expected_total", null)
                .containsEntry("original_variance", null)
                .containsEntry("final_difference", null);
        assertThat(period(newClose)).containsEntry("state", "BASELINE_CLOSED")
                .containsEntry("active_close_version_id", newClose);
    }

    private Map<String, Object> period(long closeId) {
        return jdbc.queryForMap("SELECT state,version,active_close_version_id,updated_at "
                + "FROM cash_control_periods WHERE id=(SELECT period_id FROM cash_close_versions "
                + "WHERE id=?)", closeId);
    }

    private record OldGraphSnapshot(long closeId, List<Long> envelopeIds, List<Long> eventIds,
                                    List<Long> approvalIds, String json) { }

    private OldGraphSnapshot oldGraph(long closeId) {
        List<Long> envelopeIds = jdbc.queryForList("""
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
        List<Long> approvalIds = jdbc.queryForList("""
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
        List<Long> eventIds = jdbc.queryForList("""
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
                oldGraphJson(closeId, envelopeIds, eventIds, approvalIds));
    }

    private void assertOldGraphUnchanged(OldGraphSnapshot before) {
        assertThat(oldGraphJson(before.closeId(), before.envelopeIds(), before.eventIds(),
                before.approvalIds()))
                .isEqualTo(before.json());
    }

    private String oldGraphJson(long closeId, List<Long> envelopeIds, List<Long> eventIds,
                                List<Long> approvalIds) {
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
                                FROM cash_event_denomination_lines l
                                WHERE l.event_id IN (%s)),
                  'envelopes',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb)
                               FROM restricted_cash_envelopes e WHERE e.id IN (%s)),
                  'envelopeActions',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                                     FROM restricted_cash_envelope_actions a
                                     JOIN restricted_cash_envelopes e ON e.id=a.envelope_id
                                     WHERE e.id IN (%s)),
                  'verifications',(SELECT COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]'::jsonb)
                                   FROM cash_close_envelope_verifications v WHERE v.close_version_id=?),
                  'approvals',(SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
                               FROM cash_action_approvals a
                               WHERE a.id IN (%s)),
                  'accountState',(SELECT to_jsonb(s) FROM cash_account_states s
                                  JOIN cash_control_periods p ON p.account_code=s.account_code
                                  JOIN cash_close_versions c ON c.period_id=p.id
                                  WHERE c.id=?),
                  'restrictedCustody',(SELECT to_jsonb(s)
                                       FROM cash_restricted_custody_state s
                                       WHERE singleton_id=TRUE))::text
                """.formatted(eventIdsSql, eventIdsSql, eventIdsSql,
                envelopeIdsSql, envelopeIdsSql, approvalIdsSql);
        return jdbc.queryForObject(sql, String.class, closeId, closeId, closeId, closeId,
                closeId, closeId, closeId, closeId, closeId, closeId);
    }

    private String idList(List<Long> ids) {
        return ids.isEmpty() ? "NULL"
                : ids.stream().map(String::valueOf)
                .collect(java.util.stream.Collectors.joining(","));
    }

    private long latestClose(String account) {
        return jdbc.queryForObject("SELECT active_close_version_id FROM cash_control_periods "
                + "WHERE account_code=? AND active_close_version_id IS NOT NULL "
                + "ORDER BY period_end DESC LIMIT 1", Long.class, account);
    }

    private int count(String table) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class);
    }

    private long insertOperator(String suffix, String role, String pin) {
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('再開テスト',?,?,TRUE,?) RETURNING id", Long.class,
                unique(suffix), role, new BCryptPasswordEncoder().encode(pin));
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

    private String closingCommandKey(String namespace, String rawKey) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(rawKey.trim().getBytes(StandardCharsets.UTF_8));
            return namespace + ":" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @TestConfiguration
    static class FixedClockConfiguration {
        @Bean @Primary
        MutableClock cashReopenClock() {
            return new MutableClock(BUSINESS_DATE.atStartOfDay(ZoneOffset.UTC).toInstant());
        }
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> instant;
        MutableClock(Instant initial) { instant = new AtomicReference<>(initial); }
        void set(Instant next) { instant.set(next); }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return instant.get(); }
    }
}
