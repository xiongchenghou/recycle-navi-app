package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.FieldBusinessCodec;
import com.scrapmetalrecycling.service.FieldProtocolException;
import com.scrapmetalrecycling.service.FieldTerminalPresence;
import com.scrapmetalrecycling.service.FieldTerminalService;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 🔴 外場の前端が名乗る版（X-App-Version）を、鍵が通った端末についてだけ覚える（2026-11-13 DT3 が配布 9 回を取り残した —— 外から見えなかった）。
 * 覚えるだけで、名乗らない・形が違う版でも業務は通す。
 */
class FieldDeviceFilterAppVersionTest {
    private final FieldTerminalService terminals = mock(FieldTerminalService.class);
    private final FieldTerminalPresence presence = new FieldTerminalPresence();
    private final FieldDeviceFilter filter = new FieldDeviceFilter(terminals, new FieldBusinessCodec());
    private final UUID id = UUID.randomUUID();
    {
        filter.setFieldEnabled(true);
        filter.setPresence(presence);
    }

    private MockHttpServletRequest wait(String version) {
        var req = new MockHttpServletRequest("POST", "/api/field-agent/shared-work/wait");
        req.setContextPath("/api");
        req.addHeader("X-Field-Key", "k");
        if (version != null) req.addHeader(FieldDeviceFilter.APP_VERSION_HEADER, version);
        return req;
    }

    private void verifiedAs(UUID terminal) {
        when(terminals.verify(any())).thenReturn(new FieldTerminalService.Verified(
                new SharedWorkPrincipal("FIELD_TERMINAL", terminal.toString(), "dk", UUID.randomUUID(), UUID.randomUUID(), "LIVE"), 1));
    }

    @Test void 鍵が通った端末の版を覚える() throws Exception {
        verifiedAs(id);
        assertThat(filter.preHandle(wait("b2026-11-13.1012.g31f6-2c4"), new MockHttpServletResponse(), null)).isTrue();
        assertThat(presence.appVersion(id)).isEqualTo("b2026-11-13.1012.g31f6-2c4");
    }

    @Test void 版を名乗らない古い前端も形の違う版も業務は通す() throws Exception {
        verifiedAs(id);
        assertThat(filter.preHandle(wait(null), new MockHttpServletResponse(), null)).isTrue();
        assertThat(filter.preHandle(wait("<script>"), new MockHttpServletResponse(), null)).isTrue();
        assertThat(presence.appVersion(id)).isNull();
    }

    @Test void 鍵が通らなければ覚えない() throws Exception {
        when(terminals.verify(any())).thenThrow(new FieldProtocolException(401, "NOT_AUTHORIZED"));
        var res = new MockHttpServletResponse();
        assertThat(filter.preHandle(wait("b2026-11-13.1012.g31f6-2c4"), res, null)).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
        assertThat(presence.appVersion(id)).isNull();
    }
}
