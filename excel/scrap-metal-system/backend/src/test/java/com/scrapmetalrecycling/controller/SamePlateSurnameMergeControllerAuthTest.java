package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.SamePlateSurnameMergeService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 主档を書き換える入口は ADMIN だけ（Q-20261008-14）。本物の JWT 門と RequireRole の拦截を通して確かめる。 */
@DisplayName("同車号の姓＋全名の合併: 非 ADMIN は 403・ADMIN は通る")
class SamePlateSurnameMergeControllerAuthTest {

    private static final JwtUtil JWT = new JwtUtil("same-plate-merge-auth-test-secret-0123456789abcdef", 3_600_000L);
    private SamePlateSurnameMergeService service;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        service = mock(SamePlateSurnameMergeService.class);
        when(service.plan()).thenReturn(new SamePlateSurnameMergeService.Plan(List.of(), List.of(), 0, 0));
        when(service.execute(any(), anyString())).thenReturn(new SamePlateSurnameMergeService.ExecuteResult("x", List.of()));
        var auth = mock(AuthService.class);
        var epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new SamePlateSurnameMergeController(service))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static String bearer(String role) { return "Bearer " + JWT.generateToken(1L, "t", role, 1L); }

    @Test
    @DisplayName("🔴 OPERATOR は計画も実行も 403・サービスは呼ばれない")
    void operatorIsForbidden() throws Exception {
        mvc.perform(get("/customers/merge/same-plate-surname/plan").header("Authorization", bearer("OPERATOR")))
                .andExpect(status().isForbidden());
        mvc.perform(post("/customers/merge/same-plate-surname/execute").header("Authorization", bearer("OPERATOR"))
                .contentType("application/json").content("{\"approvedTargetIds\":[1]}")).andExpect(status().isForbidden());
        verify(service, never()).plan();
        verify(service, never()).execute(any(), anyString());
    }

    @Test
    @DisplayName("ADMIN は計画を読め、承認した番号で実行できる")
    void adminCanPlanAndExecute() throws Exception {
        mvc.perform(get("/customers/merge/same-plate-surname/plan").header("Authorization", bearer("ADMIN")))
                .andExpect(status().isOk());
        mvc.perform(post("/customers/merge/same-plate-surname/execute").header("Authorization", bearer("ADMIN"))
                .contentType("application/json").content("{\"approvedTargetIds\":[1]}")).andExpect(status().isOk());
        verify(service).execute(List.of(1L), "t");
    }

    @Test
    @DisplayName("トークン無しは通らない")
    void noTokenIsRejected() throws Exception {
        mvc.perform(get("/customers/merge/same-plate-surname/plan")).andExpect(status().is4xxClientError());
    }
}
