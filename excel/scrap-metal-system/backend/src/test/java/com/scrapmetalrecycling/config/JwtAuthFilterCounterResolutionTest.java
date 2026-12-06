package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class JwtAuthFilterCounterResolutionTest {
    private final JwtAuthFilter filter=new JwtAuthFilter(mock(AuthService.class),mock(AuthTokenEpochService.class),
            true,"",false,"","");

    private MockHttpServletRequest request(String path,String key) {
        var request=new MockHttpServletRequest("POST","/api"+path);
        request.setContextPath("/api");
        if (key!=null) request.addHeader("X-Counter-Key",key);
        return request;
    }

    @Test void currentDeviceRouteReachesTheControllerWithoutAPcJwt() throws Exception {
        var request=request("/counter-agent/registration/resolve-document","synthetic-device-key");
        assertThat(filter.preHandle(request,new MockHttpServletResponse(),new Object())).isTrue();
        assertThat(request.getAttribute("counterAgentChannel")).isEqualTo(Boolean.TRUE);
    }

    @Test void noDeviceCredentialDoesNotBecomeAPublicEndpoint() throws Exception {
        for (String key:new String[]{null,""," "}) {
            var request=request("/counter-agent/registration/resolve-document",key);
            var response=new MockHttpServletResponse();
            assertThat(filter.preHandle(request,response,new Object())).isFalse();
            assertThat(response.getStatus()).isEqualTo(403);
            assertThat(request.getAttribute("counterAgentChannel")).isNull();
        }
    }

    @Test void aDeviceHeaderCannotOpenSuffixesOrPcRoutes() throws Exception {
        for (String path:new String[]{"/counter-agent/registration/resolve-document/extra","/counter/registration/resolve-document","/customers"}) {
            var request=request(path,"synthetic-device-key");
            var response=new MockHttpServletResponse();
            assertThat(filter.preHandle(request,response,new Object())).isFalse();
            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(request.getAttribute("counterAgentChannel")).isNull();
        }
    }
}
