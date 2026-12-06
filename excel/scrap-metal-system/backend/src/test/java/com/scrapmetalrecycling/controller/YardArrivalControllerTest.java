package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.YardArrivalHub;
import com.scrapmetalrecycling.service.YardArrivalService;
import com.scrapmetalrecycling.service.YardArrivalService.Snapshot;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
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

/** 来車の端点 —— 外した人の名前は呼び出し元の言い分ではなく、確かめた操作員から取る。 */
class YardArrivalControllerTest {

    private final YardArrivalService arrivals = mock(YardArrivalService.class);
    private final YardArrivalHub hub = new YardArrivalHub();
    private final CurrentActorService actors = mock(CurrentActorService.class);
    private final HttpServletRequest http = mock(HttpServletRequest.class);
    private final YardArrivalController controller = new YardArrivalController(arrivals, hub, actors);

    private Snapshot snapshot() {
        return new Snapshot(hub.token(), true, true, LocalDateTime.of(2026, 11, 10, 10, 0), List.of());
    }

    @Test
    void 外すときは_確かめた操作員の名前を渡す() {
        when(actors.requireActor(http))
                .thenReturn(new CurrentActor(7L, "op7", "架空 操作員", "OPERATOR", Set.of()));
        Snapshot snap = snapshot();
        when(arrivals.dismiss(42L, "架空 操作員")).thenReturn(Optional.of(snap));

        assertThat(controller.dismiss(http, 42L)).isSameAs(snap);
    }

    @Test
    void 操作員を確かめられなければ_外さない_戻さない() {
        when(actors.requireActor(http)).thenThrow(new IllegalStateException("no actor"));

        assertThatThrownBy(() -> controller.dismiss(http, 42L)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> controller.restore(http, 42L)).isInstanceOf(IllegalStateException.class);
        verify(arrivals, never()).dismiss(any(Long.class), any());
        verify(arrivals, never()).restore(any(Long.class));
    }

    @Test
    void 無い来車は_404() {
        when(actors.requireActor(http))
                .thenReturn(new CurrentActor(7L, "op7", "架空 操作員", "OPERATOR", Set.of()));
        when(arrivals.dismiss(42L, "架空 操作員")).thenReturn(Optional.empty());
        when(arrivals.restore(42L)).thenReturn(Optional.empty());
        when(arrivals.plateImage(42L)).thenReturn(Optional.empty());

        for (Runnable call : List.<Runnable>of(
                () -> controller.dismiss(http, 42L),
                () -> controller.restore(http, 42L),
                () -> controller.plateImage(42L))) {
            assertThatThrownBy(call::run)
                    .isInstanceOfSatisfying(ResponseStatusException.class,
                            e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        }
    }

    @Test
    void 小図は_型つきで_共有キャッシュに載せずに返す() {
        when(arrivals.plateImage(42L))
                .thenReturn(Optional.of(new YardArrivalService.PlateImage("image/jpeg", new byte[]{1, 2, 3})));

        ResponseEntity<byte[]> response = controller.plateImage(42L);

        assertThat(response.getBody()).containsExactly(1, 2, 3);
        assertThat(response.getHeaders().getContentType()).hasToString("image/jpeg");
        assertThat(response.getHeaders().getCacheControl()).contains("private");
    }

    @Test
    void 待つ端点は_番号が違えばすぐ今の並びを返す() {
        Snapshot snap = snapshot();
        when(arrivals.snapshot()).thenReturn(snap);

        var deferred = controller.await(new YardArrivalController.WaitRequest("old:0"));

        assertThat(deferred.hasResult()).isTrue();
        assertThat(((ResponseEntity<?>) deferred.getResult()).getBody()).isSameAs(snap);
        assertThat(controller.await(null).hasResult()).as("本文なし＝初回").isTrue();
    }
}
