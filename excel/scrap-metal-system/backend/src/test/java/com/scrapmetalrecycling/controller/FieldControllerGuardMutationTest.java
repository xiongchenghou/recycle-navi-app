package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 外場の口（controller）の門で、変異を入れても緑のままだった所（11-18 変異第 3 弾 m15: C2・C4・C6・C12）。
 */
class FieldControllerGuardMutationTest {

    /** C2: PC の標签登録は操作員も押す（ADMIN だけに狭めると操作員の開単画面で外場の作業が付かない）。 */
    @Test void registeringAPcTabIsForAdminAndOperator() throws Exception {
        var m = FieldPcTabController.class.getMethod("register", byte[].class, HttpServletRequest.class);
        assertThat(m.getAnnotation(RequireRole.class).value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    /** C4: 内場が外場の作業を読む口も操作員が使う。 */
    @Test void theOutcomeProxyIsForAdminAndOperator() {
        assertThat(FieldOutcomeProxyController.class.getAnnotation(RequireRole.class).value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    /** C6: /join だけで外れの 6 桁を打ち続けても 5 回で締め出す（/code・/enroll と同じ入れ物で数える）。 */
    @Test void wrongCodesOnJoinAloneAreCounted() {
        var terminals = mock(FieldTerminalService.class);
        when(terminals.join(anyString())).thenThrow(new FieldProtocolException(404, "NOT_AUTHORIZED"));
        var controller = new FieldAgentController(terminals, new FieldBusinessCodec(), mock(FieldReadService.class), mock(FieldEntryService.class),
                new CounterJoinAttemptLimiter(), mock(FieldPlateCandidateService.class), mock(FieldUsualProductService.class),
                mock(FieldProductCategoryService.class), mock(FieldCommonRemarkService.class));
        var http = mock(HttpServletRequest.class);
        when(http.getRemoteAddr()).thenReturn("10.0.0.9");
        byte[] body = "{\"code\":\"000000\"}".getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < 5; i++) {
            assertThatThrownBy(() -> controller.join(body, http)).isInstanceOfSatisfying(FieldProtocolException.class, e -> assertThat(e.status()).isEqualTo(404));
        }
        assertThatThrownBy(() -> controller.join(body, http)).isInstanceOfSatisfying(FieldProtocolException.class, e -> assertThat(e.status()).isEqualTo(429));
        verify(terminals, times(5)).join(anyString());
    }

    /** C12: 外場の秤の取り入れは source と seq が無ければ 400（記録へ渡さない）。 */
    @Test void aFieldScaleTakeNeedsAKnownSourceAndASeq() {
        var takes = mock(ScaleTakeService.class);
        var terminals = mock(FieldTerminalService.class);
        var principal = mock(SharedWorkPrincipal.class);
        when(principal.id()).thenReturn("dt3-1");
        when(terminals.verify("k")).thenReturn(new FieldTerminalService.Verified(principal, 1L));
        var controller = new FieldScaleController(new ScaleReadingHub(), mock(ScaleSettingsService.class), takes, terminals);

        assertThatThrownBy(() -> controller.take("k", new ScaleController.TakeRequest("truck", null, "tab-1", 42L, 3, "tare")))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.take("k", new ScaleController.TakeRequest("conveyor", 7L, "tab-1", 42L, 3, "tare")))
                .isInstanceOf(ResponseStatusException.class);
        verify(takes, never()).take(anyString(), anyLong(), any(), anyString(), any());
        controller.take("k", new ScaleController.TakeRequest("truck", 7L, "tab-1", 42L, 3, "tare"));     // 対照
        verify(takes).take(eq("truck"), eq(7L), any(), any(), any());
    }
}
