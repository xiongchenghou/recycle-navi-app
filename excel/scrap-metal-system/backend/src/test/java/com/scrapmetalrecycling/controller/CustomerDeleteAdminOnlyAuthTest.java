package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CustomerBatchActionService;
import com.scrapmetalrecycling.service.CustomerHistoryService;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.service.CustomerPhotoThumbService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 顧客の削除は取り消せないので、単件も一括（隠す／戻す／削除・下見を含む）も ADMIN だけ（大王 2026-10-22 客户页大改）。
 * 本物の JWT 門と RequireRole の拦截を通して確かめる。
 */
@DisplayName("顧客の削除・一括操作の入口: 非 ADMIN は 403・ADMIN は通る")
class CustomerDeleteAdminOnlyAuthTest {

    private static final JwtUtil JWT = new JwtUtil("customer-delete-auth-test-secret-0123456789abcdef", 3_600_000L);
    private CustomerService customerService;
    private CustomerBatchActionService batchService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        customerService = mock(CustomerService.class);
        batchService = mock(CustomerBatchActionService.class);
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        org.mockito.Mockito.when(auth.getJwtUtil()).thenReturn(JWT);
        org.mockito.Mockito.when(epoch.currentFresh()).thenReturn(1L);
        CustomerController controller = new CustomerController(customerService, mock(CustomerMergeService.class),
                mock(CustomerHistoryService.class), mock(CustomerPhotoThumbService.class));
        ReflectionTestUtils.setField(controller, "customerBatchActionService", batchService);
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static String bearer(String role) { return "Bearer " + JWT.generateToken(1L, "t", role, 1L); }

    @Test
    @DisplayName("🔴 OPERATOR は一括削除（下見も実行も）・単件削除とも 403・サービスは呼ばれない")
    void operatorCannotDelete() throws Exception {
        for (String dryRun : new String[]{"true", "false"}) {
            mvc.perform(post("/customers/batch-actions").header("Authorization", bearer("OPERATOR")).contentType("application/json")
                    .content("{\"action\":\"DELETE\",\"ids\":[1,2],\"dryRun\":" + dryRun + "}")).andExpect(status().isForbidden());
        }
        mvc.perform(delete("/customers/1").header("Authorization", bearer("OPERATOR"))).andExpect(status().isForbidden());
        verify(batchService, never()).run(any(), any(), anyBoolean(), any());
        verify(customerService, never()).delete(anyLong(), any());
    }

    @Test
    @DisplayName("ADMIN は一括の下見と単件削除が通る")
    void adminCanDelete() throws Exception {
        mvc.perform(post("/customers/batch-actions").header("Authorization", bearer("ADMIN")).contentType("application/json")
                .content("{\"action\":\"DELETE\",\"ids\":[1,2],\"dryRun\":true}")).andExpect(status().isOk());
        mvc.perform(delete("/customers/1").header("Authorization", bearer("ADMIN"))).andExpect(status().isNoContent());
        verify(batchService).run(any(), any(), anyBoolean(), any());
        verify(customerService).delete(org.mockito.ArgumentMatchers.eq(1L), any());
    }
}
