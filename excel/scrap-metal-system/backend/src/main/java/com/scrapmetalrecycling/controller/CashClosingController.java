package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CashClosingRequests;
import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.service.CashClosingQueryService;
import com.scrapmetalrecycling.service.CashClosingTransactionService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/cash-control")
public class CashClosingController {

    private final CashClosingTransactionService transactions;
    private final CashClosingQueryService queries;

    public CashClosingController(CashClosingTransactionService transactions,
                                 CashClosingQueryService queries) {
        this.transactions = transactions;
        this.queries = queries;
    }

    @GetMapping("/workspace")
    public CashClosingViews.Workspace workspace(HttpServletRequest request) {
        return queries.workspace(request);
    }

    @GetMapping("/manager/overview")
    @RequireRole("ADMIN")
    public CashClosingViews.ManagerOverview managerOverview(HttpServletRequest request) {
        return queries.managerOverview(request);
    }

    @PostMapping("/cutover/baseline-start")
    @RequireRole("ADMIN")
    public CashClosingViews.BaselineResult startBaseline(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.BaselineStart body,
            HttpServletRequest request) {
        return transactions.startBaseline(idempotencyKey, body, request);
    }

    @PostMapping("/accounts/{accountCode}/count-sessions")
    public Object startCount(
            @PathVariable String accountCode,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.StartCount body,
            HttpServletRequest request) {
        return transactions.startCount(accountCode, idempotencyKey, body, request);
    }

    @PostMapping("/count-sessions/{sessionId}/attempts")
    public Object submitAttempt(
            @PathVariable UUID sessionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.CountAttempt body,
            HttpServletRequest request) {
        return transactions.submitAttempt(sessionId, idempotencyKey, body, request);
    }

    @GetMapping("/count-sessions/{sessionId}/adjudication")
    @RequireRole("ADMIN")
    public CashClosingViews.AdjudicationView adjudication(
            @PathVariable UUID sessionId, HttpServletRequest request) {
        return transactions.adjudication(sessionId, request);
    }

    @GetMapping("/count-sessions/{sessionId}/variance-settlement-context")
    @RequireRole("ADMIN")
    public CashClosingViews.VarianceSettlementContext varianceSettlementContext(
            @PathVariable UUID sessionId, HttpServletRequest request) {
        return transactions.varianceSettlementContext(sessionId, request);
    }

    @GetMapping("/count-sessions/{sessionId}/safe-finalize-context")
    @RequireRole("ADMIN")
    public CashClosingViews.SafeFinalizeContext safeFinalizeContext(
            @PathVariable UUID sessionId, HttpServletRequest request) {
        return transactions.safeFinalizeContext(sessionId, request);
    }

    @PostMapping("/count-sessions/{sessionId}/adjudicate")
    @RequireRole("ADMIN")
    public Object adjudicate(
            @PathVariable UUID sessionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.Adjudicate body,
            HttpServletRequest request) {
        return transactions.adjudicate(sessionId, idempotencyKey, body, request);
    }

    @PostMapping("/count-sessions/{sessionId}/cancel")
    public Object cancelCount(
            @PathVariable UUID sessionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.CancelCount body,
            HttpServletRequest request) {
        return transactions.cancelCount(sessionId, idempotencyKey, body, request);
    }

    @PostMapping("/count-sessions/{sessionId}/variance-settlement")
    @RequireRole("ADMIN")
    public CashClosingViews.VarianceSettlementResult settleVariance(
            @PathVariable UUID sessionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.VarianceSettlement body,
            HttpServletRequest request) {
        return transactions.settleVariance(sessionId, idempotencyKey, body, request);
    }

    @PostMapping("/count-sessions/{sessionId}/safe-finalize")
    @RequireRole("ADMIN")
    public CashClosingViews.SafeFinalizeResult finalizeSafe(
            @PathVariable UUID sessionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.SafeFinalize body,
            HttpServletRequest request) {
        return transactions.finalizeSafe(sessionId, idempotencyKey, body, request);
    }

    /**
     * 金庫の実査を確定する（V72）。締めずに帳簿を実際へ合わせる。
     * 月末の確定は {@link #finalizeSafe} のほう。
     */
    @PostMapping("/count-sessions/{sessionId}/safe-spot-count")
    @RequireRole("ADMIN")
    public CashClosingViews.SpotCountResult settleSafeSpotCount(
            @PathVariable UUID sessionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.SpotCountSettle body,
            HttpServletRequest request) {
        return transactions.settleSafeSpotCount(sessionId, idempotencyKey, body, request);
    }

    @PostMapping("/close-versions/{closeId}/reopen")
    @RequireRole("ADMIN")
    public CashClosingViews.ReopenResult reopen(
            @PathVariable long closeId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody(required = false) CashClosingRequests.Reopen body,
            HttpServletRequest request) {
        return transactions.reopen(closeId, idempotencyKey, body, request);
    }
}
