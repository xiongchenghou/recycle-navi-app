package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CashClosingRequests;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.CashClosingTransactionService;
import com.scrapmetalrecycling.service.CashControlService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CashClosingControllerContractTest {

    private static final String SESSION_ID = "7b9a29d7-b54d-4faa-af8b-8e4024e42daa";

    private final MockMvc mvc = MockMvcBuilders
            .standaloneSetup(controllerUnderTest())
            .setControllerAdvice(new GlobalExceptionHandler())
            .build();

    @Test
    void attemptNumberIsServerOwnedAndRejectedBeforeServiceInvocation() throws Exception {
        mvc.perform(post("/cash-control/count-sessions/" + SESSION_ID + "/attempts")
                        .header("Idempotency-Key", "count-attempt-spoof")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"countState":"COUNT_CONFIRMED","attemptNo":2,"denominations":{
                                "yen10000":0,"yen5000":0,"yen1000":0,"yen500":0,"yen100":0,
                                "yen50":0,"yen10":0,"yen5":0,"yen1":0}}
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
    }

    @Test
    void explicitAllZeroCountVectorReachesServiceWithExactZeroTotal() throws Exception {
        MockMvc acceptingMvc = MockMvcBuilders
                .standaloneSetup(new CashClosingController(new AcceptingAttemptService(), null))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        acceptingMvc.perform(post("/cash-control/count-sessions/" + SESSION_ID + "/attempts")
                        .header("Idempotency-Key", "all-zero-count")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"countState":"COUNT_CONFIRMED","denominations":{
                                "yen10000":0,"yen5000":0,"yen1000":0,"yen500":0,"yen100":0,
                                "yen50":0,"yen10":0,"yen5":0,"yen1":0}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
    }

    @Test
    void countSessionIdentifiersAreUuidAndMalformedUuidIsRejectedAsBadRequest() throws Exception {
        MockMvc acceptingMvc = MockMvcBuilders
                .standaloneSetup(new CashClosingController(new AcceptingAttemptService(), null))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        acceptingMvc.perform(post("/cash-control/count-sessions/" + SESSION_ID + "/attempts")
                        .header("Idempotency-Key", "uuid-count")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":"
                                + zeroVector() + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sessionId").value(SESSION_ID));

        acceptingMvc.perform(post("/cash-control/count-sessions/not-a-uuid/attempts")
                        .header("Idempotency-Key", "bad-uuid-count")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":"
                                + zeroVector() + "}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void allClosingCommandsRejectServerOwnedFinancialAndIdentityFields() throws Exception {
        List<String> serverOwnedFields = List.of(
                "account", "accountCode", "actor", "actorOperatorId", "amount",
                "expectedTotal", "E", "A0", "V", "Af", "businessDate", "date",
                "attemptNo", "approverOperatorId", "liableOperatorId");

        for (RouteBody route : commandBodies()) {
            for (String field : serverOwnedFields) {
                mvc.perform(post(route.path())
                                .header("Idempotency-Key", "strict-" + field)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(withRootField(route.body(), "\"" + field + "\":1")))
                        .andExpect(status().isUnprocessableEntity())
                        .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
            }
        }
    }

    @Test
    void countStateIsAClosedTextLiteralAndDenominationsAreRequired() throws Exception {
        for (String invalid : List.of("null", "1", "true", "{}", "[]", "\"OPEN\"")) {
            mvc.perform(post("/cash-control/count-sessions/" + SESSION_ID + "/attempts")
                            .header("Idempotency-Key", "state-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"countState\":" + invalid + ",\"denominations\":"
                                    + zeroVector() + "}"))
                    .andExpect(status().isUnprocessableEntity());
        }

        mvc.perform(post("/cash-control/count-sessions/" + SESSION_ID + "/attempts")
                        .header("Idempotency-Key", "missing-vector")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countState\":\"COUNT_CONFIRMED\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_COUNT_VECTOR_INVALID"));
    }

    @Test
    void routeAndAdminAnnotationContractIsExact() throws Exception {
        Class<?> controller = Class.forName(
                "com.scrapmetalrecycling.controller.CashClosingController");
        Map<String, Boolean> methods = new LinkedHashMap<>();
        methods.put("workspace", false);
        methods.put("managerOverview", true);
        methods.put("startBaseline", true);
        methods.put("startCount", false);
        methods.put("submitAttempt", false);
        methods.put("adjudication", true);
        methods.put("adjudicate", true);
        methods.put("cancelCount", false);
        methods.put("settleVariance", true);
        methods.put("finalizeSafe", true);
        methods.put("settleSafeSpotCount", true);
        methods.put("reopen", true);

        for (Map.Entry<String, Boolean> expected : methods.entrySet()) {
            Method method = Arrays.stream(controller.getMethods())
                    .filter(candidate -> candidate.getName().equals(expected.getKey()))
                    .findFirst().orElseThrow();
            RequireRole role = method.getAnnotation(RequireRole.class);
            if (expected.getValue()) {
                assertThat(role).isNotNull();
                assertThat(role.value()).containsExactly("ADMIN");
            } else {
                assertThat(role).isNull();
            }
        }
    }

    @Test
    void nextTaskAndAllowedActionAreExactClosedSets() throws Exception {
        assertThat(enumNames("com.scrapmetalrecycling.dto.CashClosingViews$NextTask"))
                .containsExactlyInAnyOrder(
                        "UNINITIALIZED", "BASELINE_COUNT_REQUIRED", "CUSTODY_PENDING",
                        "CASH_HANDOVER_OUTSTANDING", "READY", "START_COUNT", "SUBMIT_COUNT",
                        "RECOUNT_SECOND", "RECOUNT_THIRD", "ADMIN_ADJUDICATION_REQUIRED",
                        "VARIANCE_SETTLEMENT_REQUIRED", "SAFE_ADMIN_APPROVAL_REQUIRED",
                        "CLOSED", "NO_CLOSE_REQUIRED", "REOPENED", "BLOCKED");
        assertThat(enumNames("com.scrapmetalrecycling.dto.CashClosingViews$AllowedAction"))
                .containsExactlyInAnyOrder(
                        "START_BASELINE", "RECORD_EXTERNAL_CASH_IN", "RECORD_EXTERNAL_CASH_OUT",
                        "TRANSFER_FROM_SAFE", "RECORD_PAYABLE_CASH", "RECORD_PETTY_EXPENSE",
                        "HANDOVER_ORDER_CASH", "RETURN_CASH_PAYOUT", "INITIATE_CUSTODY",
                        "CONFIRM_CUSTODY", "CANCEL_CUSTODY", "EMERGENCY_CUSTODY_TAKEOVER",
                        "START_COUNT", "SUBMIT_COUNT", "VIEW_COUNT_ADJUDICATION",
                        "ADJUDICATE_COUNT", "CANCEL_COUNT", "SETTLE_VARIANCE",
                        "APPROVE_SAFE_CLOSE", "SETTLE_SAFE_SPOT_COUNT",
                        "REOPEN_CLOSE", "VIEW_EVENT", "VIEW_ENVELOPE");
    }

    @Test
    void everyClosingPinIsWriteOnlyAndExcludedFromToString() throws Exception {
        ObjectMapper objectMapper = new ObjectMapper();
        String secret = "pin-must-not-leak";
        Map<String, String> pinnedBodies = Map.of(
                "BaselineStart", "{\"purchaseCustodianOperatorId\":1,\"pettyCustodianOperatorId\":2,\"reason\":\"cutover\",\"pin\":\"" + secret + "\"}",
                "Adjudicate", "{\"selectedAttemptId\":1,\"reason\":\"review\",\"pin\":\"" + secret + "\"}",
                "VarianceSettlement", "{\"settlementDenominations\":" + zeroVector() + ",\"finalDenominations\":" + zeroVector() + ",\"fundsProviderName\":\"bank\",\"reason\":\"settle\",\"pin\":\"" + secret + "\"}",
                "SafeFinalize", "{\"envelopes\":[],\"reason\":\"month end\",\"pin\":\"" + secret + "\"}",
                "SpotCountSettle", "{\"reason\":\"spot count\",\"pin\":\"" + secret + "\"}",
                "Reopen", "{\"reason\":\"repair\",\"pin\":\"" + secret + "\"}");

        for (Map.Entry<String, String> pinned : pinnedBodies.entrySet()) {
            Class<?> type = Class.forName(
                    "com.scrapmetalrecycling.dto.CashClosingRequests$" + pinned.getKey());
            Object value = objectMapper.readValue(pinned.getValue(), type);
            assertThat(objectMapper.writeValueAsString(value)).doesNotContain(secret, "pin");
            assertThat(value.toString()).doesNotContain(secret);
        }
    }

    @Test
    void legalClientFieldsDoNotAcceptJacksonScalarCoercion() throws Exception {
        List<RouteBody> invalid = List.of(
                new RouteBody("/cash-control/cutover/baseline-start",
                        "{\"purchaseCustodianOperatorId\":\"1\",\"pettyCustodianOperatorId\":2,\"reason\":\"cutover\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/cutover/baseline-start",
                        "{\"purchaseCustodianOperatorId\":1,\"pettyCustodianOperatorId\":2,\"reason\":\"cutover\",\"pin\":1234}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/adjudicate",
                        "{\"selectedAttemptId\":\"1\",\"reason\":\"review\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/variance-settlement",
                        "{\"settlementDenominations\":" + zeroVector()
                                + ",\"finalDenominations\":" + zeroVector()
                                + ",\"fundsProviderOperatorId\":\"1\",\"reason\":\"settle\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/safe-finalize",
                        "{\"envelopes\":[{\"envelopeId\":\"1\",\"sealNo\":\"S1\"}],\"reason\":\"close\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/safe-finalize",
                        "{\"envelopes\":[],\"nextReviewAt\":1,\"reason\":\"close\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/safe-spot-count",
                        "{\"reason\":\"spot count\",\"pin\":1234}"),
                new RouteBody("/cash-control/close-versions/1/reopen",
                        "{\"reason\":\"repair\",\"pin\":true}"));

        for (RouteBody route : invalid) {
            mvc.perform(post(route.path())
                            .header("Idempotency-Key", "strict-client-" + route.body().hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(route.body()))
                    .andExpect(status().isUnprocessableEntity());
        }
    }

    @Test
    void envelopeItemsRejectServerOwnedOrUnknownFields() throws Exception {
        mvc.perform(post("/cash-control/count-sessions/" + SESSION_ID + "/safe-finalize")
                        .header("Idempotency-Key", "envelope-server-owned")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"envelopes\":[{\"envelopeId\":1,\"sealNo\":\"S1\",\"amount\":999}],"
                                + "\"reason\":\"close\",\"pin\":\"1234\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
    }

    private Object controllerUnderTest() {
        try {
            Class<?> controller = Class.forName(
                    "com.scrapmetalrecycling.controller.CashClosingController");
            Constructor<?> constructor = controller.getConstructors()[0];
            return constructor.newInstance(new Object[constructor.getParameterCount()]);
        } catch (ClassNotFoundException missingTask4Controller) {
            return new CashControlController(new NeverCalledService());
        } catch (ReflectiveOperationException reflectionFailure) {
            throw new AssertionError(reflectionFailure);
        }
    }

    private List<RouteBody> commandBodies() {
        return List.of(
                new RouteBody("/cash-control/cutover/baseline-start",
                        "{\"purchaseCustodianOperatorId\":1,\"pettyCustodianOperatorId\":2,\"reason\":\"cutover\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/accounts/PURCHASE_DRAWER/count-sessions",
                        "{\"countState\":\"COUNT_STARTED\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/attempts",
                        "{\"countState\":\"COUNT_CONFIRMED\",\"denominations\":" + zeroVector() + "}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/adjudicate",
                        "{\"selectedAttemptId\":1,\"reason\":\"review\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/cancel",
                        "{\"reason\":\"cancel\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/variance-settlement",
                        "{\"settlementDenominations\":" + zeroVector()
                                + ",\"finalDenominations\":" + zeroVector()
                                + ",\"fundsProviderName\":\"bank\",\"reason\":\"settle\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/safe-finalize",
                        "{\"envelopes\":[],\"reason\":\"month end\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/count-sessions/" + SESSION_ID + "/safe-spot-count",
                        "{\"reason\":\"spot count\",\"pin\":\"1234\"}"),
                new RouteBody("/cash-control/close-versions/1/reopen",
                        "{\"reason\":\"repair\",\"pin\":\"1234\"}"));
    }

    @SuppressWarnings("unchecked")
    private Set<String> enumNames(String className) throws Exception {
        Class<? extends Enum<?>> type = (Class<? extends Enum<?>>) Class.forName(className);
        return Arrays.stream(type.getEnumConstants()).map(Enum::name).collect(Collectors.toSet());
    }

    private String zeroVector() {
        return "{\"yen10000\":0,\"yen5000\":0,\"yen1000\":0,\"yen500\":0,"
                + "\"yen100\":0,\"yen50\":0,\"yen10\":0,\"yen5\":0,\"yen1\":0}";
    }

    private String withRootField(String body, String field) {
        return body.substring(0, body.length() - 1) + "," + field + "}";
    }

    private record RouteBody(String path, String body) { }

    private static final class NeverCalledService extends CashControlService {
        private NeverCalledService() {
            super(null, null, null);
        }
    }

    private static final class AcceptingAttemptService extends CashClosingTransactionService {
        @Override
        public Object submitAttempt(UUID sessionId, String idempotencyKey,
                                    CashClosingRequests.CountAttempt command,
                                    HttpServletRequest request) {
            return Map.of("sessionId", sessionId,
                    "total", command.getDenominations().total());
        }
    }
}
