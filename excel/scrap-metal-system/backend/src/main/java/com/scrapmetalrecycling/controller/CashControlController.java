package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.service.CashControlService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/** New typed API; legacy /cash routes remain untouched. */
@RestController
@RequestMapping("/cash-control")
public class CashControlController {

    private final CashControlService service;

    public CashControlController(CashControlService service) {
        this.service = service;
    }

    @GetMapping("/overview")
    public CashControlViews.Overview overview(HttpServletRequest request) {
        return service.overview(request);
    }

    @GetMapping("/events/{eventId}")
    public CashControlViews.EventDetail event(@PathVariable long eventId,
                                              HttpServletRequest request) {
        return service.eventDetail(eventId, request);
    }

    @PostMapping("/transfers")
    public ResponseEntity<CashControlViews.TransferResult> transfer(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.Transfer body,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.transfer(idempotencyKey, body, request));
    }

    @PostMapping("/safe/external-cash")
    public ResponseEntity<CashControlViews.ExternalCashResult> externalCash(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.ExternalCash body,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.externalCash(idempotencyKey, body, request));
    }

    @PostMapping("/accounts/{accountCode}/custody-handovers")
    public ResponseEntity<CashControlViews.CustodyResult> initiateCustody(
            @PathVariable String accountCode,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.CustodyInitiate body,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(service.initiateCustody(accountCode, idempotencyKey, body, request));
    }

    @PostMapping("/custody-handovers/{handoverId}/confirm")
    public CashControlViews.CustodyResult confirmCustody(
            @PathVariable UUID handoverId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.PinAction body,
            HttpServletRequest request) {
        return service.confirmCustody(handoverId, idempotencyKey, body, request);
    }

    @PostMapping("/custody-handovers/{handoverId}/cancel")
    public CashControlViews.CustodyResult cancelCustody(
            @PathVariable UUID handoverId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.ReasonAction body,
            HttpServletRequest request) {
        return service.cancelCustody(handoverId, idempotencyKey, body, request);
    }

    @RequireRole("ADMIN")
    @PostMapping("/custody-handovers/{handoverId}/emergency-takeover")
    public CashControlViews.CustodyResult emergencyTakeover(
            @PathVariable UUID handoverId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.EmergencyTakeover body,
            HttpServletRequest request) {
        return service.emergencyTakeover(handoverId, idempotencyKey, body, request);
    }
}
