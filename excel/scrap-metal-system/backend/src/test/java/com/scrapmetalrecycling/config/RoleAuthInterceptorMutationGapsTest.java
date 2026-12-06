package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.method.HandlerMethod;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 役割の門（API 層）で変異検証が漏らした 2 つの枝（2026-11-18）。どちらも「通してはいけないのに通る」側の穴。
 * <ul>
 *   <li>役割の無いリクエスト（認証は通ったが role 属性が落ちた）を、制限付きの端点で通さない</li>
 *   <li>常駐代理の端点（{@link AgentChannelOnly}）は、鍵の通路の印が無ければ ADMIN の JWT でも通さない</li>
 * </ul>
 */
class RoleAuthInterceptorMutationGapsTest {

    static class Probe {
        @RequireRole("ADMIN")
        public void adminOnly() {}

        @AgentChannelOnly("cameraAgentChannel")
        public void agentOnly() {}
    }

    private final RoleAuthInterceptor interceptor = new RoleAuthInterceptor();

    private static HandlerMethod handler(String name) throws Exception {
        return new HandlerMethod(new Probe(), Probe.class.getMethod(name));
    }

    @Test
    void restrictedEndpointRejectsARequestWithoutRole() throws Exception {
        MockHttpServletResponse res = new MockHttpServletResponse();
        assertThat(interceptor.preHandle(new MockHttpServletRequest("GET", "/x"), res, handler("adminOnly"))).isFalse();
        assertThat(res.getStatus()).isEqualTo(403);
        assertThat(res.getContentAsString()).contains("認証情報が不足しています");
    }

    @Test
    void restrictedEndpointLetsTheRightRoleThrough() throws Exception {
        // 陽性対照: 上が「全部 403」で緑にならないため
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/x");
        req.setAttribute("role", "ADMIN");
        assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), handler("adminOnly"))).isTrue();
    }

    @Test
    void agentEndpointRejectsAnAdminJwtWithoutTheChannelMark() throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/x");
        req.setAttribute("role", "ADMIN");
        MockHttpServletResponse res = new MockHttpServletResponse();
        assertThat(interceptor.preHandle(req, res, handler("agentOnly"))).isFalse();
        assertThat(res.getStatus()).isEqualTo(403);
    }

    @Test
    void agentEndpointAcceptsItsOwnChannel() throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/x");
        req.setAttribute("cameraAgentChannel", Boolean.TRUE);
        assertThat(interceptor.preHandle(req, new MockHttpServletResponse(), handler("agentOnly"))).isTrue();
    }
}
