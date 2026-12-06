package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.OperatorSessionService;
import com.scrapmetalrecycling.service.OperatorSessionService.SessionState;
import com.scrapmetalrecycling.service.OperatorSessionService.SessionStateUnavailableException;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;

/**
 * 人ごとの世代が読めないときは倒れる（fail closed・V222・裁定 305〔仮番〕）。
 *
 * <p>全社の世代（{@code AuthTokenEpochFailClosedTest}）と同じ考え方。止めた人かどうか判定できない
 * ときに通すと、<b>停止・降格したはずの人が DB の一時的な故障のあいだだけ旧い権限で動ける</b>。
 * 401 にしないのは、再ログインしても直らない種類の故障だから（ログイン画面へ飛ばしても入れない）。</p>
 *
 * <p>PR #1800 の A 審査で「通す側へ倒す変異を入れても既存の試験が赤くならない」と指摘された穴を塞ぐ。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("JwtAuthFilter: 人ごとの世代が読めなければ 503（通さない・401 にもしない）")
class JwtAuthFilterOperatorEpochFailClosedTest {

    private static final String SECRET = "unit-test-secret-key-0123456789abcdef";

    @Mock
    private AuthService authService;
    @Mock
    private AuthTokenEpochService tokenEpochService;
    @Mock
    private OperatorSessionService sessionService;

    private final JwtUtil jwtUtil = new JwtUtil(SECRET, 3_600_000L);
    private JwtAuthFilter filter;

    @BeforeEach
    void setUp() {
        when(authService.getJwtUtil()).thenReturn(jwtUtil);
        when(tokenEpochService.currentFresh()).thenReturn(1L);
        filter = new JwtAuthFilter(authService, tokenEpochService, true, "vba-key-for-test", true,
                "scanner-key-for-test", "yard-key-for-test");
        filter.setOperatorSessionService(sessionService);
    }

    private MockHttpServletRequest request() {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/slips");
        req.setContextPath("/api");
        req.addHeader("Authorization", "Bearer " + jwtUtil.generateToken(7L, "試験 花子", "ADMIN", 1L, 1L));
        return req;
    }

    @Test
    @DisplayName("【陽性対照】読めて世代が合えば通す（この試験の要求・トークンが正しいことの証明）")
    void readableAndMatchingPasses() throws Exception {
        when(sessionService.current(7L)).thenReturn(new SessionState(1, true, null, null, null));
        MockHttpServletRequest req = request();
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThat(filter.preHandle(req, res, new Object())).isTrue();
        assertThat(req.getAttribute("operatorId")).isEqualTo(7L);
    }

    @Test
    @DisplayName("🔴 読めない → 503 で止める（通さない・401 で再ログインへ飛ばさない）")
    void unreadableFailsClosedWith503() throws Exception {
        when(sessionService.current(7L)).thenThrow(new SessionStateUnavailableException(
                "操作員の世代を読めない: DB down", new DataAccessResourceFailureException("DB down")));
        MockHttpServletRequest req = request();
        MockHttpServletResponse res = new MockHttpServletResponse();

        assertThat(filter.preHandle(req, res, new Object())).as("判定できない人を通さない").isFalse();
        assertThat(res.getStatus()).isEqualTo(503);
        assertThat(res.getContentAsString()).contains("認証基盤が一時的に利用できません");
        assertThat(req.getAttribute("operatorId")).as("身元を載せない").isNull();
    }
}
