package com.scrapmetalrecycling.dto;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Typed response surface for cash-control reads and commands. */
public final class CashControlViews {

    private CashControlViews() { }

    public record TransferResult(UUID transferId, long eventId, String fromAccount,
                                 String toAccount, long amount, LocalDate businessDate,
                                 OffsetDateTime occurredAt, Map<String, Integer> denominations) { }

    public record ExternalCashResult(long eventId, String eventType, String source,
                                     String externalReference, long amount,
                                     LocalDate businessDate, OffsetDateTime occurredAt,
                                     Map<String, Integer> denominations) { }

    /** Canonical persisted effect returned by explicit business cash commands and replays. */
    public record BusinessMovementResult(long eventId, String eventType, String accountCode,
                                         long amount, LocalDate businessDate,
                                         OffsetDateTime occurredAt, String sourceType,
                                         String sourceId) { }

    public record CustodyResult(UUID handoverId, String accountCode, String state,
                                OperatorView outgoing, OperatorView incoming,
                                OperatorView currentCustodian, OffsetDateTime initiatedAt,
                                OffsetDateTime actedAt, String reason) { }

    public record OperatorView(Long operatorId, String loginCode, String name) { }

    public record Overview(List<AccountOverview> accounts,
                           long sealedRestrictedTotal, Long safeControlledTotal) { }

    public record AccountOverview(String accountCode, String displayName, String closeCadence,
                                  String readiness, Long availableBalance, long restrictedBalance,
                                  Long controlledTotal, OperatorView currentCustodian,
                                  PendingCustody pendingCustody, LastEvent lastEvent,
                                  PeriodView currentPeriod, VarianceSummary unresolvedVariances,
                                  long diagnosticPostingCount) { }

    public record PendingCustody(UUID handoverId, OperatorView outgoing, OperatorView incoming,
                                 OffsetDateTime initiatedAt) { }

    public record LastEvent(long eventId, String eventType, long accountSeq,
                            Long signedAmount, LocalDate businessDate, OffsetDateTime occurredAt) { }

    public record PeriodView(Long periodId, LocalDate periodStart, LocalDate periodEnd,
                             String state, Long activeCloseVersionId, Integer closeRevision,
                             String closeState, OffsetDateTime closedAt) { }

    public record VarianceSummary(long count, long shortageTotal, long overageTotal) { }

    public record EventDetail(long eventId, String eventType, LocalDate businessDate,
                              OffsetDateTime occurredAt, long amount, String sourceType,
                              String sourceId, String reason, OperatorView actor,
                              UUID transferId, Long varianceCaseId, Long envelopeId,
                              Long reversalOfEventId, TransferView transfer,
                              VarianceView variance, EnvelopeView envelope,
                              List<PostingView> postings,
                              Map<String, Integer> denominations,
                              List<ApprovalView> approvals,
                              CashReturnContext cashReturn) { }

    public record CashReturnContext(long payoutEventId, String accountCode,
                                    long confirmationAmount, Long returnEventId,
                                    Set<CashClosingViews.AllowedAction> allowedActions,
                                    String blockingReason) { }

    public record TransferView(UUID transferId, String fromAccount, String toAccount,
                               long amount, LocalDate businessDate, OffsetDateTime occurredAt) { }

    public record VarianceView(long varianceCaseId, String accountCode, String kind,
                               long originalExpected, long initialActual, long originalVariance,
                               String currentState, String causeCode, OffsetDateTime nextReviewAt) { }

    public record EnvelopeView(long envelopeId, String sealNo, long amount, String currentState,
                               OffsetDateTime sealedAt, OffsetDateTime transitionedAt) { }

    public record PostingView(String accountCode, long accountSeq, long signedAmount,
                              boolean affectsOperatingExpected) { }

    public record ApprovalView(long approvalId, String actionType, String decision,
                               OperatorView approver, String reason, OffsetDateTime decidedAt) { }
}
