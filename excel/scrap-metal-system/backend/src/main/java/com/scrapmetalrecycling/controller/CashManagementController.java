package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.RetiredCashDenominationException;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AssignAccountRequest;
import com.scrapmetalrecycling.dto.CashExpenseRequest;
import com.scrapmetalrecycling.entity.*;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/cash")
@RequiredArgsConstructor
public class CashManagementController {

    private final CashManagementService cashService;
    private final ExpenseAccountService expenseAccountService;
    private final CashBusinessTransactionService cashBusinessTransactions;
    private final CurrentActorService actors;
    private final com.scrapmetalrecycling.service.CashReplenishService replenishService;
    private final com.scrapmetalrecycling.service.CashSettlementDraftService draftService;
    private final com.scrapmetalrecycling.service.CashLedgerAmendService amendService;
    private final com.scrapmetalrecycling.service.CashReconcileService reconcileService;
    private final com.scrapmetalrecycling.service.CashSpentService spentService;
    private final com.scrapmetalrecycling.service.CashChangeTimelineService changeTimelineService;
    private final com.scrapmetalrecycling.service.DailyBusinessReportService dailyReportService;
    private final com.scrapmetalrecycling.service.FieldSlipPrintMarker fieldSlipPrintMarker;

    // ========== 入金管理 ==========

    @GetMapping("/deposits")
    public ResponseEntity<List<CashDeposit>> getDeposits(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        if (dateTo != null) {
            return ResponseEntity.ok(cashService.getDepositsByRange(date, dateTo));
        }
        return ResponseEntity.ok(cashService.getDeposits(date));
    }

    @PostMapping("/deposits")
    public ResponseEntity<CashDeposit> addDeposit(@RequestBody Map<String, Object> body) {
        if (body.get("date") == null || body.get("amount") == null || body.get("depositType") == null) {
            throw new IllegalArgumentException("date, amount, depositType は必須です");
        }
        LocalDate date = LocalDate.parse((String) body.get("date"));
        BigDecimal amount = new BigDecimal(body.get("amount").toString());
        if (amount.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("金額は0より大きい値を指定してください");
        }
        String type = (String) body.get("depositType");
        String operator = (String) body.getOrDefault("operatorName", "");
        String notes = (String) body.getOrDefault("notes", "");
        // 金種内訳（V23）。帯封のまま入れる運用を後から追えるようにする。
        // 内訳が来たら Service 側で合計を計算し直す（人が数えたのは束であって合計額ではない）。
        com.scrapmetalrecycling.entity.CashDeposit denom = parseDenominations(body);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(cashService.addDeposit(date, amount, type, operator, notes, denom));
    }

    /**
     * 金種内訳（V23）を読む。記録と訂正で同じ規則（2000 円札は 422・枚数は整数）。無ければ null。
     */
    private static com.scrapmetalrecycling.entity.CashDeposit parseDenominations(Map<String, Object> body) {
        if (!(body.get("denominations") instanceof Map<?, ?> raw)) return null;
        if (raw.containsKey("yen2000")) {
            throw new RetiredCashDenominationException("yen2000");
        }
        com.scrapmetalrecycling.entity.CashDeposit denom = new com.scrapmetalrecycling.entity.CashDeposit();
        denom.setYen10000(intOrNull(raw.get("yen10000")));
        denom.setYen5000(intOrNull(raw.get("yen5000")));
        denom.setYen1000(intOrNull(raw.get("yen1000")));
        denom.setYen500(intOrNull(raw.get("yen500")));
        denom.setYen100(intOrNull(raw.get("yen100")));
        denom.setYen50(intOrNull(raw.get("yen50")));
        denom.setYen10(intOrNull(raw.get("yen10")));
        denom.setYen5(intOrNull(raw.get("yen5")));
        denom.setYen1(intOrNull(raw.get("yen1")));
        return denom;
    }

    /** 0 や未入力を素直に扱う（"" と null と 0 を同じ「入っていない」に寄せない — 0 は 0 として残す） */
    private static Integer intOrNull(Object v) {
        if (v == null) return null;
        String s = v.toString().trim();
        if (s.isEmpty()) return null;
        try {
            return Integer.valueOf(new java.math.BigDecimal(s).intValueExact());
        } catch (ArithmeticException | NumberFormatException e) {
            throw new IllegalArgumentException("金種の枚数が不正です: " + s);
        }
    }

    /**
     * 入金の訂正（監査付き）。金額を変えると金種内訳は破棄される（数え直していないため）。
     *
     * <p><b>ロール制限は意図的に置いていない</b> —— 大王の裁定 2026-09-02
     * 「谁都可以，直接没有什么权限不权限」。現金日結と小口現金は同じ3人
     * （うち2人は OPERATOR）が毎日回す業務で、管理者しか訂正できないと現場が止まる。
     * 追跡性は cash_audit_log（V22）が担保する —— 訂正は監査行と<b>同一トランザクション</b>で
     * 書かれ、書けなければ操作ごと巻き戻るので「記録の残らない訂正」は成立しない。</p>
     *
     * <p>「他の現金端点は ADMIN だから」と横並びで足し戻さないこと。
     * {@code CashManagementControllerSecurityTest} が機械で止める。</p>
     */
    @PutMapping("/deposits/{id}")
    public ResponseEntity<CashDeposit> updateDeposit(@PathVariable Long id,
            @RequestBody Map<String, Object> body, HttpServletRequest request) {
        if (body.get("date") == null || body.get("amount") == null) {
            throw new IllegalArgumentException("date, amount は必須です");
        }
        BigDecimal amount = new BigDecimal(body.get("amount").toString());
        if (amount.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("金額は0より大きい値を指定してください");
        }
        String operator = (String) request.getAttribute("operatorName");
        // 金種で直す（Q-20260926-16）。内訳が来たら合計は内訳から計算し直す
        return ResponseEntity.ok(cashService.updateDeposit(id,
                LocalDate.parse((String) body.get("date")), amount,
                (String) body.getOrDefault("notes", ""), operator, parseDenominations(body)));
    }

    /**
     * 入金の削除（監査付き）。
     *
     * <p>訂正と同じ裁定（2026-09-02）で<b>ロール制限を置いていない</b>。
     * 理由と担保は {@link #updateDeposit} の注記を参照。</p>
     */
    @DeleteMapping("/deposits/{id}")
    public ResponseEntity<Void> deleteDeposit(@PathVariable Long id,
            @RequestParam(required = false) String operator) {
        // operator は監査（V22 cash_audit_log）に残す。旧クライアント互換のため必須にはしない
        cashService.deleteDeposit(id, operator);
        return ResponseEntity.noContent().build();
    }

    // ========== 出納帳（確認済み伝票） ==========

    @GetMapping("/ledger")
    public ResponseEntity<List<CashLedgerEntry>> getLedgerEntries(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        if (dateTo != null) {
            return ResponseEntity.ok(cashService.getLedgerEntriesByRange(date, dateTo));
        }
        return ResponseEntity.ok(cashService.getLedgerEntries(date));
    }

    /**
     * 記帳。レスポンスは {@code {entry, warning}}。
     * {@code warning} は「記帳は成立したが買掛金は計上されなかった」場合の理由（顧客未登録など）。
     * 以前は entry を素で返しており、この事実が利用者にも呼び出し側にも一切伝わらなかった。
     *
     * <p>{@code confirmedAt} は任意 — 出納帳から外した行を撤销条で元に戻すときだけ渡す。
     * 通常の新規記帳は渡さず、従来通り現在時刻になる。</p>
     */
    @PostMapping("/ledger/confirm")
    public ResponseEntity<Map<String, Object>> confirmSlip(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        Long slipId = Long.valueOf(body.get("slipId").toString());
        Object confirmedAtRaw = body.get("confirmedAt");
        LocalDateTime confirmedAtOverride = null;
        if (confirmedAtRaw != null) {
            try {
                confirmedAtOverride = LocalDateTime.parse(confirmedAtRaw.toString());
            } catch (java.time.format.DateTimeParseException e) {
                throw new IllegalArgumentException(
                        "confirmedAt の形式が不正です（yyyy-MM-ddTHH:mm:ss）: " + confirmedAtRaw);
            }
        }
        var outcome = confirmedAtOverride != null
                ? cashService.confirmSlipToLedgerDetailed(slipId, confirmedAtOverride)
                : cashService.confirmSlipToLedgerDetailed(slipId);
        // 印刷で閉じ損ねた外場の来場をここでも閉じる（裁定 116・2026-10-30。記入の返事は変えない）
        fieldSlipPrintMarker.markLinked(slipId, request);
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("entry", outcome.entry());
        result.put("warning", outcome.payableWarning());
        return ResponseEntity.status(HttpStatus.CREATED).body(result);
    }

    /**
     * 今日の精算の「補記」（v3 ③）。中身は {@code /ledger/confirm} と同じ記入だが、操作者（ログイン中の人）と
     * 補記したことを cash_audit_log へ残す —— 「今日の変更」に並べるため。レスポンスも同じ {@code {entry, warning}}。
     */
    @PostMapping("/ledger/supplement")
    public ResponseEntity<Map<String, Object>> supplementLedger(@RequestBody Map<String, Object> body,
                                                                HttpServletRequest request) {
        Object raw = body == null ? null : body.get("slipId");
        if (raw == null) throw new IllegalArgumentException("slipId を指定してください");
        CurrentActor actor = actors.requireActor(request);
        var outcome = cashService.supplementLedgerEntry(Long.valueOf(raw.toString()), actor.name());
        fieldSlipPrintMarker.markLinked(Long.valueOf(raw.toString()), request);
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("entry", outcome.entry());
        result.put("warning", outcome.payableWarning());
        return ResponseEntity.status(HttpStatus.CREATED).body(result);
    }

    /**
     * 今日の変更（v3 ⑥・見るだけ）。その日の初期資金・補充・出納帳の取消／補記・手書き経費の訂正／取消・精算を
     * 時刻順に返す。伝票ごとの通常の記入は含めない。
     */
    @GetMapping("/changes")
    public ResponseEntity<Map<String, Object>> getDayChanges(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(changeTimelineService.timeline(date));
    }

    @GetMapping("/ledger/check/{slipId}")
    public ResponseEntity<Map<String, Boolean>> checkSlipConfirmed(@PathVariable Long slipId) {
        boolean confirmed = cashService.isSlipConfirmed(slipId);
        return ResponseEntity.ok(Map.of("confirmed", confirmed));
    }

    /** 取消の本体。理由は URL に載せない（アクセスログに残るため）— JSON body で受ける */
    public record CancelLedgerRequest(String reason) {}

    /**
     * 記帳取消。レスポンスは {@code {warning}}。
     * {@code warning} は「記帳取消は成立したが買掛金は取消していない」場合の理由
     * （一部支払済みなど）。以前は 204 で本体が無く、log.warn だけで誰にも届かなかった。
     *
     * <p>大王 2026-10-07: 取消は<b>操作員にも開く</b>。代わりに<b>理由を必須</b>にし、誰が・いつ・なぜを
     * cash_audit_log（取消と同一トランザクション）へ残す。操作者は<b>ログイン中の人から取る</b>
     * （画面から渡された名前は信用しない）。権限は三層で揃える（navConfig／前端の画面／この API）。</p>
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @DeleteMapping("/ledger/{id}")
    public ResponseEntity<Map<String, Object>> cancelLedgerEntry(
            @PathVariable Long id,
            @RequestBody(required = false) CancelLedgerRequest body,
            HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("warning", cashService.cancelLedgerEntry(id, actor.name(), body == null ? null : body.reason()));
        return ResponseEntity.ok(result);
    }

    /** 別の日へ移す本体（{@code {toDate, reason}}）。理由は URL に載せない */
    public record MoveRequest(String toDate, String reason) {}

    /**
     * 現金日結 v3 ③「別の日へ移す」（大王 2026-10-18 第 7 批）。同じ束でその日に記入された伝票をまとめて移す。
     * 操作者はログイン中の人。レスポンスは {@code {from, to, ledgerIds, slipNos, amount, fromDelta, toDelta}}
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/ledger/{id}/move")
    public ResponseEntity<Map<String, Object>> moveLedgerEntry(@PathVariable Long id,
            @RequestBody(required = false) MoveRequest body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok(cashService.moveLedgerEntry(id, parseMoveDate(body),
                body == null ? null : body.reason(), actor.name()));
    }

    private static LocalDate parseMoveDate(MoveRequest body) {
        if (body == null || body.toDate() == null || body.toDate().isBlank()) return null;
        try {
            return LocalDate.parse(body.toDate().trim());
        } catch (java.time.format.DateTimeParseException e) {
            throw new IllegalArgumentException("移す先の日が読めません");
        }
    }

    /** 記帳取消（伝票ID指定）。レスポンスは {@code {warning}} — 上と同じ契約（理由必須・操作者はログイン者）。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @DeleteMapping("/ledger/by-slip/{slipId}")
    public ResponseEntity<Map<String, Object>> cancelLedgerBySlip(
            @PathVariable Long slipId,
            @RequestBody(required = false) CancelLedgerRequest body,
            HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("warning", cashService.cancelLedgerBySlipId(slipId, actor.name(), body == null ? null : body.reason()));
        return ResponseEntity.ok(result);
    }

    // ========== 出納帳の統計区（第二批 Step7） ==========
    // ⚠️ ここに @RequireRole を付けない。/stats/* は ADMIN 限定だが、大王の裁定で
    // 出納帳の統計は担当者も見られる（「不分人」）— この画面だけの話ではなく、
    // このコントローラ自体がクラスレベルの role 門を持たない設計に揃えている。

    /** 品目別集計（重量・金額・加重平均単価）。口径は出納帳そのもの — Service 側の注釈参照 */
    @GetMapping("/ledger/product-summary")
    public ResponseEntity<List<com.scrapmetalrecycling.dto.LedgerAnalyticsDTO.ProductSummaryRow>> getLedgerProductSummary(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(cashService.getLedgerProductSummary(dateFrom, dateTo));
    }

    /** 記帳した仕入明細の数量分析。出納帳と同じくJWT保持者が閲覧できる。 */
    @GetMapping("/ledger/quantity-summary")
    public ResponseEntity<com.scrapmetalrecycling.dto.LedgerAnalyticsDTO.QuantitySummary> getLedgerQuantitySummary(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(cashService.getLedgerQuantitySummary(dateFrom, dateTo));
    }

    /** 日別合計（毎日の推移・曜日別統計）。enrichLedgerSequences を経由しない軽量パス */
    @GetMapping("/ledger/daily-totals")
    public ResponseEntity<List<com.scrapmetalrecycling.dto.LedgerAnalyticsDTO.DailyTotalRow>> getLedgerDailyTotals(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(cashService.getLedgerDailyTotals(dateFrom, dateTo));
    }

    /**
     * 出納帳に居てはいけない/居るのが怪しい行（2026-08-22）。
     *
     * <p>一覧・集計が仕入だけを返すようになったので、外れた行はここでしか見えない。
     * <b>読みは上の統計と同じく門を付けない</b>（大王の裁定「不分人」）— 担当者が
     * 「あれ、この売りが出納帳に居る」と気づけることに意味がある。
     * 直す操作のほうは ADMIN（{@code POST /slips/{id}/reclassify-as-sale}）。</p>
     */
    @GetMapping("/ledger/misfiled")
    public ResponseEntity<List<com.scrapmetalrecycling.dto.LedgerAnalyticsDTO.MisfiledRow>> getLedgerMisfiled(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        return ResponseEntity.ok(cashService.getLedgerMisfiled(dateFrom, dateTo));
    }

    /**
     * まだ出納帳に届いていない・届いたら {@link #getLedgerMisfiled} と同じ形の事故になる伝票
     * （2026-08-22）。大王が本番の未記入帯で実際に見つけた実例（北村金属・富山繫・西田金属の
     * 印刷済み伝票が84〜115日放置）を先出しする窓。
     *
     * <p><b>日付パラメータは無い</b> —— 出納帳の月選択と無関係に、現在時点の残骸を全部出す。
     * <b>読みは上と同じく門を付けない</b>（不分人）。直す操作は既存の汎用エンドポイント
     * {@code PATCH /slips/{id}/slip-type}（ADMIN）をそのまま使う（新設しない）。</p>
     */
    @GetMapping("/ledger/unconfirmed-sales-partner")
    public ResponseEntity<List<com.scrapmetalrecycling.dto.LedgerAnalyticsDTO.UnconfirmedSalesPartnerRow>>
            getUnconfirmedSalesPartnerPurchases() {
        return ResponseEntity.ok(cashService.getUnconfirmedSalesPartnerPurchases());
    }

    /**
     * 印刷済み・出納帳未記入の伝票一覧（未記入帯の母数）。
     *
     * <p>前端 {@code useLedgerStats.ts} が {@code /slips/search}（status=PRINTED +
     * dateFrom 硬編碼）で代用していたのを専用の窓にした。floor（Excel 移行データの崖 =
     * {@code app.cash.pending-floor-date}）は後端が持つ — 前端に日付を持たせない。
     * <b>読みは上の統計と同じく門を付けない</b>（不分人）。</p>
     */
    @GetMapping("/ledger/pending")
    public ResponseEntity<List<com.scrapmetalrecycling.dto.LedgerAnalyticsDTO.PendingPrintedRow>>
            getLedgerPending(@RequestParam(required = false, defaultValue = "false") boolean nonCashOnly) {
        return ResponseEntity.ok(cashService.getLedgerPendingPrinted(nonCashOnly));
    }

    // ========== その他費用 ==========

    @GetMapping("/expenses")
    public ResponseEntity<List<CashExpense>> getExpenses(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        if (dateTo != null) {
            return ResponseEntity.ok(cashService.getExpensesByRange(date, dateTo));
        }
        return ResponseEntity.ok(cashService.getExpenses(date));
    }

    @PostMapping("/expenses")
    public ResponseEntity<CashExpense> addExpense(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashExpenseRequest body,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(cashBusinessTransactions.createPettyExpense(idempotencyKey, body, request));
    }

    /** 費用の訂正（監査付き）。現金事実に紐づいた行の保護は service が判定する。 */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PutMapping("/expenses/{id}")
    public ResponseEntity<CashExpense> updateExpense(@PathVariable Long id,
            @RequestBody Map<String, Object> body, HttpServletRequest request) {
        if (body.get("date") == null || body.get("amount") == null) {
            throw new IllegalArgumentException("date, amount は必須です");
        }
        BigDecimal amount = new BigDecimal(body.get("amount").toString());
        if (amount.compareTo(BigDecimal.ZERO) <= 0) {
            throw new IllegalArgumentException("金額は0より大きい値を指定してください");
        }
        Long categoryId = body.get("categoryId") != null
                ? Long.valueOf(body.get("categoryId").toString()) : null;
        // 記録と同じく accountId が本線。訂正だけ旧経路のままにすると、
        // 新方式で記録した行を一度直しただけで科目が消える
        Long accountId = body.get("accountId") != null
                ? Long.valueOf(body.get("accountId").toString()) : null;
        String operator = cashBusinessTransactions.requireExpenseEditor(request).name();
        // 領収書日: キーが無い＝旧クライアントなので既存値を変えない。キーがあれば（空・null＝消す）で置き換える
        boolean receiptDateProvided = body.containsKey("receiptDate");
        LocalDate receiptDate = null;
        if (receiptDateProvided && body.get("receiptDate") != null
                && !body.get("receiptDate").toString().isBlank()) {
            try {
                receiptDate = LocalDate.parse(body.get("receiptDate").toString());
            } catch (java.time.format.DateTimeParseException e) {
                throw new IllegalArgumentException("領収書日は YYYY-MM-DD で指定してください");
            }
        }
        return ResponseEntity.ok(cashService.updateExpense(id,
                LocalDate.parse((String) body.get("date")), receiptDateProvided, receiptDate, categoryId,
                (String) body.get("categoryName"), accountId, amount,
                (String) body.getOrDefault("description", ""), operator));
    }

    @RequireRole({"ADMIN", "OPERATOR"})
    @DeleteMapping("/expenses/{id}")
    public ResponseEntity<Void> deleteExpense(@PathVariable Long id,
            HttpServletRequest request) {
        cashService.deleteExpense(id, cashBusinessTransactions.requireExpenseEditor(request).name());
        return ResponseEntity.noContent().build();
    }

    /** 現金日結 v3 ③ の手書き経費の金額を直す（{@code {amount, reason}}・理由必須）。日付・科目・摘要は変えない */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/expenses/{id}/amend")
    public ResponseEntity<CashExpense> amendExpenseAmount(@PathVariable Long id,
            @RequestBody Map<String, Object> body, HttpServletRequest request) {
        String operator = cashBusinessTransactions.requireExpenseEditor(request).name();
        BigDecimal amount = body.get("amount") == null ? null : new BigDecimal(body.get("amount").toString());
        String reason = body.get("reason") == null ? null : body.get("reason").toString();
        return ResponseEntity.ok(cashService.amendExpenseAmount(id, amount, reason, operator));
    }

    /** 現金日結 v3 ③ の手書き経費を取り消す（{@code {reason}}・理由必須）。伝票の無い行なので出納帳から消えるだけ */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/expenses/{id}/cancel")
    public ResponseEntity<Void> cancelExpense(@PathVariable Long id,
            @RequestBody(required = false) Map<String, Object> body, HttpServletRequest request) {
        String operator = cashBusinessTransactions.requireExpenseEditor(request).name();
        String reason = body == null || body.get("reason") == null ? null : body.get("reason").toString();
        cashService.cancelExpense(id, reason, operator);
        return ResponseEntity.noContent().build();
    }

    /** 現金日結 v3 ③ の手書き経費を別の日へ移す（{@code {toDate, reason}}・理由必須）。金額・科目・摘要は変えない */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/expenses/{id}/move")
    public ResponseEntity<CashExpense> moveExpense(@PathVariable Long id,
            @RequestBody(required = false) MoveRequest body, HttpServletRequest request) {
        String operator = cashBusinessTransactions.requireExpenseEditor(request).name();
        return ResponseEntity.ok(cashService.moveExpense(id, parseMoveDate(body),
                body == null ? null : body.reason(), operator));
    }

    /**
     * 経費の手動分類（F4 Part2）。原文（摘要・説明）には触れず account_id のみを立てる。
     * 誰がいつ決めたかを記録するので、自動分類（AUTO）と区別が付く。
     */
    @RequireRole({"ADMIN", "OPERATOR"})  // 費用の訂正権限。科目マスタの管理権限は変更しない。
    @PatchMapping("/expenses/{id}/account")
    public ResponseEntity<CashExpense> assignExpenseAccount(
            @PathVariable Long id,
            @RequestBody AssignAccountRequest body,
            HttpServletRequest request) {
        String operator = cashBusinessTransactions.requireExpenseEditor(request).name();
        return ResponseEntity.ok(
                expenseAccountService.assignAccount(id, body.getAccountId(), operator));
    }

    // ========== 費用カテゴリ ==========

    @GetMapping("/expense-categories")
    public ResponseEntity<List<ExpenseCategory>> getExpenseCategories() {
        return ResponseEntity.ok(cashService.getExpenseCategories());
    }

    /**
     * 経費カテゴリの追加。記録の途中で「このカテゴリが無い」となったとき、
     * その場で足せるように録入と同じ権限にしてある（マスタ管理画面へ行かせない）。
     * 同名が既に居ればそれを返す（重複を作らない）。
     */
    @PostMapping("/expense-categories")
    public ResponseEntity<ExpenseCategory> addExpenseCategory(@RequestBody Map<String, Object> body) {
        String name = (String) body.get("name");
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(cashService.addExpenseCategory(name));
    }

    // ========== 日次サマリー ==========

    @GetMapping("/summary")
    public ResponseEntity<Map<String, Object>> getDailySummary(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        if (dateTo != null) {
            return ResponseEntity.ok(cashService.getRangeSummary(date, dateTo));
        }
        return ResponseEntity.ok(cashService.getDailySummary(date));
    }

    // ========== 今日の開始残高（手で決める・Q-20260926-16） ==========

    /**
     * その日の開始残高を手で決める。過去の日も可・メモは任意（大王 2026-09-26 問答）。
     *
     * <p><b>ロール制限は置かない</b> —— 入金の訂正と同じ 2026-09-02 裁定「谁都可以」。
     * 追跡は監査行（同じトランザクション）と、行に残す「決めた瞬間に引き継いでいた額」が担う。</p>
     */
    @PutMapping("/opening")
    public ResponseEntity<com.scrapmetalrecycling.entity.DailyCashOpening> setOpeningBalance(
            @RequestBody Map<String, Object> body, HttpServletRequest request) {
        if (body.get("date") == null) {
            throw new IllegalArgumentException("date は必須です");
        }
        CurrentActor actor = actors.requireActor(request);
        LocalDate date = LocalDate.parse((String) body.get("date"));
        String notes = (String) body.getOrDefault("notes", null);
        if (body.get("denominations") instanceof Map<?, ?> raw) {
            // 面額（枚数）で手填する（大王 2026-10-08）。2000 円札は廃止（422）
            if (raw.containsKey("yen2000")) {
                throw new RetiredCashDenominationException("yen2000");
            }
            Map<String, Integer> denominations = new java.util.LinkedHashMap<>();
            for (Map.Entry<?, ?> e : raw.entrySet()) {
                Integer n = intOrNull(e.getValue());
                denominations.put(String.valueOf(e.getKey()), n);
            }
            return ResponseEntity.ok(cashService.setOpeningDenominations(date, denominations, notes, actor.name()));
        }
        if (body.get("amount") == null) {
            throw new IllegalArgumentException("denominations か amount のどちらかは必須です");
        }
        BigDecimal amount;
        try {
            amount = new BigDecimal(body.get("amount").toString().trim());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("開始残高は数字で入力してください");
        }
        return ResponseEntity.ok(cashService.setOpeningBalance(date, amount, notes, actor.name()));
    }

    /** 手で決めた開始残高を外して、前回の実測の引き継ぎへ戻す（ロール制限なし・理由は上と同じ） */
    @DeleteMapping("/opening")
    public ResponseEntity<Void> clearOpeningBalance(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            HttpServletRequest request) {
        cashService.clearOpeningBalance(date, (String) request.getAttribute("operatorName"));
        return ResponseEntity.noContent().build();
    }

    // ========== 小口現金（経費専用の財布） ==========

    /** 小口現金の月次帳簿（残高連算）。口径は税理士の経費一覧CSVと同一 */
    @GetMapping("/petty-cash")
    public ResponseEntity<Map<String, Object>> getPettyCashMonth(
            @RequestParam int year, @RequestParam int month) {
        if (month < 1 || month > 12) {
            return ResponseEntity.badRequest().build();
        }
        return ResponseEntity.ok(cashService.getPettyCashMonth(year, month));
    }

    // ========== 金種計算 ==========

    @GetMapping("/count")
    public ResponseEntity<DailyCashCount> getCashCount(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        DailyCashCount count = cashService.getCashCount(date);
        return ResponseEntity.ok(count);
    }

    /**
     * 結算。操作者はログイン者（解決できるときは body の closedBy より優先）。サーバが理論残高を権威的に再計算し、
     * 画面が見ていた値（expectedTotalSeen）と違えば 409 EXPECTED_CHANGED、差額≠0 で備考が空なら 400 NOTES_REQUIRED。
     */
    @PostMapping("/count")
    public ResponseEntity<DailyCashCount> saveCashCount(@RequestBody DailyCashCount body, HttpServletRequest request) {
        actors.resolve(request).ifPresent(actor -> body.setClosedBy(actor.name()));
        LocalDate date = body.getCountDate() != null ? body.getCountDate() : JstBusinessDate.today();
        DailyCashCount saved = cashService.saveCashCount(date, body);
        draftService.delete(date); // 結算が通ったら下書きは不要（失敗時は残す）
        // 締めた直後に #経営日報 へ営業日報（大王 2026-10-18）。結算の応答を Slack の往復で待たせない・失敗しても結算は成功のまま
        java.util.concurrent.CompletableFuture.runAsync(() -> dailyReportService.onDayClosed(date));
        return ResponseEntity.ok(saved);
    }

    /**
     * 現金日結 STEP 1「印紙代を取り出しました」（大王 2026-10-18 D 草稿 v2）。押した時の印紙代と、押した人（ログイン者）・時刻を残す。
     * ロール制限は置かない（決算と同じ・誰でも決算できる）。決算を止める門ではない。
     */
    @PostMapping("/stamp-out")
    public ResponseEntity<Map<String, Object>> markStampOut(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        if (body.get("date") == null) {
            throw new IllegalArgumentException("date は必須です");
        }
        LocalDate date = LocalDate.parse((String) body.get("date"));
        String operator = actors.requireActor(request).name();
        return ResponseEntity.ok(cashService.markStampOut(date, operator));
    }

    /** STEP 1 の取り消し（押し間違い）。決算済みの日に写した記録は動かさない */
    @DeleteMapping("/stamp-out")
    public ResponseEntity<Void> clearStampOut(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date, HttpServletRequest request) {
        String operator = actors.requireActor(request).name();
        cashService.clearStampOut(date, operator);
        return ResponseEntity.noContent().build();
    }

    /**
     * 出納帳の各行が属する 1 回の取引（続き伝票・拆单）と印紙代（大王 2026-10-12 出納帳 CSV 草稿）。
     * {@code /ledger} と同じ範囲・同じ母数（仕入・テスト除外）。印紙の判定は日結と同じ {@code CashSpentService}
     */
    @GetMapping("/ledger-bundles")
    public ResponseEntity<List<com.scrapmetalrecycling.service.CashSpentService.LedgerBundle>> getLedgerBundles(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo) {
        LocalDate to = dateTo == null ? dateFrom : dateTo;
        if (to.isBefore(dateFrom) || dateFrom.plusDays(366).isBefore(to)) {
            throw new IllegalArgumentException("期間は 1 年以内で指定してください");
        }
        return ResponseEntity.ok(spentService.ledgerBundles(dateFrom, to));
    }

    /** 今日の仕入で払った現金（実付額）の行。合計は実付額（伝票合計 − 印紙代）。summary.purchaseSpent と一致するのは v2 の日だけ —— v3 の purchaseSpent は伝票合計で、差は summary.stampDeductionTotal */
    @GetMapping("/spent-rows")
    public ResponseEntity<Map<String, Object>> getSpentRows(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(cashService.spentRows(date));
    }

    // ========== 現金補充の累計（1b） ==========

    @GetMapping("/replenish/today")
    public ResponseEntity<Map<String, Object>> getReplenishToday(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(replenishService.today(date));
    }

    /** 「いまの総枚数を target にする」。差を 1 行の流水（正負可）で記録。冪等キーで再送を吸収 */
    @PostMapping("/replenish")
    public ResponseEntity<Map<String, Object>> replenish(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        if (body.get("date") == null) {
            throw new IllegalArgumentException("date は必須です");
        }
        String key0 = body.get("idempotencyKey") == null ? null : body.get("idempotencyKey").toString();
        if (body.get("kind") != null) {
            // 「記録を追加」（草稿 v3）: 入れる IN（in）／取り出す OUT（out）／両替 EXCHANGE（in と out）。理由は任意
            @SuppressWarnings("unchecked")
            Map<String, ?> in = body.get("in") instanceof Map<?, ?> m ? (Map<String, ?>) m : null;
            @SuppressWarnings("unchecked")
            Map<String, ?> out = body.get("out") instanceof Map<?, ?> m ? (Map<String, ?>) m : null;
            String reason = body.get("reason") == null ? null : body.get("reason").toString();
            return ResponseEntity.ok(replenishService.record(LocalDate.parse(body.get("date").toString()),
                    body.get("kind").toString(), in, out, reason, key0, actor.name()));
        }
        if (body.get("add") instanceof Map<?, ?> a) {
            // 「＋ 補充する」（v3）: 入れた枚数を 1 行で足す。精算頁 ② と開単頁の「現金補充」の共通の入口
            @SuppressWarnings("unchecked")
            Map<String, ?> add = (Map<String, ?>) a;
            String notes = body.get("notes") == null ? null : body.get("notes").toString();
            return ResponseEntity.ok(replenishService.add(LocalDate.parse(body.get("date").toString()),
                    add, notes, key0, actor.name()));
        }
        @SuppressWarnings("unchecked")
        Map<String, ?> target = body.get("target") instanceof Map<?, ?> m ? (Map<String, ?>) m : null;
        Long baseVersion = body.get("baseVersion") instanceof Number n ? n.longValue() : null;
        return ResponseEntity.ok(replenishService.replenish(LocalDate.parse(body.get("date").toString()),
                target, key0, baseVersion, actor.name()));
    }

    /**
     * 補充 1 件の枚数をまとめて直す（理由は任意・草稿 v3 の画面は行ごとの PUT /replenish/{id}/lines/{line}）。決算後も直せる —— 差額は自動で計算し直され、
     * 画面は「決算後に修正あり」で知らせる。ロール制限なし（入金の訂正と同じ 2026-09-02 裁定）
     */
    @PutMapping("/replenish/{id}")
    public ResponseEntity<Map<String, Object>> editReplenish(@PathVariable Long id, @RequestBody Map<String, Object> body,
                                                             HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        @SuppressWarnings("unchecked")
        Map<String, ?> counts = body.get("counts") instanceof Map<?, ?> m ? (Map<String, ?>) m : null;
        String reason = body.get("reason") == null ? null : body.get("reason").toString();
        return ResponseEntity.ok(replenishService.edit(id, counts, reason, actor.name()));
    }

    /** 補充 1 件の取消（理由は任意・草稿 v3）。隠すだけで戻せる。痕跡は監査に残り、② の一覧に灰色で出る。応答はその日の補充の最新 */
    @DeleteMapping("/replenish/{id}")
    public ResponseEntity<Map<String, Object>> deleteReplenish(@PathVariable Long id, @RequestParam(required = false) String reason,
                                                               HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        LocalDate date = replenishService.checkDeletable(id, reason);
        cashService.deleteDeposit(id, actor.name(), com.scrapmetalrecycling.service.CashReplenishService.optionalReason(reason));
        return ResponseEntity.ok(replenishService.today(date));
    }

    /** 記録の 1 行の枚数を直す（草稿 v3・1 以上・理由は任意）。応答はその日の補充の最新 */
    @PutMapping("/replenish/{id}/lines/{line}")
    public ResponseEntity<Map<String, Object>> editReplenishLine(@PathVariable Long id, @PathVariable int line,
                                                                 @RequestBody Map<String, Object> body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        Integer count = body.get("count") instanceof Number n && n.doubleValue() == Math.rint(n.doubleValue()) ? n.intValue() : null;
        String reason = body.get("reason") == null ? null : body.get("reason").toString();
        return ResponseEntity.ok(replenishService.editLine(id, line, count, reason, null, actor.name()));
    }

    /** 記録の 1 行を消す（草稿 v3・隠すだけ・戻せる・理由は任意） */
    @DeleteMapping("/replenish/{id}/lines/{line}")
    public ResponseEntity<Map<String, Object>> deleteReplenishLine(@PathVariable Long id, @PathVariable int line,
                                                                   @RequestParam(required = false) String reason,
                                                                   HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok(replenishService.deleteLine(id, line, reason, null, actor.name()));
    }

    /** 消した 1 行を戻す（草稿 v3） */
    @PostMapping("/replenish/{id}/lines/{line}/restore")
    public ResponseEntity<Map<String, Object>> restoreReplenishLine(@PathVariable Long id, @PathVariable int line,
                                                                    HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok(replenishService.restoreLine(id, line, null, null, actor.name()));
    }

    /**
     * 「今日の変更」の 1 件を取り消す（草稿 v3）: 記録の追加→その記録を消す／まるごと削除→戻す／行の削除→行を戻す／
     * 行の枚数→元の枚数へ。逆の操作の監査に {@code undo=<この変更の id>} が残り、元の変更は「取り消し済み」になる。
     * 取り消せないものは 409 REPLENISH_UNDO_UNAVAILABLE
     */
    @PostMapping("/replenish/changes/{auditId}/undo")
    public ResponseEntity<Map<String, Object>> undoReplenishChange(@PathVariable Long auditId, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        return ResponseEntity.ok(replenishService.undo(auditId, actor.name()));
    }

    /**
     * 取り消した補充を戻す（V167・大王 2026-10-19「误删了也能撤回」）。消したときの枚数・時刻のまま ② へ戻り、
     * 監査 DEPOSIT/RESTORE が残る。理由は任意。決算後も戻せる（差額は計算し直され「決算後に修正あり」に出る）。
     * ロール制限なし（取消と同じ）。応答はその日の補充の最新
     */
    @PostMapping("/replenish/{id}/restore")
    public ResponseEntity<Map<String, Object>> restoreReplenish(@PathVariable Long id,
                                                                @RequestBody(required = false) Map<String, Object> body,
                                                                HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        LocalDate date = replenishService.checkRestorable(id);
        String reason = body == null || body.get("reason") == null ? null : body.get("reason").toString();
        cashService.restoreDeposit(id, actor.name(), com.scrapmetalrecycling.service.CashReplenishService.optionalReason(reason));
        return ResponseEntity.ok(replenishService.today(date));
    }

    // ========== 結算の下書き（1b） ==========

    @GetMapping("/settlement-draft")
    public ResponseEntity<Map<String, Object>> getSettlementDraft(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        Map<String, Object> draft = draftService.get(date);
        return draft == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(draft);
    }

    @PutMapping("/settlement-draft")
    public ResponseEntity<Map<String, Object>> putSettlementDraft(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        if (body.get("date") == null) {
            throw new IllegalArgumentException("date は必須です");
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> payload = body.get("payload") instanceof Map<?, ?> m ? (Map<String, Object>) m : null;
        String base = body.get("baseUpdatedAt") == null ? null : body.get("baseUpdatedAt").toString();
        return ResponseEntity.ok(draftService.put(LocalDate.parse(body.get("date").toString()), payload, base, actor.name()));
    }

    @DeleteMapping("/settlement-draft")
    public ResponseEntity<Void> deleteSettlementDraft(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        draftService.delete(date);
        return ResponseEntity.noContent().build();
    }

    // ========== 出納帳の金額修正と突合（2b） ==========

    /** 現金行だけ。理由必須・expectedVersion で楽観ロック。伝票は動かさない */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PutMapping("/ledger/{id}/amount")
    public ResponseEntity<Map<String, Object>> amendLedgerAmount(
            @PathVariable Long id, @RequestBody Map<String, Object> body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        BigDecimal amount = body.get("amount") == null ? null : new BigDecimal(body.get("amount").toString());
        Integer expected = body.get("expectedVersion") instanceof Number n ? n.intValue() : null;
        String reason = body.get("reason") == null ? null : body.get("reason").toString();
        return ResponseEntity.ok(amendService.amend(id, amount, reason, expected, actor.name()));
    }

    @GetMapping("/ledger/{id}/changes")
    public ResponseEntity<List<Map<String, Object>>> getLedgerChanges(@PathVariable Long id) {
        return ResponseEntity.ok(amendService.changes(id));
    }

    /** 出納帳の 1 行に「確認済み」の印を付ける／外す（{@code {checked: true|false}}）。目印だけで金額には効かない */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PutMapping("/ledger/{id}/checked")
    public ResponseEntity<Map<String, Object>> setLedgerChecked(
            @PathVariable Long id, @RequestBody Map<String, Object> body, HttpServletRequest request) {
        CurrentActor actor = actors.requireActor(request);
        if (!(body.get("checked") instanceof Boolean checked)) {
            throw new IllegalArgumentException("checked は true か false で指定してください");
        }
        return ResponseEntity.ok(reconcileService.setChecked(id, checked, actor.name()));
    }

    @GetMapping("/reconcile")
    public ResponseEntity<Map<String, Object>> reconcile(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(reconcileService.reconcile(date));
    }
}
