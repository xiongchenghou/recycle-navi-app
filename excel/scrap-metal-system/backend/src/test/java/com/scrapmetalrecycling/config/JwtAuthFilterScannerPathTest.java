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
import org.springframework.web.method.HandlerMethod;

import java.lang.reflect.Method;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * スキャナ常駐エージェントのチャネル判定（V74 / X-Scanner-Key）。
 *
 * <h2>口径</h2>
 * <ul>
 *   <li>{@code /scanner-agent/poll} は<b>完全一致</b>だけ</li>
 *   <li>{@code /scanner-agent/jobs/} だけ<b>前方一致</b>（job id を持つため）</li>
 *   <li>{@code /scanner-agent/status} は<b>意図的にエージェント鍵の対象外</b> ——
 *       画面が「エージェントは生きているか」を見る端点なので JWT で守る</li>
 *   <li>鍵が未設定なら通路ごと 403（fail-closed）。VBA 鍵とは<b>別の鍵</b> ——
 *       VBA チャネルは 9/1 の手順で {@code VBA_API_KEY} を空にするので、
 *       相乗りすると同じ日にスキャナが死ぬ</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("JwtAuthFilter スキャナエージェント通路（V74）")
class JwtAuthFilterScannerPathTest {

    private static final String SCANNER_KEY = "scanner-shared-key-for-test";
    private static final String VBA_KEY = "vba-shared-key-for-test";

    @Mock
    private AuthService authService;

    @Mock
    private AuthTokenEpochService tokenEpochService;

    private JwtAuthFilter filter(String scannerKey) {
        return new JwtAuthFilter(authService, tokenEpochService, true, VBA_KEY, true, scannerKey);
    }

    private MockHttpServletRequest request(String path, String scannerKey) {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api" + path);
        req.setContextPath("/api");
        if (scannerKey != null) req.addHeader("X-Scanner-Key", scannerKey);
        return req;
    }

    @Nested
    @DisplayName("パス判定")
    class PathMatching {

        @Test
        @DisplayName("poll は完全一致のみ（前方一致にすると別の端点が巻き込まれる）")
        void pollIsExactMatchOnly() {
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/poll")).isTrue();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/poll/extra")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath(null)).isFalse();
        }

        @Test
        @DisplayName("jobs/ 配下だけ前方一致（job id を持つため）")
        void jobsPathsArePrefixMatched() {
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/12/result")).isTrue();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/12/progress")).isTrue();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/12/print-result")).isTrue();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/12/fail")).isTrue();
        }

        @Test
        @DisplayName("伝票印刷は数字のjob idと3動作だけを共有鍵で開く")
        void slipPrintPathsHaveTheirOwnExactShape() {
            for (String action : java.util.List.of("pdf", "validity", "print-result")) {
                assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/slip-print/12/" + action))
                        .as(action).isTrue();
            }
            for (String path : java.util.List.of(
                    "/scanner-agent/jobs/slip-print/12/status",
                    "/scanner-agent/jobs/slip-print/12/pdf/extra",
                    "/scanner-agent/jobs/slip-print/../pdf",
                    "/scanner-agent/jobs/slip-print/./validity",
                    "/scanner-agent/jobs/slip-print/%2e%2e/pdf",
                    "/scanner-agent/jobs/slip-print/a/pdf",
                    "/scanner-agent/jobs/slip-print/0/pdf",
                    "/scanner-agent/jobs/slip-print/-1/pdf",
                    "/scanner-agent/jobs/slip-print/12/pdf/",
                    "/scanner-agent/jobs/slip-print//pdf",
                    "/scanner-agent/jobs/slip-print/pdf",
                    "/scanner-agent/jobs/slip-print/12")) {
                assertThat(JwtAuthFilter.isScannerAgentPath(path)).as(path).isFalse();
            }
        }

        @Test
        @DisplayName("status はエージェント鍵の対象外 — 画面が JWT で見る端点")
        void statusStaysOnTheJwtChannel() {
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/status")).isFalse();
        }

        @Test
        @DisplayName("正規化されていない ../ を含むパスは共有鍵の通路に載せない")
        void traversalShapesAreNotClassifiedAsAgentPaths() {
            // 前方一致は request.getRequestURI() の<b>生の</b>文字列に当たる。
            // 今日は Spring がこの形を経路解決しないので昇格は起きないが、
            // 「鍵だけで通る集合」に traversal 形を入れておく理由が無い。
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/../../auth/me")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/./12/result")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs//result")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/12")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath("/scanner-agent/jobs/12/result/extra")).isFalse();
        }

        @Test
        @DisplayName("⚠️ Excel は本番稼働中 — /slips/by-no/{slipNo} は今までどおり VBA 通路のまま")
        void theLiveExcelPathStillClassifiesAsVba() {
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/12345"))
                    .as("ここを締めすぎると本番の手動同期ツールが全部 401 に戻る")
                    .isTrue();
            assertThat(JwtAuthFilter.isVbaPath("/slips/vba-ledger-confirm/40001")).isTrue();
        }

        @Test
        @DisplayName("VBA 通路の前方一致も同じ形で締める（同型なので一緒に直す）")
        void theVbaPrefixIsTightenedTheSameWay() {
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/..")).isFalse();
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/../../auth/me")).isFalse();
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/")).isFalse();
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/12345/extra")).isFalse();
        }

        @Test
        @DisplayName("VBA 通路とは交わらない（鍵を取り違えても通らない）")
        void scannerAndVbaChannelsAreDisjoint() {
            assertThat(JwtAuthFilter.isVbaPath("/scanner-agent/poll")).isFalse();
            assertThat(JwtAuthFilter.isScannerAgentPath("/slips/vba-pull")).isFalse();
        }
    }

    @Nested
    @DisplayName("鍵の検査")
    class KeyChecking {

        @Test
        @DisplayName("正しい鍵で通り、通行証（scannerAgentChannel）が立つ")
        void validKeyPassesAndMarksTheChannel() throws Exception {
            MockHttpServletRequest req = request("/scanner-agent/poll", SCANNER_KEY);
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(filter(SCANNER_KEY).preHandle(req, res, new Object())).isTrue();
            assertThat(req.getAttribute("scannerAgentChannel")).isEqualTo(Boolean.TRUE);
        }

        @Test
        @DisplayName("鍵が無ければ 403（401 ではない — VBA 通路と同じ極性）")
        void missingKeyIsForbidden() throws Exception {
            MockHttpServletRequest req = request("/scanner-agent/poll", null);
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(filter(SCANNER_KEY).preHandle(req, res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
            assertThat(req.getAttribute("scannerAgentChannel")).isNull();
        }

        @Test
        @DisplayName("鍵が未設定なら通路ごと閉じる（fail-closed）")
        void unsetKeyClosesTheWholeChannel() throws Exception {
            MockHttpServletRequest req = request("/scanner-agent/poll", "anything");
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(filter("").preHandle(req, res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }

        @Test
        @DisplayName("VBA 鍵ではスキャナ通路を通れない（鍵は分離されている）")
        void vbaKeyDoesNotOpenTheScannerChannel() throws Exception {
            MockHttpServletRequest req = request("/scanner-agent/poll", VBA_KEY);
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(filter(SCANNER_KEY).preHandle(req, res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }

        @Test
        @DisplayName("status はエージェント鍵を付けても JWT を要求する（401）")
        void statusStillRequiresJwt() throws Exception {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/scanner-agent/status");
            req.setContextPath("/api");
            req.addHeader("X-Scanner-Key", SCANNER_KEY);
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(filter(SCANNER_KEY).preHandle(req, res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(401);
        }
    }

    @Nested
    @DisplayName("ロール検査との噛み合わせ")
    class RoleInterceptor {

        @RequireRole("ADMIN")
        static class AdminOnlyHandler {
            public void handle() { }
        }

        private HandlerMethod adminHandler() throws NoSuchMethodException {
            Method m = AdminOnlyHandler.class.getMethod("handle");
            return new HandlerMethod(new AdminOnlyHandler(), m);
        }

        @Test
        @DisplayName("通行証が立っていれば @RequireRole を素通りする（VBA 通路と同じ 3 行）")
        void scannerChannelSkipsRoleCheck() throws Exception {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/scanner-agent/poll");
            req.setAttribute("scannerAgentChannel", Boolean.TRUE);
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(new RoleAuthInterceptor().preHandle(req, res, adminHandler())).isTrue();
        }

        @Test
        @DisplayName("通行証が無ければ従来どおり 403（ロールが無いので通さない）")
        void withoutTheChannelMarkerRoleCheckStillApplies() throws Exception {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/scanner-agent/poll");
            MockHttpServletResponse res = new MockHttpServletResponse();

            assertThat(new RoleAuthInterceptor().preHandle(req, res, adminHandler())).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }
    }
}
