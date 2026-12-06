package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.CounterIntakeOcrViewService;
import com.scrapmetalrecycling.service.IdDocumentIntakeTriageService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RequestParam;

import java.util.List;
import java.util.UUID;

/**
 * 顧客がまだ決まっていない身分証の写し＝<b>預かり</b>の入口（V77）。
 *
 * <h2>この URL でなければならない理由</h2>
 * <ul>
 *   <li>🔴 <b>{@code /scanner-agent/} の下に置かない。</b>{@code JwtAuthFilter} が
 *       {@code /scanner-agent/jobs/} を<b>前方一致</b>で共有鍵チャネルに載せるので、
 *       そこへ画面向けの端点を足すと <b>JWT もロールも効かなくなる</b>
 *       （フィルタ自身がその注意書きを持っている）。</li>
 *   <li><b>{@code /customers/&#123;id&#125;/} の下にも置けない。</b>この段階では顧客がまだ
 *       決まっていない —— 置き場所が無いから預かるのであって、便宜上どれかの顧客に
 *       ぶら下げると「顧客 0 番」のような嘘の親を作ることになる。</li>
 * </ul>
 *
 * <p>紐付け（預かり → 顧客）だけは顧客が決まった後の操作なので、
 * {@code POST /customers/&#123;id&#125;/id-document/attach} 側に置いてある。</p>
 *
 * <h2>権限</h2>
 * <p>一覧・取り込み・スキャン依頼は<b>ログインしていれば誰でも</b>（受付は現場の仕事）。
 * <b>画像閲覧は両ロール、削除だけ ADMIN</b>。DB の現在の担当者を再確認し、閲覧も監査する。</p>
 */
@RestController
@RequestMapping("/id-document-intake")
public class CustomerIdDocumentIntakeController {

    private final CustomerIdDocumentIntakeService service;
    private final CustomerIdScanJobService scanJobs;
    private final CurrentActorService actors;
    private final CounterIntakeOcrViewService ocrView;
    private final IdDocumentIntakeTriageService triage;

    public CustomerIdDocumentIntakeController(CustomerIdDocumentIntakeService service,
                                              CustomerIdScanJobService scanJobs,
                                              CurrentActorService actors, CounterIntakeOcrViewService ocrView,
                                              IdDocumentIntakeTriageService triage) {
        this.service = service;
        this.scanJobs = scanJobs;
        this.actors = actors;
        this.ocrView = ocrView;
        this.triage = triage;
    }

    // ================================================================
    // 預かりそのもの
    // ================================================================

    /** まだ紐付いていない預かりの一覧。<b>画像もサムネイルも返さない</b> */
    @GetMapping
    public ResponseEntity<List<CustomerIdDocumentIntakeService.IntakeSummary>> list(
            HttpServletRequest request) {
        actors.requireActor(request);
        return ResponseEntity.ok(service.listPending());
    }

    /**
     * 顧客管理の「登録が必要な身分証の写し」（大王 2026-10-30・D 草稿 v1）。
     * <b>人が手を動かす写しだけ</b>を理由付きで返し、機械に任せる物は数だけ。一覧と同じく画像は返さない。
     */
    @GetMapping("/triage")
    public ResponseEntity<IdDocumentIntakeTriageService.TriageView> triage(HttpServletRequest request) {
        actors.requireActor(request);
        return ResponseEntity.ok(triage.triage());
    }

    /**
     * 夜の整理を今 1 回走らせる。ADMIN のみ。<b>{@code dryRun} の既定は true</b>（件数を見てから本番を押す）。
     * 自動の夜間実行は開関 {@code app.id-document.intake.sweep.enabled}（既定 false）。
     */
    @PostMapping("/sweep")
    @RequireRole("ADMIN")
    public ResponseEntity<IdDocumentIntakeTriageService.SweepResult> sweep(
            @RequestParam(defaultValue = "true") boolean dryRun, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok(triage.sweep(dryRun, actor));
    }

    /**
     * 宙に浮いた写しの一覧（<b>渡せない物も理由付きで</b>）。ADMIN のみ。
     *
     * <p>2026-09-17〜18、移し先の CHECK に 'COUNTER' が無くて移送が毎回落ち、
     * 19 件が宙に浮いた（V106 で修正）。<b>直っても積み残しを拾う道が無かった</b>。</p>
     */
    @GetMapping("/stranded")
    @RequireRole("ADMIN")
    public ResponseEntity<List<CustomerIdDocumentIntakeService.StrandedSummary>> stranded(
            HttpServletRequest request) {
        actors.requireActor(request);
        return ResponseEntity.ok(service.listStranded());
    }

    /**
     * 選んだ写しを顧客へ渡し直す。ADMIN のみ。
     *
     * <p>⚠️ <b>1 件ずつ独立</b>。落ちた物は理由を返し、残りは続ける。</p>
     *
     * <p>🔴 <code>forceReason</code> が在ると、<b>受付が取消・期限切れ</b>の写しも
     * 押し切って渡す（大王裁定 2026-09-18「拦住一个人，就得告诉他接下来怎么办」）。
     * 越えられるのはそれだけで、<b>宛先が無い・既に渡っている・読み取り未了は理由書でも通らない</b>。
     * 押し切った行は監査に <code>FORCE_ATTACH</code> と理由書が残る（V110）。</p>
     */
    @PostMapping("/stranded/hand-over")
    @RequireRole("ADMIN")
    public ResponseEntity<List<CustomerIdDocumentIntakeService.HandOverOutcome>> handOverStranded(
            @RequestBody HandOverStrandedRequest body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok(
                service.handOverStranded(body.intakeIds(), body.forceReason(), actor));
    }

    /**
     * @param intakeIds   拾い直す写しの id
     * @param forceReason 押し切るときの理由書。<b>普通に拾うときは null</b>
     */
    public record HandOverStrandedRequest(List<Long> intakeIds, String forceReason) {}

    /** 画面から選んだ写真を顧客未定のまま預ける（複合機が壊れている日の逃げ道） */
    @PostMapping
    public ResponseEntity<IntakeCreated> upload(@RequestBody UploadRequest body,
                                                HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        long id = service.save(body.plateNo(), body.side(), body.mime(), body.imageBase64(),
                body.docType(), CustomerIdDocumentService.SOURCE_UPLOAD, actor, null);
        return ResponseEntity.ok(new IntakeCreated(id));
    }

    /**
     * 預かりの画像そのもの。ログイン中の両ロール + DB の現在の操作員 + 閲覧監査。
     *
     * <p>顧客側と同じく、閲覧は両ロール、削除は ADMIN のまま。</p>
     *
     * <p>{@code Cache-Control: no-store}（2026-10-10 取引履歴の拡大で使うので付けた）。顧客側の画像端点は
     * 付けていたのにここだけ漏れていた —— 個人情報の画像をブラウザ・中継のキャッシュに残させない。</p>
     */
    @GetMapping("/{intakeId}/image")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<CustomerIdDocumentService.StoredImage> image(
            @PathVariable Long intakeId, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.image(intakeId, actor));
    }

    /** 預かりを消す。<b>ADMIN 二重門</b>（大王の裁定「削除はオーナーのみ」） */
    @DeleteMapping("/{intakeId}")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> delete(@PathVariable Long intakeId, HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        service.delete(intakeId, actor);
        return ResponseEntity.noContent().build();
    }

    public record BulkDeleteBody(List<Long> intakeIds) {}

    /**
     * まとめて消す（大王の指摘 2026-09-19「为什么不能批量操作呢」）。
     *
     * <p>🔴 <b>DELETE ではなく POST</b> —— 本文で id の一覧を渡すため。
     * DELETE に本文を付けると通らない中継が居る。</p>
     *
     * <p>⚠️ 画面は<b>消す中身を一覧で見せてから</b>ここを呼ぶこと。
     * 「27 件を削除しますか？」だけの確認は、2026-09-19 に実際に
     * <b>本物のお客様 1 件を巻き込んで</b>消している。</p>
     */
    @PostMapping("/bulk-delete")
    @RequireRole("ADMIN")
    public ResponseEntity<CustomerIdDocumentIntakeService.BulkDeleteResult> bulkDelete(
            @RequestBody BulkDeleteBody body, HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        return ResponseEntity.ok(service.deleteAll(
                body == null ? List.of() : body.intakeIds(), actor));
    }

    // ================================================================
    // 顧客未定のスキャン作業
    // ================================================================

    /**
     * 顧客が決まる前に複合機を動かす。
     *
     * <p>返すのは顧客側と同じ {@code ScanJobView} —— 画面が同じ部品で輪詢できるように。</p>
     */
    @PostMapping("/scan-jobs")
    public ResponseEntity<CustomerIdScanJobService.ScanJobView> requestScan(
            @RequestBody ScanRequest body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        long jobId = scanJobs.request(null, body.plateNo(), body.side(),
                CustomerIdScanJobService.ScanJobMode.resolve(body.mode(), body.printCopy()),
                actor);
        return ResponseEntity.ok(scanJobs.get(null, jobId));
    }

    /** 1.5 秒ごとの輪詢。<b>顧客未定の作業だけが見える</b>（サービス側が述語で絞る） */
    @GetMapping("/scan-jobs/{jobId}")
    public ResponseEntity<CustomerIdScanJobService.ScanJobView> scanJob(
            @PathVariable Long jobId, HttpServletRequest request) {
        actors.requireActor(request);
        return ResponseEntity.ok(scanJobs.get(null, jobId));
    }

    @PostMapping("/scan-jobs/{jobId}/cancel")
    public ResponseEntity<Void> cancelScan(@PathVariable Long jobId, HttpServletRequest request) {
        actors.requireActor(request);
        scanJobs.cancel(null, jobId);
        return ResponseEntity.noContent().build();
    }

    // ================================================================
    // 本文の形
    // ================================================================

    public record UploadRequest(String plateNo, String side, String mime, String imageBase64,
                                String docType) {
    }

    public record ScanRequest(String plateNo, String side, String mode, Boolean printCopy) {
    }

    public record IntakeCreated(long intakeId) {
    }
    @GetMapping("/{intakeId}/ocr")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterIntakeOcrViewService.View ocr(@PathVariable Long intakeId, @RequestParam UUID sessionId,
            @RequestParam(required=false) String expectedSha256, HttpServletRequest request) {
        return ocrView.read(intakeId,sessionId,expectedSha256,actors.requireActor(request));
    }

    public record OcrRetryRequest(UUID sessionId,String expectedSha256) {}
    @PostMapping("/{intakeId}/ocr/retry")
    @RequireRole({"ADMIN", "OPERATOR"})
    public CounterIntakeOcrViewService.View retryOcr(@PathVariable Long intakeId,@RequestBody OcrRetryRequest body,
            HttpServletRequest request) {
        return ocrView.retry(intakeId,body.sessionId(),body.expectedSha256(),actors.requireActor(request));
    }
}
