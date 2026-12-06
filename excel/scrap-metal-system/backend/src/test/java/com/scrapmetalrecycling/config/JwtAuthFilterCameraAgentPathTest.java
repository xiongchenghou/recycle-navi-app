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

/** 監視カメラの常駐代理の通路（{@code X-Camera-Key}・完全一致・鍵が空なら閉じる・他の鍵では開かない） */
@DisplayName("JwtAuthFilter 監視カメラ代理の通路")
class JwtAuthFilterCameraAgentPathTest {
    private static final String CAMERA_KEY = "camera-agent-key-for-test-0123456789";
    private static final String SCALE_KEY = "scale-shared-key-for-test";
    private static final String SCANNER_KEY = "scanner-shared-key-for-test";
    private static final String YARD_KEY = "yard-shared-key-for-test";
    private static final List<String> AGENT_PATHS =
            List.of("/camera-agent/commands", "/camera-agent/command-result", "/camera-agent/command-image",
                    "/camera-agent/look-frame", "/camera-agent/look-end");

    private JwtAuthFilter filter(String cameraKey) {
        var f = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class), true, "vba-key", true,
                SCANNER_KEY, YARD_KEY);
        f.setScaleAgentKey(SCALE_KEY);
        f.setCameraAgentKey(cameraKey);
        return f;
    }

    private static MockHttpServletRequest req(String path, String header, String value) {
        var r = new MockHttpServletRequest("POST", "/api" + path);
        r.setContextPath("/api");
        if (value != null) r.addHeader(header, value);
        return r;
    }

    @Test void theFivePathsAreExactMatches() {
        for (String p : AGENT_PATHS) assertThat(JwtAuthFilter.isCameraAgentPath(p)).as(p).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/camera-agent", "/camera-agent/", "/camera-agent/commands/", "/camera-agent/commands/x", "/camera-agent/look-frame/x",
            "/camera-agent/look", "/yard/plate-look",
            "/camera-agent/../camera/relay", "/camera/relay", "/camera/view-token", "/camera/relay-agent"})
    void nothingElseIsOnThisPath(String path) {
        assertThat(JwtAuthFilter.isCameraAgentPath(path)).isFalse();
    }

    @Test void rightKeyPassesAndMarksTheChannel() throws Exception {
        for (String p : AGENT_PATHS) {
            var r = req(p, "X-Camera-Key", CAMERA_KEY);
            assertThat(filter(CAMERA_KEY).preHandle(r, new MockHttpServletResponse(), new Object())).as(p).isTrue();
            assertThat(r.getAttribute("cameraAgentChannel")).isEqualTo(Boolean.TRUE);
        }
    }

    @Test void emptyKeyClosesThePathEvenForAnEmptyHeader() throws Exception {
        for (String key : new String[]{"", "  ", null}) {
            var res = new MockHttpServletResponse();
            assertThat(filter(key).preHandle(req("/camera-agent/commands", "X-Camera-Key", key == null ? "" : key), res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }
    }

    @Test void wrongOrMissingKeyIs403WithItsOwnMessage() throws Exception {
        var res = new MockHttpServletResponse();
        assertThat(filter(CAMERA_KEY).preHandle(req("/camera-agent/commands", "X-Camera-Key", "nope"), res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(403);
        assertThat(res.getContentAsString()).contains("監視カメラ連携キー");
        var res2 = new MockHttpServletResponse();
        assertThat(filter(CAMERA_KEY).preHandle(req("/camera-agent/commands", "X-Camera-Key", null), res2, new Object())).isFalse();
        assertThat(res2.getStatus()).isEqualTo(403);
    }

    @Test void otherAgentsKeysDoNotOpenIt() throws Exception {
        for (String[] h : new String[][]{{"X-Scanner-Key", SCANNER_KEY}, {"X-Yard-Key", YARD_KEY}, {"X-Scale-Key", SCALE_KEY},
                {"X-Camera-Key", SCALE_KEY}, {"X-Camera-Key", YARD_KEY}}) {
            var res = new MockHttpServletResponse();
            assertThat(filter(CAMERA_KEY).preHandle(req("/camera-agent/commands", h[0], h[1]), res, new Object())).as(h[0]).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }
    }

    @Test void cameraKeyDoesNotOpenOtherAgentPaths() throws Exception {
        var f = filter(CAMERA_KEY);
        assertThat(f.preHandle(req("/scale-agent/reading", "X-Scale-Key", CAMERA_KEY), new MockHttpServletResponse(), new Object())).isFalse();
        assertThat(f.preHandle(req("/yard-agent/heartbeat", "X-Yard-Key", CAMERA_KEY), new MockHttpServletResponse(), new Object())).isFalse();
        assertThat(f.preHandle(req("/scanner-agent/poll", "X-Scanner-Key", CAMERA_KEY), new MockHttpServletResponse(), new Object())).isFalse();
    }

    @Test void cameraKeyDoesNotOpenTheAdminRelay() throws Exception {
        // 画面向けの /camera/relay は JWT + ADMIN。代理の鍵では入れない
        var r = req("/camera/relay", "X-Camera-Key", CAMERA_KEY);
        var res = new MockHttpServletResponse();
        filter(CAMERA_KEY).preHandle(r, res, new Object());
        assertThat(r.getAttribute("cameraAgentChannel")).isNull();
    }
}
