package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.service.ScaleCommandQueue;
import com.scrapmetalrecycling.service.ScaleHistoryIngestService;
import com.scrapmetalrecycling.service.ScaleHistoryRecorder;
import com.scrapmetalrecycling.service.ScaleReadingHub;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.util.UUID;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

/**
 * 秤の常駐エージェント（樹莓派）向け（2.5 方案 v1・大王 2026-10-24）。
 *
 * <h2>認証</h2>
 * <p>{@code X-Scale-Key}（{@code JwtAuthFilter} が検証・鍵が未設定なら通路ごと 403）。JWT は持たない。
 * 対象は<b>この 5 本の完全一致だけ</b>（{@code JwtAuthFilter.SCALE_AGENT_PATHS}）。
 * <b>端点を足すときはあちらにフルパスを 1 行足す</b>。</p>
 *
 * <p>樹莓派は値が変わったとき（最多 5 回/秒）と 1 秒ごとの心跳で {@code /reading} を叩く。
 * 開関（{@code scale_settings}）が OFF でも受け取る —— 画面にも取り入れの控えにも出ない。
 * 秤に載った事実だけは開関と関係なく履歴へ残す（{@link ScaleHistoryRecorder}・裁定 229〔仮番〕）。</p>
 */
@RestController
@RequestMapping("/scale-agent")
@AgentChannelOnly("scaleAgentChannel")
public class ScaleAgentController {
    private static final int MAX_BATCH_ROWS = 1000;
    private final ScaleReadingHub hub;
    private final ScaleCommandQueue commands;
    private final ScaleHistoryRecorder history;
    private final ScaleHistoryIngestService journal;

    public ScaleAgentController(ScaleReadingHub hub, ScaleCommandQueue commands, ScaleHistoryRecorder history,
                                ScaleHistoryIngestService journal) {
        this.journal = journal;
        this.hub = hub;
        this.commands = commands;
        this.history = history;
    }

    /** {@code value} は kg。{@code stable} は樹莓派の判定（約 1 秒同じ値） */
    public record ReadingRequest(String source, BigDecimal value, Boolean stable, String agentId, Boolean journaled) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record ReadingResponse(long seq) {}

    @PostMapping("/reading")
    public ReadingResponse reading(@RequestBody ReadingRequest req) {
        if (req == null || req.value() == null || req.stable() == null || !ScaleReadingHub.SOURCES.contains(req.source())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / value / stable が必要です");
        }
        // 秤の表示は 6 桁まで。桁違いの値（読み違いの帧）は受け取らない
        if (req.value().abs().compareTo(new BigDecimal("1000000")) >= 0 || req.value().scale() > 3) {
            throw new ResponseStatusException(BAD_REQUEST, "value の範囲外です");
        }
        String agent = req.agentId() == null ? null : req.agentId().substring(0, Math.min(64, req.agentId().length()));
        ScaleReadingHub.Reading reading = hub.report(req.source(), req.value(), req.stable(), agent);
        // 代理が手元に残して /history-batch で送るなら、ここで畳むと同じ車が 2 行になる
        if (!Boolean.TRUE.equals(req.journaled())) history.observe(reading);
        return new ReadingResponse(reading.seq());
    }

    public record PortStatusRequest(String source, String state, String port, String agentId) {}

    /**
     * 秤の横の機械が線の口を探している・見つからないことを知らせる（11-09・USB の差し口を替えて COM 番号が変わった件）。
     * 開単頁の秤の帯は「未接続」でなく理由を言える。旧版の機械は送ってこない（それでも何も壊れない）
     */
    @PostMapping("/port-status")
    public ResponseEntity<Void> portStatus(@RequestBody PortStatusRequest req) {
        if (req == null || !ScaleReadingHub.SOURCES.contains(req.source()) || req.state() == null
                || !ScaleReadingHub.PORT_STATES.contains(req.state())) {
            throw new ResponseStatusException(BAD_REQUEST, "source / state が必要です");
        }
        String port = req.port() == null ? null : req.port().substring(0, Math.min(16, req.port().length()));
        hub.reportPort(req.source(), req.state(), port);
        return ResponseEntity.noContent().build();
    }

    /** 秤の横の機械が手元に残した記録。何度送られても 1 行（{@link ScaleHistoryIngestService}） */
    @PostMapping("/history-batch")
    public ScaleHistoryIngestService.Result historyBatch(@RequestBody ScaleHistoryIngestService.Batch req) {
        if (req == null || req.agentUuid() == null || req.agentUuid().isBlank() || req.agentUuid().length() > 40 || req.agentNowMs() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "agentUuid / agentNowMs が必要です");
        }
        int rows = (req.events() == null ? 0 : req.events().size()) + (req.spans() == null ? 0 : req.spans().size())
                + (req.curves() == null ? 0 : req.curves().size());
        if (rows > MAX_BATCH_ROWS) throw new ResponseStatusException(BAD_REQUEST, "1 便の行数が多すぎます");
        return journal.ingest(req);
    }

    public record CommandsRequest(String source) {}

    @PostMapping("/commands")
    public DeferredResult<ResponseEntity<ScaleCommandQueue.AgentWork>> commands(@RequestBody CommandsRequest req) {
        if (req == null || !ScaleReadingHub.SOURCES.contains(req.source())) {
            throw new ResponseStatusException(BAD_REQUEST, "source が必要です");
        }
        return commands.awaitWork(req.source());
    }

    public record CommandResultRequest(UUID id, Boolean ok, String detail) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record CommandResultResponse(boolean accepted) {}

    @PostMapping("/command-result")
    public CommandResultResponse commandResult(@RequestBody CommandResultRequest req) {
        if (req == null || req.id() == null || req.ok() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "id / ok が必要です");
        }
        return new CommandResultResponse(commands.complete(req.id(), req.ok(), req.detail()));
    }
}
