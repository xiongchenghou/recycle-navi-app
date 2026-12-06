package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.entity.OperatorCapability;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-custody-emergency-security-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class CashCustodyEmergencySecurityPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_custody_emergency_security")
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
    ObjectMapper objectMapper;

    @Test
    void emergencyTakeoverUsesFreshDbAdminAndOwnPinWithoutFundCapabilityBeforeAnyWrite()
            throws Exception {
        long outgoingId = insertOperator("emergency-outgoing", "引継元", "OPERATOR", true, "1111");
        long incomingId = insertOperator("emergency-incoming", "引継先", "OPERATOR", true, "2222");
        long adminId = insertOperator("emergency-admin", "現役DB管理者", "ADMIN", true, "1234");
        long lockedAdminId = insertOperator(
                "emergency-locked-admin", "PIN停止管理者", "ADMIN", true, "0000");
        insertOperator("emergency-other", "別の操作員", "OPERATOR", true, "5678");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM operator_capabilities WHERE login_code IN "
                        + "('emergency-admin','emergency-locked-admin')", Integer.class))
                .isZero();

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',CURRENT_DATE,CURRENT_DATE,'DAILY','OPEN')");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", outgoingId);
        String pendingBody = mvc.perform(post("/cash-control/accounts/PURCHASE_DRAWER/custody-handovers")
                        .header("Idempotency-Key", "emergency-security-init")
                        .requestAttr("operatorId", outgoingId)
                        .requestAttr("role", "ADMIN")
                        .requestAttr("operatorName", "stale outgoing token name")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"incomingOperatorId\":" + incomingId
                                + ",\"reason\":\"実DBセキュリティ検証\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.outgoing.name").value("引継元"))
                .andReturn().getResponse().getContentAsString();
        UUID handoverId = UUID.fromString(objectMapper.readTree(pendingBody).path("handoverId").asText());

        for (int attempt = 1; attempt <= 5; attempt++) {
            assertRejectedWithoutBusinessWrite(handoverId, lockedAdminId,
                    "wrong-pin-" + attempt, "9999", 401, "CASH_PIN_INVALID");
        }
        assertRejectedWithoutBusinessWrite(handoverId, lockedAdminId,
                "locked-pin", "0000", 429, "CASH_PIN_LOCKED");
        assertRejectedWithoutBusinessWrite(handoverId, adminId, "other-operator-pin", "5678",
                401, "CASH_PIN_INVALID");

        MockHttpServletRequestBuilder staleAdminAfterDowngrade = emergencyRequest(
                handoverId, adminId, "db-downgraded", "1234");
        jdbc.update("UPDATE operators SET role='OPERATOR' WHERE id=?", adminId);
        assertRejectedWithoutBusinessWrite(staleAdminAfterDowngrade,
                403, "CASH_ADMIN_REQUIRED");
        jdbc.update("UPDATE operators SET role='ADMIN' WHERE id=?", adminId);

        MockHttpServletRequestBuilder staleAdminAfterDeactivation = emergencyRequest(
                handoverId, adminId, "db-inactive", "1234");
        jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", adminId);
        assertRejectedWithoutBusinessWrite(staleAdminAfterDeactivation,
                401, "CASH_AUTH_REQUIRED");
        jdbc.update("UPDATE operators SET active=TRUE WHERE id=?", adminId);

        String nonCustodyFactsBefore = nonCustodyFactsSnapshot();
        mvc.perform(emergencyRequest(
                        handoverId, adminId, "fresh-db-admin-own-pin", "1234"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("EMERGENCY_TAKEOVER"))
                .andExpect(jsonPath("$.currentCustodian.operatorId").value(adminId))
                .andExpect(jsonPath("$.currentCustodian.name").value("現役DB管理者"));

        assertThat(jdbc.queryForMap("SELECT current_custodian_operator_id,"
                        + "pending_custody_handover_id FROM cash_account_states "
                        + "WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("current_custodian_operator_id", adminId)
                .containsEntry("pending_custody_handover_id", null);
        assertThat(jdbc.queryForMap("SELECT action_type,actor_operator_id,reason "
                        + "FROM cash_custody_handover_actions WHERE handover_id=?", handoverId))
                .containsEntry("action_type", "EMERGENCY_TAKEOVER")
                .containsEntry("actor_operator_id", adminId)
                .containsEntry("reason", "fresh-db-admin-own-pin");
        assertThat(jdbc.queryForMap("SELECT action_type,actor_operator_id,approver_operator_id,reason "
                        + "FROM cash_action_approvals WHERE aggregate_id=?", handoverId.toString()))
                .containsEntry("action_type", "EMERGENCY_CUSTODY_TAKEOVER")
                .containsEntry("actor_operator_id", adminId)
                .containsEntry("approver_operator_id", adminId)
                .containsEntry("reason", "fresh-db-admin-own-pin");
        assertThat(nonCustodyFactsSnapshot()).isEqualTo(nonCustodyFactsBefore);
    }

    private void assertRejectedWithoutBusinessWrite(UUID handoverId, long actorId,
                                                     String key, String pin,
                                                     int statusCode, String code) throws Exception {
        assertRejectedWithoutBusinessWrite(
                emergencyRequest(handoverId, actorId, key, pin), statusCode, code);
    }

    private void assertRejectedWithoutBusinessWrite(MockHttpServletRequestBuilder request,
                                                     int statusCode, String code) throws Exception {
        String before = completeBusinessSnapshot();
        mvc.perform(request)
                .andExpect(status().is(statusCode))
                .andExpect(jsonPath("$.code").value(code));
        assertThat(completeBusinessSnapshot()).isEqualTo(before);
    }

    private MockHttpServletRequestBuilder emergencyRequest(UUID handoverId, long actorId,
                                                           String key, String pin) {
        return post("/cash-control/custody-handovers/{handoverId}/emergency-takeover", handoverId)
                .header("Idempotency-Key", "emergency-security-" + key)
                .requestAttr("operatorId", actorId)
                .requestAttr("role", "ADMIN")
                .requestAttr("operatorName", "stale token administrator")
                .requestAttr("capabilities", Set.of(OperatorCapability.CASH_FUND_MANAGE))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"pin\":\"" + pin + "\",\"reason\":\"" + key + "\"}");
    }

    private long insertOperator(String login, String name, String role, boolean active, String pin) {
        String pinHash = new BCryptPasswordEncoder().encode(pin);
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES (?,?,?,?,?) RETURNING id",
                Long.class, name, login, role, active, pinHash);
    }

    private String completeBusinessSnapshot() {
        return snapshot("cash_account_states", "cash_restricted_custody_state",
                "cash_control_periods", "cash_custody_handovers",
                "cash_custody_handover_actions", "cash_action_approvals", "cash_transfers",
                "cash_events", "cash_postings", "cash_event_denomination_lines",
                "cash_count_sessions", "cash_count_attempts", "cash_count_denomination_lines",
                "cash_count_session_actions", "cash_close_versions", "cash_variance_cases",
                "cash_variance_case_actions", "cash_variance_settlements",
                "restricted_cash_envelopes", "restricted_cash_envelope_actions",
                "cash_close_envelope_verifications");
    }

    private String nonCustodyFactsSnapshot() {
        return snapshot("cash_restricted_custody_state", "cash_control_periods", "cash_transfers",
                "cash_events", "cash_postings", "cash_event_denomination_lines",
                "cash_count_sessions", "cash_count_attempts", "cash_count_denomination_lines",
                "cash_count_session_actions", "cash_close_versions", "cash_variance_cases",
                "cash_variance_case_actions", "cash_variance_settlements",
                "restricted_cash_envelopes", "restricted_cash_envelope_actions",
                "cash_close_envelope_verifications");
    }

    private String snapshot(String... tableNames) {
        StringBuilder result = new StringBuilder();
        for (String tableName : tableNames) {
            Integer count = jdbc.queryForObject("SELECT count(*) FROM " + tableName, Integer.class);
            String rows = jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(row_value) "
                    + "ORDER BY to_jsonb(row_value)::text),'[]'::jsonb)::text FROM "
                    + tableName + " row_value", String.class);
            result.append(tableName).append(':').append(count).append(':').append(rows).append('\n');
        }
        return result.toString();
    }
}
