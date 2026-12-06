package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.util.IdImageThumbnailer;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.Base64;
import java.util.Map;

/**
 * 顧客の身分証（運転免許証）写し（V74）。
 *
 * <h2>権限の口径</h2>
 * <p>2026-09-05 裁定: 画像閲覧はログイン中の ADMIN・OPERATOR、削除は ADMIN。
 * どちらも DB の現在の操作員を確認する。閲覧監査が書けなければ画像は返さない。
 * 顧客管理・取引履歴・売掛金で同じ閲覧規則を使う。</p>
 */
@RestController
@RequestMapping("/customers/{customerId}/id-document")
@RequiredArgsConstructor
public class CustomerIdDocumentController {

    private final CustomerIdDocumentService service;
    private final CustomerIdScanJobService scanJobs;
    /** 預かり → 顧客の紐付け（V77）。預かりの一覧・取り込み・削除は別の口が持つ */
    private final CustomerIdDocumentIntakeService intake;
    private final CurrentActorService actors;

    /** 展開の予算（OCR・取引履歴の小図と同じ値）。素の {@code new} で組む試験でも効くよう初期値を持たせる */
    @org.springframework.beans.factory.annotation.Value("${app.id-document.ocr.max-decoded-pixels:20000000}")
    private long maxDecodedPixels = 20_000_000L;

    // ================================================================
    // 状態と標記
    // ================================================================

    @GetMapping
    public ResponseEntity<CustomerIdDocumentService.IdDocumentStatus> status(
            @PathVariable Long customerId,
            /* 法人の担当者を指すと、その人の証件セットを返す（BOARD #32）。無ければ顧客本人の写し */
            @org.springframework.web.bind.annotation.RequestParam(required = false) Long contactId) {
        return ResponseEntity.ok(service.status(customerId, contactId));
    }

    @PutMapping("/mark")
    public ResponseEntity<CustomerIdDocumentService.IdDocumentStatus> mark(
            @PathVariable Long customerId,
            @RequestBody MarkRequest body,
            HttpServletRequest request) {
        service.mark(customerId, Boolean.TRUE.equals(body.copied()), body.docType(), actor(request));
        return ResponseEntity.ok(service.status(customerId));
    }

    // ================================================================
    // 画像
    // ================================================================

    @PutMapping("/{side}")
    public ResponseEntity<Map<String, Object>> upload(
            @PathVariable Long customerId,
            @PathVariable String side,
            @RequestBody UploadRequest body,
            HttpServletRequest request) {
        long documentId = service.save(customerId, side, body.mime(), body.imageBase64(),
                body.docType(), CustomerIdDocumentService.SOURCE_UPLOAD, actor(request), null);
        return ResponseEntity.ok(Map.of("documentId", documentId));
    }

    /** 両ロールの閲覧を監査する。削除の権限とは独立。 */
    @GetMapping("/{side}/image")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ResponseEntity<CustomerIdDocumentService.StoredImage> image(
            @PathVariable Long customerId,
            @PathVariable String side,
            @org.springframework.web.bind.annotation.RequestParam(required = false) Long contactId,
            @RequestParam(required = false, defaultValue = "false") boolean thumb,
            HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        var image = contactId == null ? service.image(customerId, side, actor)
                : service.image(customerId, side, actor, contactId);
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(thumb ? shrink(image) : image);
    }

    /**
     * 候補行の小図（大王 2026-10-15「点候选慢」）。原図は平均 335KB・最大 774KB（本番実測）で、
     * 車号 3288 の候補を開くと 6 枚・約 2.2MB を取りに行っていた。表示枠は 120×78 なので長辺
     * {@value IdImageThumbnailer#CANDIDATE_EDGE_PIXELS}px に縮める。閲覧監査は原図と同じく 1 行書く（上の
     * {@code service.image} が書く）。縮められない画像は原図のまま返す —— 小図が作れないことで顔が見えなくなる方が困る。
     */
    private CustomerIdDocumentService.StoredImage shrink(CustomerIdDocumentService.StoredImage image) {
        try {
            var small = IdImageThumbnailer.make(Base64.getDecoder().decode(image.imageBase64()), maxDecodedPixels,
                    IdImageThumbnailer.CANDIDATE_EDGE_PIXELS);
            return small == null ? image : new CustomerIdDocumentService.StoredImage(IdImageThumbnailer.MIME, small.base64());
        } catch (IllegalArgumentException e) {
            return image;
        }
    }

    /** <b>ADMIN のみ。</b> 画像を消しても「写しを取った」標記は残る */
    @DeleteMapping("/{side}")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> deleteImage(
            @PathVariable Long customerId,
            @PathVariable String side,
            @RequestParam(required = false) Long contactId,
            HttpServletRequest request) {
        CurrentActor actor = actors.requireAdmin(request);
        service.delete(customerId, side, actor, contactId);
        return ResponseEntity.noContent().build();
    }

    // ================================================================
    // OCR
    // ================================================================

    @GetMapping("/{side}/ocr")
    public ResponseEntity<CustomerIdDocumentService.OcrView> ocr(
            @PathVariable Long customerId,
            @PathVariable String side,
            @RequestParam(required = false) Long contactId) {
        return ResponseEntity.ok(service.ocrView(customerId, side, contactId));
    }

    @PostMapping("/{side}/ocr/apply")
    public ResponseEntity<Void> applyOcr(
            @PathVariable Long customerId,
            @PathVariable String side,
            @RequestParam(required = false) Long contactId,
            @RequestBody ApplyOcrRequest body,
            HttpServletRequest request) {
        service.applyOcr(customerId, side, body.name(), body.address(), body.birthDate(),
                body.docNo(), actor(request), contactId);
        return ResponseEntity.noContent().build();
    }

    /**
     * 🔴 <b>証件の内容を、客の口頭同意のもとで「申告」として顧客主档へ転記する</b>（裁定 14-2・V97）。
     *
     * <p>{@code /ocr/apply}（証件セットへ書く・対外に出さない）とは<b>別の端点</b>。
     * 同じ値でも、機械が黙って書いたら漏洩、人が同意を取って書いたら申告 ——
     * 監査も別の語（{@code TRANSCRIBE}）で残る。</p>
     *
     * <p>⚠️ 本文で受け取るのは<b>どの項目を採るかの真偽値だけ</b>。値を受け取ると、
     * この端点が任意の文字列を主档へ書く口になる。</p>
     *
     * <p>⚠️ {@code side} を取らない —— 転記するのは<b>証件セットとして確定した値</b>
     * （表裏を突き合わせた結果。住所は裏優先）であって、特定の面の読みではない。</p>
     */
    @PostMapping("/transcribe")
    public ResponseEntity<Void> transcribe(
            @PathVariable Long customerId,
            @RequestBody TranscribeRequest body,
            HttpServletRequest request) {
        service.transcribeAsDeclared(customerId,
                Boolean.TRUE.equals(body.takeName()),
                Boolean.TRUE.equals(body.takeAddress()),
                Boolean.TRUE.equals(body.takeBirthDate()),
                actor(request));
        return ResponseEntity.noContent().build();
    }

    /** どの項目を転記するか。<b>値は持たない</b>（値は後端が証件セットから読む）。 */
    public record TranscribeRequest(Boolean takeName, Boolean takeAddress, Boolean takeBirthDate) {}

    // ================================================================
    // 複合機スキャン
    // ================================================================

    /**
     * スキャンを依頼する。応答は<b>照会と同じ {@code ScanJobView}</b>。
     *
     * <p>⚠️ ここで {@code {"jobId": N}} のような別の形を返さないこと。
     * 前端は作成の応答をそのまま「今の依頼」として持ち、その {@code id} で
     * {@code GET …/scan-jobs/{id}} をポーリングする。別名で返すと {@code id} が
     * {@code undefined} になり、{@code /scan-jobs/undefined} を叩き続けて 400 を貰い、
     * <b>ワンクリックのスキャンが画面上で永久に「読み取り中」のまま死ぬ</b>
     * （2026-09-03 に実サーバで観測）。作成と照会で<b>同じメソッドを通す</b>ことで、
     * 2 つの形が将来ずれることを構造的に防ぐ。</p>
     */
    @PostMapping("/scan-jobs")
    public ResponseEntity<CustomerIdScanJobService.ScanJobView> requestScan(
            @PathVariable Long customerId,
            @RequestBody ScanRequest body,
            HttpServletRequest request) {
        // 車号は渡さない —— この口は顧客が既に決まっている経路で、車号は顧客マスタ側に在る。
        // 車号を手掛かりにするのは顧客未定の預かり（CustomerIdDocumentIntakeController）だけ
        long jobId = scanJobs.request(customerId, null, body.side(),
                CustomerIdScanJobService.ScanJobMode.resolve(body.mode(), body.printCopy()),
                actor(request));
        return ResponseEntity.ok(scanJobs.get(customerId, jobId));
    }

    @GetMapping("/scan-jobs/{jobId}")
    public ResponseEntity<CustomerIdScanJobService.ScanJobView> scanJob(
            @PathVariable Long customerId,
            @PathVariable Long jobId) {
        return ResponseEntity.ok(scanJobs.get(customerId, jobId));
    }

    @PostMapping("/scan-jobs/{jobId}/cancel")
    public ResponseEntity<Void> cancelScan(
            @PathVariable Long customerId,
            @PathVariable Long jobId) {
        scanJobs.cancel(customerId, jobId);
        return ResponseEntity.noContent().build();
    }

    /**
     * 記録を作る 4 経路（標記・アップロード・OCR 反映・スキャン依頼）が使う。
     * <b>判定そのものは {@link CurrentActorService#requireActor} が持つ</b> ——
     * 同じ判断を controller ごとに書き写さない（`SlipPhotoController` も同じ出どころを使う）。
     */
    /**
     * 読み取り結果を見たが<b>直す所が無かった</b>（V77）。
     *
     * <p>🔴 これが無いと待办一覧が<b>ゼロに到達できない</b> —— 顧客マスタが既に正しい顧客は
     * 「反映」を押しても {@code NOTHING_TO_APPLY} で弾かれ、琥珀の小札が永久に残る。
     * 「消えないこと」で介入感を作る仕掛けが、常時鳴る警報に化ける。</p>
     */
    @PostMapping("/{side}/ocr/review")
    public ResponseEntity<Void> markReviewed(@PathVariable Long customerId,
                                             @PathVariable String side,
                                             @RequestParam(name = "auto", defaultValue = "false") boolean auto,
                                             @RequestParam(required = false) Long contactId,
                                             HttpServletRequest request) {
        service.markReviewed(customerId, side, actor(request), auto, contactId);
        return ResponseEntity.noContent().build();
    }

    /**
     * 預かりをこのお客様の写しへ移す（V77）。
     *
     * <p>顧客が決まった<b>後</b>の操作なので、預かり側（{@code /id-document-intake}）ではなく
     * 顧客の下に置く。冪等 —— 同じ組み合わせを二度送っても写しは 1 枚のまま。
     * 別のお客様へ紐付け済みの預かりは <b>409</b>（付け間違いを静かに直すと、
     * 誰の法定記録かが黙って変わる）。</p>
     *
     * <p>権限はログインのみ。紐付けは受付の仕事で、責任は監査の {@code ATTACH} 行が負う。</p>
     */
    @PostMapping("/attach")
    public ResponseEntity<AttachResult> attach(@PathVariable Long customerId,
                                               @RequestBody AttachRequest body,
                                               HttpServletRequest request) {
        // ⚠️ 顧客画面からの紐付けは<b>顧客本人</b>の写し。法人の担当者へ付けるのは受付の経路（便5）
        long documentId = intake.attach(customerId, null, body.intakeId(), actor(request));
        return ResponseEntity.ok(new AttachResult(documentId));
    }

    public record AttachRequest(long intakeId) {
    }

    public record AttachResult(long documentId) {
    }

    private CurrentActor actor(HttpServletRequest request) {
        return actors.requireActor(request);
    }

    // ================================================================
    // 受け取る形
    // ================================================================

    public record MarkRequest(Boolean copied, String docType) {
    }

    public record UploadRequest(String mime, String imageBase64, String docType) {
    }

    /**
     * 反映する項目。すべて任意で、<b>指定した項目だけ</b>が書かれる。
     * {@code docNo} は主档 {@code customers.id_document_no} 行き
     * （大王裁定 2026-09-03 により画面では全号表示）。
     */
    public record ApplyOcrRequest(String name, String address, LocalDate birthDate, String docNo) {
    }

    /**
     * 複合機への依頼。
     *
     * <p>{@code mode} が正本（{@code SCAN_AND_COPY} / {@code SCAN_ONLY} / {@code COPY_ONLY}、V76）。
     * {@code printCopy} は<b>この機能より前の前端のためだけ</b>に残してある —— 消すと
     * 古い画面が「紙も出す」を頼めなくなる。両方来たら {@code mode} が勝つ。</p>
     */
    public record ScanRequest(String side, Boolean printCopy, String mode) {
    }
}
