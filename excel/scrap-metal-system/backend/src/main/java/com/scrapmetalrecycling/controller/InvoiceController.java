package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.InvoiceDTO;
import com.scrapmetalrecycling.service.InvoicePdfService;
import com.scrapmetalrecycling.service.InvoiceService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/invoices")
@RequiredArgsConstructor
public class InvoiceController {

    private final InvoiceService invoiceService;
    private final InvoicePdfService invoicePdfService;

    /** 全請求書一覧（金額入り）。前端の現役呼び出しは無いが、経営数字なので ADMIN で閉じる */
    @GetMapping
    @RequireRole("ADMIN")
    public ResponseEntity<List<InvoiceDTO>> getAll(@RequestParam(required = false) String q) {
        if (q != null && !q.isEmpty()) {
            return ResponseEntity.ok(invoiceService.search(q));
        }
        return ResponseEntity.ok(invoiceService.getAll());
    }

    /**
     * 単件取得（請求額・入金額入り）。listIssued が ADMIN なのに id 直打ちで
     * 金額が読めた抜け道を塞ぐ。OPERATOR の開単が使うのは by-customer のみ。
     */
    @GetMapping("/{id}")
    @RequireRole("ADMIN")
    public ResponseEntity<InvoiceDTO> getById(@PathVariable Long id) {
        return ResponseEntity.ok(invoiceService.getById(id));
    }

    @GetMapping("/by-customer")
    public ResponseEntity<List<InvoiceDTO>> getByCustomer(@RequestParam Long customerId) {
        return ResponseEntity.ok(invoiceService.getByCustomerId(customerId));
    }

    /**
     * 売掛金画面の請求書一覧 — 発行済みの本物だけ（顧客詳細の請求書番号メモは除く）。
     * 請求額は経営数字なので ADMIN。
     */
    @GetMapping("/issued")
    @RequireRole("ADMIN")
    public ResponseEntity<List<InvoiceDTO>> listIssued() {
        return ResponseEntity.ok(invoiceService.listIssued());
    }

    /** 請求書に紐付く出荷の内訳（一覧行の展開） */
    @GetMapping("/{id}/shipments")
    @RequireRole("ADMIN")
    public ResponseEntity<List<Map<String, Object>>> listShipments(@PathVariable Long id) {
        return ResponseEntity.ok(invoiceService.listShipments(id));
    }

    /**
     * 請求書生成 — 請求額を確定させる経営操作なので ADMIN（F8-D で明示）。
     *   customerId 指定あり → 単一顧客の請求書を発行
     *   customerId 指定なし → 全顧客の月末一括発行（顧客ごとの結果リストを返す）
     *
     * <p>クラスレベルには付けない。SlipForm は開単時に GET /invoices/by-customer を
     * 読むので、クラスごと締めると OPERATOR の開単が壊れる。</p>
     */
    @PostMapping("/generate")
    @RequireRole("ADMIN")
    public ResponseEntity<?> generate(@RequestBody Map<String, Object> body) {
        Object closing = body.get("closingDate");
        if (closing == null || closing.toString().isBlank()) {
            throw new IllegalArgumentException("closingDate は必須です（yyyy-MM-dd）");
        }
        LocalDate closingDate = LocalDate.parse(closing.toString());

        Object customerId = body.get("customerId");
        if (customerId != null && !customerId.toString().isBlank()) {
            InvoiceDTO invoice = invoiceService.generateForCustomer(
                    Long.valueOf(customerId.toString()), closingDate);
            return ResponseEntity.status(HttpStatus.CREATED).body(invoice);
        }
        return ResponseEntity.ok(invoiceService.generateMonthEnd(closingDate));
    }

    /** 請求書取消（出荷の紐付け解除 + CANCELLED）— ADMIN限定 */
    @PostMapping("/{id}/cancel")
    @RequireRole("ADMIN")
    public ResponseEntity<InvoiceDTO> cancel(@PathVariable Long id) {
        return ResponseEntity.ok(invoiceService.cancelInvoice(id));
    }

    /** 請求書PDFダウンロード（請求額そのものなので listIssued と同じ ADMIN） */
    @GetMapping("/{id}/pdf")
    @RequireRole("ADMIN")
    public ResponseEntity<byte[]> downloadPdf(@PathVariable Long id) {
        byte[] pdf = invoicePdfService.generateInvoicePdf(id);
        InvoiceDTO invoice = invoiceService.getById(id);
        String fileName = "invoice_" + (invoice.getInvoiceNo() != null ? invoice.getInvoiceNo() : id) + ".pdf";

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDispositionFormData("attachment", fileName);
        return new ResponseEntity<>(pdf, headers, HttpStatus.OK);
    }

    @PostMapping
    public ResponseEntity<InvoiceDTO> create(@RequestBody InvoiceDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(invoiceService.create(dto));
    }

    /** 前端に呼び出しが無い（顧客詳細の番号メモは作る・消すだけ）。発行済みの備考などは ADMIN だけ（P1-5・2026-09-26） */
    @PutMapping("/{id}")
    @RequireRole("ADMIN")
    public ResponseEntity<InvoiceDTO> update(@PathVariable Long id, @RequestBody InvoiceDTO dto) {
        return ResponseEntity.ok(invoiceService.update(id, dto));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        invoiceService.delete(id);
        return ResponseEntity.noContent().build();
    }
}
