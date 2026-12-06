package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.FieldBusinessCodec;
import com.scrapmetalrecycling.service.FieldTerminalPresence;
import com.scrapmetalrecycling.service.FieldTerminalService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** 外場の鍵の門（{@link FieldDeviceFilter}）で、変異を入れても緑のままだった所（11-18 変異第 3 弾 m12）。 */
class FieldDeviceFilterMutationTest {
    private final FieldTerminalService terminals = mock(FieldTerminalService.class);
    private final FieldDeviceFilter filter = new FieldDeviceFilter(terminals, new FieldBusinessCodec());
    {
        filter.setFieldEnabled(true);
        filter.setPresence(new FieldTerminalPresence());
    }

    /** ブラウザの事前問い合わせ（OPTIONS）は鍵を付けない —— ここで鍵を求めると外場の fetch が全部 CORS で止まる。 */
    @Test void 事前問い合わせは鍵を見ずに通す() throws Exception {
        var req = new MockHttpServletRequest("OPTIONS", "/api/field-agent/shared-work/query");
        req.setContextPath("/api");
        var res = new MockHttpServletResponse();
        assertThat(filter.preHandle(req, res, null)).isTrue();
        assertThat(res.getStatus()).isEqualTo(200);
        verifyNoInteractions(terminals);
    }

    /** 名乗る主体が無い確認結果でも、版を覚えるところで落ちずに業務を通す（版は表示のためだけ）。 */
    @Test void 主体の無い確認結果でも落ちない() throws Exception {
        when(terminals.verify(any())).thenReturn(new FieldTerminalService.Verified(null, 1));
        var req = new MockHttpServletRequest("POST", "/api/field-agent/shared-work/wait");
        req.setContextPath("/api");
        req.addHeader("X-Field-Key", "k");
        req.addHeader(FieldDeviceFilter.APP_VERSION_HEADER, "b2026-11-18.1");
        assertThat(filter.preHandle(req, new MockHttpServletResponse(), null)).isTrue();
    }
}
