package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CashBusinessControllerContractTest {

    private final MockMvc mvc = MockMvcBuilders
            .standaloneSetup(new CashBusinessController(new NeverCalledTransactions()))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void orderRequiresExactIntegerJsonTokensBeforeServiceInvocation() throws Exception {
        for (InvalidNumber invalid : List.of(
                new InvalidNumber("slipVersion", "0.5"),
                new InvalidNumber("slipVersion", "\"0\""),
                new InvalidNumber("slipVersion", "2147483648"),
                new InvalidNumber("confirmationAmount", "1000.5"),
                new InvalidNumber("confirmationAmount", "\"1000\""),
                new InvalidNumber("confirmationAmount", "9223372036854775808"))) {
            String valid = "{\"slipVersion\":0,\"confirmationAmount\":1000,"
                    + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"}";
            String body = valid.replace("\"" + invalid.field() + "\":"
                            + ("slipVersion".equals(invalid.field()) ? "0" : "1000"),
                    "\"" + invalid.field() + "\":" + invalid.token());

            mvc.perform(post("/cash-control/orders/99/cash-handover")
                            .header("Idempotency-Key", "strict-order-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_INTEGER_INVALID"));
        }
    }

    @Test
    void orderRejectsServerOwnedFinancialFieldsBeforeServiceInvocation() throws Exception {
        for (String field : List.of(
                "\"actorOperatorId\":999", "\"actorName\":\"spoofed\"",
                "\"accountCode\":\"SAFE_RESERVE\"", "\"eventType\":\"EXTERNAL_CASH_IN\"",
                "\"sourceType\":\"spoofed\"", "\"businessDate\":\"2000-01-01\"",
                "\"signedAmount\":999")) {
            String body = "{\"slipVersion\":0,\"confirmationAmount\":1000,"
                    + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"," + field + "}";
            mvc.perform(post("/cash-control/orders/99/cash-handover")
                            .header("Idempotency-Key", "spoof-order-" + field.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
        }
    }

    @Test
    void orderDoesNotCoercePinOrHandoverStateToText() throws Exception {
        for (InvalidNumber invalid : List.of(
                new InvalidNumber("pin", "1234"),
                new InvalidNumber("pin", "true"),
                new InvalidNumber("pin", "{}"),
                new InvalidNumber("handoverState", "1234"),
                new InvalidNumber("handoverState", "false"))) {
            String valid = "{\"slipVersion\":0,\"confirmationAmount\":1000,"
                    + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"}";
            String oldValue = "pin".equals(invalid.field()) ? "\"1234\"" : "\"CASH_DELIVERED\"";
            String body = valid.replace("\"" + invalid.field() + "\":" + oldValue,
                    "\"" + invalid.field() + "\":" + invalid.token());
            mvc.perform(post("/cash-control/orders/99/cash-handover")
                            .header("Idempotency-Key", "strict-text-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_TEXT_INVALID"));
        }
    }

    @Test
    void returnRequiresExactIntegerAndTextJsonTokensBeforeServiceInvocation() throws Exception {
        for (InvalidNumber invalid : List.of(
                new InvalidNumber("confirmationAmount", "1000.5"),
                new InvalidNumber("confirmationAmount", "\"1000\""),
                new InvalidNumber("confirmationAmount", "9223372036854775808"))) {
            String valid = "{\"confirmationAmount\":1000,\"reason\":\"回収\",\"pin\":\"1234\"}";
            String body = valid.replace("\"confirmationAmount\":1000",
                    "\"confirmationAmount\":" + invalid.token());
            mvc.perform(post("/cash-control/events/77/cash-return")
                            .header("Idempotency-Key", "strict-return-amount-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_INTEGER_INVALID"));
        }

        for (InvalidNumber invalid : List.of(
                new InvalidNumber("pin", "1234"),
                new InvalidNumber("pin", "true"),
                new InvalidNumber("pin", "{}"),
                new InvalidNumber("reason", "1234"),
                new InvalidNumber("reason", "false"),
                new InvalidNumber("reason", "{}"))) {
            String valid = "{\"confirmationAmount\":1000,\"reason\":\"回収\",\"pin\":\"1234\"}";
            String oldValue = "pin".equals(invalid.field()) ? "\"1234\"" : "\"回収\"";
            String body = valid.replace("\"" + invalid.field() + "\":" + oldValue,
                    "\"" + invalid.field() + "\":" + invalid.token());
            mvc.perform(post("/cash-control/events/77/cash-return")
                            .header("Idempotency-Key", "strict-return-text-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_TEXT_INVALID"));
        }
    }

    @Test
    void returnRejectsServerOwnedFinancialFieldsBeforeServiceInvocation() throws Exception {
        for (String field : List.of(
                "\"actorOperatorId\":999", "\"actorName\":\"spoofed\"",
                "\"accountCode\":\"SAFE_RESERVE\"", "\"eventType\":\"BANK_TO_SAFE_IN\"",
                "\"sourceType\":\"spoofed\"", "\"sourceId\":\"spoofed\"",
                "\"businessDate\":\"2000-01-01\"", "\"signedAmount\":999")) {
            String body = "{\"confirmationAmount\":1000,\"reason\":\"回収\","
                    + "\"pin\":\"1234\"," + field + "}";
            mvc.perform(post("/cash-control/events/77/cash-return")
                            .header("Idempotency-Key", "spoof-return-" + field.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
        }
    }

    private record InvalidNumber(String field, String token) { }

    private static final class NeverCalledTransactions extends CashBusinessTransactionService {
        private NeverCalledTransactions() {
            super(null, null, null, null, null, null, null, null, null);
        }

        @Override
        public CashControlViews.BusinessMovementResult handoverCashOrder(
                long slipId, String key, CashControlRequests.OrderCashHandover command,
                HttpServletRequest request) {
            throw new AssertionError("strict deserialization must fail before service invocation");
        }

        @Override
        public CashControlViews.BusinessMovementResult returnCashPayout(
                long payoutEventId, String key, CashControlRequests.CashReturn command,
                HttpServletRequest request) {
            throw new AssertionError("strict deserialization must fail before service invocation");
        }
    }
}
