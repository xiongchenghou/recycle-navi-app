package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterUxEventService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** OCR 使用統計: 看板は ADMIN だけ・端末の受け口は設備資格だけ（JWT の外・資格が無効なら 401） */
@DisplayName("OCR 使用統計の権限: 看板 ADMIN・受け口は端末の資格")
class CounterUxSecurityTest {

    @Test
    @DisplayName("看板の 2 端点に @RequireRole(\"ADMIN\")")
    void statsAdminOnly() {
        for (String name : new String[]{"stats", "versions"}) {
            Method m = java.util.Arrays.stream(CounterUxStatsController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
            RequireRole role = m.getAnnotation(RequireRole.class);
            assertThat(role).as(name).isNotNull();
            assertThat(role.value()).as(name).containsExactly("ADMIN");
        }
    }

    @Test
    @DisplayName("受け口は端末の完全一致の許可リストに 1 行で載っている（前方一致にしない）")
    @SuppressWarnings("unchecked")
    void agentPathAllowListed() throws Exception {
        Field f = JwtAuthFilter.class.getDeclaredField("COUNTER_AGENT_PATHS");
        f.setAccessible(true);
        Set<String> paths = (Set<String>) f.get(null);
        assertThat(paths).contains("/counter-agent/ux-events");
    }

    @Test
    @DisplayName("資格が無効なら 401 で、事象は 1 件も書かない")
    void invalidCredentialRejected() {
        CounterDeviceService devices = mock(CounterDeviceService.class);
        CounterUxEventService events = mock(CounterUxEventService.class);
        when(devices.verify(any())).thenReturn(Optional.empty());
        HttpServletRequest http = mock(HttpServletRequest.class);
        CounterAgentUxController c = new CounterAgentUxController(devices, events);
        assertThatThrownBy(() -> c.append(http, new CounterUxEventService.BatchIn("v1", List.of())))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("401");
        verify(events, never()).append(any(), any(), any());
    }
}
