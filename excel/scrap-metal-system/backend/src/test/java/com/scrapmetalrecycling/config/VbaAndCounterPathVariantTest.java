package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.controller.CounterAgentPlateController;
import com.scrapmetalrecycling.controller.CounterAgentPostalController;
import com.scrapmetalrecycling.controller.CustomerController;
import com.scrapmetalrecycling.controller.InventoryController;
import com.scrapmetalrecycling.controller.SlipController;
import com.scrapmetalrecycling.controller.StatisticsController;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.lang.reflect.Constructor;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Excel(VBA) の通路と、受付 iPad の通路のうち<b>端点の中で端末を確かめない</b>口も、経路の変種で
 * 鍵を迂回できない（A 審 #1526 意見②）。
 *
 * <p>VBA の端点は {@code @RequireRole} も通路の確認も持たず、{@link JwtAuthFilter} の完全一致だけに
 * 頼っていた。だから {@code /slips/vba-sync;x} は鍵の検査と<b>停止の 410</b>を素通りして JWT の分岐へ落ち、
 * ログイン済みの社員の JWT で「伝票番号で既存の伝票を上書きする」ハンドラまで届いた。
 * 受付 iPad の {@code /counter-agent/plate-suggestions}・{@code /counter-agent/postal/*} も
 * 同じく端点の中で {@code X-Counter-Key} を照合していなかった（他の受付の端点は端点の中で照合する）。</p>
 *
 * <p>JWT は <b>ADMIN</b> で持たせる —— どのロールの検査も通る最悪の形で、それでも届かないこと。</p>
 */
@DisplayName("VBA・受付の通路：経路の変種で鍵を迂回できない")
class VbaAndCounterPathVariantTest {
    private static final String SECRET = "test-secret-for-vba-counter-variants-0123456789abcdef";

    private final List<Object> mocks = new ArrayList<>();
    private MockMvc mvc;
    private String adminJwt;
    private JwtAuthFilter filter;

    /** 一番引数の多い構築子を、全部 mock で埋めて呼ぶ（呼ばれたかどうかを後で数える）。 */
    private <T> T withMocks(Class<T> type) throws Exception {
        @SuppressWarnings("unchecked")
        Constructor<T> c = (Constructor<T>) java.util.Arrays.stream(type.getDeclaredConstructors())
                .max(Comparator.comparingInt(Constructor::getParameterCount)).orElseThrow();
        Object[] args = new Object[c.getParameterCount()];
        Class<?>[] types = c.getParameterTypes();
        for (int i = 0; i < types.length; i++) {
            Class<?> t = types[i];
            if (t == boolean.class) args[i] = false;
            else if (t == int.class) args[i] = 0;
            else if (t == long.class) args[i] = 0L;
            else if (t == String.class) args[i] = "";
            else {
                Object m = mock(t);
                mocks.add(m);
                args[i] = m;
            }
        }
        c.setAccessible(true);
        return c.newInstance(args);
    }

    @BeforeEach
    void setUp() throws Exception {
        JwtUtil jwt = new JwtUtil(SECRET, 3_600_000L);
        AuthService auth = mock(AuthService.class);
        when(auth.getJwtUtil()).thenReturn(jwt);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(epoch.currentFresh()).thenReturn(1L);
        adminJwt = jwt.generateToken(1L, "管理者", "ADMIN", 1L);

        filter = new JwtAuthFilter(auth, epoch, true, "vba-key-0123456789", true,
                "scanner-key-0123456789", "yard-key-0123456789");

        mvc = MockMvcBuilders.standaloneSetup(
                        withMocks(SlipController.class),
                        withMocks(StatisticsController.class),
                        withMocks(InventoryController.class),
                        withMocks(CustomerController.class),
                        withMocks(CounterAgentPlateController.class),
                        withMocks(CounterAgentPostalController.class))
                .addInterceptors(filter, new RoleAuthInterceptor())
                .build();
    }

    private boolean anyServiceTouched() {
        for (Object m : mocks) {
            if (!mockingDetails(m).getInvocations().isEmpty()) return true;
        }
        return false;
    }

    private MvcResult hit(String verbAndPath, String headerName, String headerValue) throws Exception {
        String[] vp = verbAndPath.split(" ", 2);
        var req = ("POST".equals(vp[0]) ? post(vp[1]) : get(vp[1]))
                .contentType(MediaType.APPLICATION_JSON)
                .content("POST".equals(vp[0]) ? "{}" : "");
        if (headerName != null) req = req.header(headerName, headerValue);
        return mvc.perform(req).andReturn();
    }

    /**
     * Spring が<b>照合して当てる</b>変種。どれも<b>引数が揃った形</b>で送り、403 だけを認める
     * （A 審 #1529：日付なしの vba-shiire-matrix は手前の 400 で「届かなかった」ことにされ、注解を外しても緑だった）。
     * 行の書式は「動詞 経路 | 本文」（本文を省けば POST は {}）。
     */
    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {
            // VBA の完全一致 11 本
            "POST /slips/vba-sync;x", "POST /slips/vba-sync-batch;x | []", "GET /slips/vba-pull;x",
            "GET /slips/vba-today-count;x", "GET /slips/vba-max-slip-no;x", "GET /slips/reserve-slip-no;x",
            "GET /slips/vba-slip-numbers;x", "GET /stats/vba-shiire-matrix;x?dateFrom=2026-11-01&dateTo=2026-11-10",
            "POST /inventory/outbound/vba-sync;x", "GET /inventory/outbound/vba-pull;x", "GET /customers/vba-pull;x",
            // VBA の前方一致 2 本（接頭辞の側に ;x を挟むと前方一致から外れる）
            "POST /slips/vba-ledger-confirm;x/1", "GET /slips/by-no;x/1",
            // 受付 iPad の、端点の中で端末を照合しない口
            "GET /counter-agent/plate-suggestions;x", "GET /counter-agent/postal/regions;x",
            "GET /counter-agent/postal/code;x?code=1000001", "GET /counter-agent/postal/cities;x?prefecture=x",
            "GET /counter-agent/postal/towns;x?prefecture=x&city=y",
    })
    void variantsWithAnAdminJwtAreStoppedAtTheHandlerWith403(String row) throws Exception {
        String[] rb = row.split(" \\| ", 2);
        String[] vp = rb[0].split(" ", 2);
        String body = rb.length > 1 ? rb[1] : ("POST".equals(vp[0]) ? "{}" : "");
        MvcResult r;
        try {
            var req = ("POST".equals(vp[0]) ? post(vp[1]) : get(vp[1]))
                    .header("Authorization", "Bearer " + adminJwt)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(body);
            r = mvc.perform(req).andReturn();
        } catch (jakarta.servlet.ServletException e) {
            throw new AssertionError(row + " がハンドラまで届いた（中で例外: " + e.getCause() + "）", e);
        }
        assertThat(anyServiceTouched())
                .as("%s がハンドラの後ろへ届いた（status=%d）", row, r.getResponse().getStatus()).isFalse();
        assertThat(r.getResponse().getStatus()).as("%s は通路の印で 403 になるはず", row).isEqualTo(403);
    }

    /** Spring が照合しない変種（結尾の斜線・%エンコード）。どの端点にも着かない＝ 404 で、後ろへ届かない。 */
    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"POST /slips/vba-sync/", "GET /stats/%76ba-shiire-matrix?dateFrom=2026-11-01&dateTo=2026-11-10"})
    void variantsSpringDoesNotMatchLandNowhere(String row) throws Exception {
        String[] vp = row.split(" ", 2);
        var req = ("POST".equals(vp[0]) ? post(vp[1]) : get(vp[1]))
                .header("Authorization", "Bearer " + adminJwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("POST".equals(vp[0]) ? "{}" : "");
        MvcResult r = mvc.perform(req).andReturn();
        assertThat(anyServiceTouched()).as(row).isFalse();
        assertThat(r.getResponse().getStatus()).as(row).isEqualTo(404);
    }

    @Test
    void theRealVbaKeyOnTheRealPathStillReachesTheHandler() throws Exception {
        MvcResult r = hit("GET /slips/vba-today-count", "X-Vba-Key", "vba-key-0123456789");
        assertThat(anyServiceTouched()).as("正しい鍵・正しい経路は届く（status=%d）", r.getResponse().getStatus()).isTrue();
    }

    @Test
    void theRealCounterKeyOnTheRealPathStillReachesTheHandler() throws Exception {
        MvcResult r = hit("GET /counter-agent/postal/regions", "X-Counter-Key", "device-key");
        assertThat(anyServiceTouched()).as("受付の資格つきの正しい経路は届く（status=%d）", r.getResponse().getStatus()).isTrue();
    }

    @Test
    void aClosedVbaChannelStaysClosedForVariantsToo() throws Exception {
        filter.setVbaChannelEnabled(false);
        assertThat(hit("GET /slips/vba-today-count", "X-Vba-Key", "vba-key-0123456789").getResponse().getStatus())
                .isEqualTo(410);
        MvcResult r = mvc.perform(get("/slips/vba-today-count;x").header("Authorization", "Bearer " + adminJwt)).andReturn();
        assertThat(anyServiceTouched()).as("停止中の Excel 連携へ変種で届いた（status=%d）", r.getResponse().getStatus()).isFalse();
    }

    @Test
    void withAuthDisabledTheRealKeyOnTheRealPathStillReachesTheHandler() throws Exception {
        JwtAuthFilter off = new JwtAuthFilter(mock(AuthService.class), mock(AuthTokenEpochService.class), false,
                "vba-key-0123456789", true, "scanner-key-0123456789", "yard-key-0123456789");
        MockMvc offMvc = MockMvcBuilders.standaloneSetup(withMocks(SlipController.class), withMocks(CounterAgentPostalController.class))
                .addInterceptors(off, new RoleAuthInterceptor())
                .build();
        MvcResult r = offMvc.perform(get("/slips/vba-today-count").header("X-Vba-Key", "vba-key-0123456789")).andReturn();
        assertThat(anyServiceTouched())
                .as("AUTH_ENABLED=false の開発環境でも、正しい経路の代理は届く（status=%d）", r.getResponse().getStatus()).isTrue();
    }
}
