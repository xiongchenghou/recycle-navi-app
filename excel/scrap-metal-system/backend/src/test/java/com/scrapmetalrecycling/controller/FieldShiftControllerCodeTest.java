package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldBusinessCodec;
import com.scrapmetalrecycling.service.FieldShiftService;
import com.scrapmetalrecycling.service.RegisteredTerminalService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 外場の班を開いたときの 6 桁（V164・二段の上線の第 2 段）。
 * 「未登録の端末を通さない」がオンの営業の班は、打っても入れない 6 桁を出さない（OCR の CounterController.visibleCode と同じ）。
 */
@DisplayName("外場: 班を開いたときの 6 桁と「未登録の端末を通さない」")
class FieldShiftControllerCodeTest {

    private FieldShiftService shifts;
    private RegisteredTerminalService registry;
    private FieldShiftController controller;
    private HttpServletRequest req;

    @BeforeEach
    void setup() {
        shifts = mock(FieldShiftService.class);
        registry = mock(RegisteredTerminalService.class);
        controller = new FieldShiftController(shifts, mock(CurrentActorService.class), new FieldBusinessCodec());
        req = mock(HttpServletRequest.class);
        when(shifts.open(eq("LIVE"), any())).thenReturn(new FieldShiftService.Shift(UUID.randomUUID(), "LIVE", "482913", 7L));
        when(shifts.open(eq("TEST"), any())).thenReturn(new FieldShiftService.Shift(UUID.randomUUID(), "TEST", "700001", 7L));
    }

    private FieldShiftService.Shift open(String mode) {
        return controller.open(("{\"mode\":\"" + mode + "\"}").getBytes(StandardCharsets.UTF_8), req);
    }

    @Test
    @DisplayName("🔴 オン: 営業の班は 6 桁なし・テストの班は 6 桁あり")
    void requireRegisteredHidesLiveCode() {
        ReflectionTestUtils.setField(controller, "registry", registry);
        when(registry.requireRegistered()).thenReturn(true);
        assertThat(open("LIVE").code()).isNull();
        assertThat(open("TEST").code()).isEqualTo("700001");
    }

    @Test
    @DisplayName("オフ（移行中）・登録簿なし: 今までどおり 6 桁を出す")
    void offOrAbsentShowsCode() {
        assertThat(open("LIVE").code()).isEqualTo("482913");
        ReflectionTestUtils.setField(controller, "registry", registry);
        when(registry.requireRegistered()).thenReturn(false);
        assertThat(open("LIVE").code()).isEqualTo("482913");
    }
}
