package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 取り入れ方（mode）を PC の口が正しい道へ渡す（大秤データ活用 第 1・2 条） */
@DisplayName("秤の取り入れ：直前・揺れは PC の口が別の道へ渡す（大秤だけ）")
class ScaleTakeModeControllerTest {
    private final ScaleTakeService takes = mock(ScaleTakeService.class);
    private final CurrentActorService actors = mock(CurrentActorService.class);
    private final HttpServletRequest http = mock(HttpServletRequest.class);
    private final ScaleController controller = new ScaleController(new ScaleReadingHub(), mock(ScaleSettingsService.class), takes,
            mock(ScaleCommandQueue.class), actors);
    private final ScaleTakeService.Target target = ScaleTakeService.Target.of("tab-1", 42L, 3, "gross");

    @BeforeEach
    void actor() {
        var actor = mock(CurrentActor.class);
        when(actor.name()).thenReturn("op1");
        when(actors.requireActor(http)).thenReturn(actor);
    }

    private static ScaleController.TakeRequest req(String source, Long seq, String mode, String value) {
        return new ScaleController.TakeRequest(source, seq, "tab-1", 42L, 3, "gross", mode, value == null ? null : new BigDecimal(value));
    }

    @Test void justLeftGoesToTheRecentPathWithTheSeq() {
        controller.take(http, req("truck", 7L, "JUST_LEFT", null));
        verify(takes).takeRecent(eq(ScaleTakeService.Mode.JUST_LEFT), eq(7L), isNull(), eq(ScaleTakeService.Channel.PC), eq("op1"), eq(target));
        verify(takes, never()).take(any(), anyLong(), any(), any(), any());
    }

    @Test void unstableGoesToTheRecentPathWithTheValueAndNeedsNoSeq() {
        controller.take(http, req("truck", null, "UNSTABLE", "6170"));
        verify(takes).takeRecent(eq(ScaleTakeService.Mode.UNSTABLE), isNull(), eq(new BigDecimal("6170")), eq(ScaleTakeService.Channel.PC), eq("op1"), eq(target));
    }

    @Test void noModeAndStableAreTheOldPath() {
        controller.take(http, req("truck", 7L, null, null));
        controller.take(http, req("truck", 8L, "", null));
        controller.take(http, req("small", 9L, "STABLE", null));
        verify(takes).take(eq("truck"), eq(7L), eq(ScaleTakeService.Channel.PC), eq("op1"), eq(target));
        verify(takes).take(eq("truck"), eq(8L), eq(ScaleTakeService.Channel.PC), eq("op1"), eq(target));
        verify(takes).take(eq("small"), eq(9L), eq(ScaleTakeService.Channel.PC), eq("op1"), eq(target));
        verify(takes, never()).takeRecent(any(), any(), any(), any(), any(), any());
    }

    @Test void badRequestsAreRefusedBeforeAnythingIsTaken() {
        assertThatThrownBy(() -> controller.take(http, req("small", 7L, "JUST_LEFT", null))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.take(http, req("small", null, "UNSTABLE", "12.5"))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.take(http, req("truck", null, "JUST_LEFT", null))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.take(http, req("truck", 7L, "UNSTABLE", null))).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.take(http, req("truck", 7L, "AVERAGE", null))).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(takes);
    }

    @Test void theJsonShapeIsWhatTheScreenSendsAndReads() throws Exception {
        // このアプリの Jackson は non_null。古い画面（mode を送らない）も新しい画面も同じ口で読める
        var json = new com.fasterxml.jackson.databind.ObjectMapper()
                .setSerializationInclusion(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL);
        var old = json.readValue("{\"source\":\"truck\",\"seq\":7,\"targetRef\":\"tab-1\"}", ScaleController.TakeRequest.class);
        assertThat(old.mode()).isNull();
        assertThat(old.seq()).isEqualTo(7L);
        var swing = json.readValue("{\"source\":\"truck\",\"mode\":\"UNSTABLE\",\"value\":6170}", ScaleController.TakeRequest.class);
        assertThat(swing.seq()).isNull();
        assertThat(swing.value()).isEqualByComparingTo("6170");

        // 状態: 無いときも鍵は出る（null）—— 「鍵が無い」と「無い」を画面が取り違えない
        var off = json.readTree(json.writeValueAsString(new ScaleStatusView.One(false, false, null, false, null, false, null, null)));
        assertThat(off.has("justLeft")).isTrue();
        assertThat(off.get("justLeft").isNull()).isTrue();
        assertThat(off.get("swing").isNull()).isTrue();
        var on = json.readTree(json.writeValueAsString(new ScaleStatusView.One(true, true, BigDecimal.TEN, true, 9L, false, 0L, BigDecimal.TEN, null,
                new ScaleStatusView.JustLeft(new BigDecimal("8860"), 7L, 12_000L, 48_000L),
                new ScaleStatusView.Swing(new BigDecimal("6150"), new BigDecimal("6190"), new BigDecimal("6170")), 12L)));
        assertThat(on.get("justLeft").get("value").decimalValue()).isEqualByComparingTo("8860");
        assertThat(on.get("justLeft").get("seq").asLong()).isEqualTo(7L);
        assertThat(on.get("justLeft").get("remainMs").asLong()).isEqualTo(48_000L);
        assertThat(on.get("swing").get("mode").decimalValue()).isEqualByComparingTo("6170");
    }
}
