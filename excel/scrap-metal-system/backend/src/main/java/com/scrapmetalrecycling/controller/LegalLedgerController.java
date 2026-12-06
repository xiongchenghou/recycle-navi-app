package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.LegalLedgerExportService;
import com.scrapmetalrecycling.service.LegalLedgerPdfService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 法定台帳（便4）。<b>管理者のみ</b>。
 *
 * <p>台帳そのものは「万一のとき紙に刷って警察・税務署へ出す」ための器で、
 * この端点は<b>社外向けの口ではない</b>（裁定 §0.1）。画面で数えて刷るためだけに在る。</p>
 *
 * <p>⚠️ 証件セットの氏名・番号はこの端点から 1 文字も出ない（台帳の表にそもそも入れていない）。
 * 住所だけは 2026-09-27 10:4x から、証件で本人確認した便の住所を台帳へ載せる（{@link SlipLegalLedgerService} の注記）。</p>
 */
@RestController
@RequestMapping("/legal-ledger")
@RequireRole("ADMIN")
public class LegalLedgerController {

    private final SlipLegalLedgerService service;
    private final LegalLedgerPdfService pdf;
    private final LegalLedgerExportService export;
    private final CurrentActorService actors;

    public LegalLedgerController(SlipLegalLedgerService service, LegalLedgerPdfService pdf,
                                 LegalLedgerExportService export, CurrentActorService actors) {
        this.service = service;
        this.pdf = pdf;
        this.export = export;
        this.actors = actors;
    }

    /**
     * 合規の欠け。「法が記録を要求している取引のうち、記録が無いものが何件か」。
     * 今日は<b>サーバが JST で決める</b>（RDS は UTC なので client 任せにしない）。
     */
    @GetMapping("/compliance-gap")
    public ResponseEntity<SlipLegalLedgerService.ComplianceGap> complianceGap() {
        return ResponseEntity.ok(service.complianceGap(LocalDate.now(JstBusinessDate.ZONE)));
    }

    /**
     * まだ台帳に載っていない伝票の枚数。回填が要るかを画面が判断するため。
     * 0 でないこと自体は異常ではない（投入直後は存量の分だけ残っている）。
     */
    @GetMapping("/pending")
    public ResponseEntity<Map<String, Integer>> pending() {
        return ResponseEntity.ok(Map.of("pending", service.pendingCount()));
    }

    /**
     * 存量の回填。投入時に一度だけ押す。<b>既に在る行は触らない</b>ので何度押しても安全。
     *
     * @param batchSize 1 回で処理する上限。既定 5000（本番の存量 900 枚なら 1 回で終わる）
     */
    @PostMapping("/backfill")
    public ResponseEntity<Map<String, Integer>> backfill(
            @RequestParam(defaultValue = "5000") int batchSize) {
        int done = service.backfillMissing(Math.max(1, Math.min(batchSize, 20_000)));
        return ResponseEntity.ok(Map.of("filled", done, "pending", service.pendingCount()));
    }

    /**
     * 署名を結んだ後に台帳を書き直せなかった行（行は在るが旧い）の件数と伝票番号。<b>書かない</b>。
     * 先にこれで母数を見てから POST する（総司令 11-13 案 A・監査 08-swallow P1）。
     *
     * @param from 結んだ日がこの日以降（yyyy-MM-dd）。省略は今日から 30 日前（JST）
     */
    @GetMapping("/stale-after-sign")
    public ResponseEntity<SlipLegalLedgerService.StaleAfterSign> staleAfterSignPreview(
            @RequestParam(required = false) String from) {
        return ResponseEntity.ok(service.staleAfterSign(staleFrom(from), false));
    }

    /** 上の行を 1 行ずつ書き直す（伝票の保存し直しと同じ upsert・前の内容は追記に残る）。書き直せた行は次から当たらない */
    @PostMapping("/refresh-stale-after-sign")
    public ResponseEntity<SlipLegalLedgerService.StaleAfterSign> refreshStaleAfterSign(
            @RequestParam(required = false) String from) {
        return ResponseEntity.ok(service.staleAfterSign(staleFrom(from), true));
    }

    static LocalDate staleFrom(String from) {
        if (from == null || from.isBlank()) return LocalDate.now(JstBusinessDate.ZONE).minusDays(30);
        try {
            return LocalDate.parse(from.trim());
        } catch (java.time.format.DateTimeParseException e) {
            throw new IllegalArgumentException("from は yyyy-MM-dd で指定してください");
        }
    }

    /**
     * 住所が空の台帳行のうち、証件・申告・主档から埋められる件数（書かない）。
     * 大王 2026-09-27 10:4x「台帐…没有客户地址」の後始末。先にこれで母数を見てから POST する。
     */
    @GetMapping("/address-backfill")
    public ResponseEntity<SlipLegalLedgerService.AddressBackfill> addressBackfillPreview() {
        return ResponseEntity.ok(service.backfillBlankAddresses(false));
    }

    /** 上の件数を実際に埋める。<b>空欄だけ</b>を書くので何度押しても安全。1 行ずつ追記を残す */
    @PostMapping("/address-backfill")
    public ResponseEntity<SlipLegalLedgerService.AddressBackfill> addressBackfill() {
        return ResponseEntity.ok(service.backfillBlankAddresses(true));
    }

    /**
     * 法人の台帳行で電話が空の行のうち、担当者・会社の電話で埋められる件数（書かない）。
     * 大王 2026-11-27 問答卡「补旧的法人单」—— 先にこれで件数を見せてから POST する。
     */
    @GetMapping("/phone-backfill")
    public ResponseEntity<SlipLegalLedgerService.PhoneBackfill> phoneBackfillPreview() {
        return ResponseEntity.ok(service.backfillCorporatePhones(false));
    }

    /** 上の件数を実際に埋める。<b>空欄だけ</b>を書くので何度押しても安全。1 行ずつ追記を残す */
    @PostMapping("/phone-backfill")
    public ResponseEntity<SlipLegalLedgerService.PhoneBackfill> phoneBackfill() {
        return ResponseEntity.ok(service.backfillCorporatePhones(true));
    }

    /** 裁定 92: 強制印刷で「未確認・要補完」の行の一覧（新しい順・期間を問わない）。書き換えない */
    @GetMapping("/needs-completion")
    public ResponseEntity<List<LegalLedgerPdfService.NeedsCompletionRow>> needsCompletion() {
        return ResponseEntity.ok(pdf.needsCompletion());
    }

    /**
     * 刷る前に件数だけ数える。<b>母数を見せてから刷らせる</b>（裁定 18）。
     * 0 件でも刷れるが、0 件だと知らずに刷るのは別の話。
     */
    @GetMapping("/count")
    public ResponseEntity<Map<String, Integer>> count(
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) Integer slipNo,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) String plateNo,
            @RequestParam(required = false) Long amountMin,
            @RequestParam(required = false) Long amountMax,
            @RequestParam(defaultValue = "false") boolean needsCompletion) {
        return ResponseEntity.ok(Map.of("count",
                pdf.count(criteria(from, to, slipNo, name, plateNo, amountMin, amountMax, needsCompletion))));
    }

    /**
     * 文字台帳を刷る。刷った物は<b>同じ便でそのまま凍結して保管する</b>（裁定 18）——
     * 刷り直すと PDF は必ず別のバイト列になる（生成時刻が埋まる）ので、
     * 「あのとき出した台帳」は保管した物でしか再現できない。
     */
    @GetMapping(value = "/print", produces = MediaType.APPLICATION_PDF_VALUE)
    public ResponseEntity<byte[]> print(
            HttpServletRequest request,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) Integer slipNo,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) String plateNo,
            @RequestParam(required = false) Long amountMin,
            @RequestParam(required = false) Long amountMax,
            @RequestParam(defaultValue = "false") boolean needsCompletion) {
        CurrentActor actor = actors.requireActor(request);
        var printed = pdf.print(criteria(from, to, slipNo, name, plateNo, amountMin, amountMax, needsCompletion),
                actor.name());
        pdf.archive(printed, actor.name());   // 🔴 刷ったら必ず残す。別の便に分けない

        String file = "legal-ledger-" + LocalDate.now(JstBusinessDate.ZONE) + ".pdf";
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + file + "\"")
                .header("X-Ledger-Sha256", printed.sha256())
                .header("X-Ledger-Rows", String.valueOf(printed.rowCount()))
                .contentType(MediaType.APPLICATION_PDF)
                .body(printed.pdf());
    }

    /**
     * 保管した 1 枚を<b>そのバイト列のまま</b>返す（裁定 18）。
     *
     * <p>🔴 <b>刷り直しは代わりにならない。</b>生成時刻が埋まるので指紋が必ず変わり、
     * 顧客名の訂正や作廃があれば中身まで変わる。警察・税務署に「前に出したあの台帳」を
     * 求められたとき、出せるのはここから取り出した物だけ。</p>
     *
     * <p>⚠️ <b>ここでは archive し直さない</b>。取り出しは新しく刷る行為ではないので、
     * 保管が 1 件増えると「何回出したか」が数えられなくなる。</p>
     */
    @GetMapping(value = "/archives/{id}/pdf", produces = MediaType.APPLICATION_PDF_VALUE)
    public ResponseEntity<byte[]> archivedPdf(@PathVariable long id) {
        var printed = pdf.archived(id);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "inline; filename=\"legal-ledger-archive-" + id + ".pdf\"")
                .header("X-Ledger-Sha256", printed.sha256())
                .header("X-Ledger-Rows", String.valueOf(printed.rowCount()))
                .contentType(MediaType.APPLICATION_PDF)
                .body(printed.pdf());
    }

    /**
     * 調べるための Excel。<b>紙とは役割が違う</b> —— 凍結も保管もしない（裁定 18 は紙の話）。
     *
     * <p>⚠️ だから {@code archive} を呼ばない。ここで保管を増やすと
     * 「何度紙を出したか」が数えられなくなる。</p>
     */
    @GetMapping(value = "/export.xlsx",
            produces = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    public ResponseEntity<byte[]> exportXlsx(
            HttpServletRequest request,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) Integer slipNo,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) String plateNo,
            @RequestParam(required = false) Long amountMin,
            @RequestParam(required = false) Long amountMax,
            @RequestParam(defaultValue = "false") boolean needsCompletion) {
        CurrentActor actor = actors.requireActor(request);
        byte[] body = export.xlsx(
                criteria(from, to, slipNo, name, plateNo, amountMin, amountMax, needsCompletion),
                actor.name(), LocalDateTime.now(JstBusinessDate.ZONE));
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"" + LegalLedgerExportService.filename("xlsx") + "\"")
                .body(body);
    }

    /** 明細だけの CSV。税理士や他の系へ渡す用（UTF-8 BOM + LF） */
    @GetMapping(value = "/export.csv", produces = "text/csv")
    public ResponseEntity<byte[]> exportCsv(
            HttpServletRequest request,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to,
            @RequestParam(required = false) Integer slipNo,
            @RequestParam(required = false) String name,
            @RequestParam(required = false) String plateNo,
            @RequestParam(required = false) Long amountMin,
            @RequestParam(required = false) Long amountMax,
            @RequestParam(defaultValue = "false") boolean needsCompletion) {
        actors.requireActor(request);
        byte[] body = export.csv(criteria(from, to, slipNo, name, plateNo, amountMin, amountMax, needsCompletion));
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"" + LegalLedgerExportService.filename("csv") + "\"")
                .body(body);    }

    /** これまでに刷った物の一覧（バイト列は返さない。指紋と条件だけ） */
    @GetMapping("/archives")
    public ResponseEntity<List<Map<String, Object>>> archives() {
        return ResponseEntity.ok(pdf.archives(50));
    }

    private static LegalLedgerPdfService.Criteria criteria(
            String from, String to, Integer slipNo, String name, String plateNo,
            Long amountMin, Long amountMax, boolean needsCompletion) {
        return new LegalLedgerPdfService.Criteria(
                parse(from), parse(to), slipNo, name, plateNo, amountMin, amountMax, needsCompletion);
    }

    private static LocalDate parse(String s) {
        return (s == null || s.isBlank()) ? null : LocalDate.parse(s.trim());
    }
}
