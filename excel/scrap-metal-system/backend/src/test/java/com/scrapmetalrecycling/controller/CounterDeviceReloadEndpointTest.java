package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** 「いま更新」（{@code POST /counter/devices/{id}/reload}）。注解に加えて本体でも ADMIN を確かめる（#1152 A 査読） */
@DisplayName("カウンター: OCR iPad をいま読み直させる口")
class CounterDeviceReloadEndpointTest {

    private final CounterDeviceService devices = mock(CounterDeviceService.class);
    private final CurrentActorService actors = mock(CurrentActorService.class);
    private final CounterController controller =
            new CounterController(null, null, null, null, null, null, null, devices, null, actors);
    private final HttpServletRequest http = mock(HttpServletRequest.class);
    private final UUID device = UUID.randomUUID();

    @Test
    @DisplayName("ADMIN なら依頼を積む")
    void adminRequests() {
        controller.reloadDevice(http, device);
        verify(actors).requireAdmin(http);
        verify(devices).requestReload(eq(device), any());
    }

    @Test
    @DisplayName("🔴 ADMIN でなければ 403 で、依頼を積まない")
    void nonAdminRejected() {
        when(actors.requireAdmin(http)).thenThrow(new ForbiddenOperationException("この操作は ADMIN のみ行えます"));
        assertThatThrownBy(() -> controller.reloadDevice(http, device))
                .isInstanceOf(ForbiddenOperationException.class);
        verify(devices, never()).requestReload(any(), any());
    }
}
