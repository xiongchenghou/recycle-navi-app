package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerChangeHistoryService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("変更履歴: ADMIN・OPERATOR は読める・トークン無しは通らない")
class CustomerChangeHistoryControllerAuthTest {

    private static final JwtUtil JWT = new JwtUtil("change-history-auth-test-secret-0123456789abcdef", 3_600_000L);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        CustomerChangeHistoryService service = mock(CustomerChangeHistoryService.class);
        when(service.list(1L, null)).thenReturn(List.of());
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new CustomerChangeHistoryController(service))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static String bearer(String role) { return "Bearer " + JWT.generateToken(1L, "t", role, 1L); }

    @Test
    void adminAndOperatorCanReadButAnonymousCannot() throws Exception {
        mvc.perform(get("/customers/1/change-history").header("Authorization", bearer("ADMIN"))).andExpect(status().isOk());
        mvc.perform(get("/customers/1/change-history").header("Authorization", bearer("OPERATOR"))).andExpect(status().isOk());
        mvc.perform(get("/customers/1/change-history")).andExpect(status().is4xxClientError());
    }
}
