package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ExcelSaleLedgerService;
import com.scrapmetalrecycling.service.SalesRecordService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * Excel「売鉄記録」表との照合（裁定 307・契約 excel-sale-ledger-contract-v1）。
 *
 * <ul>
 *   <li>{@code POST /excel/sale-ledger/sync} … Excel の面板が送る（JWT・ADMIN/OPERATOR・#1689 の Excel 連携と同じ）</li>
 *   <li>{@code /sales-records/inspection/excel/*} … 売鉄記録の画面（ADMIN・{@link SalesInspectionController} と同じ）</li>
 * </ul>
 * 名前は名乗りを受け取らずログインから引く（{@link CurrentActorService#auditNameFor}）。
 */
@RestController
@RequiredArgsConstructor
public class ExcelSaleLedgerController {

    private final ExcelSaleLedgerService service;
    private final CurrentActorService currentActorService;
    private final SalesRecordService salesRecordService;

    @PostMapping("/excel/sale-ledger/sync")
    @RequireRole({"ADMIN", "OPERATOR"})
    public ExcelSaleLedgerService.SyncResult sync(@RequestBody ExcelSaleLedgerService.SyncRequest body, HttpServletRequest http) {
        currentActorService.requireActor(http);
        return service.sync(body, currentActorService.auditNameFor(http));
    }

    /** 期間の組・最後に届いた時刻・要確認の数。期間は売鉄記録の一覧と同じ（年度・年・月）か、日付 [from, to) */
    @GetMapping("/sales-records/inspection/excel")
    @RequireRole("ADMIN")
    public Map<String, Object> screen(@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                      @RequestParam(required = false) Integer fiscalYear,
                                      @RequestParam(required = false) Integer year,
                                      @RequestParam(required = false) Integer month) {
        if (from == null || to == null) {
            LocalDateTime[] r = salesRecordService.resolveRange(fiscalYear, year, month);
            from = r[0].toLocalDate();
            to = r[1].toLocalDate();
        }
        if (!from.isBefore(to)) throw new IllegalArgumentException("期間が逆です");
        if (from.plusDays(400).isBefore(to)) throw new IllegalArgumentException("期間は 400 日までにしてください");
        return service.screen(from, to);
    }

    public record AliasBody(String companyName, Long customerId) {}

    /** 「この名前は ○○」: Excel の会社名を買主に結ぶ。結んだ組はその場で照合・設定し直す */
    @PutMapping("/sales-records/inspection/excel/aliases")
    @RequireRole("ADMIN")
    public Map<String, Object> pair(@RequestBody AliasBody body, HttpServletRequest http) {
        return service.pairBuyer(body.companyName(), body.customerId(), currentActorService.auditNameFor(http));
    }

    public record RowsBody(List<ExcelSaleLedgerService.RowRef> rows) {}

    /** 要確認（並びずれ・日付会社品名の変化）を「この内容で正しい」 */
    @PostMapping("/sales-records/inspection/excel/review/accept")
    @RequireRole("ADMIN")
    public Map<String, Object> acceptReview(@RequestBody RowsBody body, HttpServletRequest http) {
        return Map.of("accepted", service.acceptReview(body.rows(), currentActorService.auditNameFor(http)));
    }

    /** Excel で消えた行を伝票からも外す */
    @PostMapping("/sales-records/inspection/excel/deleted/remove")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> removeFromSlip(@RequestBody ExcelSaleLedgerService.RowRef body, HttpServletRequest http) {
        service.removeFromSlip(body, currentActorService.auditNameFor(http));
        return ResponseEntity.noContent().build();
    }

    /** Excel で消えた行: 伝票は残す */
    @PostMapping("/sales-records/inspection/excel/deleted/dismiss")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> dismiss(@RequestBody ExcelSaleLedgerService.RowRef body, HttpServletRequest http) {
        service.dismissDeleted(body, currentActorService.auditNameFor(http));
        return ResponseEntity.noContent().build();
    }

    /** 2 つの本に同じ行: この本の行を数えない */
    @PostMapping("/sales-records/inspection/excel/duplicate/ignore")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> ignoreCopy(@RequestBody ExcelSaleLedgerService.RowRef body, HttpServletRequest http) {
        service.ignoreCopy(body, currentActorService.auditNameFor(http));
        return ResponseEntity.noContent().build();
    }

    public record ChooseBody(LocalDate date, Long customerId, String choice) {}

    /** Excel と手入力が違う: EXCEL / MANUAL */
    @PostMapping("/sales-records/inspection/excel/choose")
    @RequireRole("ADMIN")
    public ResponseEntity<Void> choose(@RequestBody ChooseBody body, HttpServletRequest http) {
        service.choose(body.date(), body.customerId(), body.choice(), currentActorService.auditNameFor(http));
        return ResponseEntity.noContent().build();
    }

    public record CopyBody(boolean accept) {}

    /** 別の場所から届いた同じ本: こちらを正にする／無視 */
    @PostMapping("/sales-records/inspection/excel/copies/{snapshotId}")
    @RequireRole("ADMIN")
    public ResponseEntity<Object> resolveCopy(@PathVariable String snapshotId, @RequestBody CopyBody body, HttpServletRequest http) {
        ExcelSaleLedgerService.SyncResult r = service.resolveCopy(snapshotId, body.accept(), currentActorService.auditNameFor(http));
        return r == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(r);
    }
}
