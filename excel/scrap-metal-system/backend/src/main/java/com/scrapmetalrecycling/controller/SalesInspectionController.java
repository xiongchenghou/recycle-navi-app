package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.SaleCorrectionRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.SaleRecordHistoryService;
import com.scrapmetalrecycling.service.SaleStatementDocumentService;
import com.scrapmetalrecycling.service.SaleStatementOriginalService;
import com.scrapmetalrecycling.service.SalesInspectionService;
import com.scrapmetalrecycling.service.SalesRecordService;
import com.scrapmetalrecycling.service.SlipService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 売鉄記録の検収訂正（裁定 258〔仮番〕・ADMIN）。読み取り専用の {@link SalesRecordController} とは分けた
 * —— あちらは「伝票を映す鏡」のまま、書く入口はここに集める。明細の書き換えは元の伝票（{@link SlipService}）を直す。
 * 操作者の名前はクライアントの名乗りを受け取らず、ログインから引く（{@link CurrentActorService#auditNameFor}）。
 */
@RestController
@RequestMapping("/sales-records/inspection")
@RequiredArgsConstructor
@RequireRole("ADMIN")
public class SalesInspectionController {

    private final SalesInspectionService inspectionService;
    private final SalesRecordService salesRecordService;
    private final SlipService slipService;
    private final CurrentActorService currentActorService;
    private final SaleRecordHistoryService historyService;
    private final SaleStatementOriginalService originalService;
    private final SaleStatementDocumentService documentService;
    private final com.scrapmetalrecycling.service.SaleTaxNoticeService taxNoticeService;

    /** 期間の売り伝票を明細ごと（売上に入っていない売りも含む）＋仕切書の合計 */
    @GetMapping
    public ResponseEntity<Map<String, Object>> sheet(
            @RequestParam(required = false) Integer fiscalYear,
            @RequestParam(required = false) Integer year,
            @RequestParam(required = false) Integer month) {
        LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
        return ResponseEntity.ok(inspectionService.sheet(r[0], r[1]));
    }

    /**
     * 全期間から探す（金額・伝票番号・車番・品名）。当たった組（日 × 買主）の伝票を丸ごと、一覧と同じ形で返す。
     * 打った字の読み方は前端が決め、ここは読んだ後の値だけを受ける（何も無ければ 400）。
     */
    @GetMapping("/search")
    public ResponseEntity<Map<String, Object>> search(
            @RequestParam(required = false) java.math.BigDecimal amountLo,
            @RequestParam(required = false) java.math.BigDecimal amountHi,
            @RequestParam(required = false) Integer slipNo,
            @RequestParam(required = false) String plate,
            @RequestParam(required = false) String text,
            // 画面で選んでいる買主・品目（探す範囲）。上限で切る前に後端で当てる
            @RequestParam(required = false) Long customerId,
            @RequestParam(required = false) String productName) {
        return ResponseEntity.ok(inspectionService.search(
                new SalesInspectionService.SearchQuery(amountLo, amountHi, slipNo, plate, text, customerId, productName)));
    }

    /** 伝票の売掛金と買主の条件だけ（訂正・入金の後に画面が欄だけ差し替える。一覧を丸ごと読み直さない） */
    @GetMapping("/receivables")
    public ResponseEntity<Map<String, Object>> receivables(@RequestParam List<Long> slipIds) {
        return ResponseEntity.ok(inspectionService.receivablesOf(slipIds));
    }

    /** 仕切 1 つ（日 × 買主）の経緯: 計量・印刷・直した所（行と前→後）・確定・税理士資料の版。読むだけ・最大 20 枚 */
    @GetMapping("/history")
    public ResponseEntity<Map<String, Object>> history(@RequestParam List<Long> slipIds) {
        return ResponseEntity.ok(historyService.history(slipIds));
    }

    /**
     * 仕切書の原本（FAX の走査・写真・PDF）の一覧。中身は持たず小さい絵だけ。取り下げたものも返す（灰色で見せる）。
     * links は生きている原本と伝票の結び（一覧の印を、表を読み直さずにその仕切だけ差し替えるため・sheet の originalLinks と同じ形）。
     */
    @GetMapping("/originals")
    public ResponseEntity<Map<String, Object>> originals(@RequestParam List<Long> slipIds) {
        return ResponseEntity.ok(Map.of("originals", originalService.list(slipIds), "links", originalService.activeLinks(slipIds)));
    }

    /** 原本 1 枚の中身。保存した時のバイトをそのまま返す（sha256 は ETag にも載せる） */
    @GetMapping("/originals/{id}/content")
    public ResponseEntity<byte[]> originalContent(@PathVariable Long id) {
        SaleStatementOriginalService.Content c = originalService.content(id);
        String name = c.fileName() == null ? "original-" + id : c.fileName();
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(c.mime()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(name, StandardCharsets.UTF_8).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .eTag("\"" + c.sha256() + "\"")
                .cacheControl(CacheControl.maxAge(Duration.ofHours(1)).cachePrivate())
                .body(c.bytes());
    }

    public record OriginalBody(List<Long> slipIds, SaleStatementOriginalService.Upload file) {}

    /** 原本を 1 枚取り込む（JSON base64）。保存したら変えられない・消せない */
    @PostMapping("/originals")
    public ResponseEntity<SaleStatementOriginalService.Meta> addOriginal(@RequestBody OriginalBody body, HttpServletRequest http) {
        if (body == null) throw new IllegalArgumentException("ファイルがありません");
        return ResponseEntity.ok(originalService.add(body.slipIds(), body.file(), currentActorService.auditNameFor(http)));
    }

    public record RetireBody(String reason, SaleStatementOriginalService.Upload replacement) {}

    /** 取り下げる（replacement があれば差し替え）。行は消えず、理由と一緒に残る */
    @PostMapping("/originals/{id}/retire")
    public ResponseEntity<Map<String, Object>> retireOriginal(@PathVariable Long id, @RequestBody RetireBody body, HttpServletRequest http) {
        if (body == null) throw new IllegalArgumentException("理由を入れてください");
        SaleStatementOriginalService.Meta added = originalService.retire(id, body.reason(), body.replacement(),
                currentActorService.auditNameFor(http));
        Map<String, Object> out = new java.util.LinkedHashMap<>();
        out.put("retired", id);
        out.put("replacement", added);
        return ResponseEntity.ok(out);
    }

    /**
     * 売上明細書の版の一覧（V208）。confirmed＝いま刷ると版になる（false なら「未確定」で出る）、
     * currentId＝いまの中身と同じ版（在れば刷っても版は増えない）
     */
    @GetMapping("/documents")
    public ResponseEntity<Map<String, Object>> documents(@RequestParam List<Long> slipIds) {
        return ResponseEntity.ok(documentService.list(slipIds));
    }

    public record DocumentBody(List<Long> slipIds, String audience) {}

    /**
     * 売上明細書を刷る（audience＝BUYER 買主用／INTERNAL 社内用）。確定した仕切は版の写しから（無ければ・中身が変わっていれば新しい版を作る）、
     * 確定前は写しを作らず「未確定」と刷る。請求書は作らない・伝票を錠しない（裁定 261）
     */
    @PostMapping("/documents")
    public ResponseEntity<byte[]> printDocument(@RequestBody DocumentBody body, HttpServletRequest http) {
        if (body == null) throw new IllegalArgumentException("伝票が指定されていません");
        return pdf(documentService.print(body.slipIds(), body.audience(), currentActorService.auditNameFor(http)));
    }

    /** 出した版を写しのまま刷り直す（買主用） */
    @GetMapping("/documents/{id}/pdf")
    public ResponseEntity<byte[]> documentPdf(@PathVariable Long id) {
        return pdf(documentService.reprint(id));
    }

    /** 版が付いた紙は X-PDF-Snapshot-Version に版を載せる（未確定の紙には載せない。CorsConfig が既に画面へ見せている見出し） */
    private static ResponseEntity<byte[]> pdf(SaleStatementDocumentService.Printed p) {
        ResponseEntity.BodyBuilder res = ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_PDF)
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.inline().filename(p.fileName(), StandardCharsets.UTF_8).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .cacheControl(CacheControl.noStore());
        if (p.version() != null) res.header("X-PDF-Snapshot-Version", String.valueOf(p.version()));
        return res.body(p.pdf());
    }

    public record TaxAckBody(List<Long> slipIds) {}

    /**
     * 「この月は税理士資料を作ってある」と分かった上で直す、を 1 度だけ記録する（第 3 便 B・裁定 261）。
     * 訂正の門ではない —— これを押していなくても訂正の端点は断らない。
     */
    @PostMapping("/tax-ack")
    public ResponseEntity<Map<String, Object>> taxAck(@RequestBody TaxAckBody body, HttpServletRequest http) {
        if (body == null) throw new IllegalArgumentException("伝票が指定されていません");
        return ResponseEntity.ok(Map.of("acked", taxNoticeService.ack(body.slipIds(), currentActorService.auditNameFor(http))));
    }

    /** 明細を買主の数で置き換える（自動保存）。確認済み・請求書済み・入金済みは 409 */
    @PutMapping("/slips/{id}/items")
    public ResponseEntity<SlipDTO> correct(@PathVariable Long id, @Valid @RequestBody SaleCorrectionRequest body,
                                           HttpServletRequest http) {
        return ResponseEntity.ok(slipService.correctSaleRecord(id, body, currentActorService.auditNameFor(http)));
    }

    public record CheckBody(List<SalesInspectionService.SlipRef> slips) {}

    /** 確認済にする（1 台でも、まとめてでも。1 台でも条件に合わなければ何も付けない） */
    @PostMapping("/checks")
    public ResponseEntity<Map<String, Object>> check(@RequestBody CheckBody body, HttpServletRequest http) {
        if (body == null || body.slips() == null || body.slips().isEmpty()) {
            throw new IllegalArgumentException("確認する伝票がありません");
        }
        int n = inspectionService.check(body.slips(), currentActorService.auditNameFor(http));
        return ResponseEntity.ok(Map.of("checked", n));
    }

    /** 「修正する」: 確認済の印を外す */
    @DeleteMapping("/checks/{slipId}")
    public ResponseEntity<Map<String, Object>> uncheck(@PathVariable Long slipId, HttpServletRequest http) {
        return ResponseEntity.ok(Map.of("removed", inspectionService.uncheck(slipId, currentActorService.auditNameFor(http))));
    }

    public record StatementBody(LocalDate date, Long customerId, BigDecimal total) {}

    /** 仕切書の合計（日 × 買主）。total が null なら消す */
    @PutMapping("/statements")
    public ResponseEntity<Map<String, Object>> statement(@RequestBody StatementBody body, HttpServletRequest http) {
        if (body == null || body.customerId() == null) throw new IllegalArgumentException("買主がありません");
        inspectionService.putStatement(body.date(), body.customerId(), body.total(), currentActorService.auditNameFor(http));
        return ResponseEntity.ok(Map.of("ok", true));
    }

    /** 入金を記録し、選んだ伝票だけへ並べた順に充てる（FIFO で古い未収へ吸わせない・売鉄記録 v7 第 2 便）。取消は {@code POST /payments/{paymentId}/void}（下）*/
    @PostMapping("/payments")
    public ResponseEntity<Map<String, Object>> recordPayment(@RequestBody SalesInspectionService.PaymentBody body,
                                                             HttpServletRequest http) {
        return ResponseEntity.ok(inspectionService.recordPayment(body, currentActorService.auditNameFor(http)));
    }

    /** 返事の届かなかった入金の請求が立ったかを確かめ、席を閉じる（届いていなければ以後その鍵は断る） */
    @PostMapping("/payments/requests/{requestKey}/settle")
    public ResponseEntity<Map<String, Object>> settlePaymentRequest(@PathVariable String requestKey, HttpServletRequest http) {
        return ResponseEntity.ok(inspectionService.settlePaymentRequest(requestKey, currentActorService.auditNameFor(http)));
    }

    /** 入金 1 本をまるごと取り消し、充てていた伝票ごとに経過へ残す（ほかの組に充てた分も一緒に外れる） */
    /** 配分を直す窓が開く時に読む: 入金の今の充て先（伝票ごとの入金・手数料）と、直せない理由（線主 11-16） */
    @GetMapping("/payments/{paymentId}/reallocation")
    public ResponseEntity<Map<String, Object>> reallocation(@PathVariable Long paymentId) {
        return ResponseEntity.ok(inspectionService.reallocationOf(paymentId));
    }

    /** 同じ買主の別の組へ入金の充て先を移す（日・額・方法は動かさない）。買主を挂け違えた時は取消→入れ直し */
    @PostMapping("/payments/{paymentId}/reallocate")
    public ResponseEntity<Map<String, Object>> reallocate(@PathVariable Long paymentId, @RequestBody SalesInspectionService.ReallocBody body,
                                                          HttpServletRequest http) {
        return ResponseEntity.ok(inspectionService.reallocatePayment(paymentId, body, currentActorService.auditNameFor(http)));
    }

    @PostMapping("/payments/{paymentId}/void")
    public ResponseEntity<Map<String, Object>> voidPayment(@PathVariable Long paymentId, HttpServletRequest http) {
        return ResponseEntity.ok(inspectionService.voidPayment(paymentId, currentActorService.auditNameFor(http)));
    }

    /** 支払条件を一表で揃える窓（線主 11-20・第 4 便③）: 買主ごとの条件と、入れると引き直す売掛金の件数。読むだけ */
    @GetMapping("/buyers")
    public ResponseEntity<Map<String, Object>> buyerTerms() {
        return ResponseEntity.ok(inspectionService.buyerTerms());
    }

    public record TermsBody(Integer closingDay, Integer paymentDay) {}

    /** 買主の締め日・支払日（両方 null で未設定へ戻す） */
    @PutMapping("/buyers/{customerId}/terms")
    public ResponseEntity<Map<String, Object>> terms(@PathVariable Long customerId, @RequestBody TermsBody body,
                                                     HttpServletRequest http) {
        if (body == null) throw new IllegalArgumentException("条件がありません");
        return ResponseEntity.ok(inspectionService.putTerms(customerId, body.closingDay(), body.paymentDay(),
                currentActorService.auditNameFor(http)));
    }
}
