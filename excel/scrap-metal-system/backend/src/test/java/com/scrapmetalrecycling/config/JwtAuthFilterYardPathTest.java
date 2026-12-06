package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 来場カメラの常駐エージェント通路（V80 / {@code X-Yard-Key}）。
 *
 * <h2>口径</h2>
 * <ul>
 *   <li>3 本とも<b>完全一致だけ</b>。前方一致は 1 つも持たない ——
 *       スキャナ側は job id のために {@code /scanner-agent/jobs/} を前方一致にしていて、
 *       その Javadoc 自身が「配下に画面用の端点を足すと共有鍵だけで通る」と警告している。
 *       こちらは id を URL に持たない設計なので、その穴を最初から作らない</li>
 *   <li>ブラウザ向けの {@code /yard/**} は<b>この通路の外</b>（JWT + ロールで守る）</li>
 *   <li>鍵が未設定なら通路ごと 403（fail-closed）</li>
 *   <li><b>3 つの鍵は互いに開けない</b> —— VBA / スキャナ / 来場カメラ。
 *       相乗りすると、片方を止めた日にもう片方が巻き添えで死ぬ</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("JwtAuthFilter 来場カメラ通路（V80）")
class JwtAuthFilterYardPathTest {

    private static final String YARD_KEY = "yard-shared-key-for-test";
    private static final String SCANNER_KEY = "scanner-shared-key-for-test";
    private static final String VBA_KEY = "vba-shared-key-for-test";

    /** エージェントが叩く 3 本。ここに載っていないパスは 1 本も通らない */
    private static final List<String> AGENT_PATHS =
            List.of("/yard-agent/heartbeat", "/yard-agent/events", "/yard-agent/waiting");

    @Mock
    private AuthService authService;

    @Mock
    private AuthTokenEpochService tokenEpochService;

    private JwtAuthFilter filter(String yardKey) {
        return new JwtAuthFilter(authService, tokenEpochService, true, VBA_KEY, true,
                SCANNER_KEY, yardKey);
    }

    private MockHttpServletRequest request(String path, String header, String value) {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api" + path);
        req.setContextPath("/api");
        if (value != null) req.addHeader(header, value);
        return req;
    }

    private boolean passes(JwtAuthFilter f, MockHttpServletRequest req) throws Exception {
        return f.preHandle(req, new MockHttpServletResponse(), new Object());
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("どのパスがこの通路か")
    class PathMatching {

        @Test
        @DisplayName("【陽性対照】3 本は完全一致で通路と判定される")
        void theThreeAgentPathsAreRecognised() {
            for (String path : AGENT_PATHS) {
                assertThat(JwtAuthFilter.isYardAgentPath(path))
                        .as("エージェント通路であること: " + path).isTrue();
            }
        }

        @Test
        @DisplayName("🔴 前方一致は 1 つも無い — 配下に足した端点が共有鍵で通らない")
        void nothingBelowThosePathsIsCovered() {
            for (String path : AGENT_PATHS) {
                assertThat(JwtAuthFilter.isYardAgentPath(path + "/1"))
                        .as("配下を共有鍵で開けてはいけない: " + path + "/1").isFalse();
                assertThat(JwtAuthFilter.isYardAgentPath(path + "/"))
                        .as("末尾スラッシュも通路ではない: " + path + "/").isFalse();
            }
        }

        @Test
        @DisplayName("ブラウザ向けの /yard/** はこの通路の外（JWT + ロールで守る）")
        void browserPathsAreNotOnTheAgentChannel() {
            for (String path : List.of("/yard/status", "/yard/events", "/yard/tracks",
                    "/yard-agent", "/yard-agentx/events", "/yard-agent/counter")) {
                assertThat(JwtAuthFilter.isYardAgentPath(path))
                        .as("共有鍵で通してはいけない: " + path).isFalse();
            }
        }

        @Test
        @DisplayName("パス遡上（..）や null で通路にならない")
        void traversalAndNullAreRejected() {
            assertThat(JwtAuthFilter.isYardAgentPath(null)).isFalse();
            assertThat(JwtAuthFilter.isYardAgentPath("/yard-agent/../admin")).isFalse();
            assertThat(JwtAuthFilter.isYardAgentPath("/yard-agent/events/../../admin")).isFalse();
        }

        @Test
        @DisplayName("🔴 スキャナ通路と来場カメラ通路は互いに素（集合が重ならない）")
        void theTwoAgentChannelsDoNotOverlap() {
            for (String path : AGENT_PATHS) {
                assertThat(JwtAuthFilter.isScannerAgentPath(path))
                        .as("来場カメラのパスがスキャナ通路にも載っている: " + path).isFalse();
            }
            for (String path : List.of("/scanner-agent/poll", "/scanner-agent/jobs/1/result")) {
                assertThat(JwtAuthFilter.isYardAgentPath(path))
                        .as("スキャナのパスが来場カメラ通路にも載っている: " + path).isFalse();
            }
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("鍵の検査")
    class KeyChecking {

        @Test
        @DisplayName("【陽性対照】正しい鍵なら通る（これが落ちたら以下の 403 も測れていない）")
        void correctKeyPasses() throws Exception {
            JwtAuthFilter f = filter(YARD_KEY);
            for (String path : AGENT_PATHS) {
                assertThat(passes(f, request(path, "X-Yard-Key", YARD_KEY)))
                        .as("正しい鍵で通ること: " + path).isTrue();
            }
        }

        @Test
        @DisplayName("鍵が無い / 違う → 403")
        void missingOrWrongKeyIsRefused() throws Exception {
            JwtAuthFilter f = filter(YARD_KEY);
            for (String path : AGENT_PATHS) {
                assertThat(passes(f, request(path, "X-Yard-Key", null)))
                        .as("鍵無しは弾く: " + path).isFalse();
                assertThat(passes(f, request(path, "X-Yard-Key", "wrong-key")))
                        .as("違う鍵は弾く: " + path).isFalse();
            }
        }

        @Test
        @DisplayName("🔴 鍵が未設定なら通路ごと閉じる（fail-closed）")
        void unconfiguredKeyClosesTheWholeChannel() throws Exception {
            for (String unset : List.of("", "   ")) {
                JwtAuthFilter f = filter(unset);
                for (String path : AGENT_PATHS) {
                    assertThat(passes(f, request(path, "X-Yard-Key", unset)))
                            .as("鍵未設定なら空ヘッダーでも通さない: " + path).isFalse();
                    assertThat(passes(f, request(path, "X-Yard-Key", YARD_KEY)))
                            .as("鍵未設定なら正しそうな鍵でも通さない: " + path).isFalse();
                }
            }
        }

        @Test
        @DisplayName("🔴 スキャナ鍵・VBA 鍵では来場カメラ通路を開けられない")
        void otherAgentKeysDoNotOpenThisChannel() throws Exception {
            JwtAuthFilter f = filter(YARD_KEY);
            for (String path : AGENT_PATHS) {
                assertThat(passes(f, request(path, "X-Scanner-Key", SCANNER_KEY)))
                        .as("スキャナ鍵で開いてはいけない: " + path).isFalse();
                assertThat(passes(f, request(path, "X-Vba-Key", VBA_KEY)))
                        .as("VBA 鍵で開いてはいけない: " + path).isFalse();
                assertThat(passes(f, request(path, "X-Yard-Key", SCANNER_KEY)))
                        .as("正しいヘッダーに他系統の鍵を入れても開かない: " + path).isFalse();
            }
        }

        @Test
        @DisplayName("403 の本文が来場カメラのものだと分かる（スキャナの文面を使い回さない）")
        void theRefusalSaysWhichChannelItWas() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter(YARD_KEY).preHandle(request("/yard-agent/events", "X-Yard-Key", null), res, new Object());
            assertThat(res.getStatus()).isEqualTo(403);
            assertThat(res.getContentAsString())
                    .as("現場で「どっちの連携が落ちているか」を切り分けられる文面であること")
                    .contains("来場カメラ")
                    .doesNotContain("スキャナ");
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("通行証（ロール検査を素通りさせる印）")
    class ChannelAttribute {

        @Test
        @DisplayName("鍵が通ると yardAgentChannel が立つ — RoleAuthInterceptor が読む")
        void passingSetsTheChannelAttribute() throws Exception {
            MockHttpServletRequest req = request("/yard-agent/heartbeat", "X-Yard-Key", YARD_KEY);
            assertThat(passes(filter(YARD_KEY), req)).isTrue();
            assertThat(req.getAttribute("yardAgentChannel"))
                    .as("エージェントはロールを持たないので、この印が無いと @RequireRole 配下で 403 になる")
                    .isEqualTo(Boolean.TRUE);
        }

        @Test
        @DisplayName("弾かれたときは通行証を立てない")
        void refusedRequestsGetNoChannelAttribute() throws Exception {
            MockHttpServletRequest req = request("/yard-agent/heartbeat", "X-Yard-Key", "wrong");
            assertThat(passes(filter(YARD_KEY), req)).isFalse();
            assertThat(req.getAttribute("yardAgentChannel")).isNull();
        }

        @Test
        @DisplayName("🔴 来場カメラの通行証はスキャナの通行証を立てない（横に開かない）")
        void thisChannelDoesNotSetTheScannerPassport() throws Exception {
            MockHttpServletRequest req = request("/yard-agent/events", "X-Yard-Key", YARD_KEY);
            assertThat(passes(filter(YARD_KEY), req)).isTrue();
            assertThat(req.getAttribute("scannerAgentChannel")).isNull();
            assertThat(req.getAttribute("vbaChannel")).isNull();
        }
    }

    // ────────────────────────────────────────────────────────────
    @Test
    @DisplayName("既存の 6 引数コンストラクタが残っている（他のテストが直接呼んでいる）")
    void theSixArgumentConstructorStillCompiles() {
        JwtAuthFilter f = new JwtAuthFilter(authService, tokenEpochService, true, VBA_KEY, true, SCANNER_KEY);
        assertThat(f).as("消すと JwtAuthFilterScannerPathTest がコンパイルできなくなる").isNotNull();
    }
}
