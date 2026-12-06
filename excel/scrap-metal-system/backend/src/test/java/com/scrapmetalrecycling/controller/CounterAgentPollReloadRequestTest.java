package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CounterTestScanService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 長ポーリングの応答が PC の「いま更新」の依頼番号を iPad へ運ぶ（大王 2026-10-27）。 */
@DisplayName("カウンター: poll はいま更新の依頼番号を運ぶ")
class CounterAgentPollReloadRequestTest {

    private final UUID deviceId = UUID.randomUUID();
    private CounterDeviceService devices;
    private CounterSessionService sessions;
    private CounterAgentController controller;
    private HttpServletRequest http;

    @BeforeEach
    void setup() {
        devices = mock(CounterDeviceService.class);
        sessions = mock(CounterSessionService.class);
        controller = new CounterAgentController(devices, sessions, mock(CounterSignatureService.class),
                mock(CustomerIdDocumentIntakeService.class), mock(CounterShiftService.class),
                mock(CounterTestScanService.class), 25_000L, System::currentTimeMillis);
        http = mock(HttpServletRequest.class);
        when(http.getHeader("X-Counter-Key")).thenReturn("受付①の資格");
        when(devices.verify("受付①の資格")).thenReturn(
                Optional.of(new CounterDeviceService.VerifiedDevice(deviceId, "受付①", "PRIMARY")));
        when(sessions.maxLongPollMillis()).thenReturn(25_000L);
        when(devices.reloadRequestFor(eq(deviceId), any())).thenReturn("依頼-1");
    }

    private CounterAgentController.PollResponse body(Object result) {
        return (CounterAgentController.PollResponse) ((ResponseEntity<?>) result).getBody();
    }

    @Test
    @DisplayName("仕事を引き取った応答にも依頼番号が載る")
    void carriedWithSession() {
        when(sessions.claimPending(deviceId)).thenReturn(Optional.of(new CounterSessionService.ClaimedSession(
                UUID.randomUUID(), "PROFILE", "{}", "v1", LocalDateTime.of(2030, 1, 1, 12, 0), "STANDARD", null, false)));
        var res = controller.poll(http, new CounterAgentController.PollRequest(null));
        assertThat(res.hasResult()).isTrue();
        assertThat(body(res.getResult()).reloadRequestId()).isEqualTo("依頼-1");
    }

    @Test
    @DisplayName("依頼が無ければ null（iPad は何もしない）")
    void nullWhenNone() {
        when(devices.reloadRequestFor(eq(deviceId), any())).thenReturn(null);
        when(sessions.claimPending(deviceId)).thenReturn(Optional.of(new CounterSessionService.ClaimedSession(
                UUID.randomUUID(), "PROFILE", "{}", "v1", LocalDateTime.of(2030, 1, 1, 12, 0), "STANDARD", null, false)));
        var res = controller.poll(http, new CounterAgentController.PollRequest(null));
        assertThat(body(res.getResult()).reloadRequestId()).isNull();
    }
}
