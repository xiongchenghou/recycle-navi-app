package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.DailyBusinessReportService;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDate;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 日結を締めた直後に営業日報を送る（大王 2026-10-18「日结关账后立刻发」）。 */
@DisplayName("日結の結算 → 営業日報")
class CashCountDailyReportTriggerTest {

    private MockMvc mvc;
    private CashManagementService cashService;
    private DailyBusinessReportService dailyReport;

    @BeforeEach
    void setUp() {
        cashService = mock(CashManagementService.class);
        dailyReport = mock(DailyBusinessReportService.class);
        mvc = MockMvcBuilders.standaloneSetup(new CashManagementController(
                        cashService, mock(ExpenseAccountService.class),
                        mock(CashBusinessTransactionService.class),
                        mock(com.scrapmetalrecycling.service.CurrentActorService.class),
                        mock(com.scrapmetalrecycling.service.CashReplenishService.class),
                        mock(com.scrapmetalrecycling.service.CashSettlementDraftService.class),
                        mock(com.scrapmetalrecycling.service.CashLedgerAmendService.class),
                        mock(com.scrapmetalrecycling.service.CashReconcileService.class),
                        mock(com.scrapmetalrecycling.service.CashSpentService.class),
                        mock(com.scrapmetalrecycling.service.CashChangeTimelineService.class),
                        dailyReport,
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class)))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("🔴 結算が通ったらその日の営業日報を送る")
    void closingSendsReport() throws Exception {
        when(cashService.saveCashCount(eq(LocalDate.of(2026, 10, 17)), any())).thenReturn(new DailyCashCount());

        mvc.perform(post("/cash/count").contentType(MediaType.APPLICATION_JSON).content("{\"countDate\":\"2026-10-17\"}"))
                .andExpect(status().isOk());

        verify(dailyReport, timeout(3000)).onDayClosed(LocalDate.of(2026, 10, 17));
    }

    @Test
    @DisplayName("結算が通らなければ送らない")
    void failedClosingSendsNothing() throws Exception {
        when(cashService.saveCashCount(any(), any())).thenThrow(new IllegalArgumentException("NOTES_REQUIRED"));

        mvc.perform(post("/cash/count").contentType(MediaType.APPLICATION_JSON).content("{\"countDate\":\"2026-10-17\"}"))
                .andExpect(status().is4xxClientError());

        verify(dailyReport, after(500).never()).onDayClosed(any());
    }
}
