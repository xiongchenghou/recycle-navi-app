package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.controller.StoreAgentAdminController;
import com.scrapmetalrecycling.controller.StoreAgentController;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import com.scrapmetalrecycling.service.StoreAgentService;
import com.scrapmetalrecycling.util.CounterJoinAttemptLimiter;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * 店舗アプリの通路（V212〔仮番〕）の守衛。
 *
 * <ul>
 *   <li>{@code /store-agent/config}・{@code /heartbeat} は {@code X-Store-Agent-Key} が無ければ 403。
 *       経路の変種（{@code ;x} 等）で社員の JWT から届かない（{@code @AgentChannelOnly}）</li>
 *   <li>{@code /store-agent/enroll} だけ資格なしで入れる（6 桁を端点が照合）</li>
 *   <li>白名単と注解は両方向で一致する（片方だけ足すと永久 403 か、鍵なしで届く）</li>
 *   <li>管理の {@code /store-agents} は ADMIN だけ（操作員の JWT は 403）</li>
 * </ul>
 */
@DisplayName("店舗アプリの通路: 鍵なしで届かない・管理は ADMIN だけ")
class StoreAgentChannelGuardTest {
    private static final String SECRET = "test-secret-for-store-agent-channel-0123456789abcdef";

    private StoreAgentService service;
    private RegisteredTerminalService registry;
    private MockMvc mvc;
    private String operatorJwt;
    private String adminJwt;

    @BeforeEach
    void setUp() {
        service = mock(StoreAgentService.class);
        registry = mock(RegisteredTerminalService.class);
        JwtUtil jwt = new JwtUtil(SECRET, 3_600_000L);
        AuthService auth = mock(AuthService.class);
        when(auth.getJwtUtil()).thenReturn(jwt);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(epoch.currentFresh()).thenReturn(1L);
        operatorJwt = jwt.generateToken(42L, "社員", "OPERATOR", 1L);
        adminJwt = jwt.generateToken(1L, "管理者", "ADMIN", 1L);

        var filter = new JwtAuthFilter(auth, epoch, true, "vba-key", true, "scanner-key-0123456789", "yard-key-0123456789");
        mvc = MockMvcBuilders.standaloneSetup(
                        new StoreAgentController(service, new CounterJoinAttemptLimiter()),
                        new StoreAgentAdminController(service, registry, mock(CurrentActorService.class)))
                .addInterceptors(filter, new RoleAuthInterceptor())
                .build();
    }

    private boolean serviceTouched() {
        return !mockingDetails(service).getInvocations().isEmpty() || !mockingDetails(registry).getInvocations().isEmpty();
    }

    @Test
    @DisplayName("鍵を名乗らなければ 403（サービスに触れない）。社員の JWT を持っていても同じ")
    void noKeyNoEntry() throws Exception {
        assertThat(mvc.perform(get("/store-agent/config")).andReturn().getResponse().getStatus()).isEqualTo(403);
        assertThat(mvc.perform(post("/store-agent/heartbeat").header("Authorization", "Bearer " + operatorJwt)
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andReturn().getResponse().getStatus()).isEqualTo(403);
        assertThat(serviceTouched()).isFalse();
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"/store-agent/config;x", "/store-agent;x/config", "/store-agent/config/",
            "//store-agent/config", "/Store-Agent/config", "/store-agent/%63onfig", "/store-agent/heartbeat;x"})
    @DisplayName("経路の変種を社員の JWT で叩いてもハンドラに届かない")
    void variantsNeverReachTheHandler(String path) throws Exception {
        var req = path.contains("heartbeat") ? post(path).contentType(MediaType.APPLICATION_JSON).content("{}") : get(path);
        int status = mvc.perform(req.header("Authorization", "Bearer " + operatorJwt)).andReturn().getResponse().getStatus();
        assertThat(status).isNotIn(200, 204);
        assertThat(serviceTouched()).as("%s がサービスに触れた", path).isFalse();
    }

    @Test
    @DisplayName("名乗った鍵を端点が確かめる: 知らない鍵は 401、正しい鍵は届く")
    void keyIsVerifiedByTheEndpoint() throws Exception {
        when(service.authenticate("term1.bad")).thenReturn(Optional.empty());
        assertThat(mvc.perform(get("/store-agent/config").header("X-Store-Agent-Key", "term1.bad"))
                .andReturn().getResponse().getStatus()).isEqualTo(401);
        var t = new RegisteredTerminalService.Registered(UUID.randomUUID(), "STORE", "事務所 PC");
        when(service.authenticate("term1.good")).thenReturn(Optional.of(t));
        when(service.heartbeat(any(), any(), any())).thenReturn(new StoreAgentService.HeartbeatResult(1, 15, java.util.List.of()));
        assertThat(mvc.perform(post("/store-agent/heartbeat").header("X-Store-Agent-Key", "term1.good")
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andReturn().getResponse().getStatus()).isEqualTo(200);
    }

    @Test
    @DisplayName("🔴 公開の登録口: 5 回間違えると、正しいコードでも 429（6 桁を総当たりさせない）")
    void enrollIsRateLimited() throws Exception {
        when(service.enroll(eq("000000"), any())).thenThrow(new RegisteredTerminalService.NoSuchCodeException());
        for (int i = 0; i < 5; i++) {
            assertThat(mvc.perform(post("/store-agent/enroll").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"code\":\"000000\",\"name\":\"PC\"}")).andReturn().getResponse().getStatus()).isEqualTo(404);
        }
        assertThat(mvc.perform(post("/store-agent/enroll").contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"123456\",\"name\":\"PC\"}")).andReturn().getResponse().getStatus()).isEqualTo(429);
        verify(service, never()).enroll(eq("123456"), any());
    }

    @Test
    @DisplayName("登録の口は資格なしで入れる（違うコードは 404）")
    void enrollIsPublic() throws Exception {
        when(service.enroll(any(), any())).thenThrow(new RegisteredTerminalService.NoSuchCodeException());
        assertThat(mvc.perform(post("/store-agent/enroll").contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"123456\",\"name\":\"PC\"}")).andReturn().getResponse().getStatus()).isEqualTo(404);
    }

    @Test
    @DisplayName("管理の /store-agents は ADMIN だけ（操作員は 403・JWT なしは 401）")
    void adminOnly() throws Exception {
        assertThat(mvc.perform(get("/store-agents")).andReturn().getResponse().getStatus()).isEqualTo(401);
        assertThat(mvc.perform(get("/store-agents").header("Authorization", "Bearer " + operatorJwt))
                .andReturn().getResponse().getStatus()).isEqualTo(403);
        assertThat(serviceTouched()).isFalse();
        when(service.overview()).thenReturn(new StoreAgentService.AdminOverview(true, 15, java.util.List.of(), java.util.List.of()));
        assertThat(mvc.perform(get("/store-agents").header("Authorization", "Bearer " + adminJwt))
                .andReturn().getResponse().getStatus()).isEqualTo(200);
    }

    @Test
    @DisplayName("白名単と注解は両方向で一致する（enroll だけは公開の口）")
    @SuppressWarnings("unchecked")
    void whitelistMatchesAnnotations() throws Exception {
        Field f = JwtAuthFilter.class.getDeclaredField("STORE_AGENT_PATHS");
        f.setAccessible(true);
        Set<String> whitelist = (Set<String>) f.get(null);
        Field p = JwtAuthFilter.class.getDeclaredField("PUBLIC_PATHS");
        p.setAccessible(true);
        Set<String> publicPaths = (Set<String>) p.get(null);

        String base = StoreAgentController.class.getAnnotation(RequestMapping.class).value()[0];
        int counted = 0;
        for (Method m : StoreAgentController.class.getDeclaredMethods()) {
            RequestMapping mapping = org.springframework.core.annotation.AnnotatedElementUtils
                    .findMergedAnnotation(m, RequestMapping.class);
            if (mapping == null) continue;
            String path = base + mapping.path()[0];
            AgentChannelOnly a = RoleAuthInterceptor.agentChannelOf(m, StoreAgentController.class);
            counted++;
            if (publicPaths.contains(path)) {
                assertThat(a).as("%s は公開の口（注解を付けると永久に 403）", path).isNull();
                continue;
            }
            assertThat(a).as("%s に @AgentChannelOnly が無い", path).isNotNull();
            assertThat(a.value()).isEqualTo("storeAgentChannel");
            assertThat(whitelist).as("%s が白名単に無い（正しい鍵でも 403）", path).contains(path);
        }
        assertThat(counted).as("母数").isEqualTo(3);
        assertThat(whitelist).hasSize(2);
    }
}
