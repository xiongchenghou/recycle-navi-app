package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.*;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 官网公開価格の編制と発布（C2）。
 *
 * <h2>権限は二層</h2>
 * <p>クラスに {@code @RequireRole("ADMIN")} を付ける（メニュー／ルート／API の三層を揃える F6 の規則）。
 * その上で<b>発布に関わる操作は服务端で {@code PRICE_PUBLISH} capability も確かめる</b>
 * —— ADMIN は capability を自動的には含意しない（契約 PPS-DEC-010）。
 * 状態の閲覧と差異の読み取りは ADMIN だけで通す（見るだけなら発布権限は要らない）。</p>
 */
@RestController
@RequestMapping("/public-prices")
@RequireRole("ADMIN")
@RequiredArgsConstructor
public class PublicPriceController {

    private final PublicPriceDraftService drafts;
    private final PublicationPreviewService previews;
    private final PublicationConfirmService confirms;
    private final PublicationRevisionService revisions;
    private final WebsiteActiveStateService activeState;
    private final ShadowCandidateService shadows;
    private final PriceOutboxDispatcher dispatcher;
    private final CatalogPublisher publisher;
    private final CurrentActorService actors;

    /**
     * 画面の最上段に出す状態。<b>なぜ今は発布できないのか</b>をそのまま文字で返す。
     * 「押せないボタン」だけ見せて理由を書かないと、現場は原因を推測するしかなくなる。
     */
    @GetMapping("/status")
    public ResponseEntity<Map<String, Object>> status(HttpServletRequest request) {
        Map<String, Object> out = new LinkedHashMap<>();

        PublicPriceMappingStatus mapping = drafts.mappingStatus();
        out.put("mappingState", mapping.state());
        out.put("mappingVersion", mapping.mappingVersion());
        out.put("mappedItemCount", mapping.mappedItemCount());
        out.put("mappingBlocksRealDraft", !mapping.coversAllPublicItems());

        out.put("controlledPriceVersion", drafts.currentPriceVersion());

        // 官网の基線。取得できない理由も文字で返す（bootstrap 依存も含む）
        try {
            WebsiteActiveState state = activeState.requireBaseForFormalPublication();
            out.put("websiteReady", true);
            out.put("publisherEpoch", state.publisherEpoch());
            out.put("baseRevision", state.currentActiveRevision());
            out.put("baseChecksum", state.currentActiveChecksum());
            out.put("currentShadowEpoch", state.currentShadowEpoch());
            out.put("lastAcceptedSourceVersion", state.lastAcceptedSourceVersion());
        } catch (RuntimeException e) {
            out.put("websiteReady", false);
            out.put("websiteBlockedReason", e.getMessage());
        }

        PublicationHeadState head = revisions.peekHead();
        out.put("headEventId", head.currentEventId());
        out.put("headStatus", head.currentStatus());
        out.put("headRevision", head.currentRevision());
        out.put("busy", head.isBusy());

        out.put("publisherReadiness", publisher.readiness());
        out.put("dispatcherPaused", dispatcher.isPaused());
        out.put("outboxBacklog", dispatcher.pendingOrInflightCount());

        // 発布権限を持っているか（画面が導線を出し分けるため。判定自体は服务端で毎回やる）
        out.put("canPublish", actors.resolve(request)
                .map(a -> a.isAdmin() && a.has(com.scrapmetalrecycling.entity.OperatorCapability.PRICE_PUBLISH))
                .orElse(false));
        return ResponseEntity.ok(out);
    }

    /** 内部価格から完全 18 項の草稿を作る。<b>ここまで。自動では発布しない</b> */
    @PostMapping("/drafts")
    public ResponseEntity<PublicPriceCandidateView> createDraft(HttpServletRequest request) {
        actors.requirePublisher(request);
        return ResponseEntity.ok(drafts.generateDraft("order_ui", OffsetDateTime.now()));
    }

    /**
     * 完全 18 項の差異。<b>未終結の事象がある間も読める</b>
     * （契約 §2.1: 候補と差異は只読表示してよい）。
     */
    @GetMapping("/candidates/{candidateId}/diff")
    public ResponseEntity<List<PublicPriceDiffRow>> diff(@PathVariable String candidateId) {
        return ResponseEntity.ok(previews.diffAgainstActive(candidateId));
    }

    /** 提出可能な previewId を発行（10 分・同一 actor・head をロック） */
    @PostMapping("/candidates/{candidateId}/previews")
    public ResponseEntity<PublicationPreview> issuePreview(@PathVariable String candidateId,
                                                          HttpServletRequest request) {
        return ResponseEntity.ok(previews.issue(candidateId, actors.requirePublisher(request)));
    }

    /**
     * 確認して凍結する。受け取るのは<b>3 つだけ</b>。
     * 価格本文・candidate・base・actor・revision は受け取らない（契約 §2.2）。
     */
    @PostMapping("/publications")
    public ResponseEntity<PublicationConfirmService.PublicationResult> confirm(
            @RequestBody ConfirmRequest body, HttpServletRequest request) {
        return ResponseEntity.ok(confirms.confirm(
                body.previewId(), body.reason(), body.commandId(), actors.requirePublisher(request)));
    }

    /** 回滚できる過去の版（官网で実際に生きたものだけ） */
    @GetMapping("/rollback-targets")
    public ResponseEntity<List<PublicPriceDraftService.RollbackTarget>> rollbackTargets(
            @RequestParam(defaultValue = "20") int limit) {
        return ResponseEntity.ok(drafts.listRollbackTargets(Math.min(limit, 100)));
    }

    /** 回滚候補を作る。以後は通常と同じ preview → confirm を通る */
    @PostMapping("/rollback-candidates")
    public ResponseEntity<PublicPriceCandidateView> createRollbackCandidate(
            @RequestBody RollbackRequest body, HttpServletRequest request) {
        actors.requirePublisher(request);
        return ResponseEntity.ok(drafts.generateRollbackCandidate(body.targetRevision(), OffsetDateTime.now()));
    }

    /** 監査可能な欠番（放棄された予約）。理由つきで並ぶ */
    @GetMapping("/revision-gaps")
    public ResponseEntity<List<RevisionReservation>> revisionGaps() {
        return ResponseEntity.ok(revisions.findAuditGaps());
    }

    /**
     * active-state 問い合わせを Outbox に積む（Codex 審査 #4）。
     * 送るのは worker —— publisher が無効（既定）の間は 1 通も出ない。
     */
    @PostMapping("/state-queries")
    public ResponseEntity<Map<String, Object>> enqueueStateQuery(HttpServletRequest request) {
        CurrentActor actor = actors.requirePublisher(request);
        String outboxId = activeState.enqueueStateQuery(actor.loginCode());
        return ResponseEntity.ok(Map.of("outboxId", outboxId, "enqueued", true));
    }

    /**
     * shadow 候補を作って Outbox に積む（Codex 審査 #4）。
     * 官网が shadow を受け付けていなければ（epoch 未観測）ここで止まる。
     */
    @PostMapping("/shadow-candidates")
    public ResponseEntity<ShadowCandidateService.ShadowEnqueued> enqueueShadowCandidate(
            HttpServletRequest request) {
        CurrentActor actor = actors.requirePublisher(request);
        return ResponseEntity.ok(shadows.enqueueShadowCandidate(actor.loginCode()));
    }

    /** shadow 差異証拠の一覧（読み取り。ADMIN で足りる） */
    @GetMapping("/shadow-receipts")
    public ResponseEntity<List<Map<String, Object>>> shadowReceipts(
            @RequestParam(defaultValue = "20") int limit) {
        return ResponseEntity.ok(shadows.listReceipts(Math.min(limit, 100)));
    }

    /**
     * 401/403 等で停まった Outbox 行を再送列へ戻す（人手の再開。Codex 審査 #3）。
     * 鍵や権限を直した<b>後に</b>撃つ —— 自動では二度と再送されないのが仕様。
     */
    @PostMapping("/outbox/{outboxId}/retry")
    public ResponseEntity<Map<String, Object>> retryOutbox(@PathVariable String outboxId,
                                                           HttpServletRequest request) {
        CurrentActor actor = actors.requirePublisher(request);
        dispatcher.retryNow(outboxId, actor.loginCode());
        return ResponseEntity.ok(Map.of("outboxId", outboxId, "requeued", true));
    }

    /**
     * RECEIPT_ACCEPTED の投影後続照会 —— 同じ生バイトを<b>意図して</b>再送し、
     * 官网の公開投影が ready になったかを取り直す（契約 §6 / Codex 審査 #3）。
     */
    @PostMapping("/outbox/{outboxId}/projection-follow-up")
    public ResponseEntity<Map<String, Object>> projectionFollowUp(@PathVariable String outboxId,
                                                                  HttpServletRequest request) {
        CurrentActor actor = actors.requirePublisher(request);
        dispatcher.requestProjectionFollowUp(outboxId, actor.loginCode());
        return ResponseEntity.ok(Map.of("outboxId", outboxId, "requeued", true));
    }

    /** 確認命令。<b>これ以外のフィールドを増やしてはいけない</b> */
    public record ConfirmRequest(String previewId, String reason, String commandId) {
    }

    public record RollbackRequest(long targetRevision) {
    }
}
