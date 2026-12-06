package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.face.CounterFaceCheckService;
import com.scrapmetalrecycling.service.face.CounterFaceIndexService;
import com.scrapmetalrecycling.service.face.CounterFaceLookupService;
import com.scrapmetalrecycling.service.face.CounterFaceSearchService;
import com.scrapmetalrecycling.service.face.CounterFaceSearchSettings;
import com.scrapmetalrecycling.service.face.CounterFaceStatusService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** PC の「顔で探す」（大王 2026-11-23: 操作員が自分で始める・候補は PC だけ） */
class CounterFaceControllerLookupTest {
    final CounterFaceLookupService lookups = mock(CounterFaceLookupService.class);
    final CounterDeviceService devices = mock(CounterDeviceService.class);
    final CurrentActorService actors = mock(CurrentActorService.class);
    final CounterFaceController ctl = new CounterFaceController(mock(CounterFaceCheckService.class), mock(CounterSessionService.class),
            actors, mock(CounterFaceSearchService.class), mock(CounterFaceSearchSettings.class), mock(CounterFaceIndexService.class),
            mock(CounterFaceStatusService.class), lookups, devices);
    final HttpServletRequest http = mock(HttpServletRequest.class);
    final UUID ipad = UUID.randomUUID();
    final UUID lookup = UUID.randomUUID();

    CounterDeviceService.DeviceRow row(UUID id, String status, LocalDateTime expiresAt) {
        return new CounterDeviceService.DeviceRow(id, "iPad", "IPAD", status, null, "qaadmin", expiresAt, null, null, null, null);
    }

    static HttpStatus status(Throwable e) {
        return HttpStatus.valueOf(((ResponseStatusException) e).getStatusCode().value());
    }

    @Test @DisplayName("使える受付端末にだけ始められる（取り消した・期限切れ・知らない端末は 409 で、探索を作らない）")
    void startOnlyOnUsableDevice() {
        UUID revoked = UUID.randomUUID(), expired = UUID.randomUUID();
        when(devices.list()).thenReturn(List.of(row(ipad, "ACTIVE", null), row(revoked, "REVOKED", null),
                row(expired, "ACTIVE", LocalDateTime.of(2020, 1, 1, 0, 0))));
        when(lookups.start(ipad)).thenReturn(lookup);
        assertThat(ctl.startLookup(new CounterFaceController.LookupStart(ipad))).containsEntry("id", lookup);
        for (UUID bad : List.of(revoked, expired, UUID.randomUUID())) {
            assertThatThrownBy(() -> ctl.startLookup(new CounterFaceController.LookupStart(bad)))
                    .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(status(e)).isEqualTo(HttpStatus.CONFLICT));
        }
        assertThatThrownBy(() -> ctl.startLookup(new CounterFaceController.LookupStart(null))).isInstanceOf(IllegalArgumentException.class);
        verify(lookups, times(1)).start(any());
    }

    @Test @DisplayName("開関が閉じていれば 409（釦が残っていた古い画面から押されても始まらない）")
    void startWhenOff() {
        when(devices.list()).thenReturn(List.of(row(ipad, "ACTIVE", null)));
        when(lookups.start(ipad)).thenThrow(new CounterFaceLookupService.LookupUnavailableException());
        assertThatThrownBy(() -> ctl.startLookup(new CounterFaceController.LookupStart(ipad)))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(status(e)).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test @DisplayName("消えた探索は 404・止めるは何度でも 204")
    void viewAndClose() {
        when(lookups.view(lookup)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> ctl.lookup(lookup))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(status(e)).isEqualTo(HttpStatus.NOT_FOUND));
        when(lookups.view(lookup)).thenReturn(Optional.of(new CounterFaceLookupService.View(lookup, "ALIGNING", "FAR", true, 4, false, List.of(), null, null, null, null, null)));
        var v = ctl.lookup(lookup);
        assertThat(v.stage()).isEqualTo("ALIGNING");
        assertThat(v.hint()).isEqualTo("FAR");
        assertThat(v.ipadSeen()).isTrue();
        assertThat(ctl.closeLookup(lookup).getStatusCode().value()).isEqualTo(204);
        verify(lookups).close(lookup);
    }

    @Test @DisplayName("写真は保存させない（no-store）。customerId 無し＝撮った 1 枚・有り＝候補の顔（監査のため操作員を渡す）")
    void photos() {
        when(lookups.probePhoto(lookup)).thenReturn(Optional.of("p".getBytes()));
        var probe = ctl.lookupPhoto(http, lookup, null, null);
        assertThat(probe.getBody()).isEqualTo("p".getBytes());
        assertThat(probe.getHeaders().getCacheControl()).contains("no-store");
        verify(lookups, never()).candidatePhoto(any(), anyLong(), any(), any());

        when(lookups.candidatePhoto(eq(lookup), eq(7L), isNull(), any())).thenReturn(Optional.of("c".getBytes()));
        var cand = ctl.lookupPhoto(http, lookup, 7L, null);
        assertThat(cand.getBody()).isEqualTo("c".getBytes());
        assertThat(cand.getHeaders().getCacheControl()).contains("no-store");
        verify(actors).requireActor(http);
        assertThat(ctl.lookupPhoto(http, lookup, 8L, null).getStatusCode().value()).isEqualTo(404);
    }
}
