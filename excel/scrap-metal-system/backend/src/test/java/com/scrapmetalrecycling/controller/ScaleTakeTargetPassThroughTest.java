package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * 画面が送った「どこへ入れたか」（タブ・伝票・行・欄）が、PC の口でも外場の口でも
 * そのまま取り入れの記録まで届く（2.5 10-24：出所の印は伝票明細へ持たず scale_takes で突き合わせる）。
 */
@DisplayName("秤の取り入れ：画面の入れ先を PC・外場の両方の口が記録へ渡す")
class ScaleTakeTargetPassThroughTest {
    private final ScaleTakeService takes = mock(ScaleTakeService.class);
    private final ScaleTakeService.Target expected = ScaleTakeService.Target.of("tab-1", 42L, 3, "tare");

    @Test void pcPassesTheTarget() {
        var actors = mock(CurrentActorService.class);
        var http = mock(HttpServletRequest.class);
        var actor = mock(CurrentActor.class);
        when(actor.name()).thenReturn("op1");
        when(actors.requireActor(http)).thenReturn(actor);
        var controller = new ScaleController(new ScaleReadingHub(), mock(ScaleSettingsService.class), takes,
                mock(ScaleCommandQueue.class), actors);

        controller.take(http, new ScaleController.TakeRequest("truck", 7L, "tab-1", 42L, 3, "tare"));

        verify(takes).take(eq("truck"), eq(7L), eq(ScaleTakeService.Channel.PC), eq("op1"), eq(expected));

        // 捨てたの返しも同じ口・同じ人で（取った人の行にしか印は付かない）
        controller.discard(http, new ScaleController.DiscardRequest("truck", 7L));
        verify(takes).discard(eq("truck"), eq(7L), eq(ScaleTakeService.Channel.PC), eq("op1"));
    }

    @Test void fieldPassesTheTarget() {
        var terminals = mock(FieldTerminalService.class);
        var principal = mock(SharedWorkPrincipal.class);
        when(principal.id()).thenReturn("dt3-1");
        when(terminals.verify("k")).thenReturn(new FieldTerminalService.Verified(principal, 1L));
        var controller = new FieldScaleController(new ScaleReadingHub(), mock(ScaleSettingsService.class), takes, terminals);

        controller.take("k", new ScaleController.TakeRequest("truck", 7L, "tab-1", 42L, 3, "tare"));

        verify(takes).take(eq("truck"), eq(7L), eq(ScaleTakeService.Channel.FIELD), eq("FIELD:dt3-1"), eq(expected));

        controller.discard("k", new ScaleController.DiscardRequest("truck", 7L));
        verify(takes).discard(eq("truck"), eq(7L), eq(ScaleTakeService.Channel.FIELD), eq("FIELD:dt3-1"));
    }
}
