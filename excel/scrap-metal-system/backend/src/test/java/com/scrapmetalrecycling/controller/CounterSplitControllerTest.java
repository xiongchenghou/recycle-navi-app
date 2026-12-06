package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterSplitRelayService;
import com.scrapmetalrecycling.service.CounterSplitReturnService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldSlipPrintMarker;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("POST /counter/sessions/{id}/split-return-void: 開き直しと作廃を 1 つの取引で")
@ExtendWith(OutputCaptureExtension.class)
class CounterSplitControllerTest {
    private static final UUID FIRST = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID SECOND = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final CurrentActor ACTOR = new CurrentActor(1L, "owner", "合成担当", "OPERATOR", Set.of());
    private static final String URL = "/counter/sessions/" + FIRST + "/split-return-void";

    private MockMvc mvc;
    private CounterSplitReturnService service;
    private FieldSlipPrintMarker marker;

    @BeforeEach
    void setUp() {
        service = mock(CounterSplitReturnService.class);
        marker = mock(FieldSlipPrintMarker.class);
        CurrentActorService actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(ACTOR);
        mvc = MockMvcBuilders.standaloneSetup(new CounterSplitController(mock(CounterSplitRelayService.class), actors, service, marker))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private org.springframework.test.web.servlet.ResultActions send(String body) throws Exception {
        return mvc.perform(post(URL).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    @DisplayName("理由が無い・枚が無いは 400 で何もしない")
    void blankReasonOrNoSlipsIsRejected() throws Exception {
        send("{\"voidSlipIds\":[22],\"reason\":\"  \"}").andExpect(status().isBadRequest());
        send("{\"voidSlipIds\":[],\"reason\":\"元へ戻す\"}").andExpect(status().isBadRequest());
        send("{\"reason\":\"元へ戻す\"}").andExpect(status().isBadRequest());
        verifyNoInteractions(service, marker);
    }

    @Test
    @DisplayName("通れば本体を呼び、外場の来場も終わらせる。来場の失敗で返事は変えない")
    void passesEverythingAndEndsFieldWorks() throws Exception {
        doThrow(new IllegalStateException("外場")).when(marker).endVoided(any(), any());
        send("{\"cancelSessionId\":\"" + SECOND + "\",\"voidSlipIds\":[23,22],\"reason\":\" 元へ戻す \",\"operator\":\"受付\"}").andExpect(status().isNoContent());
        verify(service).reopenAndVoid(FIRST, SECOND, List.of(23L, 22L), "元へ戻す", "受付", ACTOR);
        verify(marker).endVoided(any(), any());
    }

    @Test
    @DisplayName("🔴 来場を終わらせられなかったら黙らない —— 伝票の番号と「型@位置」をログへ（本文は書かない・監査 08-swallow P2）")
    void fieldEndFailureIsLoggedWithoutTheMessage(CapturedOutput out) throws Exception {
        doThrow(new IllegalStateException("架空 太郎 様の来場")).when(marker).endVoided(any(), any());
        send("{\"cancelSessionId\":\"" + SECOND + "\",\"voidSlipIds\":[23,22],\"reason\":\"戻す\",\"operator\":\"受付\"}").andExpect(status().isNoContent());
        org.assertj.core.api.Assertions.assertThat(out.getAll())
                .contains("split-return-void").contains("[23, 22]").contains("IllegalStateException@")
                .doesNotContain("架空 太郎");
    }

    @Test
    @DisplayName("断られたら 409 で来場は終わらせない")
    void refusedVoidKeepsFieldWorks() throws Exception {
        doThrow(new IllegalStateException("No.9022 は印刷済み")).when(service).reopenAndVoid(any(), any(), any(), any(), any(), any());
        send("{\"voidSlipIds\":[22],\"reason\":\"元へ戻す\"}").andExpect(status().isConflict());
        verifyNoInteractions(marker);
    }
}
