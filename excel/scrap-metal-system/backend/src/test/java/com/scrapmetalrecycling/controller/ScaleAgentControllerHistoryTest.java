package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.ScaleCommandQueue;
import com.scrapmetalrecycling.service.ScaleHistoryIngestService;
import com.scrapmetalrecycling.service.ScaleHistoryRecorder;
import com.scrapmetalrecycling.service.ScaleReadingHub;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

@DisplayName("秤の読数: 受け取った読数を履歴へ渡す")
class ScaleAgentControllerHistoryTest {
    @Test void 読数は履歴へ渡る() {
        ScaleHistoryRecorder history = mock(ScaleHistoryRecorder.class);
        ScaleAgentController c = new ScaleAgentController(new ScaleReadingHub(), mock(ScaleCommandQueue.class), history, mock(ScaleHistoryIngestService.class));
        c.reading(new ScaleAgentController.ReadingRequest("truck", new BigDecimal("5620"), true, "office", null));
        verify(history).observe(argThat(r -> "truck".equals(r.source()) && r.value().compareTo(new BigDecimal("5620")) == 0));
    }
}
