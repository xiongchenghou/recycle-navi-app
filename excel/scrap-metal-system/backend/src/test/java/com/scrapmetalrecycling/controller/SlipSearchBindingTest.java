package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.service.SlipSearchSummaryService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDateTime;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 取引履歴の検索パラメータが HTTP から {@link SlipSearchCriteria} に正しく束縛されること。
 * 特に: 日付は従来どおり必須（欠けたら 400）で criteria の日付に直接は入らない・
 * 従来のパラメータ名は不変・int を超える伝票番号は 400 でなく通る。
 */
@DisplayName("/slips/search と /slips/search/summary のパラメータ束縛")
class SlipSearchBindingTest {

    private SlipService slipService;
    private SlipSearchSummaryService summaryService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        slipService = mock(SlipService.class);
        summaryService = mock(SlipSearchSummaryService.class);
        when(slipService.searchPaged(any(SlipSearchCriteria.class), anyInt(), anyInt(), any(), any()))
                .thenReturn(Map.of("total", 0, "list", java.util.List.of()));
        mvc = MockMvcBuilders.standaloneSetup(
                new SlipController(slipService, mock(com.scrapmetalrecycling.service.SlipAuditService.class),
                        mock(com.scrapmetalrecycling.service.SlipLegalLedgerService.class),
                        mock(com.scrapmetalrecycling.service.VbaHeartbeatService.class), mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class), mock(com.scrapmetalrecycling.service.OffSlipChargeService.class), mock(com.scrapmetalrecycling.service.SlipWithOffChargesService.class), mock(com.scrapmetalrecycling.service.CurrentActorService.class)),
                new SlipHistoryController(mock(com.scrapmetalrecycling.service.SlipIdEvidenceService.class),
                        mock(com.scrapmetalrecycling.service.CurrentActorService.class), summaryService))
                .build();
    }

    @Test
    void oldParameterNamesAndNewOnesBindIntoCriteriaAndDatesBecomeAnExclusiveUpperBound() throws Exception {
        mvc.perform(get("/slips/search").param("dateFrom", "2026-10-01").param("dateTo", "2026-10-03")
                        .param("page", "1").param("size", "50")
                        .param("customerName", "田中").param("plateNo", "1234").param("operatorName", "佐")
                        .param("status", "PRINTED").param("slipType", "SALE").param("paymentMethod", "CASH")
                        .param("slipNoFrom", "10").param("slipNoTo", "20")
                        .param("operator", "佐藤").param("amountMin", "100").param("amountMax", "900")
                        .param("itemName", "銅").param("hasPhoto", "true").param("hasLedgerPhone", "false")
                        .param("counted", "true").param("excludeTest", "true"))
                .andExpect(status().isOk());
        ArgumentCaptor<SlipSearchCriteria> c = ArgumentCaptor.forClass(SlipSearchCriteria.class);
        verify(slipService).searchPaged(c.capture(), Mockito.eq(1), Mockito.eq(50), isNull(), isNull());
        SlipSearchCriteria v = c.getValue();
        assertThat(v.getCustomerName()).isEqualTo("田中");
        assertThat(v.getPlateNo()).isEqualTo("1234");
        assertThat(v.getOperatorName()).isEqualTo("佐");
        assertThat(v.getStatus()).isEqualTo("PRINTED");
        assertThat(v.getSlipType()).isEqualTo("SALE");
        assertThat(v.getPaymentMethod()).isEqualTo("CASH");
        assertThat(v.getSlipNoFrom()).isEqualTo(10L);
        assertThat(v.getSlipNoTo()).isEqualTo(20L);
        assertThat(v.getOperator()).isEqualTo("佐藤");
        assertThat(v.getAmountMin()).isEqualTo(100L);
        assertThat(v.getAmountMax()).isEqualTo(900L);
        assertThat(v.getItemName()).isEqualTo("銅");
        assertThat(v.getHasPhoto()).isTrue();
        assertThat(v.getHasLedgerPhone()).isFalse();
        assertThat(v.getCounted()).isTrue();
        assertThat(v.getExcludeTest()).isTrue();
        assertThat(v.getDateFrom()).isEqualTo(LocalDateTime.of(2026, 10, 1, 0, 0));
        assertThat(v.getDateTo()).as("dateTo は排他的上端＝翌日 0 時").isEqualTo(LocalDateTime.of(2026, 10, 4, 0, 0));
    }

    @Test
    void commaSeparatedListsAndTheBooleanFiltersBind() throws Exception {
        mvc.perform(get("/slips/search").param("dateFrom", "2026-10-01").param("dateTo", "2026-10-03").param("page", "1")
                        .param("idEvidence", "THIS_SLIP,REUSED").param("customerCategory", "CORPORATE,SOLE_PROPRIETOR")
                        .param("source", "EXCEL").param("firstVisit", "true").param("phone", "090-1234-5678"))
                .andExpect(status().isOk());
        ArgumentCaptor<SlipSearchCriteria> c = ArgumentCaptor.forClass(SlipSearchCriteria.class);
        verify(slipService).searchPaged(c.capture(), anyInt(), anyInt(), any(), any());
        SlipSearchCriteria v = c.getValue();
        assertThat(v.getIdEvidence()).containsExactly("THIS_SLIP", "REUSED");
        assertThat(v.getCustomerCategory()).containsExactly("CORPORATE", "SOLE_PROPRIETOR");
        assertThat(v.getSource()).isEqualTo("EXCEL");
        assertThat(v.getFirstVisit()).isTrue();
        assertThat(v.getPhone()).isEqualTo("090-1234-5678");
    }

    @Test
    void aMissingDateStaysA400LikeBefore() throws Exception {
        mvc.perform(get("/slips/search").param("dateTo", "2026-10-03").param("page", "1")).andExpect(status().isBadRequest());
        mvc.perform(get("/slips/search/summary").param("dateFrom", "2026-10-01")).andExpect(status().isBadRequest());
    }

    @Test
    void aSlipNumberBeyondIntIsAcceptedNotA400() throws Exception {
        mvc.perform(get("/slips/search").param("dateFrom", "2026-10-01").param("dateTo", "2026-10-03")
                        .param("page", "1").param("slipNoFrom", "10000000000"))
                .andExpect(status().isOk());
        ArgumentCaptor<SlipSearchCriteria> c = ArgumentCaptor.forClass(SlipSearchCriteria.class);
        verify(slipService).searchPaged(c.capture(), anyInt(), anyInt(), any(), any());
        assertThat(c.getValue().getSlipNoFrom()).isEqualTo(10_000_000_000L);
    }

    @Test
    void anUnpagedRequestKeepsTheLegacyListPath() throws Exception {
        mvc.perform(get("/slips/search").param("dateFrom", "2026-10-01").param("dateTo", "2026-10-03")
                        .param("customerName", "田中"))
                .andExpect(status().isOk());
        verify(slipService).search(Mockito.eq("田中"), isNull(), any(), any());
    }

    @Test
    void summaryBindsTheSameCriteriaAndTakesTheDatesAsRequiredParameters() throws Exception {
        mvc.perform(get("/slips/search/summary").param("dateFrom", "2026-10-01").param("dateTo", "2026-10-03")
                        .param("operator", "佐藤").param("missingDetail", "true"))
                .andExpect(status().isOk());
        ArgumentCaptor<SlipSearchCriteria> c = ArgumentCaptor.forClass(SlipSearchCriteria.class);
        verify(summaryService).summarize(c.capture());
        assertThat(c.getValue().getOperator()).isEqualTo("佐藤");
        assertThat(c.getValue().getMissingDetail()).isTrue();
        assertThat(c.getValue().getDateTo()).isEqualTo(LocalDateTime.of(2026, 10, 4, 0, 0));
        assertThat(c.getValue().getExcludeTest()).as("未指定は null のまま（既定は集計サービス側）").isNull();
    }
}
