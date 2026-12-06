package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** 秤の常駐エージェント通路（{@code X-Scale-Key}・完全一致・鍵が空なら閉じる・他の鍵では開かない） */
@DisplayName("JwtAuthFilter 秤の通路")
class JwtAuthFilterScalePathTest {
    private static final String SCALE_KEY = "scale-shared-key-for-test";
    private static final String SCANNER_KEY = "scanner-shared-key-for-test";
    private static final String YARD_KEY = "yard-shared-key-for-test";
    private static final List<String> AGENT_PATHS =
            List.of("/scale-agent/reading", "/scale-agent/commands", "/scale-agent/command-result", "/scale-agent/history-batch",
                    "/scale-agent/port-status");

    private JwtAuthFilter filter(String scaleKey) {
        var f = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class), true, "vba-key", true,
                SCANNER_KEY, YARD_KEY);
        f.setScaleAgentKey(scaleKey);
        return f;
    }

    private static MockHttpServletRequest req(String path, String header, String value) {
        var r = new MockHttpServletRequest("POST", "/api" + path);
        r.setContextPath("/api");
        if (value != null) r.addHeader(header, value);
        return r;
    }

    @Test void theThreePathsAreExactMatches() {
        for (String p : AGENT_PATHS) assertThat(JwtAuthFilter.isScaleAgentPath(p)).as(p).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/scale-agent", "/scale-agent/", "/scale-agent/reading/", "/scale-agent/reading/x",
            "/scale-agent/heartbeat", "/scale/status", "/scale/take", "/scale/settings"})
    void nothingElseIsOnThisPath(String path) {
        assertThat(JwtAuthFilter.isScaleAgentPath(path)).isFalse();
    }

    @Test void rightKeyPassesAndMarksTheChannel() throws Exception {
        for (String p : AGENT_PATHS) {
            var r = req(p, "X-Scale-Key", SCALE_KEY);
            assertThat(filter(SCALE_KEY).preHandle(r, new MockHttpServletResponse(), new Object())).as(p).isTrue();
            assertThat(r.getAttribute("scaleAgentChannel")).isEqualTo(Boolean.TRUE);
        }
    }

    @Test void emptyKeyClosesThePathEvenForAnEmptyHeader() throws Exception {
        for (String key : new String[]{"", "  ", null}) {
            var res = new MockHttpServletResponse();
            assertThat(filter(key).preHandle(req("/scale-agent/reading", "X-Scale-Key", key == null ? "" : key), res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }
    }

    @Test void wrongOrMissingKeyIs403() throws Exception {
        var res = new MockHttpServletResponse();
        assertThat(filter(SCALE_KEY).preHandle(req("/scale-agent/reading", "X-Scale-Key", "nope"), res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(403);
        var res2 = new MockHttpServletResponse();
        assertThat(filter(SCALE_KEY).preHandle(req("/scale-agent/reading", "X-Scale-Key", null), res2, new Object())).isFalse();
        assertThat(res2.getStatus()).isEqualTo(403);
    }

    @Test void otherAgentsKeysDoNotOpenIt() throws Exception {
        for (String[] h : new String[][]{{"X-Scanner-Key", SCANNER_KEY}, {"X-Yard-Key", YARD_KEY}, {"X-Scale-Key", SCANNER_KEY}}) {
            var res = new MockHttpServletResponse();
            assertThat(filter(SCALE_KEY).preHandle(req("/scale-agent/reading", h[0], h[1]), res, new Object())).as(h[0]).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }
    }

    @Test void scaleKeyDoesNotOpenTheYardOrScannerPaths() throws Exception {
        assertThat(filter(SCALE_KEY).preHandle(req("/yard-agent/heartbeat", "X-Yard-Key", SCALE_KEY), new MockHttpServletResponse(), new Object())).isFalse();
        assertThat(filter(SCALE_KEY).preHandle(req("/scanner-agent/poll", "X-Scanner-Key", SCALE_KEY), new MockHttpServletResponse(), new Object())).isFalse();
    }
}
