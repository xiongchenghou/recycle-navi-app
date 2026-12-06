package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.PayableDTO;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.PayablePaymentRequest;
import com.scrapmetalrecycling.dto.BankReconciliationDTO;
import com.scrapmetalrecycling.dto.BankReconciliationRequest;
import com.scrapmetalrecycling.service.PayableService;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import com.scrapmetalrecycling.service.CashControlException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import com.scrapmetalrecycling.service.PayableStatementPdfService;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * 買掛金モジュール API — V7 / F1会計基盤
 *
 * 契約（フロントと並行開発 — フィールド名固定）:
 *   GET  /payables                    → PayableDTO の素の配列
 *   GET  /payables/summary            → {unpaidCount, unpaidAmount, ..., prepaidTotal}
 *   GET  /payables/payments           → 支払履歴の素の配列
 *   POST /payables/payments           → {id, allocations, prepaidUsed, prepaidAdded}
 *   POST /payables/payments/{id}/void → ADMIN限定
 */
@RestController
@RequestMapping("/payables")
@RequiredArgsConstructor
public class PayableController {

    private final PayableService payableService;
    private final PayableStatementPdfService statementPdfService;
    private final CashBusinessTransactionService cashBusinessTransactions;

    @GetMapping
    public ResponseEntity<List<PayableDTO>> list(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Long customerId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dueFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dueTo) {
        return ResponseEntity.ok(payableService.list(status, customerId, dueFrom, dueTo));
    }

    @GetMapping("/summary")
    public ResponseEntity<Map<String, Object>> summary() {
        return ResponseEntity.ok(payableService.getSummary());
    }

    @GetMapping("/payments")
    public ResponseEntity<List<PayablePaymentDTO>> listPayments(
            @RequestParam(required = false) Long customerId,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(payableService.listPayments(customerId, from, to));
    }

    /** 操作員が銀行明細と見比べる振込支払一覧。銀行APIや明細取込には依存しない。 */
    @GetMapping("/bank-reconciliation")
    public ResponseEntity<List<BankReconciliationDTO>> bankReconciliation(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(payableService.listBankReconciliation(from, to));
    }

    /** ADMIN / OPERATOR 共通。照合は元支払を変更せず追加式監査として保存する。 */
    @PostMapping("/payments/{id}/bank-reconciliations")
    public ResponseEntity<BankReconciliationDTO> reconcileBankPayment(
            @PathVariable Long id,
            @Valid @RequestBody BankReconciliationRequest request,
            @RequestAttribute(value = "operatorName", required = false) String jwtOperator) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(payableService.reconcileBankPayment(id, request, jwtOperator));
    }

    /**
     * 支払の登録。<b>ADMIN 限定にしていない</b>（V7 の判断。
     * {@code PayableControllerSecurityTest} が固定している）。
     * 登録は監査ログが残り取消もできる日常事務で、危険なのは逆向の取消のほうだから。
     *
     * <p>2026-09-06 裁定で画面側も ADMIN / OPERATOR の双方へ揃えた。現金支払は
     * 現役操作員・担当 PIN・手渡し確認・金額再入力・冪等キーを別々に検査し、
     * 取消だけは引き続き ADMIN に限定する。</p>
     */
    @PostMapping("/payments")
    public ResponseEntity<PayablePaymentDTO> recordPayment(
            @RequestBody PayablePaymentRequest request,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestAttribute(value = "operatorName", required = false) String jwtOperator,
            HttpServletRequest servletRequest) {
        if ("CASH".equals(request.getMethod())) {
            return ResponseEntity.status(HttpStatus.CREATED)
                    .body(cashBusinessTransactions.recordCashPayable(
                            idempotencyKey, request, servletRequest));
        }
        if (request.getCashHandover() != null) {
            throw new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY,
                    "CASH_HANDOVER_FORBIDDEN_FOR_TRANSFER",
                    "振込支払に cashHandover は指定できません");
        }
        // 🔴 振込は振込先の 5 欄が必須（BOARD #42・施行規則 10 条: 金融機関名・口座番号・名義）。
        //    画面で止めるだけでは足りない —— 権限と要の検査は後端で
        List<String> missing = com.scrapmetalrecycling.service.TransferAccount.problems(request.getBankName(),
                request.getBankBranch(), request.getAccountType(), request.getAccountNumber(), request.getAccountHolder());
        if (!missing.isEmpty()) {
            throw new IllegalArgumentException("振込先を入力してください: " + String.join("・", missing));
        }
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(payableService.recordPayment(request, jwtOperator));
    }

    /**
     * 同じ客の前回の振込先（BOARD #42・大王 2026-09-27「第二次起自动带出上次、可改」）。
     * 無ければ 204。支払の登録と同じ権限（ADMIN / OPERATOR）。
     */
    @GetMapping("/customers/{customerId}/last-transfer-account")
    public ResponseEntity<PayablePaymentDTO> lastTransferAccount(@PathVariable Long customerId) {
        PayablePaymentDTO last = payableService.lastTransferAccount(customerId);
        return last == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(last);
    }

    /**
     * 支払明細書PDF — 取引先へ渡す「今回いくら振り込むか」の一枚。
     * 支払予定表の行（取引先 × 支払期日）がそのまま1枚に対応する。
     */
    @GetMapping("/statement/pdf")
    public ResponseEntity<byte[]> statementPdf(
            @RequestParam Long customerId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dueDate) {
        byte[] pdf = statementPdfService.generate(customerId, dueDate);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDispositionFormData("attachment",
                "shiharai_meisai_" + customerId + "_" + dueDate + ".pdf");
        return new ResponseEntity<>(pdf, headers, HttpStatus.OK);
    }

    @RequireRole("ADMIN")
    @PostMapping("/payments/{id}/void")
    public ResponseEntity<PayablePaymentDTO> voidPayment(
            @PathVariable Long id,
            @RequestAttribute(value = "operatorName", required = false) String jwtOperator) {
        return ResponseEntity.ok(payableService.voidPayment(id, jwtOperator));
    }
}
