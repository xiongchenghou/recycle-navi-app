package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.mapper.CounterScreenRepository;
import com.scrapmetalrecycling.service.CounterScreenService;
import com.scrapmetalrecycling.service.CurrentActorService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.web.context.request.async.DeferredResult;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("OCR 画面の生中継・長ポーリング（大王 2026-10-18 提速）")
class CounterScreenControllerLiveNextTest {

    private final CounterScreenService screens = mock(CounterScreenService.class);
    private final CounterScreenController controller = new CounterScreenController(screens, mock(CurrentActorService.class));
    private final UUID device = UUID.randomUUID();
    private static final CounterScreenService.LiveOut EMPTY = new CounterScreenService.LiveOut(List.of(), null);

    private static CounterScreenService.LiveOut one(long id) {
        return new CounterScreenService.LiveOut(List.of(new CounterScreenService.ChunkOut(
                id, UUID.randomUUID(), 0, false, 1L, 2L, "gzip", "eA==")), LocalDateTime.of(2026, 10, 18, 12, 0));
    }

    @Test
    @DisplayName("既に後の束が在れば待たずに返す")
    void returnsImmediatelyWhenDataExists() {
        when(screens.live(device, 10L)).thenReturn(one(11));
        DeferredResult<ResponseEntity<CounterScreenService.LiveOut>> r = controller.liveNext(device, 10L, 15_000);
        assertThat(r.hasResult()).isTrue();
        @SuppressWarnings("unchecked")
        ResponseEntity<CounterScreenService.LiveOut> body = (ResponseEntity<CounterScreenService.LiveOut>) r.getResult();
        assertThat(body.getBody().chunks()).hasSize(1);
        assertThat(body.getHeaders().getCacheControl()).contains("no-store");
    }

    @Test
    @DisplayName("無ければ待ち、端末の束が届いて起こされた瞬間に返す")
    void waitsThenWakesOnAppend() {
        AtomicReference<Runnable> registered = new AtomicReference<>();
        doAnswer(inv -> { registered.set(inv.getArgument(1)); return null; })
                .when(screens).addLiveWaiter(eq(device), any());
        when(screens.live(device, 10L)).thenReturn(EMPTY, one(11));
        DeferredResult<ResponseEntity<CounterScreenService.LiveOut>> r = controller.liveNext(device, 10L, 15_000);
        assertThat(r.hasResult()).isFalse();
        assertThat(registered.get()).isNotNull();
        registered.get().run(); // 端末の append が起こす
        assertThat(r.hasResult()).isTrue();
        registered.get().run(); // 二度目は何もしない（決着済み）
    }

    @Test
    @DisplayName("待つ長さは 1〜20 秒に収める")
    void clampsWait() {
        when(screens.live(device, 1L)).thenReturn(EMPTY);
        assertThat(controller.liveNext(device, 1L, 999_999).getResult()).isNull();
        assertThat(CounterScreenController.MAX_LIVE_WAIT_MS).isEqualTo(20_000);
    }

    @Test
    @DisplayName("最初の確かめで DB が落ちたら、登録した待ち手を外してから投げる（残すと上传のたびに回り続ける）")
    void removesWaiterWhenFirstCheckThrows() {
        AtomicReference<Runnable> registered = new AtomicReference<>();
        doAnswer(inv -> { registered.set(inv.getArgument(1)); return null; })
                .when(screens).addLiveWaiter(eq(device), any());
        when(screens.live(device, 10L)).thenThrow(new IllegalStateException("db down"));
        assertThatThrownBy(() -> controller.liveNext(device, 10L, 15_000)).isInstanceOf(IllegalStateException.class);
        verify(screens).removeLiveWaiter(device, registered.get());
    }

    @Test
    @DisplayName("決着した（返した・時間切れ・切断）ら待ち手を外す —— onCompletion で外さないと端末ごとに漏れ続ける")
    void removesWaiterOnCompletion() throws Exception {
        AtomicReference<Runnable> registered = new AtomicReference<>();
        doAnswer(inv -> { registered.set(inv.getArgument(1)); return null; })
                .when(screens).addLiveWaiter(eq(device), any());
        when(screens.live(device, 10L)).thenReturn(EMPTY);
        DeferredResult<ResponseEntity<CounterScreenService.LiveOut>> r = controller.liveNext(device, 10L, 15_000);
        // MVC が決着時に呼ぶ completion を直接呼ぶ（DeferredResult は外へ出していないので反射で取る）
        java.lang.reflect.Field f = DeferredResult.class.getDeclaredField("completionCallback");
        f.setAccessible(true);
        Runnable completion = (Runnable) f.get(r);
        assertThat(completion).isNotNull();
        completion.run();
        verify(screens).removeLiveWaiter(device, registered.get());
    }
}
