package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Closed response vocabulary for Task 4 cash closing. */
public final class CashClosingViews {

    private CashClosingViews() { }

    public enum NextTask {
        UNINITIALIZED,
        BASELINE_COUNT_REQUIRED,
        CUSTODY_PENDING,
        CASH_HANDOVER_OUTSTANDING,
        READY,
        START_COUNT,
        SUBMIT_COUNT,
        RECOUNT_SECOND,
        RECOUNT_THIRD,
        ADMIN_ADJUDICATION_REQUIRED,
        VARIANCE_SETTLEMENT_REQUIRED,
        SAFE_ADMIN_APPROVAL_REQUIRED,
        CLOSED,
        NO_CLOSE_REQUIRED,
        REOPENED,
        BLOCKED
    }

    public enum AllowedAction {
        START_BASELINE,
        RECORD_EXTERNAL_CASH_IN,
        RECORD_EXTERNAL_CASH_OUT,
        TRANSFER_FROM_SAFE,
        RECORD_PAYABLE_CASH,
        RECORD_PETTY_EXPENSE,
        HANDOVER_ORDER_CASH,
        RETURN_CASH_PAYOUT,
        INITIATE_CUSTODY,
        CONFIRM_CUSTODY,
        CANCEL_CUSTODY,
        EMERGENCY_CUSTODY_TAKEOVER,
        START_COUNT,
        SUBMIT_COUNT,
        VIEW_COUNT_ADJUDICATION,
        ADJUDICATE_COUNT,
        CANCEL_COUNT,
        SETTLE_VARIANCE,
        APPROVE_SAFE_CLOSE,
        /** 月中の実査を確定する（V72）。締めずに帳簿を実際へ合わせる。月末は APPROVE_SAFE_CLOSE のほう */
        SETTLE_SAFE_SPOT_COUNT,
        REOPEN_CLOSE,
        VIEW_EVENT,
        VIEW_ENVELOPE
    }

    public enum TaskUrgency {
        BLOCKING,
        ACTION_REQUIRED,
        INFORMATIONAL
    }

    public enum PrimaryTaskTargetKind {
        WORKSPACE,
        ACCOUNT,
        CUSTODY_HANDOVER,
        CASH_ORDER,
        COUNT_SESSION
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PrimaryTaskTarget(PrimaryTaskTargetKind kind, String accountCode,
                                    UUID handoverId, Long slipId, Integer slipVersion,
                                    UUID countSessionId) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PrimaryTask(NextTask type, String label, String explanation,
                              PrimaryTaskTarget target, TaskUrgency urgency,
                              AllowedAction primaryAction, String blockingReason) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Workspace(LocalDate serverBusinessDate, LocalDate operationalHorizon,
                            PrimaryTask primaryTask, Set<AllowedAction> globalAllowedActions,
                            List<AccountTask> accounts,
                            List<OutstandingCashOrder> outstandingCashOrders,
                            long outstandingCashOrderCount, boolean outstandingCashOrdersTruncated,
                            Long companyControlledCashTotal, boolean controlledTotalRedacted,
                            boolean canManageFunds) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AccountTask(String accountCode, String readiness,
                              CashControlViews.PeriodView currentPeriod,
                              CashControlViews.OperatorView currentCustodian,
                              CashControlViews.PendingCustody pendingCustody,
                              NextTask nextTask, Set<AllowedAction> allowedActions,
                              Long availableBalance, Long restrictedBalance,
                              Long controlledTotal, ActiveCountSession activeCountSession,
                              VarianceCaseSummary variance, CloseSummary activeClose) { }

    public record OutstandingCashOrder(long slipId, int slipVersion, String slipNo,
                                       LocalDate transactionDate, Long customerId,
                                       String customerName, String fullPlate,
                                       String paymentMethod, String status, Long amount,
                                       Long cashPayoutEventId, Set<AllowedAction> allowedActions) { }

    public record ActiveCountSession(UUID sessionId, int attemptCount, NextTask nextTask,
                                     Set<AllowedAction> allowedActions) { }

    public record VarianceCaseSummary(long varianceCaseId, String kind, String state) { }

    public record CloseSummary(long closeVersionId, int revision, String state,
                               OffsetDateTime closedAt) { }

    public record ManagerOverview(Workspace workspace, List<ManagerAnomaly> anomalies,
                                  List<ManagerEnvelope> envelopes,
                                  List<ManagerEvent> recentEvents,
                                  List<VarianceCaseSummary> varianceQueue,
                                  boolean varianceQueueTruncated) { }

    public record ManagerAnomaly(String code, String severity, String accountCode,
                                 OffsetDateTime detectedAt) { }

    public record ManagerEnvelope(long envelopeId, long varianceCaseId, String sealNo,
                                  Long amount, String currentState,
                                  CashControlViews.OperatorView sealedBy,
                                  CashControlViews.OperatorView receivedBy,
                                  OffsetDateTime sealedAt) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ManagerEvent(long eventId, String eventType, String accountCode,
                               Long signedAmount, OffsetDateTime occurredAt) { }

    public record BlindAttemptResult(UUID sessionId, int attemptNoAccepted,
                                     NextTask nextTask, Set<AllowedAction> allowedActions) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record CountTerminalResult(UUID sessionId, Long closeVersionId, NextTask nextTask,
                                      Set<AllowedAction> allowedActions, Long expectedTotal,
                                      Long actualTotal, Long variance) { }

    public record AdjudicationView(UUID sessionId, List<AdjudicationAttempt> attempts,
                                   Set<AllowedAction> allowedActions) { }

    public record AdjudicationAttempt(long attemptId, int attemptNo,
                                      CashCountDenominations denominations, long total) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record VarianceSettlementContext(UUID sessionId, String accountCode,
                                             String varianceKind, long expectedTotal,
                                             long actualTotal, long absoluteVariance,
                                             CashCountDenominations acceptedDenominations,
                                             CashControlViews.OperatorView currentCustodian,
                                             Set<AllowedAction> allowedActions,
                                             String blockingReason) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record SafeFinalizeContext(UUID sessionId, String accountCode, String closeMode,
                                      boolean nextReviewRequired,
                                      List<SafeEnvelopeContext> eligibleEnvelopes,
                                      Set<AllowedAction> allowedActions,
                                      String blockingReason) { }

    public record SafeEnvelopeContext(long envelopeId, String sealNo, long amount) { }

    public record BaselineResult(LocalDate operationalHorizon, NextTask nextTask,
                                 Set<AllowedAction> allowedActions) { }

    public record VarianceSettlementResult(UUID sessionId, long closeVersionId,
                                           long varianceCaseId, NextTask nextTask) { }

    public record SafeFinalizeResult(UUID sessionId, long closeVersionId,
                                     String closeState, NextTask nextTask) { }

    /**
     * 金庫の実査の結果（V72）。<b>closeVersionId を持たない</b> —— 期間を閉じないため。
     * adjustmentEventId は差異があったときだけ入る（帳簿を動かした事実）。
     */
    public record SpotCountResult(UUID sessionId, long spotCountId, Long adjustmentEventId,
                                  long expectedTotal, long countedTotal, long variance,
                                  NextTask nextTask) { }

    public record ReopenResult(long closeVersionId, String accountCode,
                               NextTask nextTask, Set<AllowedAction> allowedActions) { }
}
