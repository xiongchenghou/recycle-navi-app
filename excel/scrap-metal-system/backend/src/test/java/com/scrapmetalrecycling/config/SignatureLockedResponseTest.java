package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.CounterSignatureService.SignatureLockedException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 印刷後の重签を断る 409 に <b>code が付く</b>こと（大王 2026-09-26「印刷后禁止重签」）。
 *
 * <p>🔴 {@link SignatureLockedException} は {@code IllegalStateException} の子。派発を実際に通さないと、
 * 汎用の 409（code なし）に吸われても気づけない —— code が無いと iPad は署名の頁で黙って止まる。</p>
 */
@DisplayName("印刷後の重签: 409 に code=SIGNATURE_LOCKED が付く（実際の派発）")
class SignatureLockedResponseTest {

    @RestController
    static class Thrower {
        @PostMapping("/throw-locked")
        void locked() {
            throw new SignatureLockedException();
        }

        @PostMapping("/throw-manual-source")
        void manualSource() {
            throw new com.scrapmetalrecycling.service.CounterManualDeclarationService.ManualSourceChangedException();
        }

        @PostMapping("/throw-plain")
        void plain() {
            throw new IllegalStateException("ふつうの競合");
        }
    }

    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new Thrower())
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    void lockedCarriesItsCode() throws Exception {
        mvc.perform(post("/throw-locked"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SIGNATURE_LOCKED"))
                // A の #303 審査: 錠は「伝票に結び付いた＝保存した」時点で掛かる（印刷より前）。「印刷済み」と言わない
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("伝票に保存済み")))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("印刷"))));
    }

    @Test
    void changedManualSourceHasItsOwnRecoverableConflictCode() throws Exception {
        mvc.perform(post("/throw-manual-source"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("COUNTER_MANUAL_SOURCE_CHANGED"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("確認・署名")));
    }

    @Test
    @DisplayName("陽性対照: ふつうの IllegalStateException は code を持たない 409 のまま")
    void plainConflictHasNoCode() throws Exception {
        mvc.perform(post("/throw-plain"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").doesNotExist());
    }
}
