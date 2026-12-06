package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.DuplicateCustomerWorkbenchService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 合併は取り消せないので入口はすべて ADMIN だけ（大王 Q6・2026-10-10 重複客户工作台 W1）。
 * 老い向導の {@code /customers/{id}/merge(-preview)} と、工作台の {@code /customers/duplicates/*} を、
 * 本物の JWT 門と RequireRole の拦截を通して確かめる。
 */
@DisplayName("顧客合併の入口: 非 ADMIN は 403・ADMIN は通る")
class CustomerMergeAdminOnlyAuthTest {

    private static final JwtUtil JWT = new JwtUtil("customer-merge-auth-test-secret-0123456789abcdef", 3_600_000L);
    private CustomerMergeService mergeService;
    private DuplicateCustomerWorkbenchService workbench;
    private MockMvc customers;
    private MockMvc duplicates;

    @BeforeEach
    void setUp() {
        mergeService = mock(CustomerMergeService.class);
        workbench = mock(DuplicateCustomerWorkbenchService.class);
        when(workbench.plan()).thenReturn(new DuplicateCustomerWorkbenchService.Plan(List.of(), List.of(), 0));
        when(workbench.execute(any(), anyString())).thenReturn(
                new DuplicateCustomerWorkbenchService.ExecuteResult(1L, "x", 1, 0, 0, 0, List.of()));
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        JwtAuthFilter jwt = new JwtAuthFilter(auth, epoch, true, "", false, "", "");
        customers = MockMvcBuilders.standaloneSetup(new CustomerController(mock(CustomerService.class), mergeService,
                        mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class)))
                .addInterceptors(jwt, new RoleAuthInterceptor()).setControllerAdvice(new GlobalExceptionHandler()).build();
        duplicates = MockMvcBuilders.standaloneSetup(new DuplicateCustomerWorkbenchController(workbench))
                .addInterceptors(jwt, new RoleAuthInterceptor()).setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static String bearer(String role) { return "Bearer " + JWT.generateToken(1L, "t", role, 1L); }

    @Test
    @DisplayName("🔴 OPERATOR は旧向導の統合プレビューも実行も 403・サービスは呼ばれない")
    void operatorCannotUseTheOldMergeWizard() throws Exception {
        customers.perform(get("/customers/1/merge-preview").param("sourceId", "2").header("Authorization", bearer("OPERATOR")))
                .andExpect(status().isForbidden());
        customers.perform(post("/customers/1/merge").header("Authorization", bearer("OPERATOR")).contentType("application/json")
                .content("{\"sourceCustomerId\":2,\"reason\":\"同一人\"}")).andExpect(status().isForbidden());
        verify(mergeService, never()).preview(anyLong(), anyLong());
        verify(mergeService, never()).merge(anyLong(), anyLong(), anyString(), anyString());
    }

    @Test
    @DisplayName("🔴 OPERATOR は工作台の計画も実行も 403・サービスは呼ばれない")
    void operatorCannotUseTheWorkbench() throws Exception {
        duplicates.perform(get("/customers/duplicates/plan").header("Authorization", bearer("OPERATOR")))
                .andExpect(status().isForbidden());
        duplicates.perform(post("/customers/duplicates/execute").header("Authorization", bearer("OPERATOR"))
                .contentType("application/json").content("{\"approvals\":[{\"groupKey\":\"k\"}]}")).andExpect(status().isForbidden());
        verify(workbench, never()).plan();
        verify(workbench, never()).execute(any(), anyString());
    }

    @Test
    @DisplayName("ADMIN は工作台の計画を読め、承認で実行できる・旧向導のプレビューも通る")
    void adminCanUseBoth() throws Exception {
        duplicates.perform(get("/customers/duplicates/plan").header("Authorization", bearer("ADMIN"))).andExpect(status().isOk());
        duplicates.perform(post("/customers/duplicates/execute").header("Authorization", bearer("ADMIN"))
                .contentType("application/json").content("{\"approvals\":[{\"groupKey\":\"k\",\"targetId\":5,\"picks\":{\"phone\":6}}]}"))
                .andExpect(status().isOk());
        verify(workbench).execute(List.of(new DuplicateCustomerWorkbenchService.Approval("k", 5L, java.util.Map.of("phone", 6L))), "t");
        customers.perform(get("/customers/1/merge-preview").param("sourceId", "2").header("Authorization", bearer("ADMIN")))
                .andExpect(status().isOk());
        verify(mergeService).preview(1L, 2L);
    }
}
