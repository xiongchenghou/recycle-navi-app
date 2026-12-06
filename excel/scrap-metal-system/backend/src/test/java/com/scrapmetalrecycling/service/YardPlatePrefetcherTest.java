package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Duration;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@DisplayName("大秤に載ったら黙って先読み（大王 2026-12-01）")
class YardPlatePrefetcherTest {
    private final ScaleTestClock clock = new ScaleTestClock();
    private final ScaleReadingHub hub = new ScaleReadingHub(clock);
    private final YardPlateLookService looks = mock(YardPlateLookService.class);
    private final YardPlatePrefetcher p = new YardPlatePrefetcher(hub, looks, true);

    private void scale(int kg, boolean stable) {
        hub.report("truck", BigDecimal.valueOf(kg), stable, "pi");
        p.step();
    }

    @Test
    void 載って止まったら一度だけ撮る_止まり直しても撮り直さない() {
        when(looks.prefetch()).thenReturn(true);
        scale(0, true);
        scale(3500, false);
        verify(looks, never()).prefetch();
        scale(3520, true);
        scale(3510, false);
        scale(3510, true);
        verify(looks, times(1)).prefetch();
    }

    @Test
    void 人が歩いた重さでは撮らない_小秤も見ない() {
        scale(80, true);
        scale(650, true);
        hub.report("small", BigDecimal.valueOf(900), true, "pi");
        p.step();
        verify(looks, never()).prefetch();
    }

    @Test
    void 降りたら先読みを捨て_次の車でまた撮る() {
        scale(3520, true);
        scale(150, true);
        verify(looks, times(1)).clearPrefetch();
        scale(2800, true);
        verify(looks, times(2)).prefetch();
    }

    @Test
    void 秤の線が切れたら降りたのと同じ_繋がり直したら撮り直す() {
        scale(3520, true);
        clock.advance(ScaleReadingHub.OFFLINE_AFTER.plus(Duration.ofSeconds(1)));
        p.step();
        verify(looks, times(1)).clearPrefetch();
        scale(3520, true);
        verify(looks, times(2)).prefetch();
    }

    @Test
    void 先読みを撮らなかった軽い車でも_降りたら捨てる_再看一次の答えを次の車へ持ち越さない() {
        // A 審 RETURN の再現: 650kg で loaded が立たないまま「再看一次」→ 降りる → 次の車
        scale(650, true);
        scale(150, true);
        verify(looks, times(1)).clearPrefetch();
        verify(looks, never()).prefetch();
    }

    @Test
    void 開関が切なら何もしない() {
        YardPlatePrefetcher off = new YardPlatePrefetcher(hub, looks, false);
        hub.report("truck", BigDecimal.valueOf(3520), true, "pi");
        off.tick();
        verify(looks, never()).prefetch();
    }
}
