package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Set;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 記帳取消の理由は URL ではなく JSON body で受ける（A 審 2026-10-07: query はアクセスログに残る）。
 * 操作者は画面から渡された名前ではなく、ログイン中の人から取る。
 */
@DisplayName("DELETE /cash/ledger: reason は body・操作者はログイン者")
class CashManagementCancelLedgerContractTest {

    private MockMvc mvc;
    private CashManagementService cashService;

    @BeforeEach
    void setUp() {
        cashService = mock(CashManagementService.class);
        CurrentActorService actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(new CurrentActor(7L, "tanaka", "田中", "OPERATOR", Set.of()));
        mvc = MockMvcBuilders.standaloneSetup(new CashManagementController(
                        cashService, mock(ExpenseAccountService.class),
                        mock(CashBusinessTransactionService.class), actors,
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

    @Test
    @DisplayName("行指定: body の reason とログイン者の名前でサービスを呼ぶ。query の reason・operator は読まない")
    void byEntryUsesBodyReasonAndLoggedInActor() throws Exception {
        when(cashService.cancelLedgerEntry(eq(5L), eq("田中"), eq("金額の誤り"))).thenReturn(null);
        mvc.perform(delete("/cash/ledger/5?reason=query-must-be-ignored&operator=偽者")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"金額の誤り\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.warning").doesNotExist());
        verify(cashService).cancelLedgerEntry(5L, "田中", "金額の誤り");
    }

    @Test
    @DisplayName("伝票指定: 同じく body の reason とログイン者")
    void bySlipUsesBodyReasonAndLoggedInActor() throws Exception {
        mvc.perform(delete("/cash/ledger/by-slip/9?reason=ignored")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"二重に記入した\"}"))
                .andExpect(status().isOk());
        verify(cashService).cancelLedgerBySlipId(9L, "田中", "二重に記入した");
    }

    @Test
    @DisplayName("body が無い（query だけ）なら reason は null としてサービスへ渡り、サービスが 400 で拒む")
    void queryOnlyReasonIsNotAccepted() throws Exception {
        when(cashService.cancelLedgerEntry(eq(5L), eq("田中"), eq(null)))
                .thenThrow(new IllegalArgumentException("取消の理由を入力してください"));
        mvc.perform(delete("/cash/ledger/5?reason=query-only"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("取消の理由を入力してください"));
        verify(cashService).cancelLedgerEntry(5L, "田中", null);
    }
}
