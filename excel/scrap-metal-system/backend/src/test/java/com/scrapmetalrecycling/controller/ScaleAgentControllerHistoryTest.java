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

    @Test void 一便の行数の上限には曲線も数える() {
        ScaleHistoryIngestService ingest = mock(ScaleHistoryIngestService.class);
        ScaleAgentController c = new ScaleAgentController(new ScaleReadingHub(), mock(ScaleCommandQueue.class), mock(ScaleHistoryRecorder.class), ingest);
        var span = new ScaleHistoryIngestService.SpanRow(1L, "truck", 1L, 2L);
        var curve = new ScaleHistoryIngestService.CurveRow(1L, "truck", 1L, 2L, List.of());
        var full = batch(Collections.nCopies(999, span), List.of(curve));
        c.historyBatch(full);
        verify(ingest).ingest(full);
        assertThatThrownBy(() -> c.historyBatch(batch(Collections.nCopies(999, span), List.of(curve, curve))))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("行数");
    }

    private static ScaleHistoryIngestService.Batch batch(List<ScaleHistoryIngestService.SpanRow> spans, List<ScaleHistoryIngestService.CurveRow> curves) {
        return new ScaleHistoryIngestService.Batch("u", "office", 1L, 0, 0L, null, spans, null, curves);
    }
}
