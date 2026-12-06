package com.scrapmetalrecycling.service.face;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

/** PC 右上の「いまどこまで」（大王 11-23「认不出来也要给 PC 反馈」） */
class CounterFaceStatusServiceTest {
    final CounterFaceCheckService faces = mock(CounterFaceCheckService.class);
    final CounterFaceSearchService search = mock(CounterFaceSearchService.class);
    final MutableClock clock = new MutableClock(Instant.parse("2026-11-23T01:00:00Z"));
    final CounterFaceStatusService svc = new CounterFaceStatusService(faces, search, clock);
    final UUID id = UUID.randomUUID();

    @Test @DisplayName("顔照合が切ってあれば OFF だけ返し、他は読まない")
    void offWhenInactive() {
        when(faces.active()).thenReturn(false);
        var v = svc.view(id, null);
        assertThat(v.on()).isFalse();
        assertThat(v.searchStatus()).isEqualTo("OFF");
        verify(search, never()).peek(any(), any());
    }

    @Test @DisplayName("iPad の段・届いた 1 枚・C の状態がそのまま並ぶ")
    void composesView() {
        when(faces.active()).thenReturn(true);
        when(faces.row(id)).thenReturn(Optional.empty());
        when(faces.hasLiveProbe(id)).thenReturn(false);
        when(search.peek(id, null)).thenReturn(new CounterFaceSearchService.Peek("WAITING", 0));
        svc.report(id, "CAMERA_FAILED", "NotAllowedError");
        var v = svc.view(id, null);
        assertThat(v.on()).isTrue();
        assertThat(v.customerChosen()).isFalse();
        assertThat(v.probe()).isFalse();
        assertThat(v.ipadStage()).isEqualTo("CAMERA_FAILED");
        assertThat(v.ipadDetail()).isEqualTo("NotAllowedError");
        assertThat(v.searchStatus()).isEqualTo("WAITING");
    }

    @Test @DisplayName("A の結果は今のお客様の物だけ（選び直したら前の人の結果を出さない）")
    void checkRowOnlyForCurrentCustomer() {
        when(faces.active()).thenReturn(true);
        when(faces.hasLiveProbe(id)).thenReturn(true);
        when(search.peek(eq(id), any())).thenReturn(new CounterFaceSearchService.Peek("NONE", 0));
        when(faces.row(id)).thenReturn(Optional.of(new CounterFaceCheckService.CheckRow(
                id, 5L, "MATCH", null, 97.0, null, null, LocalDateTime.now(clock))));
        assertThat(svc.view(id, 5L).checkResult()).isEqualTo("MATCH");
        assertThat(svc.view(id, 6L).checkResult()).isNull();
    }

    @Test @DisplayName("知らない段は 400・detail は英数だけ 60 字まで")
    void validatesAndCleans() {
        assertThatThrownBy(() -> svc.report(id, "HACK", null)).isInstanceOf(IllegalArgumentException.class);
        assertThat(CounterFaceStatusService.clean("Not<script>Allowed 太郎")).isEqualTo("NotscriptAllowed ");
        assertThat(CounterFaceStatusService.clean("x".repeat(100))).hasSize(60);
        assertThat(CounterFaceStatusService.clean("太郎")).isNull();
    }

    @Test @DisplayName("段の知らせは 30 分で消える")
    void expires() {
        svc.report(id, "SENT", null);
        assertThat(svc.ipad(id)).isPresent();
        clock.advance(Duration.ofMinutes(31));
        assertThat(svc.ipad(id)).isEmpty();
    }

    static final class MutableClock extends Clock {
        private Instant now;
        MutableClock(Instant now) { this.now = now; }
        void advance(Duration d) { now = now.plus(d); }
        @Override public ZoneId getZone() { return ZoneId.of("Asia/Tokyo"); }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }
}
