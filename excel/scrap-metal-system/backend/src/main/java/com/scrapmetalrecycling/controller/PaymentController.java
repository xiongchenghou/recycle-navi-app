package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CollectionLogDTO;
import com.scrapmetalrecycling.dto.PaymentDTO;
import com.scrapmetalrecycling.dto.ReceivableShipmentDTO;
import com.scrapmetalrecycling.service.PaymentService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/payments")
@RequiredArgsConstructor
@RequireRole("ADMIN")  // F6 モスボール: 入金側は現状システム外運用（本番実績 0 件）。データと API は温存し ADMIN のみ
public class PaymentController {

    private final PaymentService paymentService;

    /** 顧客別入金一覧 */
    @GetMapping("/customer/{customerId}")
    public ResponseEntity<List<PaymentDTO>> getCustomerPayments(@PathVariable Long customerId) {
        return ResponseEntity.ok(paymentService.getCustomerPayments(customerId));
    }

    /** 顧客残高（未払い合計） */
    @GetMapping("/customer/{customerId}/balance")
    public ResponseEntity<Map<String, Object>> getCustomerBalance(@PathVariable Long customerId) {
        return ResponseEntity.ok(paymentService.getCustomerBalance(customerId));
    }

    /** 顧客の期限超過出荷伝票一覧 */
    @GetMapping("/customer/{customerId}/overdue")
    public ResponseEntity<List<Map<String, Object>>> getOverdueShipments(@PathVariable Long customerId) {
        return ResponseEntity.ok(paymentService.getOverdueShipments(customerId));
    }

    /** 全顧客の期限超過サマリー */
    @GetMapping("/overdue-summary")
    public ResponseEntity<List<Map<String, Object>>> getOverdueSummary() {
        return ResponseEntity.ok(paymentService.getOverdueSummary());
    }

    /**
     * 入金記録。既定で FIFO 自動消込まで同一トランザクションで行う
     * （body に autoAllocate=false を入れたときだけ記録だけで止める）。
     */
    @PostMapping
    public ResponseEntity<PaymentDTO> recordPayment(@RequestBody PaymentDTO dto,
                                                    HttpServletRequest request) {
        String operator = (String) request.getAttribute("operatorName");
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(paymentService.recordPayment(dto, operator));
    }

    /** 売掛金サマリー（未収 / 一部入金 / 期日超過 / 本日期日） */
    @GetMapping("/receivable-summary")
    public ResponseEntity<Map<String, Object>> receivableSummary() {
        return ResponseEntity.ok(paymentService.getReceivableSummary());
    }

    /** 未収出荷の全量一覧（買主別ワークベンチの母数。サマリーと同一算法・同一口径） */
    @GetMapping("/receivable-shipments")
    public ResponseEntity<List<ReceivableShipmentDTO>> receivableShipments() {
        return ResponseEntity.ok(paymentService.listReceivableShipments());
    }

    /**
     * 未充当入金の件数と合計 {@code {count, total}}。
     * 前端の未充当 KPI 用 — {@code GET /payments}（LIMIT 500 切片）の前端合算を置き換える。
     * 権限はクラスレベルの ADMIN に従う。
     */
    @GetMapping("/unallocated-summary")
    public ResponseEntity<Map<String, Object>> unallocatedSummary() {
        return ResponseEntity.ok(paymentService.getUnallocatedSummary());
    }

    /** 入金履歴（期間指定。取消済みも含む） */
    @GetMapping
    public ResponseEntity<List<PaymentDTO>> listPayments(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(paymentService.listPayments(from, to));
    }

    /** 入金取消（消込を全部ほどき、出荷と請求書を巻き戻す。行は監査のため残す） */
    @PostMapping("/{id}/void")
    public ResponseEntity<PaymentDTO> voidPayment(@PathVariable Long id, HttpServletRequest request) {
        String operator = (String) request.getAttribute("operatorName");
        return ResponseEntity.ok(paymentService.voidPayment(id, operator));
    }

    /** 手動消込 */
    @PostMapping("/{id}/allocate")
    public ResponseEntity<PaymentDTO> manualAllocate(@PathVariable Long id,
                                                      @RequestBody List<PaymentDTO.AllocationRequest> allocations) {
        return ResponseEntity.ok(paymentService.manualAllocate(id, allocations));
    }

    /** 自動消込 (FIFO) */
    @PostMapping("/{id}/auto-allocate")
    public ResponseEntity<PaymentDTO> autoAllocate(@PathVariable Long id) {
        return ResponseEntity.ok(paymentService.autoAllocate(id));
    }

    /** 顧客の督促履歴 */
    @GetMapping("/customer/{customerId}/collection-logs")
    public ResponseEntity<List<CollectionLogDTO>> getCollectionLogs(@PathVariable Long customerId) {
        return ResponseEntity.ok(paymentService.getCollectionLogs(customerId));
    }

    /** 全顧客の最新督促記録（顧客につき1行。買主別ワークベンチの「要フォロー」列用） */
    @GetMapping("/collection-logs/latest")
    public ResponseEntity<List<CollectionLogDTO>> latestCollectionLogs() {
        return ResponseEntity.ok(paymentService.getLatestCollectionLogs());
    }

    /** 督促記録追加 */
    @PostMapping("/collection-logs")
    public ResponseEntity<CollectionLogDTO> addCollectionLog(@RequestBody CollectionLogDTO dto,
                                                             HttpServletRequest request) {
        String operator = (String) request.getAttribute("operatorName");
        return ResponseEntity.status(HttpStatus.CREATED).body(paymentService.addCollectionLog(dto, operator));
    }
}
