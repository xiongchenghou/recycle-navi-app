package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterShiftService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/**
 * iPad が今日のコードを打つ口（{@code POST /counter-agent/join}・草稿 G・BOARD #66）。
 * 資格なしで入れる唯一の iPad の口なので、<b>打ち間違いの回数制限</b>をここで釘付けする。
 */
@DisplayName("カウンター: 今日のコードで iPad を入れる口")
class CounterAgentJoinTest {

    private CounterShiftService shifts;
    private CounterAgentController controller;
    private HttpServletRequest http;
    private final AtomicLong now = new AtomicLong(0);

    @BeforeEach
    void setup() {
        shifts = mock(CounterShiftService.class);
        controller = new CounterAgentController(mock(CounterDeviceService.class), mock(CounterSessionService.class),
                mock(CounterSignatureService.class), mock(CustomerIdDocumentIntakeService.class), shifts,
                mock(com.scrapmetalrecycling.service.CounterTestScanService.class), 25_000L, now::get);
        http = mock(HttpServletRequest.class);
        when(http.getRemoteAddr()).thenReturn("10.0.0.1");
        when(shifts.join(anyString())).thenReturn(Optional.empty());
    }

    private CounterShiftService.Joined joined(String mode) {
        var row = new CounterDeviceService.DeviceRow(UUID.randomUUID(), "1 台目", "PRIMARY", "ACTIVE",
                LocalDateTime.now(), "今日のコード", null, null, null, null, null);
        return new CounterShiftService.Joined(new CounterDeviceService.IssuedDevice(row, "資格の平文"), mode);
    }

    @Test
    @DisplayName("正しいコードなら資格・名前・回の種類を返す")
    void rightCodeReturnsCredential() {
        when(shifts.join("482913")).thenReturn(Optional.of(joined("TEST")));
        var res = controller.join(new CounterAgentController.JoinRequest("482913"), http);
        assertThat(res.credential()).isEqualTo("資格の平文");
        assertThat(res.deviceName()).isEqualTo("1 台目");
        assertThat(res.mode()).isEqualTo("TEST");
    }

    @Test
    @DisplayName("違うコードは 404。理由は言い分けない")
    void wrongCodeIs404() {
        assertThatThrownBy(() -> controller.join(new CounterAgentController.JoinRequest("000000"), http))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    @DisplayName("🔴 5 回間違えたら、正しいコードでも 5 分は 429（照合そのものをさせない）")
    void fiveFailuresBlockEvenTheRightCode() {
        when(shifts.join("482913")).thenReturn(Optional.of(joined("LIVE")));
        for (int i = 0; i < 5; i++) {
            assertThatThrownBy(() -> controller.join(new CounterAgentController.JoinRequest("000000"), http))
                    .isInstanceOf(ResponseStatusException.class);
        }
        assertThatThrownBy(() -> controller.join(new CounterAgentController.JoinRequest("482913"), http))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS));
        verify(shifts, never()).join("482913");

        now.set(5 * 60_000L);
        assertThat(controller.join(new CounterAgentController.JoinRequest("482913"), http).credential())
                .as("5 分たてば入れる").isEqualTo("資格の平文");
    }
}
