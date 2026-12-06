package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterVoiceCueService;
import com.scrapmetalrecycling.service.CounterVoiceSetService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 音声案内の開関: 変えるのは ADMIN だけ・見るのは操作員も・端末は資格だけ（大王 2026-10-19） */
@DisplayName("OCR の音声案内の開関の権限")
class CounterVoiceCueSecurityTest {

    private static RequireRole role(String name) {
        Method m = Arrays.stream(CounterVoiceCueController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
        return m.getAnnotation(RequireRole.class);
    }

    @Test
    @DisplayName("変える口は ADMIN だけ・見る口は ADMIN と OPERATOR")
    void roles() {
        assertThat(role("change").value()).containsExactly("ADMIN");
        assertThat(role("state").value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    @Test
    @DisplayName("声の人: 変える口は ADMIN だけ・見る口と一覧は ADMIN と OPERATOR")
    void voiceSetRoles() {
        java.util.function.Function<String, RequireRole> r = name -> Arrays.stream(CounterVoiceSetController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals(name)).findFirst().orElseThrow().getAnnotation(RequireRole.class);
        assertThat(r.apply("change").value()).containsExactly("ADMIN");
        assertThat(r.apply("state").value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        assertThat(r.apply("options").value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    @Test
    @DisplayName("端末の口は完全一致の許可リストに載っている")
    @SuppressWarnings("unchecked")
    void agentPathAllowListed() throws Exception {
        Field f = JwtAuthFilter.class.getDeclaredField("COUNTER_AGENT_PATHS");
        f.setAccessible(true);
        assertThat((Set<String>) f.get(null)).contains("/counter-agent/voice-cues");
    }

    @Test
    @DisplayName("資格が無効なら 401 で、設定を読まない")
    void invalidCredentialRejected() {
        CounterDeviceService devices = mock(CounterDeviceService.class);
        CounterVoiceCueService cues = mock(CounterVoiceCueService.class);
        when(devices.verify(any())).thenReturn(Optional.empty());
        CounterVoiceSetService voices = mock(CounterVoiceSetService.class);
        CounterAgentVoiceController c = new CounterAgentVoiceController(devices, cues, voices);
        assertThatThrownBy(() -> c.voiceCues(mock(HttpServletRequest.class)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("401");
        verify(cues, never()).forAgent();
        verify(voices, never()).forAgent();
    }

    @Test
    @DisplayName("資格が通れば、切った句・声の人・クレジット表記をそのまま端末へ返す（#1227 A 意見）")
    void validCredentialReturnsVoicesAndCredits() {
        CounterDeviceService devices = mock(CounterDeviceService.class);
        CounterVoiceCueService cues = mock(CounterVoiceCueService.class);
        CounterVoiceSetService voices = mock(CounterVoiceSetService.class);
        when(devices.verify(any())).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(java.util.UUID.randomUUID(), "合成端末", "OCR")));
        when(cues.forAgent()).thenReturn(new CounterVoiceCueService.AgentOut(java.util.List.of("p_welcome")));
        when(voices.forAgent()).thenReturn(new CounterVoiceSetService.AgentOut(
                "bp_poppy", "bp_poppy", "bp_poppy_en", java.util.List.of("VOICEVOX:合成")));
        CounterAgentVoiceController.VoiceCuesOut out =
                new CounterAgentVoiceController(devices, cues, voices).voiceCues(mock(HttpServletRequest.class));
        assertThat(out.disabled()).containsExactly("p_welcome");
        assertThat(out.guideVoice()).isEqualTo("bp_poppy");
        assertThat(out.slotVoice()).isEqualTo("bp_poppy");
        assertThat(out.slotVoiceEn()).isEqualTo("bp_poppy_en");
        assertThat(out.credits()).containsExactly("VOICEVOX:合成");
    }
}
