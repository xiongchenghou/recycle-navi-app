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
 * 5 万以上の特典（2026-10-25）: 平板の盆と写し戻しは端末の資格（{@code X-Counter-Key}）で届く。
 * 管理（{@code /counter-perks/**}）・名前の声・PC の札の × は端末の資格では開かない。
 */
@DisplayName("JwtAuthFilter 特典の通路")
class JwtAuthFilterCounterPerkPathTest {
    private final JwtAuthFilter filter = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class),
            true, "", false, "", "");

    private static MockHttpServletRequest request(String method, String path) {
        var request = new MockHttpServletRequest(method, "/api" + path);
        request.setContextPath("/api");
        request.addHeader("X-Counter-Key", "synthetic-device-key");
        return request;
    }

    @Test
    @DisplayName("平板の /counter-agent/perks と /counter-agent/perk-choice は端末の資格で通る")
    void tabletRoutesReachTheControllerWithTheDeviceKey() throws Exception {
        for (String[] r : new String[][]{{"GET", "/counter-agent/perks"}, {"POST", "/counter-agent/perk-choice"},
                {"POST", "/counter-agent/perk-lottery/draw"}, {"POST", "/counter-agent/perk-lottery/status"}}) {
            assertThat(JwtAuthFilter.isCounterAgentPath(r[1])).as(r[1]).isTrue();
            var request = request(r[0], r[1]);
            assertThat(filter.preHandle(request, new MockHttpServletResponse(), new Object())).as(r[1]).isTrue();
            assertThat(request.getAttribute("counterAgentChannel")).as(r[1]).isEqualTo(Boolean.TRUE);
        }
    }

    @Test
    @DisplayName("端末の資格では管理・名前の声・札の ×・接尾辞は開かない")
    void theDeviceKeyCannotOpenStaffRoutes() throws Exception {
        for (String path : new String[]{"/counter-perks", "/counter-perks/1/name-voice", "/counter-perks/1/photo",
                "/counter-perks/photo-assist", "/counter-agent/perks/1", "/counter-agent/perk-choice/x",
                "/counter/sessions/00000000-0000-0000-0000-000000000001/perk-choice/ack",
                // 明細待ちスロット: PC の口（草稿合計・札・渡した・設定）と抽選の接尾辞は端末の資格では開かない
                "/counter/sessions/00000000-0000-0000-0000-000000000001/draft-total",
                "/counter/sessions/00000000-0000-0000-0000-000000000001/perk-lottery",
                "/counter/perk-lottery/pending", "/counter/perk-lottery/1/handed",
                "/company-settings/counter-perk-lottery", "/counter-agent/perk-lottery/draw/x",
                "/counter-agent/perk-lottery/status/x",
                "/counter-agent/perk-lottery"}) {
            var request = request("GET", path);
            var response = new MockHttpServletResponse();
            assertThat(filter.preHandle(request, response, new Object())).as(path).isFalse();
            assertThat(response.getStatus()).as(path).isEqualTo(401);
            assertThat(request.getAttribute("counterAgentChannel")).isNull();
        }
    }
}
