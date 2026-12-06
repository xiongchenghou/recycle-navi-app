package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.PayablePaymentRequest;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PayableCashHandoverContractTest {

    private final MockMvc mvc = MockMvcBuilders
            .standaloneSetup(new PayableController(null, null, new NeverCalledTransactions()))
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void payableCashRequiresExactIntegerJsonTokensBeforeServiceInvocation() throws Exception {
        for (InvalidToken invalid : List.of(
                new InvalidToken("confirmationAmount", "1000.5"),
                new InvalidToken("confirmationAmount", "\"1000\""),
                new InvalidToken("confirmationAmount", "9223372036854775808"))) {
            String body = validBody().replace("\"" + invalid.field() + "\":1000",
                    "\"" + invalid.field() + "\":" + invalid.token());

            mvc.perform(post("/payables/payments")
                            .header("Idempotency-Key", "strict-payable-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_INTEGER_INVALID"));
        }
    }

    @Test
    void payableCashDoesNotCoerceNestedTextFields() throws Exception {
        for (InvalidToken invalid : List.of(
                new InvalidToken("pin", "1234"),
                new InvalidToken("pin", "true"),
                new InvalidToken("pin", "{}"),
                new InvalidToken("handoverState", "1234"),
                new InvalidToken("handoverState", "false"))) {
            String original = "pin".equals(invalid.field()) ? "\"1234\"" : "\"CASH_DELIVERED\"";
            String body = validBody().replace("\"" + invalid.field() + "\":" + original,
                    "\"" + invalid.field() + "\":" + invalid.token());

            mvc.perform(post("/payables/payments")
                            .header("Idempotency-Key", "strict-payable-text-" + invalid.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_TEXT_INVALID"));
        }
    }

    @Test
    void payableCashRejectsClientOwnedFinancialFacts() throws Exception {
        for (String field : List.of(
                "\"actorOperatorId\":999", "\"actorName\":\"spoofed\"",
                "\"accountCode\":\"PURCHASE_DRAWER\"", "\"eventType\":\"EXTERNAL_CASH_IN\"",
                "\"sourceType\":\"spoofed\"", "\"businessDate\":\"2000-01-01\"",
                "\"signedAmount\":999")) {
            String body = validBody().replace("\"cashHandover\":{", field + ",\"cashHandover\":{");
            mvc.perform(post("/payables/payments")
                            .header("Idempotency-Key", "spoof-payable-" + field.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
        }

        for (String nestedField : List.of(
                "\"accountCode\":\"PURCHASE_DRAWER\"", "\"eventType\":\"EXTERNAL_CASH_IN\"",
                "\"actorOperatorId\":999", "\"businessDate\":\"2000-01-01\"")) {
            String body = validBody().replace("\"pin\":\"1234\"",
                    "\"pin\":\"1234\"," + nestedField);
            mvc.perform(post("/payables/payments")
                            .header("Idempotency-Key", "spoof-payable-nested-" + nestedField.hashCode())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
        }
    }

    @Test
    void payableCashPinIsWriteOnlyAndNeverAppearsInRequestToString() throws Exception {
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        PayablePaymentRequest request = mapper.readValue(validBody(), PayablePaymentRequest.class);

        assertThat(mapper.writeValueAsString(request)).doesNotContain("1234");
        assertThat(mapper.writeValueAsString(request.getCashHandover())).doesNotContain("1234");
        assertThat(request.toString()).doesNotContain("1234");
        assertThat(request.getCashHandover().toString()).doesNotContain("1234");
    }

    private String validBody() {
        return "{\"customerId\":1,\"paymentDate\":\"2026-08-28\",\"method\":\"CASH\","
                + "\"amount\":1000,\"cashHandover\":{\"confirmationAmount\":1000,"
                + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"}}";
    }

    private record InvalidToken(String field, String token) { }

    private static final class NeverCalledTransactions extends CashBusinessTransactionService {
        private NeverCalledTransactions() {
            super(null, null, null, null, null, null, null, null, null);
        }

        @Override
        public PayablePaymentDTO recordCashPayable(String key, PayablePaymentRequest request,
                                                   HttpServletRequest servletRequest) {
            throw new AssertionError("strict deserialization must fail before service invocation");
        }
    }
}
