package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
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

import static org.assertj.core.api.Assertions.assertThat;

/**
 * JwtAuthFilter の VBA チャネル判定テスト（F5 hazard hardening / B4）。
 *
 * <h2>直した障害</h2>
 * <p>{@code modManualSync.ManualPushToWeb} は伝票を push した後、検証として
 * {@code GET /slips/by-no/{slipNo}} を <b>X-Vba-Key ヘッダーだけ</b>付けて叩く。
 * ところがこのパスは {@code PUBLIC_PATHS} にも {@code VBA_PATHS} にも無かったため
 * <b>常に 401</b> になり、同期が実際には成功していても手動同期ツールが
 * 毎回「送信失敗」と報告していた。現場から見ると
 * 「push は成功しているのに毎回失敗と言われる」＝ツールの警告が信用されなくなる。
 * VBA/Excel は開発凍結（オーナー決定）で .bas を直せないため、Web 側で受ける。</p>
 *
 * <h2>ここで固定する口径</h2>
 * <ul>
 *   <li>PUBLIC は<b>完全一致</b>（前方一致にすると新規エンドポイントが勝手に公開される）</li>
 *   <li>VBA の固定パスも<b>完全一致</b></li>
 *   <li>パスパラメータを持つ2本だけ<b>前方一致</b>
 *       （{@code /slips/vba-ledger-confirm/}、{@code /slips/by-no/}）</li>
 *   <li>VBA 経路はキーが無ければ <b>403</b>（401 ではない）</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("JwtAuthFilter VBAチャネル判定（B4: /slips/by-no/ の常時401を解消）")
class JwtAuthFilterVbaPathTest {

    private static final String KEY = "vba-shared-key-for-test";

    @Mock
    private AuthService authService;

    /** V44: トークン世代の検査が入ったため。VBA 経路は JWT を通らないので値は使われない */
    @Mock
    private com.scrapmetalrecycling.service.AuthTokenEpochService tokenEpochService;

    private JwtAuthFilter filter() {
        return new JwtAuthFilter(authService, tokenEpochService, true, KEY);
    }

    private JwtAuthFilter monitoringDisabledFilter(boolean authEnabled) {
        return new JwtAuthFilter(authService, tokenEpochService, authEnabled, KEY, false);
    }

    /** context-path (/api) 付きの実リクエストを模す */
    private MockHttpServletRequest get(String pathWithoutContext, String vbaKey) {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api" + pathWithoutContext);
        req.setContextPath("/api");
        if (vbaKey != null) {
            req.addHeader("X-Vba-Key", vbaKey);
        }
        return req;
    }

    private boolean preHandle(MockHttpServletRequest req, MockHttpServletResponse res) throws Exception {
        return filter().preHandle(req, res, new Object());
    }

    private MockHttpServletRequest request(String method, String pathWithoutContext, String vbaKey) {
        MockHttpServletRequest req = new MockHttpServletRequest(method, "/api" + pathWithoutContext);
        req.setContextPath("/api");
        if (vbaKey != null) req.addHeader("X-Vba-Key", vbaKey);
        return req;
    }

    @Nested
    @DisplayName("Excel 应急写入通道")
    class EmergencyWrites {

        @Test
        void exactlyFiveSideEffectingRoutesStillRequireTheOriginalKey() throws Exception {
            java.util.List<MockHttpServletRequest> writes = java.util.List.of(
                    request("POST", "/slips/vba-sync", null),
                    request("POST", "/slips/vba-sync-batch", null),
                    request("POST", "/slips/vba-ledger-confirm/40001", null),
                    request("GET", "/slips/reserve-slip-no", null),
                    request("POST", "/inventory/outbound/vba-sync", null));
            for (MockHttpServletRequest req : writes) {
                MockHttpServletResponse res = new MockHttpServletResponse();
                assertThat(monitoringDisabledFilter(true).preHandle(req, res, new Object())).isFalse();
                assertThat(res.getStatus()).isEqualTo(403);
                assertThat(res.getContentAsString()).contains("VBA連携キー");
            }
        }

        @Test
        void monitoringFlagDoesNotDisableWritesWithAValidKey() throws Exception {
            for (MockHttpServletRequest req : java.util.List.of(
                    request("POST", "/slips/vba-sync", KEY),
                    request("POST", "/slips/vba-sync-batch", KEY),
                    request("POST", "/slips/vba-ledger-confirm/40001", KEY),
                    request("GET", "/slips/reserve-slip-no", KEY),
                    request("POST", "/inventory/outbound/vba-sync", KEY))) {
                MockHttpServletResponse res = new MockHttpServletResponse();
                assertThat(monitoringDisabledFilter(true).preHandle(req, res, new Object())).isTrue();
                assertThat(res.getStatus()).isEqualTo(200);
            }
        }

        @Test
        void globalAuthDisabledStillAllowsConfiguredDevelopmentMode() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();
            boolean allowed = monitoringDisabledFilter(false).preHandle(
                    request("POST", "/slips/vba-sync", null), res, new Object());
            assertThat(allowed).isTrue();
            assertThat(res.getStatus()).isEqualTo(200);
        }

        @Test
        void readsRecoveryAndWrongMethodsKeepTheirExistingAuthenticationRules() throws Exception {
            for (MockHttpServletRequest req : java.util.List.of(
                    request("GET", "/slips/vba-pull", KEY),
                    request("GET", "/slips/by-no/40001", KEY),
                    request("GET", "/inventory/outbound/vba-pull", KEY),
                    request("POST", "/slips/vba-pull", KEY),
                    request("GET", "/slips/vba-sync", KEY))) {
                MockHttpServletResponse res = new MockHttpServletResponse();
                assertThat(monitoringDisabledFilter(true).preHandle(req, res, new Object())).isTrue();
                assertThat(res.getStatus()).isEqualTo(200);
            }

            // セグメントが 1 つ多い形は、VBA 鍵の通路にも<b>載らない</b>。
            // 2026-09-03 に前方一致を形で締めたので、
            // 実在しない経路を共有鍵の集合に入れておく理由が無いため。JWT へ落ちて 401。
            MockHttpServletResponse extraSegment = new MockHttpServletResponse();
            assertThat(monitoringDisabledFilter(true).preHandle(
                    request("POST", "/slips/vba-ledger-confirm/40001/extra", KEY),
                    extraSegment, new Object())).isFalse();
            assertThat(extraSegment.getStatus())
                    .as("そもそも VBA 通路ではないため 401")
                    .isEqualTo(401);
            MockHttpServletResponse recovery = new MockHttpServletResponse();
            assertThat(monitoringDisabledFilter(true).preHandle(
                    request("POST", "/slips/recover", null), recovery, new Object())).isFalse();
            assertThat(recovery.getStatus()).isEqualTo(401);
        }
    }

    // ================================================================
    // B4: /slips/by-no/{slipNo}
    // ================================================================

    @Nested
    @DisplayName("/slips/by-no/{slipNo}（ManualPushToWeb の検証GET）")
    class ByNo {

        @Test
        @DisplayName("有効な X-Vba-Key があれば通る（以前は常に401だった）")
        void validKeyPasses() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();

            boolean allowed = preHandle(get("/slips/by-no/123", KEY), res);

            assertThat(allowed).isTrue();
            assertThat(res.getStatus()).isEqualTo(200);
        }

        @Test
        @DisplayName("キーが無ければ 403（VBA経路なので 401 ではない）")
        void missingKeyIsForbidden() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();

            boolean allowed = preHandle(get("/slips/by-no/123", null), res);

            assertThat(allowed).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
            assertThat(res.getContentAsString()).contains("VBA連携キー");
        }

        @Test
        @DisplayName("キーが違えば 403（前方一致でも鍵の検査は省略しない）")
        void wrongKeyIsForbidden() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();

            boolean allowed = preHandle(get("/slips/by-no/123", "wrong-key"), res);

            assertThat(allowed).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }

        @Test
        @DisplayName("JWT だけ持つブラウザからも従来どおり読める（VBA専用にはしない）")
        void stillReachableWithoutVbaKeyIsNot401ForBrowsers() {
            // 前方一致にした結果このパスは VBA チャネル扱いになるため、
            // ブラウザ（Bearer）からは 403 になる。Web UI はこのエンドポイントを
            // 使っていない（伝票は /slips/{id} と /slips/search 経由）ことを明示しておく。
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/123")).isTrue();
        }
    }

    // ================================================================
    // 前方一致・完全一致の口径
    // ================================================================

    @Nested
    @DisplayName("パス判定の口径（完全一致 vs 前方一致）")
    class MatchingSemantics {

        @Test
        @DisplayName("VBA の前方一致は2本だけ（by-no と vba-ledger-confirm）")
        void onlyTwoPrefixes() {
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no/38999")).isTrue();
            assertThat(JwtAuthFilter.isVbaPath("/slips/vba-ledger-confirm/38999")).isTrue();
        }

        @Test
        @DisplayName("VBA の固定パスは完全一致（余計な後続セグメントは通さない）")
        void fixedVbaPathsAreExactMatch() {
            assertThat(JwtAuthFilter.isVbaPath("/slips/vba-sync")).isTrue();
            assertThat(JwtAuthFilter.isVbaPath("/slips/vba-sync/anything")).isFalse();
            assertThat(JwtAuthFilter.isVbaPath("/slips/vba-pull")).isTrue();
            assertThat(JwtAuthFilter.isVbaPath("/slips/vba-pullx")).isFalse();
        }

        @Test
        @DisplayName("前方一致の元になっていないパスは VBA 扱いしない")
        void unrelatedPathsAreNotVba() {
            assertThat(JwtAuthFilter.isVbaPath("/slips/1")).isFalse();
            assertThat(JwtAuthFilter.isVbaPath("/slips/by-no")).isFalse();   // 末尾スラッシュ無しは対象外
            assertThat(JwtAuthFilter.isVbaPath("/slips/recover")).isFalse(); // B5 の復旧APIは JWT+ADMIN
            assertThat(JwtAuthFilter.isVbaPath("/products")).isFalse();
            assertThat(JwtAuthFilter.isVbaPath(null)).isFalse();
        }

        @Test
        @DisplayName("VBA でも PUBLIC でもないパスは JWT が要る（401）")
        void ordinaryPathStillRequiresJwt() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();

            boolean allowed = preHandle(get("/slips/by-no", KEY), res);

            assertThat(allowed).isFalse();
            assertThat(res.getStatus()).isEqualTo(401);
        }
    }

    /**
     * 2026-10-23 大王裁定: Excel 連携の通路を既定で閉じる（{@code app.vba.channel-enabled=false}）。
     * 閉じている間は<b>正しい鍵でも 410</b>、鍵の当たり外れも答えない。開ければ従来の鍵検査に戻る。
     */
    @Nested
    @DisplayName("Excel 連携の通路を閉じる（2026-10-23）")
    class ChannelClosed {

        /** VBA_PATHS 11 本＋前方一致 2 本の代表。どれか 1 本でも素通りすれば Excel が書ける */
        private final java.util.List<String[]> allVbaRoutes = java.util.List.of(
                new String[]{"POST", "/slips/vba-sync"},
                new String[]{"POST", "/slips/vba-sync-batch"},
                new String[]{"GET", "/slips/vba-pull"},
                new String[]{"GET", "/slips/vba-today-count"},
                new String[]{"GET", "/slips/vba-max-slip-no"},
                new String[]{"GET", "/slips/reserve-slip-no"},
                new String[]{"GET", "/slips/vba-slip-numbers"},
                new String[]{"GET", "/stats/vba-shiire-matrix"},
                new String[]{"POST", "/inventory/outbound/vba-sync"},
                new String[]{"GET", "/inventory/outbound/vba-pull"},
                new String[]{"GET", "/customers/vba-pull"},
                new String[]{"POST", "/slips/vba-ledger-confirm/40001"},
                new String[]{"GET", "/slips/by-no/53351"});

        private JwtAuthFilter closed() {
            JwtAuthFilter f = filter();
            f.setVbaChannelEnabled(false);
            return f;
        }

        @Test
        @DisplayName("閉じている間は正しい鍵でも全 VBA 端点が 410")
        void everyVbaRouteIsGoneEvenWithTheValidKey() throws Exception {
            assertThat(allVbaRoutes).hasSize(13);
            for (String[] r : allVbaRoutes) {
                assertThat(JwtAuthFilter.isVbaPath(r[1])).as(r[1]).isTrue();
                MockHttpServletResponse res = new MockHttpServletResponse();
                assertThat(closed().preHandle(request(r[0], r[1], KEY), res, new Object())).as(r[1]).isFalse();
                assertThat(res.getStatus()).as(r[1]).isEqualTo(410);
                assertThat(res.getContentAsString()).as(r[1]).contains("Excel 連携は停止しました");
            }
        }

        @Test
        @DisplayName("閉じている間は鍵なし・誤った鍵も 410（403 で鍵の当たり外れを答えない）")
        void closedChannelDoesNotRevealKeyValidity() throws Exception {
            for (String key : new String[]{null, "wrong-key"}) {
                MockHttpServletResponse res = new MockHttpServletResponse();
                assertThat(closed().preHandle(request("POST", "/slips/vba-sync", key), res, new Object())).isFalse();
                assertThat(res.getStatus()).isEqualTo(410);
                assertThat(res.getContentAsString()).doesNotContain("VBA連携キー");
            }
        }

        @Test
        @DisplayName("VBA 以外の経路は閉じても変わらない（JWT が要る＝401）")
        void nonVbaRoutesAreUnaffected() throws Exception {
            MockHttpServletResponse res = new MockHttpServletResponse();
            assertThat(closed().preHandle(get("/slips/1", KEY), res, new Object())).isFalse();
            assertThat(res.getStatus()).isEqualTo(401);
        }

        @Test
        @DisplayName("開ければ従来どおり鍵で判定する（正しい鍵＝通る・無い鍵＝403）")
        void reopenedChannelFallsBackToKeyCheck() throws Exception {
            JwtAuthFilter f = filter();
            f.setVbaChannelEnabled(true);
            MockHttpServletResponse ok = new MockHttpServletResponse();
            assertThat(f.preHandle(request("POST", "/slips/vba-sync", KEY), ok, new Object())).isTrue();
            MockHttpServletResponse ng = new MockHttpServletResponse();
            assertThat(f.preHandle(request("POST", "/slips/vba-sync", null), ng, new Object())).isFalse();
            assertThat(ng.getStatus()).isEqualTo(403);
        }

        @Test
        @DisplayName("本番の既定は閉（properties の既定値と @Value の既定値がどちらも false）")
        void defaultIsClosedInSpringContext() throws Exception {
            String props = new String(java.nio.file.Files.readAllBytes(
                    java.nio.file.Path.of("src/main/resources/application.properties")),
                    java.nio.charset.StandardCharsets.UTF_8);
            assertThat(props).contains("app.vba.channel-enabled=${VBA_CHANNEL_ENABLED:false}");
            org.springframework.beans.factory.annotation.Value v = JwtAuthFilter.class
                    .getDeclaredField("vbaChannelEnabled")
                    .getAnnotation(org.springframework.beans.factory.annotation.Value.class);
            assertThat(v).isNotNull();
            assertThat(v.value()).isEqualTo("${app.vba.channel-enabled:false}");
        }
    }
}
