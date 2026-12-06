package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.TaxReportDTO.*;
import com.scrapmetalrecycling.service.TaxReportService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.util.UriUtils;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 税理士月次報告センター（F2）REST API。
 * 全エンドポイント ADMIN 限定（クラスレベル @RequireRole）。
 * REST契約はフロントエンドと並行開発のため BINDING — パス・形を変更しないこと。
 */
@RestController
@RequestMapping("/tax-reports")
@RequireRole("ADMIN")
@RequiredArgsConstructor
public class TaxReportController {

    private final TaxReportService taxReportService;

    /** 経費一覧の期首繰越の起点（Excel 時代の残高など）。いま効いている行。無ければ 204。 */
    @GetMapping("/expense-opening")
    public ResponseEntity<com.scrapmetalrecycling.entity.ExpenseLedgerOpening> getExpenseOpening() {
        var row = taxReportService.currentExpenseOpening();
        return row == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(row);
    }

    /** 起点の変更履歴（新しい設定が先）。 */
    @GetMapping("/expense-opening/history")
    public java.util.List<com.scrapmetalrecycling.entity.ExpenseLedgerOpening> expenseOpeningHistory() {
        return taxReportService.expenseOpeningHistory();
    }

    /** 保存前プレビュー（何も書かない）: この起点を入れたら {year}年{month}月の繰越はいくつか。 */
    @GetMapping("/{year}/{month}/expense-opening/preview")
    public TaxReportService.ExpenseOpeningPreview previewExpenseOpening(
            @PathVariable int year, @PathVariable int month,
            @RequestParam java.time.LocalDate asOfDate, @RequestParam java.math.BigDecimal amount) {
        return taxReportService.previewExpenseOpening(year, month, asOfDate, amount);
    }

    public record ExpenseOpeningRequest(java.time.LocalDate asOfDate, java.math.BigDecimal amount, String note) {}

    /** 起点を記録する。「asOfDate の初めの経費帳の残高は amount 円」（マイナス可）。履歴は残る。 */
    @PutMapping("/expense-opening")
    public com.scrapmetalrecycling.entity.ExpenseLedgerOpening setExpenseOpening(
            @RequestBody ExpenseOpeningRequest request,
            @RequestAttribute(value = "operatorName", required = false) String operatorName) {
        return taxReportService.setExpenseOpening(request.asOfDate(), request.amount(), request.note(), operatorName);
    }

    /** 月次ステータス + データ状況（送付後変化検知込み） */
    @GetMapping("/{year}/{month}/status")
    public StatusResponse getStatus(@PathVariable int year, @PathVariable int month) {
        return taxReportService.getStatus(year, month);
    }

    /** プリフライト検査（16検査） */
    @PostMapping("/{year}/{month}/preflight")
    public PreflightResponse preflight(@PathVariable int year, @PathVariable int month) {
        return taxReportService.preflight(year, month);
    }

    /** 実行時に添える「人が確認した集合」。dryRun では不要（本文なしで呼ぶ） */
    public record BackfillShipmentsRequest(List<Long> expectedSlipIds) {}

    /**
     * 預検12（SALE_NOT_IN_REPORT）の実行体: 派生出荷を持たない SALE 伝票へ
     * 冪等に出荷を補完する。?dryRun=true（既定）は対象の列挙のみ —
     * 画面の確認ダイアログが支払方法込みの一覧を出し、人が見てから実行する。
     *
     * <p>実行時の本文に {@code expectedSlipIds}（dryRun で人に見せた伝票 ID）を添えると、
     * 後端が引き直した対象集合と食い違ったときに <b>409</b> で止まる —
     * 「誰も一覧を見ていない伝票」がまとめて売掛金台帳に載るのを防ぐ。</p>
     */
    @PostMapping("/{year}/{month}/backfill-shipments")
    public TaxReportService.BackfillShipmentsResult backfillShipments(
            @PathVariable int year, @PathVariable int month,
            @RequestParam(defaultValue = "true") boolean dryRun,
            @RequestBody(required = false) BackfillShipmentsRequest body) {
        return taxReportService.backfillMissingShipments(year, month, dryRun,
                body != null ? body.expectedSlipIds() : null);
    }

    /**
     * 生成（プリフライト内部実行 — 売上CSV欠落は常にブロック、その他はレビューへ残す）。
     * body: {force?: boolean, correctionReason?: string}
     */
    @PostMapping("/{year}/{month}/generate")
    public GenerateResponse generate(@PathVariable int year, @PathVariable int month,
                                     @RequestBody(required = false) Map<String, Object> body,
                                     @RequestAttribute(value = "operatorName", required = false) String operatorName) {
        boolean force = body != null && Boolean.TRUE.equals(body.get("force"));
        String correctionReason = body == null ? null : (String) body.get("correctionReason");
        return taxReportService.generate(year, month, force, correctionReason, operatorName);
    }

    /**
     * ファイルダウンロード。fileType ∈ SALES|PURCHASE|EXPENSE|PURCHASE_TAX_BASIS|ZIP|
     * PENDING_OUTBOUND|VOIDED_PURCHASE。
     * ?version= 指定時はそのバージョン厳守（存在しなければ404）、省略時は最新版。
     * Content-Disposition は ASCIIフォールバック filename と RFC 5987 filename* の両方を返す
     * （CORS 側で Content-Disposition を公開済み）。
     */
    @GetMapping("/{year}/{month}/files/{fileType}")
    public ResponseEntity<byte[]> downloadFile(@PathVariable int year, @PathVariable int month,
                                               @PathVariable String fileType,
                                               @RequestParam(required = false) Integer version) {
        TaxReportService.FileDownload download = taxReportService.getFile(year, month, fileType, version);

        String ext = download.zip() ? ".zip" : ".csv";
        String asciiFallback = String.format("%04d%02d_%s%s",
                year, month, fileType.toLowerCase(Locale.ROOT), ext);
        String encoded = UriUtils.encode(download.fileName(), StandardCharsets.UTF_8);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(download.zip()
                ? MediaType.parseMediaType("application/zip")
                : MediaType.parseMediaType("text/csv; charset=UTF-8"));
        headers.set(HttpHeaders.CONTENT_DISPOSITION,
                "attachment; filename=\"" + asciiFallback + "\"; filename*=UTF-8''" + encoded);
        return new ResponseEntity<>(download.content(), headers, HttpStatus.OK);
    }

    /** Persisted CSV/ZIP bytes に対する指定版レビュー概要。 */
    @GetMapping("/{year}/{month}/review")
    public ReviewResponse review(@PathVariable int year, @PathVariable int month,
                                 @RequestParam int version) {
        return taxReportService.getReview(year, month, version);
    }

    /** Persisted CSV rows の検索・ページング（PURCHASE/SALES/EXPENSE のみ）。 */
    @GetMapping("/{year}/{month}/review/files/{fileType}")
    public FileRowsResponse reviewFile(@PathVariable int year, @PathVariable int month,
                                       @PathVariable String fileType,
                                       @RequestParam int version,
                                       @RequestParam(defaultValue = "0") int page,
                                       @RequestParam(defaultValue = "50") int size,
                                       @RequestParam(defaultValue = "") String q) {
        return taxReportService.getReviewFile(year, month, fileType, version, page, size, q);
    }

    /** 指定最新版とZIP摘要を原子的に再確認してレビュー済みにする。 */
    @PostMapping("/{year}/{month}/review-confirmations")
    public ReviewConfirmationResponse confirmReview(
            @PathVariable int year, @PathVariable int month,
            @RequestBody ReviewConfirmationRequest body,
            @RequestAttribute(value = "operatorName", required = false) String operatorName) {
        return taxReportService.confirmReview(
                year, month, body.getVersion(), body.getAttachmentSha256(), operatorName);
    }

    /** 送付済みマーク（GENERATED / CORRECTION_GENERATED からのみ。それ以外は409） */
    @PostMapping("/{year}/{month}/mark-sent")
    public Map<String, LocalDateTime> markSent(@PathVariable int year, @PathVariable int month,
                                               @RequestBody VersionedAttachmentRequest body,
                                               @RequestAttribute(value = "operatorName", required = false) String operatorName) {
        return Map.of("sentAt", taxReportService.markSent(
                year, month, body.getVersion(), body.getAttachmentSha256(), operatorName));
    }

    /**
     * 税理士報告メールを ZIP 添付で送信。
     * body.to があればテスト送付（送信済みマークなし）、無ければ税理士専用宛先へ本送付。
     */
    @PostMapping("/{year}/{month}/send-mail")
    public Map<String, Object> sendMail(@PathVariable int year, @PathVariable int month,
                                        @RequestBody VersionedAttachmentRequest body,
                                        @RequestAttribute(value = "operatorName", required = false) String operatorName) {
        return taxReportService.sendMail(year, month, body.getVersion(), body.getAttachmentSha256(),
                body.getTo(), body.getDraftSha256(), operatorName);
    }

    /** メール草稿（宛先は notification_settings.tax_report_email_to、未設定なら空） */
    @GetMapping("/{year}/{month}/mail-draft")
    public MailDraft mailDraft(@PathVariable int year, @PathVariable int month,
                               @RequestParam(name = "version", required = false) Integer version,
                               @RequestParam(name = "attachmentSha256", required = false) String attachmentSha256) {
        if (version == null && attachmentSha256 == null) {
            return taxReportService.mailDraft(year, month);
        }
        return taxReportService.mailDraft(year, month, version, attachmentSha256);
    }

    /** 生成履歴（新しい月・バージョン順） */
    @GetMapping("/history")
    public List<HistoryItem> history(@RequestParam(defaultValue = "24") int limit) {
        return taxReportService.history(limit);
    }
}
