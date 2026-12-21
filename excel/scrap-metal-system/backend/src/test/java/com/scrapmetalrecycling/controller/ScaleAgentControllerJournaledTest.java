package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.ScaleCommandQueue;
import com.scrapmetalrecycling.service.ScaleHistoryIngestService;
import com.scrapmetalrecycling.service.ScaleHistoryRecorder;
import com.scrapmetalrecycling.service.ScaleReadingHub;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

@DisplayName("秤の読数: 手元に残す代理の読数はサーバで畳まない")
class ScaleAgentControllerJournaledTest {
    private final ScaleHistoryRecorder history = mock(ScaleHistoryRecorder.class);
    private final ScaleHistoryIngestService journal = mock(ScaleHistoryIngestService.class);
    private final ScaleAgentController c = new ScaleAgentController(
            new ScaleReadingHub(), mock(ScaleCommandQueue.class), history, journal);

    private static ScaleAgentController.ReadingRequest reading(Boolean journaled) {
        return new ScaleAgentController.ReadingRequest("truck", new BigDecimal("5620"), true, "office", journaled);
    }

    @Test void 手元に残す代理はサーバで畳まない() {
        c.reading(reading(true));
        verify(history, never()).observe(any());
    }

    @Test void 古い代理は今までどおりサーバで畳む() {
        c.reading(reading(null));
        verify(history).observe(any());
    }

    @Test void 記録の便は番号が無いと断り_多すぎる便も断る() {
        assertThatThrownBy(() -> c.historyBatch(new ScaleHistoryIngestService.Batch(" ", "o", 1L, 0, null, List.of(), List.of(), List.of(), null)))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> c.historyBatch(new ScaleHistoryIngestService.Batch("a", "o", 1L, 0, null,
                Collections.nCopies(1001, null), List.of(), List.of(), null))).isInstanceOf(ResponseStatusException.class);
    }
}
