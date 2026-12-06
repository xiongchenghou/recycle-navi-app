package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** 口コミのお願いを出した（裁定 280〔仮番〕）: {@code /counter-agent/review-shown} は端末の資格で届く。接尾辞は開かない */
@DisplayName("JwtAuthFilter 平板の様子の通路")
class JwtAuthFilterCounterReviewShownPathTest {
    private final JwtAuthFilter filter = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class),
            true, "", false, "", "");

    private static MockHttpServletRequest request(String path) {
        var request = new MockHttpServletRequest("POST", "/api" + path);
        request.setContextPath("/api");
        request.addHeader("X-Counter-Key", "synthetic-device-key");
        return request;
    }

    @Test
    @DisplayName("端末の資格で通る")
    void reaches() throws Exception {
        assertThat(JwtAuthFilter.isCounterAgentPath("/counter-agent/review-shown")).isTrue();
        var request = request("/counter-agent/review-shown");
        assertThat(filter.preHandle(request, new MockHttpServletResponse(), new Object())).isTrue();
        assertThat(request.getAttribute("counterAgentChannel")).isEqualTo(Boolean.TRUE);
    }

    @Test
    @DisplayName("接尾辞・前方一致は開かない")
    void exactOnly() throws Exception {
        for (String path : new String[]{"/counter-agent/review-shown/x", "/counter-agent/review-showns", "/counter-agent/tablet"}) {
            var request = request(path);
            var response = new MockHttpServletResponse();
            assertThat(filter.preHandle(request, response, new Object())).as(path).isFalse();
            assertThat(response.getStatus()).as(path).isEqualTo(401);
        }
    }
}
