package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import java.util.UUID;
import java.util.stream.Stream;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

/**
 * Pure interceptor contract: no Spring context, database, camera or network.
 *
 * <p>🔴 外場の許可リスト（JWT 迂回）は {@code app.field.enabled=true} のときだけ効く（既定 false）。
 * このクラスの {@code jwt} は<b>有効</b>、{@code jwtOff} は<b>既定（無効）</b>。両方を同じ許可リストの実体で突き合わせる。</p>
 */
class JwtAuthFilterFieldPathTest {
    private static final String SECRET = "unit-test-secret-key-0123456789abcdef";
    private final JwtAuthFilter jwt = new JwtAuthFilter(mock(AuthService.class),
            mock(AuthTokenEpochService.class), true, "", false, "");
    { jwt.setFieldEnabled(true); }
    /** 既定のまま（app.field.enabled を立てていない）。Spring が注入するのと同じ既定 false */
    private final JwtAuthFilter jwtOff = new JwtAuthFilter(mock(AuthService.class),
            mock(AuthTokenEpochService.class), true, "", false, "");

    static Stream<String> allFieldPaths() {
        return FieldDeviceFilter.PATHS.stream().sorted();
    }
    private final FieldTerminalService terminals = mock(FieldTerminalService.class);
    private final FieldDeviceFilter field = new FieldDeviceFilter(terminals, new FieldBusinessCodec());
    { field.setFieldEnabled(true); }

    private MockHttpServletRequest request(String path) {
        var req = new MockHttpServletRequest("POST", "/api" + path);
        req.setContextPath("/api");
        return req;
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "/field-agent/join", "/field-agent/qualification", "/field-agent/leave",
        "/field-agent/shared-work/business-write", "/field-agent/shared-work/business-query",
        "/field-agent/shared-work/create", "/field-agent/shared-work/line",
        "/field-agent/shared-work/lease", "/field-agent/shared-work/query",
        "/field-agent/shared-work/snapshot", "/field-agent/shared-work/events",
        "/field-agent/shared-work/list", "/field-agent/shared-work/business-snapshot",
        "/field-agent/shared-work/business-snapshot-v2", "/field-agent/shared-work/business-events",
        "/field-agent/shared-work/discard-eligibility", "/field-agent/shared-work/wait",
        "/field-agent/shared-work/remark", "/field-agent/shared-work/extras", "/field-agent/shared-work/history",
        "/field-agent/catalog", "/field-agent/scale/wait", "/field-agent/scale/take", "/field-agent/scale/discard",
        "/field-agent/plate-candidates", "/field-agent/usual-products", "/field-agent/product-categories", "/field-agent/remarks"
    })
    void exactFieldRoutesDelegateToDeviceAuthenticationWithoutStaffLogin(String path) throws Exception {
        assertThat(jwt.preHandle(request(path), new MockHttpServletResponse(), new Object())).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"/field-agent", "/field-agent/join/extra", "/field-agent/catalog/", "/field-agent/plate-candidates/", "/field-agent/usual-products/", "/field-agent/product-categories/", "/field-agent/remarks/",
        "/field-agent/shared-work/unknown", "/field-agent/shared-work/business-snapshot-v2/extra",
        "/shared-work/context", "/shared-work/register-pc-tab", "/shared-work/extras", "/shared-work/return-to-field", "/shared-work/cancel-return", "/shared-work/mark-printed", "/shared-work/handover-from-pc", "/shared-work/pc-edit", "/field-agent/shared-work/history/extra", "/field-agent/shared-work/discard-eligibility/extra", "/field/shared-work/query", "/field/shifts", "/customers"})
    void UnlistedAndStaffRoutesDoNotBecomePublic(String path) throws Exception {
        var res = new MockHttpServletResponse();
        assertThat(jwt.preHandle(request(path), res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
    }

    @ParameterizedTest
    @NullAndEmptySource
    void FieldJwtBypassStillRejectsMissingOrEmptyDeviceCredential(String key) throws Exception {
        var req = request("/field-agent/shared-work/business-snapshot-v2");
        if (key != null) req.addHeader("X-Field-Key", key);
        when(terminals.verify(key)).thenThrow(new FieldProtocolException(401, "INVALID_FIELD_CREDENTIAL"));
        var res = new MockHttpServletResponse();
        assertThat(jwt.preHandle(req, res, new Object())).isTrue();
        assertThat(field.preHandle(req, res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
        assertThat(res.getContentAsString()).contains("INVALID_FIELD_CREDENTIAL");
        assertThat(req.getAttribute("fieldPrincipal")).isNull();
        verify(terminals).verify(key);
    }

    @Test void credentialVerifierSuppliesPrincipalAndIgnoresCallerIdentity() throws Exception {
        var req = request("/field-agent/shared-work/query");
        req.addHeader("X-Field-Key", "synthetic-field-key");
        req.setContent("{\"actorKind\":\"STAFF\",\"actorId\":\"1\"}".getBytes());
        var verified = new SharedWorkPrincipal("FIELD_TERMINAL", UUID.randomUUID().toString(),
                "device-test", UUID.randomUUID(), UUID.randomUUID(), "TEST");
        var credential = new FieldTerminalService.Verified(verified, 1L);
        when(terminals.verify("synthetic-field-key")).thenReturn(credential);
        assertThat(field.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        assertThat(req.getAttribute("fieldPrincipal")).isSameAs(credential);
    }

    @Test void leaveUsesRevocationAwareVerifierRatherThanActiveOnlyVerifier() throws Exception {
        var req = request("/field-agent/leave");
        req.addHeader("X-Field-Key", "synthetic-field-key");
        assertThat(field.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        verify(terminals).verifyForLeave("synthetic-field-key");
        verify(terminals, never()).verify(any());
    }

    @Test void joinDelegatesSixDigitPairingToControllerWithoutRequiringPriorDeviceCredential() throws Exception {
        var req = request("/field-agent/join");
        assertThat(jwt.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        assertThat(field.preHandle(req, new MockHttpServletResponse(), new Object())).isTrue();
        verifyNoInteractions(terminals);
    }

    @ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings = {"/field-agent/enter", "/field-agent/code", "/field-agent/enroll"})
    void registeredTerminalEntryPathsNeedNoPriorDeviceCredential(String path) throws Exception {
        // 固定端末の入場（鍵／6 桁）は資格を持つ前に打つ —— 外場の鍵は調べず、判断は FieldEntryService
        var req = request(path);
        assertThat(jwt.preHandle(req, new MockHttpServletResponse(), new Object())).as(path).isTrue();
        assertThat(field.preHandle(req, new MockHttpServletResponse(), new Object())).as(path).isTrue();
        verifyNoInteractions(terminals);
    }

    // ── 総開関 app.field.enabled（既定 false）: 無効のとき、許可リストは JWT 迂回にならない ──

    @Test void allowlistHasTheExpectedPopulation() {
        // 母数: 許可リストが空だと以降のパラメータ化が 0 件で全部「通った」ことになる
        assertThat(FieldDeviceFilter.PATHS).hasSize(32);   // 同時編集の札（shared-work/presence）で 1、 車番候補（plate-candidates）で 1、この車のいつもの（usual-products）で 1、品目選びの大分類（product-categories）で 1、よく使う備考（remarks）で 1、固定端末の登録（DT3）で enter／code／enroll、秤の自動読取で scale/wait・take、捨てたの返しで scale/discard が増えた
    }

    @ParameterizedTest @MethodSource("allFieldPaths")
    void enabledSwitchBypassesJwtOnEveryAllowlistedPath(String path) throws Exception {
        var res = new MockHttpServletResponse();
        assertThat(jwt.preHandle(request(path), res, new Object())).isTrue();
        assertThat(res.getStatus()).isEqualTo(200);
    }

    @ParameterizedTest @MethodSource("allFieldPaths")
    void disabledSwitchRejectsEveryAllowlistedPathWithoutAToken(String path) throws Exception {
        var res = new MockHttpServletResponse();
        assertThat(jwtOff.preHandle(request(path), res, new Object())).as(path).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
    }

    @ParameterizedTest @MethodSource("allFieldPaths")
    void disabledSwitchIgnoresAFieldDeviceKeyWithoutAJwt(String path) throws Exception {
        // 外場の鍵（X-Field-Key）を持っていても、無効のあいだは JWT 迂回にならない
        var req = request(path);
        req.addHeader("X-Field-Key", "field1." + "A".repeat(43));
        var res = new MockHttpServletResponse();
        assertThat(jwtOff.preHandle(req, res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(401);
    }

    @Test void disabledSwitchRejectsOldOrBrokenBearerTokensOnAllowlistedPaths() throws Exception {
        AuthService auth = mock(AuthService.class);
        when(auth.getJwtUtil()).thenReturn(new JwtUtil(SECRET, 3_600_000L));
        var off = new JwtAuthFilter(auth, mock(AuthTokenEpochService.class), true, "", false, "");
        String expired = new JwtUtil(SECRET, -1_000L).generateToken(1L, "旧", "OPERATOR");
        String otherSecret = new JwtUtil("another-secret-key-0123456789abcdef-xx", 3_600_000L).generateToken(1L, "別", "OPERATOR");
        int checked = 0;
        for (String token : new String[]{expired, otherSecret, "garbage", ""}) {
            for (String path : FieldDeviceFilter.PATHS) {
                var req = request(path);
                req.addHeader("Authorization", "Bearer " + token);
                var res = new MockHttpServletResponse();
                assertThat(off.preHandle(req, res, new Object())).as(path + " / " + token).isFalse();
                assertThat(res.getStatus()).isEqualTo(401);
                checked++;
            }
        }
        assertThat(checked).as("実際に検査した組数（4 トークン × 32 経路）").isEqualTo(128);
    }

    @ParameterizedTest @MethodSource("allFieldPaths")
    void disabledSwitchMakesTheDeviceFilterInertAndNeverTouchesTheVerifier(String path) throws Exception {
        // 閉じている間は外場の鍵を調べに行かない（DB も引かない）。通すだけで、拒否は JWT 側が決める
        var offTerminals = mock(FieldTerminalService.class);
        var off = new FieldDeviceFilter(offTerminals, new FieldBusinessCodec());   // 既定＝無効
        var req = request(path);
        req.addHeader("X-Field-Key", "field1." + "A".repeat(43));
        var res = new MockHttpServletResponse();
        assertThat(off.preHandle(req, res, new Object())).isTrue();
        assertThat(res.getStatus()).isEqualTo(200);
        assertThat(req.getAttribute("fieldPrincipal")).isNull();
        verifyNoInteractions(offTerminals);
    }

    @Test void disabledSwitchStillServesTheNormalPublicRoutes() throws Exception {
        // 陽性対照: 無効のときに「全部拒否」になっているのではない。外場の迂回だけが閉じている
        var res = new MockHttpServletResponse();
        assertThat(jwtOff.preHandle(request("/auth/login"), res, new Object())).isTrue();
    }

    @Test void fieldBypassPreservesExistingRequestSizeProtection() throws Exception {
        var req = request("/field-agent/shared-work/create");
        req.setContent(new byte[20 * 1024 * 1024 + 1]);
        var res = new MockHttpServletResponse();
        assertThat(jwt.preHandle(req, res, new Object())).isFalse();
        assertThat(res.getStatus()).isEqualTo(413);
    }
}
