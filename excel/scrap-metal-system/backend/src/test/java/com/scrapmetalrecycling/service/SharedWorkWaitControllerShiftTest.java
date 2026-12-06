package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.controller.SharedWorkWaitController;
import com.scrapmetalrecycling.controller.SharedWorkWaitController.WaitRequest;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 外場の変化待ちの口（{@code /field-agent/shared-work/wait}）が、鍵で確かめた端末の班次で待ち手を絞ること（#1477 A 査読 B8・口の層）。
 * 合図の帳簿（{@link SharedWorkChangeHub}）の絞り込みは SharedWorkChangeHubTest が守る。ここは「口が正しい班次を渡すか」だけ ——
 * 口が班次を渡し忘れる（{@code await(after)} を呼ぶ）と、他の班次の書き込みで外場が起き、作業 id まで漏れる。
 */
class SharedWorkWaitControllerShiftTest {
    private static final UUID SHIFT_A = UUID.randomUUID(), SHIFT_B = UUID.randomUUID();

    @SuppressWarnings("unchecked")
    private static SharedWorkChangeHub.WaitReply reply(DeferredResult<ResponseEntity<SharedWorkChangeHub.WaitReply>> d) {
        return ((ResponseEntity<SharedWorkChangeHub.WaitReply>) d.getResult()).getBody();
    }

    @Test
    @DisplayName("🔴 別の班次の作業が変わっても外場の待ちは答えない・自分の班次の作業が変わったらその作業だけ答える")
    void fieldWaitAnswersOnlyForItsOwnShift() {
        UUID mine = UUID.randomUUID(), other = UUID.randomUUID();
        var hub = new SharedWorkChangeHub(Map.of(mine, SHIFT_A, other, SHIFT_B)::get);
        var terminals = mock(FieldTerminalService.class);
        when(terminals.verify("field1.key")).thenReturn(new FieldTerminalService.Verified(
                new SharedWorkPrincipal("FIELD_TERMINAL", UUID.randomUUID().toString(), "dev1", UUID.randomUUID(), SHIFT_A, "LIVE"), 1));
        var controller = new SharedWorkWaitController(hub, terminals);

        var waiting = controller.field("field1.key", new WaitRequest(hub.token()));
        assertThat(waiting.hasResult()).as("今の番号なら待つ").isFalse();
        hub.afterCommit(other);
        assertThat(waiting.hasResult()).as("別の班次の変化では起こさない").isFalse();
        hub.afterCommit(mine);
        assertThat(waiting.hasResult()).isTrue();
        assertThat(reply(waiting).changes()).containsExactly(mine.toString());

        // 職員（PC）の口は班次で絞らない
        var staff = controller.staff(new WaitRequest(hub.token()));
        hub.afterCommit(other);
        assertThat(reply(staff).changes()).containsExactly(other.toString());
    }
}
