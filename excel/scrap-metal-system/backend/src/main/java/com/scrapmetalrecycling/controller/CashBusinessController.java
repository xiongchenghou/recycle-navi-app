package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.service.CashBusinessTransactionService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Explicit physical-cash business commands; legacy accounting routes remain independent. */
@RestController
@RequestMapping("/cash-control")
public class CashBusinessController {

    private final CashBusinessTransactionService transactions;

    public CashBusinessController(CashBusinessTransactionService transactions) {
        this.transactions = transactions;
    }

    @PostMapping("/orders/{slipId}/cash-handover")
    public ResponseEntity<CashControlViews.BusinessMovementResult> orderHandover(
            @PathVariable long slipId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.OrderCashHandover body,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(transactions.handoverCashOrder(slipId, idempotencyKey, body, request));
    }

    @PostMapping("/events/{payoutEventId}/cash-return")
    public ResponseEntity<CashControlViews.BusinessMovementResult> cashReturn(
            @PathVariable long payoutEventId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashControlRequests.CashReturn body,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(transactions.returnCashPayout(payoutEventId, idempotencyKey, body, request));
    }
}
