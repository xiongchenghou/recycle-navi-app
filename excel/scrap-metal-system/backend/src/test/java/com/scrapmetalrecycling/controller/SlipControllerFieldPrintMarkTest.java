package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** PATCH /slips/{id}/mark-printed?fieldWorkId=: 伝票を印刷済みにした後で、戻し中に強制印刷した外場の来場も印刷済みにする（D 草稿 v2・大王 10-19） */
@DisplayName("mark-printed に外場の来場を乗せる")
class SlipControllerFieldPrintMarkTest {
    private MockMvc mvc;
    private SlipService slips;
    private FieldSlipPrintMarker marker;

    @BeforeEach
    void setUp() {
        slips = mock(SlipService.class);
        marker = mock(FieldSlipPrintMarker.class);
        when(slips.markAsPrinted(eq(5L), any())).thenAnswer(i -> SlipDTO.builder().id(5L).status("PRINTED").build());
        mvc = MockMvcBuilders.standaloneSetup(new SlipController(slips, mock(SlipAuditService.class), mock(SlipLegalLedgerService.class),
                        mock(VbaHeartbeatService.class), marker, mock(com.scrapmetalrecycling.service.OffSlipChargeService.class), mock(com.scrapmetalrecycling.service.SlipWithOffChargesService.class), mock(com.scrapmetalrecycling.service.CurrentActorService.class)))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("fieldWorkId があれば伝票を印刷済みにしてから外場へ伝え、結果を札で返す")
    void marksTheFieldWorkAfterTheSlip() throws Exception {
        when(marker.mark(eq("w-1"), eq(5L), any(), any(), any())).thenReturn("MARKED");
        mvc.perform(patch("/slips/5/mark-printed").param("fieldWorkId", "w-1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PRINTED")).andExpect(jsonPath("$.fieldPrintMark").value("MARKED"));
        var order = inOrder(slips, marker);
        order.verify(slips).markAsPrinted(5L, null);
        order.verify(marker).mark(eq("w-1"), eq(5L), any(), any(), any());
    }

    @Test
    @DisplayName("PC が取り込んでいた外場の位置（V164）をそのまま外場へ渡す")
    void passesTheSeenPositionToTheField() throws Exception {
        when(marker.mark(eq("w-1"), eq(5L), eq(3L), eq(41L), any())).thenReturn("MARKED");
        mvc.perform(patch("/slips/5/mark-printed").param("fieldWorkId", "w-1").param("fieldSeenEpoch", "3").param("fieldSeenSeq", "41"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.fieldPrintMark").value("MARKED"));
        verify(marker).mark(eq("w-1"), eq(5L), eq(3L), eq(41L), any());
    }

    @Test
    @DisplayName("外場へ伝えられなくても伝票の返事はそのまま（FAILED の札だけ）")
    void aFieldFailureDoesNotChangeTheSlipReply() throws Exception {
        when(marker.mark(eq("w-1"), eq(5L), any(), any(), any())).thenReturn("FAILED");
        mvc.perform(patch("/slips/5/mark-printed").param("fieldWorkId", "w-1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PRINTED")).andExpect(jsonPath("$.fieldPrintMark").value("FAILED"));
    }

    @Test
    @DisplayName("fieldWorkId が無ければ札を付けない（いつもの印刷済み）")
    void withoutAFieldWorkThereIsNoMark() throws Exception {
        mvc.perform(patch("/slips/5/mark-printed"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.fieldPrintMark").doesNotExist());
        verify(marker).mark(isNull(), eq(5L), isNull(), isNull(), any());
    }

    @Test
    @DisplayName("🔴 外場の側が例外で落ちても（RuntimeException）200・伝票は印刷済み・札は FAILED（伝票を先に確定）")
    void aThrowingMarkerStillAnswersThePrintedSlip() throws Exception {
        when(marker.mark(eq("w-1"), eq(5L), any(), any(), any())).thenThrow(new RuntimeException("field down"));   // 型を問わず（catch を狭めたら赤）
        mvc.perform(patch("/slips/5/mark-printed").param("fieldWorkId", "w-1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PRINTED")).andExpect(jsonPath("$.fieldPrintMark").value("FAILED"));
        var order = inOrder(slips, marker);
        order.verify(slips).markAsPrinted(5L, null);
        order.verify(marker).mark(eq("w-1"), eq(5L), any(), any(), any());
    }

    @Test
    @DisplayName("🔴 fieldWorkId の無い普通の印刷でも、伝票を印刷済みにした後で結ばれた来場を閉じる（裁定 116・2026-10-30）")
    void aNormalPrintClosesTheLinkedFieldWork() throws Exception {
        mvc.perform(patch("/slips/5/mark-printed"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("PRINTED")).andExpect(jsonPath("$.fieldPrintMark").doesNotExist());
        var order = inOrder(slips, marker);
        order.verify(slips).markAsPrinted(5L, null);
        order.verify(marker).markLinked(eq(5L), any());
    }

    @Test
    @DisplayName("伝票を印刷済みにできなければ外場へは伝えない")
    void aFailedSlipIsNotReportedToTheField() throws Exception {
        when(slips.markAsPrinted(eq(5L), any())).thenThrow(new IllegalStateException("slip"));
        try { mvc.perform(patch("/slips/5/mark-printed").param("fieldWorkId", "w-1")); } catch (Exception ignored) { /* 例外の写像は既存のまま */ }
        verifyNoInteractions(marker);
    }
}

