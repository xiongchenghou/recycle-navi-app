package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.face.CounterFaceLookupService;
import com.scrapmetalrecycling.service.face.FaceGate;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.Base64;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** iPad の「顔で探す」頁の口（大王 2026-11-23）と、収めた旧い道 */
class CounterFaceAgentControllerLookupTest {
    final CounterDeviceService devices = mock(CounterDeviceService.class);
    final CounterSessionService sessions = mock(CounterSessionService.class);
    final CounterFaceLookupService lookups = mock(CounterFaceLookupService.class);
    final CounterFaceAgentController ctl = new CounterFaceAgentController(devices, sessions, lookups);
    final HttpServletRequest http = mock(HttpServletRequest.class);
    final UUID device = UUID.randomUUID();
    final UUID lookup = UUID.randomUUID();
    final String jpeg = Base64.getEncoder().encodeToString("face".getBytes());

    @BeforeEach void setUp() {
        when(http.getHeader("X-Counter-Key")).thenReturn("k");
        when(devices.verify("k")).thenReturn(Optional.of(new CounterDeviceService.VerifiedDevice(device, "iPad", "OCR")));
        when(sessions.maxLongPollMillis()).thenReturn(25_000L);
        when(lookups.active()).thenReturn(true);
    }

    CounterFaceLookupService.AgentView view(String stage) {
        return new CounterFaceLookupService.AgentView(false, lookup, stage, 20, "LEFT", null, null, null);
    }

    @Test @DisplayName("資格の無い端末は 401（探索に触れない）")
    void rejectsUnknownDevice() {
        when(devices.verify("k")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> ctl.lookupFrame(http, new CounterFaceAgentController.LookupFrame(lookup, jpeg)))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED));
        assertThatThrownBy(() -> ctl.lookupPoll(http, null)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> ctl.lookupSignal(http, new CounterFaceAgentController.LookupSignal(lookup, "BEGIN", null)))
                .isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(lookups);
    }

    @Test @DisplayName("iPad の知らない探索が在れば、待たずにすぐ返す")
    void pollReturnsAtOnceWhenChanged() {
        when(lookups.changedFor(device, null, null, null)).thenReturn(true);
        when(lookups.deliver(device)).thenReturn(view("WAITING"));
        var d = ctl.lookupPoll(http, new CounterFaceAgentController.LookupPoll(null, null, null));
        assertThat(d.hasResult()).isTrue();
        var s = (CounterFaceAgentController.LookupState) d.getResult();
        assertThat(s.id()).isEqualTo(lookup);
        assertThat(s.stage()).isEqualTo("WAITING");
        assertThat(s.alignSeconds()).isEqualTo(20);
        assertThat(s.cameraSide()).as("カメラの位置も iPad へ渡す").isEqualTo("LEFT");
        verify(lookups, never()).addWaiter(any());
    }

    @Test @DisplayName("変わっていなければ待ち、PC が押した瞬間に返す")
    void pollWaitsThenWakes() {
        when(lookups.changedFor(device, null, null, null)).thenReturn(false);
        var d = ctl.lookupPoll(http, new CounterFaceAgentController.LookupPoll(null, null, null));
        assertThat(d.hasResult()).isFalse();
        var waiter = org.mockito.ArgumentCaptor.forClass(Runnable.class);
        verify(lookups).addWaiter(waiter.capture());
        waiter.getValue().run(); // まだ変わっていない
        assertThat(d.hasResult()).isFalse();
        when(lookups.changedFor(device, null, null, null)).thenReturn(true);
        when(lookups.deliver(device)).thenReturn(view("WAITING"));
        waiter.getValue().run();
        assertThat(d.hasResult()).isTrue();
        waiter.getValue().run(); // 二度は返さない
        verify(lookups, times(1)).deliver(device);
    }

    @Test @DisplayName("開関が閉じていれば待たずに off を返す（iPad は聞く間隔を空ける）")
    void pollOff() {
        when(lookups.active()).thenReturn(false);
        when(lookups.deliver(device)).thenReturn(new CounterFaceLookupService.AgentView(true, null, null, 0, null, null, null, null));
        var d = ctl.lookupPoll(http, null);
        assertThat(((CounterFaceAgentController.LookupState) d.getResult()).off()).isTrue();
    }

    @Test @DisplayName("1 枚の判定: 直し方と CHECK 5 つだけ返す")
    void frameVerdict() {
        when(lookups.frame(eq(device), eq(lookup), any())).thenReturn(new CounterFaceLookupService.FrameResult(
                "ALIGNING", "FAR", new FaceGate.Checks(true, false, true, true, true)));
        var v = ctl.lookupFrame(http, new CounterFaceAgentController.LookupFrame(lookup, "data:image/jpeg;base64," + jpeg));
        assertThat(v.verdict()).isEqualTo("FAR");
        assertThat(v.one()).isTrue();
        assertThat(v.distance()).isFalse();
        verify(lookups).frame(device, lookup, "face".getBytes());
        when(lookups.frame(eq(device), eq(lookup), any())).thenReturn(new CounterFaceLookupService.FrameResult("MATCHING", null, null));
        assertThat(ctl.lookupFrame(http, new CounterFaceAgentController.LookupFrame(lookup, jpeg)).one()).isNull();
    }

    @Test @DisplayName("終わった探索への 1 枚・合図は 409")
    void goneIsConflict() {
        when(lookups.frame(any(), any(), any())).thenThrow(new CounterFaceLookupService.LookupGoneException());
        when(lookups.signal(any(), any(), any(), any())).thenThrow(new CounterFaceLookupService.LookupGoneException());
        assertThatThrownBy(() -> ctl.lookupFrame(http, new CounterFaceAgentController.LookupFrame(lookup, jpeg)))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
        assertThatThrownBy(() -> ctl.lookupSignal(http, new CounterFaceAgentController.LookupSignal(lookup, "BEGIN", null)))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test @DisplayName("空・壊れた・大きすぎる写真は 400（関所へ渡さない）")
    void badImage() {
        for (String bad : new String[]{null, " ", "@@@", "A".repeat(CounterFaceLookupService.MAX_BYTES * 4 / 3 + 9)}) {
            assertThatThrownBy(() -> ctl.lookupFrame(http, new CounterFaceAgentController.LookupFrame(lookup, bad)))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        verify(lookups, never()).frame(any(), any(), any());
    }

    @Test @DisplayName("🔴 収めた旧い道: face-enabled はいつも false・撮った物は受け取って捨てる（どこにも渡さない）")
    void retiredStealthEndpoints() {
        assertThat(ctl.enabled(http)).containsEntry("enabled", false);
        var shot = new CounterFaceAgentController.FaceShot(UUID.randomUUID(), jpeg);
        assertThat(ctl.probe(http, shot).getStatusCode().value()).isEqualTo(204);
        assertThat(ctl.reference(http, shot).getStatusCode().value()).isEqualTo(204);
        assertThat(ctl.report(http, new CounterFaceAgentController.FaceReport(UUID.randomUUID(), "SHOOTING", null)).getStatusCode().value()).isEqualTo(204);
        verifyNoInteractions(lookups);
        verify(sessions, never()).currentForDevice(any());
        // 資格は今まで通り要る
        when(devices.verify("k")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> ctl.probe(http, shot)).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> ctl.enabled(http)).isInstanceOf(ResponseStatusException.class);
    }
}
