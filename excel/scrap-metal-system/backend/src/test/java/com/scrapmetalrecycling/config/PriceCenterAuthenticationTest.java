package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("/price-center 的认证边界")
class PriceCenterAuthenticationTest {
    @Test
    @DisplayName("未登录 GET /price-center/items 返回 401，不是公开路径")
    void unauthenticatedRequestReturns401() throws Exception {
        JwtAuthFilter filter = new JwtAuthFilter(Mockito.mock(AuthService.class),
                Mockito.mock(AuthTokenEpochService.class), true, "");
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/price-center/items");
        MockHttpServletResponse response = new MockHttpServletResponse();

        assertThat(filter.preHandle(request, response, new Object())).isFalse();
        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(response.getContentAsString()).contains("認証が必要です");
    }
}
