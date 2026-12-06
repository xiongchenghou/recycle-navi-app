package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.YardAgentHeartbeatService;
import com.scrapmetalrecycling.service.YardVehicleEventService;
import com.scrapmetalrecycling.service.YardVehicleReadService;
import com.scrapmetalrecycling.service.YardWaitingSnapshotService;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 来場イベントを受け取ったら、ナンバーの読み取りを列へ載せる。
 * 再送（duplicate）は載せない —— 1 回目がもう読んでいる。
 */
class YardAgentControllerReadHookTest {

    private final YardVehicleEventService events = mock(YardVehicleEventService.class);
    private final YardVehicleReadService reads = mock(YardVehicleReadService.class);
    private final YardAgentController controller = new YardAgentController(
            mock(YardAgentHeartbeatService.class), events,
            mock(YardWaitingSnapshotService.class), reads);

    private static YardAgentController.EventRequest request() {
        String jpeg = Base64.getEncoder().encodeToString(
                new byte[] {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 1, 2, (byte) 0xFF, (byte) 0xD9});
        return new YardAgentController.EventRequest("key-1", "agent-1", "cam-1", "WORK",
                LocalDateTime.now(), "AGENT", false, null, null,
                List.of(new YardAgentController.FramePayload(1, "image/jpeg", jpeg, "image/jpeg", jpeg,
                        1280, 720, 40.0)));
    }

    @Test
    void 新しいイベントは読み取りの列へ載せる() {
        when(events.ingest(any(), any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenReturn(new YardVehicleEventService.Ingested(42L, false));

        controller.event(request());

        verify(reads).submit(42L);
    }

    @Test
    void 再送は載せない() {
        when(events.ingest(any(), any(), any(), any(), any(), anyBoolean(), any(), any(), any(), any()))
                .thenReturn(new YardVehicleEventService.Ingested(42L, true));

        controller.event(request());

        verify(reads, never()).submit(anyLong());
    }

    // 動きで撮るかを心跳の答えで伝える（大王 2026-11-30「不用无条件定时拍摄」「必须后台静默操作」）
    @Test
    void 心跳の答えに動きの撮影の可否を載せる_既定は撮る() {
        org.assertj.core.api.Assertions.assertThat(controller.heartbeat(new YardAgentController.HeartbeatRequest(
                "a", "v", "c", "WORK", "READY", "m", null, null, null)).getBody().motionCapture()).isTrue();
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "motionCapture", false);
        org.assertj.core.api.Assertions.assertThat(controller.heartbeat(new YardAgentController.HeartbeatRequest(
                "a", "v", "c", "WORK", "READY", "m", null, null, null)).getBody().motionCapture()).isFalse();
    }
}
