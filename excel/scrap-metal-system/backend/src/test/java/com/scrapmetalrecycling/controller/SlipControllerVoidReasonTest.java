package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.service.SlipAuditService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.service.VbaHeartbeatService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * DELETE /slips/{id}（作廃）は理由が必須（大王 2026-10-09 総司令経由「作废理由前后端必填」）。
 * 画面だけで止めると、画面を通らない呼び出し（古いタブ・別クライアント）が理由なしで税理士 CSV と
 * 出納帳に効く作廃を通してしまう。
 */
@DisplayName("DELETE /slips/{id}: 作廃の理由は必須")
class SlipControllerVoidReasonTest {

    private MockMvc mvc;
    private SlipService slipService;
    private com.scrapmetalrecycling.service.FieldSlipPrintMarker fieldMarker;

    @BeforeEach
    void setUp() {
        slipService = mock(SlipService.class);
        mvc = MockMvcBuilders.standaloneSetup(new SlipController(
                        slipService, mock(SlipAuditService.class), mock(SlipLegalLedgerService.class),
                        mock(VbaHeartbeatService.class), fieldMarker = mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class), mock(com.scrapmetalrecycling.service.OffSlipChargeService.class), mock(com.scrapmetalrecycling.service.SlipWithOffChargesService.class), mock(com.scrapmetalrecycling.service.CurrentActorService.class)))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("理由なし・空白だけ・body なしは 400 で、作廃は 1 件も実行されない")
    void blankReasonIsRejectedAndNothingIsVoided() throws Exception {
        mvc.perform(delete("/slips/5").contentType(MediaType.APPLICATION_JSON).content("{\"operator\":\"熊田\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(delete("/slips/5").contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"   \",\"operator\":\"熊田\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(delete("/slips/5")).andExpect(status().isBadRequest());
        verify(slipService, never()).delete(anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("unprintedOnly を付けた作廃だけが紙の確認を通る・付けなければ今までの作廃")
    void unprintedOnlyRoutesToTheGuardedVoid() throws Exception {
        mvc.perform(delete("/slips/5").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"元へ戻す\",\"operator\":\"熊田\",\"unprintedOnly\":\"true\"}"))
                .andExpect(status().isNoContent());
        verify(slipService).deleteUnprinted(5L, "元へ戻す", "熊田");
        verify(slipService, never()).delete(anyLong(), anyString(), anyString());
        mvc.perform(delete("/slips/6").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"書き損じ\",\"operator\":\"熊田\"}"))
                .andExpect(status().isNoContent());
        verify(slipService).delete(6L, "書き損じ", "熊田");
        verify(slipService, never()).deleteUnprinted(6L, "書き損じ", "熊田");
    }

    @Test
    @DisplayName("紙の確認の入口: /slips/{id} に飲まれず ids を受け取り、出ていなければ 204")
    void unprintedCheckBindsIdsAndAnswersNoContent() throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/slips/unprinted-check")
                        .param("ids", "1,2"))
                .andExpect(status().isNoContent());
        verify(slipService).assertUnprinted(java.util.List.of(1L, 2L));
    }

    @Test
    @DisplayName("一括作廃も同じ: 空白だけの理由は 400・何も作廃しない。キーが無ければ既定の理由")
    void batchVoidBlankReasonIsRejected() throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/slips/batch-void")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"ids\":[1,2],\"reason\":\"  \"}"))
                .andExpect(status().isBadRequest());
        verify(slipService, never()).batchVoid(org.mockito.ArgumentMatchers.anyList(), anyString(), anyString());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/slips/batch-void")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"ids\":[1,2]}"))
                .andExpect(status().isOk());
    }

    @Test
    @DisplayName("理由があれば 204。前後の空白は落として渡す")
    void reasonIsPassedTrimmed() throws Exception {
        mvc.perform(delete("/slips/5").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\" 重複して入力した \",\"operator\":\"熊田\"}"))
                .andExpect(status().isNoContent());
        verify(slipService).delete(5L, "重複して入力した", "熊田");
    }

    @Test
    @DisplayName("作廃の後で外場の来場を終わらせに行く（単票・一括とも・裁定 145〔仮番〕）。外場が落ちても作廃の返事は変えない")
    void voidEndsTheLinkedFieldWorkAfterwards() throws Exception {
        mvc.perform(delete("/slips/5").contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"重複\"}"))
                .andExpect(status().isNoContent());
        verify(fieldMarker).endVoided(org.mockito.ArgumentMatchers.eq(java.util.List.of(5L)), org.mockito.ArgumentMatchers.any());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/slips/batch-void")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"ids\":[7,8],\"reason\":\"重複\"}"))
                .andExpect(status().isOk());
        verify(fieldMarker).endVoided(org.mockito.ArgumentMatchers.eq(java.util.List.of(7L, 8L)), org.mockito.ArgumentMatchers.any());
        org.mockito.Mockito.when(fieldMarker.endVoided(org.mockito.ArgumentMatchers.anyList(), org.mockito.ArgumentMatchers.any()))
                .thenThrow(new IllegalStateException("field down"));
        mvc.perform(delete("/slips/6").contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"重複\"}"))
                .andExpect(status().isNoContent());
    }

    @Test
    @DisplayName("理由が無くて断った作廃では外場に触れない")
    void rejectedVoidDoesNotTouchTheField() throws Exception {
        mvc.perform(delete("/slips/5")).andExpect(status().isBadRequest());
        org.mockito.Mockito.verifyNoInteractions(fieldMarker);
    }
}
