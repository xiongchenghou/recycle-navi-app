package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.service.CashControlService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.lang.reflect.Method;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CashControlControllerContractTest {

    private final MockMvc mvc = MockMvcBuilders
            .standaloneSetup(new CashControlController(new NeverCalledService()))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void actorSpoofIsStable422RatherThanSilentlyTrusted() throws Exception {
        mvc.perform(post("/cash-control/transfers")
                        .header("Idempotency-Key", "request-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validTransferPrefix() + ",\"actorOperatorId\":999}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
    }

    @Test
    void serverOwnedFinancialFieldsAreRejectedOnBothWriteRoutes() throws Exception {
        List<String> spoofedFields = List.of(
                "\"amount\":999999",
                "\"businessDate\":\"2000-01-01\"",
                "\"affectsOperatingExpected\":false",
                "\"actorOperatorId\":999",
                "\"actorName\":\"spoofed\"");
        for (String field : spoofedFields) {
            for (RouteBody route : bothWriteRoutes(denominationsWithYen10000("1"))) {
                mvc.perform(post(route.path())
                                .header("Idempotency-Key", "spoof-" + field.hashCode())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(withRootField(route.body(), field)))
                        .andExpect(status().isUnprocessableEntity())
                        .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
            }
        }
    }

    @Test
    void yen2000PresenceIsStable422EvenWhenNull() throws Exception {
        String body = """
                {"toAccount":"PETTY_CASH","pin":"1234","denominations":{
                "yen10000":1,"yen5000":0,"yen2000":null,"yen1000":0,"yen500":0,
                "yen100":0,"yen50":0,"yen10":0,"yen5":0,"yen1":0}}
                """;
        mvc.perform(post("/cash-control/transfers")
                        .header("Idempotency-Key", "request-2")
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_DENOMINATION_RETIRED"));
    }

    @Test
    void nonIntegerDenominationTokensAreStable422BeforeEitherServiceCall() throws Exception {
        for (String token : List.of("1.9", "\"2\"", "true", "[]", "{}", "2147483648")) {
            for (RouteBody route : bothWriteRoutes(denominationsWithYen10000(token))) {
                mvc.perform(post(route.path())
                                .header("Idempotency-Key", "strict-token-" + token.hashCode())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(route.body()))
                        .andExpect(status().isUnprocessableEntity())
                        .andExpect(jsonPath("$.code").value("CASH_DENOMINATION_QUANTITY_INVALID"));
            }
        }
    }

    @Test
    void missingNullNegativeAndAllZeroVectorsAreStable422BeforeEitherServiceCall() throws Exception {
        List<InvalidVector> invalid = List.of(
                new InvalidVector(denominationsWithoutYen10000(), "CASH_DENOMINATIONS_INCOMPLETE"),
                new InvalidVector(denominationsWithYen10000("null"), "CASH_DENOMINATIONS_INCOMPLETE"),
                new InvalidVector(denominationsWithYen10000("-1"), "CASH_DENOMINATION_QUANTITY_INVALID"),
                new InvalidVector(denominationsWithYen10000("0"), "CASH_DENOMINATION_TOTAL_ZERO"));
        for (InvalidVector vector : invalid) {
            for (RouteBody route : bothWriteRoutes(vector.json())) {
                mvc.perform(post(route.path())
                                .header("Idempotency-Key", "strict-invalid-" + vector.code())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(route.body()))
                        .andExpect(status().isUnprocessableEntity())
                        .andExpect(jsonPath("$.code").value(vector.code()));
            }
        }
    }

    @Test
    void yen2000NullZeroAndPositiveAreRetiredBeforeEitherServiceCall() throws Exception {
        for (String token : List.of("null", "0", "1")) {
            String denominations = denominationsWithYen10000("1")
                    .replace("\"yen1000\":0", "\"yen2000\":" + token + ",\"yen1000\":0");
            for (RouteBody route : bothWriteRoutes(denominations)) {
                mvc.perform(post(route.path())
                                .header("Idempotency-Key", "retired-" + token)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(route.body()))
                        .andExpect(status().isUnprocessableEntity())
                        .andExpect(jsonPath("$.code").value("CASH_DENOMINATION_RETIRED"));
            }
        }
    }

    @Test
    void onlyEmergencyRouteUsesRoleGate() throws Exception {
        Method transfer = CashControlController.class.getMethod("transfer", String.class,
                CashControlRequests.Transfer.class, HttpServletRequest.class);
        Method emergency = CashControlController.class.getMethod("emergencyTakeover", java.util.UUID.class,
                String.class, CashControlRequests.EmergencyTakeover.class, HttpServletRequest.class);

        assertThat(transfer.getAnnotation(RequireRole.class)).isNull();
        assertThat(emergency.getAnnotation(RequireRole.class).value()).containsExactly("ADMIN");
    }

    private String validTransferPrefix() {
        return """
                {"toAccount":"PETTY_CASH","pin":"1234","denominations":{
                "yen10000":1,"yen5000":0,"yen1000":0,"yen500":0,
                "yen100":0,"yen50":0,"yen10":0,"yen5":0,"yen1":0}
                """.trim();
    }

    private List<RouteBody> bothWriteRoutes(String denominations) {
        String transfer = "{\"toAccount\":\"PETTY_CASH\",\"pin\":\"1234\",\"denominations\":"
                + denominations + "}";
        String external = "{\"direction\":\"IN\",\"source\":\"BANK\","
                + "\"externalReference\":\"strict-json-reference\",\"reason\":\"strict JSON\","
                + "\"pin\":\"1234\",\"denominations\":" + denominations + "}";
        return List.of(new RouteBody("/cash-control/transfers", transfer),
                new RouteBody("/cash-control/safe/external-cash", external));
    }

    private String denominationsWithYen10000(String token) {
        return "{\"yen10000\":" + token + ",\"yen5000\":0,\"yen1000\":0,\"yen500\":0,"
                + "\"yen100\":0,\"yen50\":0,\"yen10\":0,\"yen5\":0,\"yen1\":0}";
    }

    private String denominationsWithoutYen10000() {
        return "{\"yen5000\":1,\"yen1000\":0,\"yen500\":0,\"yen100\":0,"
                + "\"yen50\":0,\"yen10\":0,\"yen5\":0,\"yen1\":0}";
    }

    private String withRootField(String body, String field) {
        return body.substring(0, body.length() - 1) + "," + field + "}";
    }

    private record RouteBody(String path, String body) { }

    private record InvalidVector(String json, String code) { }

    private static final class NeverCalledService extends CashControlService {
        private NeverCalledService() { super(null, null, null); }

        @Override
        public CashControlViews.TransferResult transfer(String key, CashControlRequests.Transfer command,
                                                        HttpServletRequest request) {
            throw new AssertionError("deserialization should fail before service invocation");
        }

        @Override
        public CashControlViews.ExternalCashResult externalCash(String key,
                                                                CashControlRequests.ExternalCash command,
                                                                HttpServletRequest request) {
            throw new AssertionError("deserialization should fail before service invocation");
        }
    }
}
