package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * POST /cash/ledger/confirm の {@code confirmedAt} 検査（コードレビュー指摘の是正）。
 *
 * <p>{@code confirmedAt} は出納帳から外した行を撤销条で元に戻すときだけ渡す任意フィールド
 * （954f8138）。壊れた値が来ると元は {@link java.time.format.DateTimeParseException} が
 * 素通りし、{@code GlobalExceptionHandler} の汎用 RuntimeException 節に落ちて
 * 500 + 「サーバーエラーが発生しました」を返していた —— 入力ミスなのにサーバー障害
 * として扱われていた。{@code ShipmentController.changeDueDate} の
 * {@code paymentDueDate} 検査と同じ形（try/catch で {@link IllegalArgumentException} へ
 * 変換）に揃え、400 で返す。</p>
 */
@DisplayName("POST /cash/ledger/confirm: confirmedAt の形式検査")
class CashManagementConfirmSlipContractTest {

    private MockMvc mvc;
    private CashManagementService cashService;
    private com.scrapmetalrecycling.service.FieldSlipPrintMarker marker;
    private com.scrapmetalrecycling.service.CurrentActorService actors;

    @BeforeEach
    void setUp() {
        cashService = mock(CashManagementService.class);
        marker = mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class);
        actors = mock(com.scrapmetalrecycling.service.CurrentActorService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CashManagementController(
                        cashService, mock(ExpenseAccountService.class),
                        mock(CashBusinessTransactionService.class),
                        actors,
                        mock(com.scrapmetalrecycling.service.CashReplenishService.class),
                        mock(com.scrapmetalrecycling.service.CashSettlementDraftService.class),
                        mock(com.scrapmetalrecycling.service.CashLedgerAmendService.class),
                        mock(com.scrapmetalrecycling.service.CashReconcileService.class),
                        mock(com.scrapmetalrecycling.service.CashSpentService.class),
                        mock(com.scrapmetalrecycling.service.CashChangeTimelineService.class),
                        mock(com.scrapmetalrecycling.service.DailyBusinessReportService.class),
                marker))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("壊れた confirmedAt は 500 ではなく 400（IllegalArgumentException 経由）で返る")
    void malformedConfirmedAtReturns400NotServerError() throws Exception {
        mvc.perform(post("/cash/ledger/confirm")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slipId\":7,\"confirmedAt\":\"not-a-date\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.error").value("Bad Request"))
                .andExpect(jsonPath("$.message").value(containsString("confirmedAt")));

        verifyNoInteractions(cashService);
    }

    @Test
    @DisplayName("🔴 記入した後で、印刷で閉じ損ねた外場の来場を閉じる（裁定 116・2026-10-30）")
    void confirmingClosesTheLinkedFieldWorkAfterTheEntry() throws Exception {
        org.mockito.Mockito.when(cashService.confirmSlipToLedgerDetailed(7L))
                .thenReturn(new CashManagementService.LedgerConfirmOutcome(null, null));
        mvc.perform(post("/cash/ledger/confirm").contentType(MediaType.APPLICATION_JSON).content("{\"slipId\":7}"))
                .andExpect(status().isCreated());
        var order = org.mockito.Mockito.inOrder(cashService, marker);
        order.verify(cashService).confirmSlipToLedgerDetailed(7L);
        order.verify(marker).markLinked(org.mockito.ArgumentMatchers.eq(7L), org.mockito.ArgumentMatchers.any());
    }

    @Test
    @DisplayName("🔴 補記した後でも、印刷で閉じ損ねた外場の来場を閉じる（裁定 116・#1217 A 意見）")
    void supplementingClosesTheLinkedFieldWorkAfterTheEntry() throws Exception {
        org.mockito.Mockito.when(actors.requireActor(org.mockito.ArgumentMatchers.any()))
                .thenReturn(new com.scrapmetalrecycling.dto.CurrentActor(3L, "synthetic", "synthetic", "OPERATOR", java.util.Set.of()));
        org.mockito.Mockito.when(cashService.supplementLedgerEntry(8L, "synthetic"))
                .thenReturn(new CashManagementService.LedgerConfirmOutcome(null, null));
        mvc.perform(post("/cash/ledger/supplement").contentType(MediaType.APPLICATION_JSON).content("{\"slipId\":8}"))
                .andExpect(status().isCreated());
        var order = org.mockito.Mockito.inOrder(cashService, marker);
        order.verify(cashService).supplementLedgerEntry(8L, "synthetic");
        order.verify(marker).markLinked(org.mockito.ArgumentMatchers.eq(8L), org.mockito.ArgumentMatchers.any());
    }
}
