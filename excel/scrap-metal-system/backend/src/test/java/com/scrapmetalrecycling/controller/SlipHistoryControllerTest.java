package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.SlipIdThumbDTO;
import com.scrapmetalrecycling.service.CounterIntakeOcrViewService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.SlipIdEvidenceService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Set;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 取引履歴の証件の小図の端点と、拡大で使う預かりの画像端点の応答の形（規格 §3.7）。
 *
 * <p>守っている約束: リテラルの {@code /slips/id-thumbs} が {@code /slips/{id}} に食われない／
 * 個人情報の画像は {@code Cache-Control: no-store}／伝票 id 以外は 400。</p>
 */
@DisplayName("SlipHistoryController: /slips/id-thumbs の経路・no-store・400")
class SlipHistoryControllerTest {

    /** 本物の SlipController と同じ形のテンプレート経路（依存が多いので代役） */
    @RestController
    @RequestMapping("/slips")
    static class SlipByIdStandIn {
        @GetMapping("/{id}")
        public String byId(@PathVariable Long id) {
            return "by-id";
        }
    }

    static final CurrentActor ACTOR = new CurrentActor(3L, "op", "係員", "OPERATOR", Set.of());

    SlipIdEvidenceService service;
    CurrentActorService actors;
    CustomerIdDocumentIntakeService intakes;
    MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = mock(SlipIdEvidenceService.class);
        actors = mock(CurrentActorService.class);
        intakes = mock(CustomerIdDocumentIntakeService.class);
        when(actors.requireActor(any())).thenReturn(ACTOR);
        mvc = MockMvcBuilders.standaloneSetup(
                        new SlipHistoryController(service, actors, org.mockito.Mockito.mock(com.scrapmetalrecycling.service.SlipSearchSummaryService.class)),
                        new SlipByIdStandIn(),
                        new CustomerIdDocumentIntakeController(intakes, mock(CustomerIdScanJobService.class), actors,
                                mock(CounterIntakeOcrViewService.class),
                                mock(com.scrapmetalrecycling.service.IdDocumentIntakeTriageService.class)))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("🔴 /slips/id-thumbs は小図の端点へ届き（/slips/{id} に食われない）、no-store で返る")
    void literalPathWinsAndIsNoStore() throws Exception {
        when(service.thumbs(eq(List.of(5L, 7L)), eq(ACTOR))).thenReturn(List.of(new SlipIdThumbDTO(
                5L, "THIS_SLIP", "INTAKE", 50L, null, 9L, null, "運転免許証", null, "a".repeat(64),
                "image/jpeg", "AAAA", 160, 100)));

        mvc.perform(get("/slips/id-thumbs").param("slipIds", "5, 7"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$[0].slipId").value(5))
                .andExpect(jsonPath("$[0].thumbBase64").value("AAAA"));
        verify(actors).requireActor(any());
        verify(service).thumbs(List.of(5L, 7L), ACTOR);
        // 陽性対照: 代役のテンプレート経路は生きている
        mvc.perform(get("/slips/42")).andExpect(content().string("by-id"));
    }

    @Test
    @DisplayName("伝票 id でない値は 400（預かり id などを数え上げる入口にしない）")
    void nonNumericIdIs400() throws Exception {
        mvc.perform(get("/slips/id-thumbs").param("slipIds", "1,abc"))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("100 件超えの 400 はそのまま 400 で返る")
    void tooManyIs400() throws Exception {
        when(service.thumbs(any(), any())).thenThrow(new IllegalArgumentException("証明書の小図の一括取得は 100 件までです"));
        mvc.perform(get("/slips/id-thumbs").param("slipIds", "1"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("証明書の小図の一括取得は 100 件までです"));
    }

    @Test
    @DisplayName("🔴 拡大で使う預かりの画像端点も no-store（顧客側だけ付いていた漏れ）")
    void intakeImageIsNoStore() throws Exception {
        when(intakes.image(anyLong(), any())).thenReturn(new CustomerIdDocumentService.StoredImage("image/jpeg", "AAAA"));
        mvc.perform(get("/id-document-intake/12/image"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"));
    }
}
