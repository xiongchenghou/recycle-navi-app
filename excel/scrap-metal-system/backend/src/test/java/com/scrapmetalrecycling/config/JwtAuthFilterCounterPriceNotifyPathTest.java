package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** 価格のお知らせの同意カード（裁定 306〔仮番〕第③便）: iPad の 3 つの端点は端末の資格で届く。接尾辞・前方一致は開かない */
@DisplayName("JwtAuthFilter 価格のお知らせの通路")
class JwtAuthFilterCounterPriceNotifyPathTest {
    private final JwtAuthFilter filter = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class),
            true, "", false, "", "");

    private static MockHttpServletRequest request(String path) {
        var request = new MockHttpServletRequest("POST", "/api" + path);
        request.setContextPath("/api");
        request.addHeader("X-Counter-Key", "synthetic-device-key");
        return request;
    }

    @Test
    @DisplayName("端末の資格で通る（5 秒出した・スイッチ・読み直し）")
    void reaches() throws Exception {
        for (String path : new String[]{"/counter-agent/price-notify", "/counter-agent/price-notify-shown",
                "/counter-agent/price-notify-state"}) {
            assertThat(JwtAuthFilter.isCounterAgentPath(path)).as(path).isTrue();
            var request = request(path);
            assertThat(filter.preHandle(request, new MockHttpServletResponse(), new Object())).as(path).isTrue();
            assertThat(request.getAttribute("counterAgentChannel")).as(path).isEqualTo(Boolean.TRUE);
        }
    }

    @Test
    @DisplayName("接尾辞・前方一致は開かない（PC の /customers/{id}/price-notify は JWT のまま）")
    void exactOnly() throws Exception {
        for (String path : new String[]{"/counter-agent/price-notify/x", "/counter-agent/price-notifys",
                "/counter-agent/price-notify-state/1", "/customers/1/price-notify"}) {
            var request = request(path);
            var response = new MockHttpServletResponse();
            assertThat(filter.preHandle(request, response, new Object())).as(path).isFalse();
            assertThat(response.getStatus()).as(path).isEqualTo(401);
        }
    }
}
