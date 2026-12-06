package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.ScaleCommandQueue;
import com.scrapmetalrecycling.service.ScaleHistoryIngestService;
import com.scrapmetalrecycling.service.ScaleHistoryRecorder;
import com.scrapmetalrecycling.service.ScaleReadingHub;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

@DisplayName("秤の線の口の知らせ（11-09 COM3→COM4）")
class ScaleAgentPortStatusTest {
    private final ScaleReadingHub hub = new ScaleReadingHub();
    private final ScaleAgentController c = new ScaleAgentController(
            hub, mock(ScaleCommandQueue.class), mock(ScaleHistoryRecorder.class), mock(ScaleHistoryIngestService.class));

    @Test void 探している知らせを受けて画面の理由になる() {
        assertThat(c.portStatus(new ScaleAgentController.PortStatusRequest("truck", "SEARCHING", "COM3", "office")).getStatusCode().value())
                .isEqualTo(204);
        assertThat(hub.lineState("truck", hub.now())).isEqualTo("SEARCHING");
        c.portStatus(new ScaleAgentController.PortStatusRequest("truck", "NOT_FOUND", null, "office"));
        assertThat(hub.lineState("truck", hub.now())).isEqualTo("NOT_FOUND");
        assertThat(hub.lineState("small", hub.now())).as("別の秤には移らない").isNull();
    }

    @Test void 知らない状態や秤は断る() {
        assertThatThrownBy(() -> c.portStatus(new ScaleAgentController.PortStatusRequest("truck", "BROKEN", null, "o")))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> c.portStatus(new ScaleAgentController.PortStatusRequest("forklift", "SEARCHING", null, "o")))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> c.portStatus(null)).isInstanceOf(ResponseStatusException.class);
    }
}
