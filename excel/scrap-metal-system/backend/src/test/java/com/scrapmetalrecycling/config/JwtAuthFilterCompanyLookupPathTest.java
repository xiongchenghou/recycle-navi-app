package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.LookupDeviceService;
import com.scrapmetalrecycling.service.LookupDeviceService.LookupPrincipal;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.method.HandlerMethod;

import java.lang.reflect.Field;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 会社しらべ（独立フロント）の端末通路（V98）。
 *
 * <h2>口径</h2>
 * <ul>
 *   <li>4 本とも<b>完全一致だけ</b>。前方一致は 1 つも持たない（{@code YARD_AGENT_PATHS} と同じ理由）</li>
 *   <li>{@code /company-lookup/activate} だけは資格なしで通す —— 端点自身が登録コードを照合する</li>
 *   <li>残り 3 本は {@code LookupDeviceService.authenticate} が端末を特定できたときだけ通す。
 *       JWT を持っていても<b>この通路は開かない</b>（業務員は /nta を使う。車道を混ぜない）</li>
 *   <li>逆に端末の令牌で {@code /nta/*} は開かない —— 2 本の車道は互いに開けない</li>
 *   <li>通れば {@code lookupChannel} と {@code lookupPrincipal} を request に置く。
 *       {@code RoleAuthInterceptor} は {@code lookupChannel} を VBA/スキャナ/来場カメラと同じ通行証として扱う</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("JwtAuthFilter 会社しらべ端末通路（V98）")
class JwtAuthFilterCompanyLookupPathTest {

    private static final String VBA_KEY = "vba-shared-key-for-test";
    private static final String SCANNER_KEY = "scanner-shared-key-for-test";
    private static final String YARD_KEY = "yard-shared-key-for-test";

    private static final List<String> DEVICE_PATHS = List.of(
            "/company-lookup/session", "/company-lookup/corporations", "/company-lookup/registrations");
    private static final String ACTIVATE = "/company-lookup/activate";

    @Mock private AuthService authService;
    @Mock private AuthTokenEpochService tokenEpochService;
    @Mock private LookupDeviceService lookupDevices;

    private JwtAuthFilter filter() {
        return new JwtAuthFilter(authService, tokenEpochService, true, VBA_KEY, true,
                SCANNER_KEY, YARD_KEY, lookupDevices);
    }

    private static MockHttpServletRequest request(String method, String path) {
        MockHttpServletRequest req = new MockHttpServletRequest(method, "/api" + path);
        req.setContextPath("/api");
        return req;
    }

    private static boolean passes(JwtAuthFilter f, MockHttpServletRequest req, MockHttpServletResponse res)
            throws Exception {
        return f.preHandle(req, res, new Object());
    }

    private LookupPrincipal principal() {
        return new LookupPrincipal(7L, "事務所のパソコン");
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("どのパスがこの通路か")
    class PathMatching {

        @Test
        @DisplayName("【陽性対照】4 本は完全一致で通路と判定される")
        void theFourPathsAreRecognised() {
            for (String path : DEVICE_PATHS) {
                assertThat(JwtAuthFilter.isCompanyLookupPath(path)).as(path).isTrue();
            }
            assertThat(JwtAuthFilter.isCompanyLookupPath(ACTIVATE)).isTrue();
        }

        @Test
        @DisplayName("🔴 前方一致は 1 つも無い — 配下・末尾スラッシュ・traversal 形は通路ではない")
        void nothingBelowThosePathsIsCovered() {
            for (String path : DEVICE_PATHS) {
                assertThat(JwtAuthFilter.isCompanyLookupPath(path + "/1")).as(path + "/1").isFalse();
                assertThat(JwtAuthFilter.isCompanyLookupPath(path + "/")).as(path + "/").isFalse();
            }
            assertThat(JwtAuthFilter.isCompanyLookupPath("/company-lookup")).isFalse();
            assertThat(JwtAuthFilter.isCompanyLookupPath("/company-lookup/../auth/me")).isFalse();
            assertThat(JwtAuthFilter.isCompanyLookupPath("/nta/corporations")).isFalse();
        }

        @Test
        @DisplayName("白名単の集合そのものに前方一致の親戚が無い（フィールドを機械で見る）")
        void noPrefixCollectionExists() throws Exception {
            Collection<String> exact = readPathSet("COMPANY_LOOKUP_PATHS");
            assertThat(exact).containsExactlyInAnyOrder(
                    ACTIVATE, "/company-lookup/session", "/company-lookup/corporations", "/company-lookup/registrations");
            for (Field f : JwtAuthFilter.class.getDeclaredFields()) {
                assertThat(f.getName())
                        .as("会社しらべ通路に前方一致の集合を作ってはいけない")
                        .doesNotContain("COMPANY_LOOKUP_PATH_PREFIX");
            }
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("端末の令牌で通る・通らない")
    class DeviceToken {

        @Test
        @DisplayName("/activate は資格なしで通る（端点自身が登録コードを照合する）")
        void activateNeedsNoCredential() throws Exception {
            Mockito.when(lookupDevices.authenticate(Mockito.any())).thenReturn(Optional.empty());
            MockHttpServletResponse res = new MockHttpServletResponse();
            assertThat(passes(filter(), request("POST", ACTIVATE), res)).isTrue();
        }

        @Test
        @DisplayName("端末を特定できれば通り、lookupChannel と lookupPrincipal が request に置かれる")
        void recognisedDevicePasses() throws Exception {
            Mockito.when(lookupDevices.authenticate(Mockito.any())).thenReturn(Optional.of(principal()));
            for (String path : DEVICE_PATHS) {
                MockHttpServletRequest req = request("GET", path);
                assertThat(passes(filter(), req, new MockHttpServletResponse())).as(path).isTrue();
                assertThat(req.getAttribute("lookupChannel")).isEqualTo(Boolean.TRUE);
                assertThat(req.getAttribute("lookupPrincipal")).isEqualTo(principal());
                assertThat(req.getAttribute("operatorId")).as("JWT の身元は置かない").isNull();
            }
        }

        @Test
        @DisplayName("端末を特定できなければ 401 と日本語（500 でも 403 でもない）")
        void unknownDeviceIs401() throws Exception {
            Mockito.when(lookupDevices.authenticate(Mockito.any())).thenReturn(Optional.empty());
            MockHttpServletResponse res = new MockHttpServletResponse();
            assertThat(passes(filter(), request("GET", "/company-lookup/session"), res)).isFalse();
            assertThat(res.getStatus()).isEqualTo(401);
            assertThat(res.getContentAsString()).contains("この端末は登録されていません");
        }

        @Test
        @DisplayName("🔴 JWT（Bearer）を持っていても、この通路は端末の令牌が無ければ開かない")
        void jwtDoesNotOpenTheDeviceLane() throws Exception {
            Mockito.when(lookupDevices.authenticate(Mockito.any())).thenReturn(Optional.empty());
            MockHttpServletRequest req = request("GET", "/company-lookup/corporations");
            req.addHeader("Authorization", "Bearer whatever");
            MockHttpServletResponse res = new MockHttpServletResponse();
            assertThat(passes(filter(), req, res)).isFalse();
            assertThat(res.getStatus()).isEqualTo(401);
        }

        @Test
        @DisplayName("🔴 端末の令牌で /nta/* は開かない（業務車道は JWT のまま）")
        void deviceTokenDoesNotOpenNta() throws Exception {
            Mockito.when(lookupDevices.authenticate(Mockito.any())).thenReturn(Optional.of(principal()));
            MockHttpServletResponse res = new MockHttpServletResponse();
            assertThat(passes(filter(), request("GET", "/nta/corporations"), res)).isFalse();
            assertThat(res.getStatus()).isEqualTo(401);
        }

        @Test
        @DisplayName("CORS の preflight（OPTIONS）は今までどおり通る")
        void preflightPasses() throws Exception {
            assertThat(passes(filter(), request("OPTIONS", "/company-lookup/corporations"),
                    new MockHttpServletResponse())).isTrue();
        }
    }

    // ────────────────────────────────────────────────────────────
    @Nested
    @DisplayName("RoleAuthInterceptor との組み合わせ")
    class RoleInterceptor {

        @RequireRole("ADMIN")
        static class GuardedController {
            @SuppressWarnings("unused")
            public void handle() { }
        }

        @Test
        @DisplayName("lookupChannel の通行証があれば @RequireRole 付きでも 403 にならない（VBA/スキャナ/来場カメラと同じ）")
        void lookupChannelPassesRoleInterceptor() throws Exception {
            HandlerMethod handler = new HandlerMethod(new GuardedController(),
                    GuardedController.class.getMethod("handle"));
            MockHttpServletRequest req = request("GET", "/company-lookup/session");
            req.setAttribute("lookupChannel", Boolean.TRUE);

            assertThat(new RoleAuthInterceptor().preHandle(req, new MockHttpServletResponse(), handler)).isTrue();
        }

        @Test
        @DisplayName("【陰性対照】通行証も role も無ければ従来どおり 403")
        void withoutAnythingIs403() throws Exception {
            HandlerMethod handler = new HandlerMethod(new GuardedController(),
                    GuardedController.class.getMethod("handle"));
            MockHttpServletResponse res = new MockHttpServletResponse();
            assertThat(new RoleAuthInterceptor().preHandle(request("GET", "/x"), res, handler)).isFalse();
            assertThat(res.getStatus()).isEqualTo(403);
        }
    }

    @SuppressWarnings("unchecked")
    private static Collection<String> readPathSet(String fieldName) throws Exception {
        Field field = JwtAuthFilter.class.getDeclaredField(fieldName);
        field.setAccessible(true);
        return (Collection<String>) field.get(null);
    }
}
