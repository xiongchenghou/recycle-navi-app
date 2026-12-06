package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.service.YardAgentHeartbeatService;
import com.scrapmetalrecycling.service.YardImagePayload;
import com.scrapmetalrecycling.service.YardVehicleEventService;
import com.scrapmetalrecycling.service.YardVehicleReadService;
import com.scrapmetalrecycling.service.YardWaitingSnapshotService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 来場カメラの常駐エージェント向け（V80）。
 *
 * <h2>認証</h2>
 * <p>{@code X-Yard-Key}（{@code JwtAuthFilter} が検証）。JWT は持たない。
 * 対象は<b>この 3 本の完全一致だけ</b>で、<b>前方一致は 1 つも無い</b> ——
 * スキャナ側は job id のために {@code /scanner-agent/jobs/} を前方一致にしていて、
 * その Javadoc 自身が「配下に画面用の端点を足すと共有鍵だけで通る」と警告している。
 * こちらは id を URL に持たない設計なので、その穴を最初から作らない。
 * <b>端点を足すときは {@code JwtAuthFilter.YARD_AGENT_PATHS} にフルパスを 1 行足す。</b></p>
 *
 * <p>ブラウザ向けの {@code /yard/**} は別のコントローラで、あちらは JWT + ロールで守る。</p>
 *
 * <h2>応答の形</h2>
 * <p>{@code @JsonInclude(ALWAYS)} —— このアプリは
 * {@code spring.jackson.default-property-inclusion=non_null} なので、既定では
 * <b>null や false の鍵が応答から丸ごと消える</b>。エージェントが
 * {@code capReached} を「鍵が無い＝まだ余裕がある」と読むか
 * 「鍵が無い＝形が違う」と読むかは実装依存なので、<b>常に在る</b>ことを保証する。
 * V74 の {@code /scanner-agent/poll} が同じ理由で同じ注釈を持つ。</p>
 */
@RestController
@RequestMapping("/yard-agent")
@AgentChannelOnly("yardAgentChannel")
public class YardAgentController {

    private final YardAgentHeartbeatService heartbeats;
    private final YardVehicleEventService events;
    private final YardWaitingSnapshotService waiting;
    private final YardVehicleReadService reads;

    public YardAgentController(YardAgentHeartbeatService heartbeats,
                               YardVehicleEventService events,
                               YardWaitingSnapshotService waiting,
                               YardVehicleReadService reads) {
        this.heartbeats = heartbeats;
        this.events = events;
        this.waiting = waiting;
        this.reads = reads;
    }

    // ───────────────────────── 心跳 ─────────────────────────

    public record HeartbeatRequest(String agentId, String agentVersion, String cameraId,
                                   String zone, String cameraStatus, String cameraModel,
                                   String detail, String waitingRect, Double sharpnessRatio) {}

    /**
     * @param captureRequested 将来「今すぐ 1 枚撮って」を後端から頼むための席。
     *                         <b>いまは常に false</b> —— 席だけ先に作っておくのは、
     *                         後から鍵が増えるとエージェントの版を上げないと読めないため。
     */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record HeartbeatResponse(LocalDateTime receivedAt, boolean captureRequested, boolean motionCapture) {}

    /**
     * 代理が「動きで撮る」か（app.yard.agent.motion-capture・大王 2026-11-30「不用无条件定时拍摄」「必须后台静默操作」）。
     * 心跳の答えで伝えるので、事務所 PC の設定を触らずに止め・戻しができる。旧い代理はこの席を読まない
     */
    @Value("${app.yard.agent.motion-capture:true}")
    private boolean motionCapture = true;

    @PostMapping("/heartbeat")
    public ResponseEntity<HeartbeatResponse> heartbeat(@RequestBody HeartbeatRequest req) {
        LocalDateTime at = heartbeats.beat(req.agentId(), req.agentVersion(), req.cameraId(),
                req.zone(), req.cameraStatus(), req.cameraModel(), req.detail(),
                req.waitingRect(), req.sharpnessRatio());
        return ResponseEntity.ok(new HeartbeatResponse(at, false, motionCapture));
    }

    // ───────────────────── 作業位のイベント ─────────────────────

    public record FramePayload(int position, String mime, String imageBase64,
                               String thumbMime, String thumbBase64,
                               Integer width, Integer height, Double sharpness) {}

    public record EventRequest(String eventKey, String agentId, String cameraId, String zone,
                               LocalDateTime capturedAt, String source, Boolean lowLight,
                               String motionJson, String roiRect, List<FramePayload> frames) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record EventResponse(long eventId, boolean duplicate) {}

    @PostMapping("/events")
    public ResponseEntity<EventResponse> event(@RequestBody EventRequest req) {
        List<YardVehicleEventService.FrameInput> frames = req.frames() == null ? List.of()
                : req.frames().stream().map(f -> new YardVehicleEventService.FrameInput(
                        f.position(),
                        YardImagePayload.ofImage("frames[" + f.position() + "].image",
                                f.mime(), f.imageBase64()),
                        YardImagePayload.ofThumb("frames[" + f.position() + "].thumb",
                                f.thumbMime(), f.thumbBase64()),
                        f.width(), f.height(), f.sharpness())).toList();

        YardVehicleEventService.Ingested result = events.ingest(
                req.eventKey(), req.agentId(), req.cameraId(), req.zone(), req.capturedAt(),
                Boolean.TRUE.equals(req.lowLight()), req.motionJson(), req.roiRect(),
                req.source(), frames);
        // ナンバーの読み取りは、受け取りがコミットした<b>後</b>に列へ載せるだけ（ここは待たない）。
        // 再送（duplicate）は載せない —— 1 回目がもう読んでいる。読み取りが切なら何もしない。
        if (!result.duplicate()) reads.submit(result.eventId());
        return ResponseEntity.ok(new EventResponse(result.eventId(), result.duplicate()));
    }

    // ───────────────────── 待機エリアのスナップ ─────────────────────

    public record WaitingRequest(String snapshotKey, String agentId, String cameraId, String zone,
                                 LocalDateTime capturedAt, String triggerKind, String waitingRect,
                                 Integer changedBlocks, Boolean motionBlur,
                                 String mime, String imageBase64,
                                 String thumbMime, String thumbBase64,
                                 Integer width, Integer height) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record WaitingResponse(long snapshotId, boolean duplicate, boolean capReached) {}

    @PostMapping("/waiting")
    public ResponseEntity<WaitingResponse> waiting(@RequestBody WaitingRequest req) {
        YardWaitingSnapshotService.Ingested result = waiting.ingest(
                req.snapshotKey(), req.agentId(), req.cameraId(), req.zone(), req.capturedAt(),
                req.triggerKind(), req.waitingRect(), req.changedBlocks(),
                Boolean.TRUE.equals(req.motionBlur()),
                YardImagePayload.ofImage("image", req.mime(), req.imageBase64()),
                YardImagePayload.ofThumb("thumb", req.thumbMime(), req.thumbBase64()),
                req.width(), req.height());
        return ResponseEntity.ok(
                new WaitingResponse(result.snapshotId(), result.duplicate(), result.capReached()));
    }
}
