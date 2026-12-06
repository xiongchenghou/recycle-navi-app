package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CreateShipmentRequest;
import com.scrapmetalrecycling.dto.ShipmentAdjustmentDTO;
import com.scrapmetalrecycling.dto.ShipmentDTO;
import com.scrapmetalrecycling.entity.ShipmentPhoto;
import com.scrapmetalrecycling.service.ShipmentPdfService;
import com.scrapmetalrecycling.service.ShipmentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/shipments")
@RequiredArgsConstructor
@RequireRole("ADMIN")  // F6 モスボール: 出荷側は現状システム外運用（本番実績 0 件）。データと API は温存し ADMIN のみ
public class ShipmentController {

    private final ShipmentService shipmentService;
    private final ShipmentPdfService shipmentPdfService;

    @GetMapping("/today")
    public ResponseEntity<List<ShipmentDTO>> getTodayShipments() {
        return ResponseEntity.ok(shipmentService.getTodayShipments());
    }

    @GetMapping("/{id}")
    public ResponseEntity<ShipmentDTO> getById(@PathVariable Long id) {
        return ResponseEntity.ok(shipmentService.getById(id));
    }

    @GetMapping("/{id}/print")
    public ResponseEntity<ShipmentDTO> getPrintData(@PathVariable Long id) {
        return ResponseEntity.ok(shipmentService.getPrintData(id));
    }

    @GetMapping("/{id}/pdf")
    public ResponseEntity<byte[]> downloadPdf(@PathVariable Long id) {
        byte[] pdf = shipmentPdfService.generateShipmentPdf(id);
        ShipmentDTO shipment = shipmentService.getById(id);
        String fileName = "shipment_" + shipment.getShipmentNo() + ".pdf";

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDispositionFormData("attachment", fileName);
        return new ResponseEntity<>(pdf, headers, HttpStatus.OK);
    }

    @GetMapping("/search")
    public ResponseEntity<Map<String, Object>> search(
            @RequestParam(required = false) String customerName,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateFrom,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dateTo,
            @RequestParam(defaultValue = "1") Integer page,
            @RequestParam(defaultValue = "20") Integer size) {
        LocalDateTime dtFrom = dateFrom != null ? dateFrom.atStartOfDay() : null;
        LocalDateTime dtTo = dateTo != null ? dateTo.plusDays(1).atStartOfDay() : null;
        return ResponseEntity.ok(shipmentService.searchPaged(customerName, status, dtFrom, dtTo, page, size));
    }

    @PostMapping
    public ResponseEntity<ShipmentDTO> create(@Valid @RequestBody CreateShipmentRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(shipmentService.create(request));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ShipmentDTO> update(@PathVariable Long id,
                                               @Valid @RequestBody CreateShipmentRequest request) {
        return ResponseEntity.ok(shipmentService.update(id, request));
    }

    @PatchMapping("/{id}/status")
    public ResponseEntity<ShipmentDTO> changeStatus(@PathVariable Long id,
                                                     @RequestBody Map<String, String> body) {
        String newStatus = body.get("status");
        String reason = body.getOrDefault("reason", "");
        return ResponseEntity.ok(shipmentService.changeStatus(id, newStatus, reason));
    }

    /**
     * 入金予定日の単筆変更（F8: 自動計算が実態と違うとき現場で直せる）。
     * body: {"paymentDueDate": "2026-09-30"} / {"paymentDueDate": null} = 自動計算し直す。
     */
    @PatchMapping("/{id}/due-date")
    public ResponseEntity<ShipmentDTO> changeDueDate(@PathVariable Long id,
                                                     @RequestBody Map<String, String> body,
                                                     jakarta.servlet.http.HttpServletRequest request) {
        if (!body.containsKey("paymentDueDate")) {
            throw new IllegalArgumentException("paymentDueDate は必須です（null で自動計算に戻す）");
        }
        String raw = body.get("paymentDueDate");
        LocalDate due;
        try {
            due = (raw == null || raw.isBlank()) ? null : LocalDate.parse(raw);
        } catch (java.time.format.DateTimeParseException e) {
            throw new IllegalArgumentException("paymentDueDate の形式が不正です（yyyy-MM-dd）: " + raw);
        }
        String operator = (String) request.getAttribute("operatorName");
        return ResponseEntity.ok(shipmentService.changePaymentDueDate(id, due, operator));
    }

    @PostMapping("/{id}/adjustments")
    public ResponseEntity<ShipmentAdjustmentDTO> addAdjustment(@PathVariable Long id,
                                                                 @RequestBody ShipmentAdjustmentDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(shipmentService.addAdjustment(id, dto));
    }

    @PostMapping("/{id}/photos")
    public ResponseEntity<Void> uploadPhoto(@PathVariable Long id,
                                             @RequestBody Map<String, String> body) {
        shipmentService.uploadPhoto(id,
                body.get("photoType"),
                body.get("imageData"),
                body.get("fileName"));
        return ResponseEntity.status(HttpStatus.CREATED).build();
    }

    @GetMapping("/{id}/photos")
    public ResponseEntity<List<ShipmentPhoto>> getPhotos(@PathVariable Long id) {
        return ResponseEntity.ok(shipmentService.getPhotos(id));
    }

    @DeleteMapping("/photos/{photoId}")
    public ResponseEntity<Void> deletePhoto(@PathVariable Long photoId) {
        shipmentService.deletePhoto(photoId);
        return ResponseEntity.noContent().build();
    }
}
