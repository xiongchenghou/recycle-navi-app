package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.face.CounterFaceCheckService;
import com.scrapmetalrecycling.service.face.CounterFaceIndexService;
import com.scrapmetalrecycling.service.face.CounterFaceSearchService;
import com.scrapmetalrecycling.service.face.CounterFaceSearchSettings;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import static org.mockito.Mockito.*;

/**
 * 画面の「顔を使わないで」（opt-out）は、A の顔を消すだけでなく C の顔庫（AWS）からも<b>その場で</b>消す
 * （A 審 #1740 の生き残り変異 B15: {@code index.forget} を呼ばなくても緑だった＝次の巡回まで AWS に顔が残る）。
 */
class CounterFaceControllerOptOutForgetsTest {
    final CounterFaceCheckService faces = mock(CounterFaceCheckService.class);
    final CurrentActorService actors = mock(CurrentActorService.class);
    final CounterFaceIndexService index = mock(CounterFaceIndexService.class);
    final CounterFaceController ctl = new CounterFaceController(faces, mock(CounterSessionService.class), actors,
            mock(CounterFaceSearchService.class), mock(CounterFaceSearchSettings.class), index,
            mock(com.scrapmetalrecycling.service.face.CounterFaceStatusService.class),
            mock(com.scrapmetalrecycling.service.face.CounterFaceLookupService.class),
            mock(com.scrapmetalrecycling.service.CounterDeviceService.class));
    final HttpServletRequest http = mock(HttpServletRequest.class);

    @Test @DisplayName("opt-out の操作で、A の停止の後に C の顔庫から今すぐ消す")
    void optOutForgetsTheIndexedFaceAtOnce() {
        CurrentActor actor = mock(CurrentActor.class);
        when(actor.loginCode()).thenReturn("op1");
        when(actors.requireActor(http)).thenReturn(actor);
        ctl.optOut(http, 7L);
        InOrder order = inOrder(faces, index);
        order.verify(faces).optOut(7L, "op1");
        order.verify(index).forget(7L);
    }

    @Test @DisplayName("opt-in（再開）では顔庫に触らない（陽性対照の裏）")
    void optInDoesNotTouchTheIndex() {
        ctl.optIn(7L);
        verify(faces).optIn(7L);
        verifyNoInteractions(index);
    }
}
