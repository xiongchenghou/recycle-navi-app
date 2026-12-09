package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CounterPerkPhotoAiService;
import com.scrapmetalrecycling.service.CounterPerkService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 特典の管理（大王 2026-10-25「开关全员・增删 ADMIN」）。
 * 本物の JWT 門・RequireRole の拦截・CurrentActorService（requireAdmin / requireActor）を通して確かめる。
 * 片側だけ緩めても締めても赤くなること（A 審査 #1110 の CREATE-OPERATOR / ENABLED-ADMIN）。
 */
@DisplayName("特典の管理: 増減・編集は ADMIN だけ・一覧と開閉は全員")
class CounterPerkAdminOnlyAuthTest {

    private static final JwtUtil JWT = new JwtUtil("counter-perk-auth-test-secret-0123456789abcdef", 3_600_000L);
    private static final long ADMIN_ID = 1L;
    private static final long OPERATOR_ID = 2L;
    private CounterPerkService perks;
    private CounterPerkPhotoAiService photoAi;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        perks = mock(CounterPerkService.class);
        photoAi = mock(CounterPerkPhotoAiService.class);
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        OperatorMapper operators = mock(OperatorMapper.class);
        when(operators.selectById(ADMIN_ID)).thenReturn(operator(ADMIN_ID, "admin1", "ADMIN"));
        when(operators.selectById(OPERATOR_ID)).thenReturn(operator(OPERATOR_ID, "op1", "OPERATOR"));
        CurrentActorService actors = new CurrentActorService(operators, mock(OperatorCapabilityMapper.class));
        when(perks.adminState()).thenReturn(new CounterPerkService.AdminState(List.of(), List.of(), null, 6, 100_000, 10, List.of(10, 15), "CLASSIC"));
        mvc = MockMvcBuilders.standaloneSetup(new CounterPerkController(perks, photoAi, actors))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static Operator operator(long id, String loginCode, String role) {
        Operator o = new Operator();
        o.setId(id);
        o.setLoginCode(loginCode);
        o.setName(loginCode);
        o.setRole(role);
        o.setActive(true);
        return o;
    }

    private static String bearer(long id, String role) {
        return "Bearer " + JWT.generateToken(id, id == ADMIN_ID ? "admin1" : "op1", role, 1L);
    }

    /** ADMIN だけの 13 本（作成・更新・削除・並べ替え・分類 3 つ・動画・特典の下限金額・盆で待つ秒数・表示 新版／旧版／関・写真補助） */
    private static List<RequestBuilder> adminOnly(String auth) {
        String json = "application/json";
        return List.of(
                post("/counter-perks").header("Authorization", auth).contentType(json).content("{\"nameJa\":\"お茶\"}"),
                put("/counter-perks/5").header("Authorization", auth).contentType(json).content("{\"nameJa\":\"お茶\"}"),
                delete("/counter-perks/5").header("Authorization", auth),
                put("/counter-perks/order").header("Authorization", auth).contentType(json).content("{\"ids\":[5,6]}"),
                post("/counter-perks/categories").header("Authorization", auth).contentType(json).content("{\"nameJa\":\"飲み物\"}"),
                put("/counter-perks/categories/3").header("Authorization", auth).contentType(json).content("{\"nameJa\":\"飲み物\"}"),
                delete("/counter-perks/categories/3").header("Authorization", auth),
                put("/counter-perks/video").header("Authorization", auth).contentType(json).content("{\"video\":\"a\"}"),
                put("/counter-perks/special-min").header("Authorization", auth).contentType(json).content("{\"yen\":100000}"),
                put("/counter-perks/pick-timeout").header("Authorization", auth).contentType(json).content("{\"sec\":20}"),
                put("/counter-perks/display-mode").header("Authorization", auth).contentType(json).content("{\"mode\":\"NEW\"}"),
                post("/counter-perks/photo-assist").header("Authorization", auth).contentType(json)
                        .content("{\"photoBase64\":\"AA==\",\"photoContentType\":\"image/png\"}"));
    }

    @Test
    @DisplayName("🔴 OPERATOR は 作成・更新・削除・並べ替え・分類・動画・特典の下限金額・写真補助 がすべて 403・サービスは呼ばれない")
    void operatorCannotEdit() throws Exception {
        String auth = bearer(OPERATOR_ID, "OPERATOR");
        for (RequestBuilder req : adminOnly(auth)) {
            mvc.perform(req).andExpect(status().isForbidden());
        }
        verifyNoInteractions(perks, photoAi);
    }

    @Test
    @DisplayName("🔴 OPERATOR も一覧（GET）と開閉は 200（大王「开关全员」）")
    void operatorCanListAndToggle() throws Exception {
        String auth = bearer(OPERATOR_ID, "OPERATOR");
        mvc.perform(get("/counter-perks").header("Authorization", auth)).andExpect(status().isOk());
        mvc.perform(put("/counter-perks/5/enabled").header("Authorization", auth).contentType("application/json")
                .content("{\"enabled\":false}")).andExpect(status().isOk());
        verify(perks).setEnabled(eq(5L), eq(false), eq("op1"));
    }

    @Test
    @DisplayName("陽性対照: ADMIN は 13 本とも通る（403 にならない）")
    void adminCanEdit() throws Exception {
        String auth = bearer(ADMIN_ID, "ADMIN");
        for (RequestBuilder req : adminOnly(auth)) {
            int code = mvc.perform(req).andReturn().getResponse().getStatus();
            org.assertj.core.api.Assertions.assertThat(code).as("ADMIN の応答").isBetween(200, 299);
        }
        verify(perks).delete(5L);
        verify(perks).setOpenVideo(eq("a"), anyString());
        verify(perks).setSpecialMinYen(eq(100_000), eq("admin1"));
        verify(perks).setPickTimeoutSec(eq(20), eq("admin1"));
        mvc.perform(put("/counter-perks/5/enabled").header("Authorization", auth).contentType("application/json")
                .content("{\"enabled\":true}")).andExpect(status().isOk());
        verify(perks).setEnabled(anyLong(), anyBoolean(), eq("admin1"));
    }

    @Test
    @DisplayName("🔴 写真は毎回取り直させる（max-age を付けると差し替えが最大 1 日 見えない）")
    void photoIsNotCachedForADay() throws Exception {
        when(perks.photo(5L)).thenReturn(java.util.Optional.of(new CounterPerkService.Photo(new byte[]{1, 2, 3}, "image/jpeg")));
        String cc = mvc.perform(get("/counter-perks/5/photo").header("Authorization", bearer(OPERATOR_ID, "OPERATOR")))
                .andExpect(status().isOk()).andReturn().getResponse().getHeader("Cache-Control");
        org.assertj.core.api.Assertions.assertThat(cc).contains("no-cache").doesNotContain("max-age");
    }
}
