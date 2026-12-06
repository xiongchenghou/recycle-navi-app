package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CashExpenseRequest;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("現金 API: V60 以降は九金種だけを受け付ける")
class CashManagementDenominationContractTest {

    private MockMvc mvc;
    private CashBusinessTransactionService cashBusinessTransactions;

    @BeforeEach
    void setUp() {
        cashBusinessTransactions = mock(CashBusinessTransactionService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CashManagementController(
                mock(CashManagementService.class), mock(ExpenseAccountService.class),
                        cashBusinessTransactions,
                        mock(com.scrapmetalrecycling.service.CurrentActorService.class),
                        mock(com.scrapmetalrecycling.service.CashReplenishService.class),
                        mock(com.scrapmetalrecycling.service.CashSettlementDraftService.class),
                        mock(com.scrapmetalrecycling.service.CashLedgerAmendService.class),
                        mock(com.scrapmetalrecycling.service.CashReconcileService.class),
                        mock(com.scrapmetalrecycling.service.CashSpentService.class),
                        mock(com.scrapmetalrecycling.service.CashChangeTimelineService.class),
                        mock(com.scrapmetalrecycling.service.DailyBusinessReportService.class),
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class)))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @ParameterizedTest(name = "yen2000={0}")
    @ValueSource(strings = {"0", "null"})
    @DisplayName("旧入金 payload は yen2000 キーの値に関係なく安定 422 で拒否する")
    void depositPayloadRejectsRetiredDenominationAtHttpBoundary(String staleValue) throws Exception {
        mvc.perform(post("/cash/deposits")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"date":"2026-08-28","amount":10000,"depositType":"OPENING",
                                 "denominations":{"yen10000":1,"yen2000":%s}}
                                """.formatted(staleValue)))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.status").value(422))
                .andExpect(jsonPath("$.code").value("CASH_DENOMINATION_RETIRED"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("yen2000")));
    }

    @ParameterizedTest(name = "yen2000={0}")
    @ValueSource(strings = {"0", "null"})
    @DisplayName("旧日結 payload は Jackson 包装後も yen2000 を安定 422 で拒否する")
    void countPayloadRejectsRetiredDenominationAtHttpBoundary(String staleValue) throws Exception {
        mvc.perform(post("/cash/count")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"countDate\":\"2026-08-28\",\"yen2000\":" + staleValue + "}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.status").value(422))
                .andExpect(jsonPath("$.code").value("CASH_DENOMINATION_RETIRED"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("yen2000")));
    }

    @Test
    @DisplayName("日結の応答には yen2000 を再公開しない")
    void countResponseDoesNotExposeYen2000() throws Exception {
        String json = new ObjectMapper().writeValueAsString(new DailyCashCount());

        assertThat(json).doesNotContain("yen2000");
    }

    @Test
    @DisplayName("小口現金 PIN は入力専用で応答シリアライズに漏らさない")
    void pettyExpensePinIsWriteOnly() throws Exception {
        ObjectMapper mapper = new ObjectMapper().registerModule(new JavaTimeModule());
        CashExpenseRequest request = mapper.readValue("""
                {"date":"2026-08-28","categoryName":"雑費","amount":500,
                 "description":"消耗品","pin":"1234"}
                """, CashExpenseRequest.class);

        assertThat(request.getPin()).isEqualTo("1234");
        assertThat(mapper.writeValueAsString(request))
                .doesNotContain("\"pin\"")
                .doesNotContain("1234");
    }

    @Test
    @DisplayName("小口現金 command は金額と ID の文字列・小数・範囲外を coercion しない")
    void pettyExpenseRejectsNonIntegralTokensBeforeService() throws Exception {
        String[] invalidBodies = {
                "{\"date\":\"2026-08-28\",\"amount\":\"500\",\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"amount\":1.5,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"amount\":9223372036854775808,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"categoryId\":\"1\",\"amount\":500,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"accountId\":1.5,\"amount\":500,\"pin\":\"1234\"}"
        };

        for (String body : invalidBodies) {
            mvc.perform(post("/cash/expenses")
                            .header("Idempotency-Key", "petty-strict-integer")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_INTEGER_INVALID"));
        }
        verifyNoInteractions(cashBusinessTransactions);
    }

    @Test
    @DisplayName("小口現金 command は PIN・日付・文字列フィールドの型を coercion しない")
    void pettyExpenseRejectsNonTextTokensBeforeService() throws Exception {
        String[] invalidBodies = {
                "{\"date\":20260828,\"amount\":500,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"categoryName\":false,\"amount\":500,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"description\":{},\"amount\":500,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"amount\":500,\"pin\":1234}",
                "{\"date\":\"2026-08-28\",\"amount\":500,\"pin\":true}",
                "{\"date\":\"2026-08-28\",\"amount\":500,\"pin\":{}}"
        };

        for (String body : invalidBodies) {
            mvc.perform(post("/cash/expenses")
                            .header("Idempotency-Key", "petty-strict-text")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_TEXT_INVALID"));
        }
        verifyNoInteractions(cashBusinessTransactions);
    }

    @Test
    @DisplayName("小口現金 command はサーバー所有フィールド・不正日付・非 object 本文を拒否する")
    void pettyExpenseRejectsServerOwnedAndMalformedFactsBeforeService() throws Exception {
        String[] serverOwned = {
                "actor", "operatorName", "accountCode", "eventType", "sourceType",
                "sourceId", "businessDate", "signedAmount"
        };
        for (String field : serverOwned) {
            mvc.perform(post("/cash/expenses")
                            .header("Idempotency-Key", "petty-server-owned")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"date\":\"2026-08-28\",\"amount\":500,\"pin\":\"1234\",\""
                                    + field + "\":\"forged\"}"))
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value("CASH_UNKNOWN_FIELD"));
        }
        mvc.perform(post("/cash/expenses")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"date\":\"2026-99-99\",\"amount\":500,\"pin\":\"1234\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_DATE_INVALID"));
        mvc.perform(post("/cash/expenses")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[]"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.code").value("CASH_BODY_INVALID"));
        verifyNoInteractions(cashBusinessTransactions);
    }
}
