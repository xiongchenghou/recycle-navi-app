package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 法人の「会社名の確認」（2026-10-18）: OCR 平板の 3 つの釦は端末の資格（{@code X-Counter-Key}）で届く。
 * 白名単から外れると PC の JWT を要求されて平板の確認が本番で一度も届かなくなる。係員側（{@code /counter/**}）は端末の資格では開かない。
 */
@DisplayName("JwtAuthFilter 会社名の確認の通路")
class JwtAuthFilterCounterCompanyCheckPathTest {
    private final JwtAuthFilter filter = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class),
            true, "", false, "", "");

    private static MockHttpServletRequest request(String path, String key) {
        var request = new MockHttpServletRequest("POST", "/api" + path);
        request.setContextPath("/api");
        if (key != null) request.addHeader("X-Counter-Key", key);
        return request;
    }

    @Test
    @DisplayName("平板の /counter-agent/company-check は端末の資格で通る（PC の JWT 不要）")
    void tabletButtonsReachTheControllerWithTheDeviceKey() throws Exception {
        assertThat(JwtAuthFilter.isCounterAgentPath("/counter-agent/company-check")).isTrue();
        var request = request("/counter-agent/company-check", "synthetic-device-key");
        assertThat(filter.preHandle(request, new MockHttpServletResponse(), new Object())).isTrue();
        assertThat(request.getAttribute("counterAgentChannel")).isEqualTo(Boolean.TRUE);
    }

    @Test
    @DisplayName("端末の資格では係員の resolve / ack も接尾辞も開かない")
    void theDeviceKeyCannotOpenStaffRoutesOrSuffixes() throws Exception {
        String session = "/counter/sessions/00000000-0000-0000-0000-000000000001/company-check";
        for (String path : new String[]{"/counter-agent/company-check/x", session + "/resolve", session + "/ack"}) {
            var request = request(path, "synthetic-device-key");
            var response = new MockHttpServletResponse();
            assertThat(filter.preHandle(request, response, new Object())).as(path).isFalse();
            assertThat(response.getStatus()).as(path).isEqualTo(401);
            assertThat(request.getAttribute("counterAgentChannel")).isNull();
        }
    }
}
