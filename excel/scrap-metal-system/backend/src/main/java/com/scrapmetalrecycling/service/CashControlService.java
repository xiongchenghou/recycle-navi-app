package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.dto.CashDenominationQuantities;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** Commands and read models for the V60 three-account cash ledger. */
@Service
public class CashControlService {

    public static final String SAFE = "SAFE_RESERVE";
    public static final String PURCHASE = "PURCHASE_DRAWER";
    public static final String PETTY = "PETTY_CASH";
    private static final List<String> ALL_ACCOUNTS = List.of(PETTY, PURCHASE, SAFE);
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final int MAX_IDEMPOTENCY_KEY = 120;
    private static final int MAX_REASON = 2_000;

    private final CashControlRepository repository;
    private final CurrentActorService currentActors;
    private final CashActionPinVerifier pinVerifier;
    private final Clock clock;

    @Autowired
    public CashControlService(CashControlRepository repository, CurrentActorService currentActors,
                              CashActionPinVerifier pinVerifier, ObjectProvider<Clock> clocks) {
        this(repository, currentActors, pinVerifier, clocks.getIfAvailable(Clock::systemUTC));
    }

    public CashControlService(CashControlRepository repository, CurrentActorService currentActors,
                              CashActionPinVerifier pinVerifier) {
        this(repository, currentActors, pinVerifier, Clock.systemUTC());
    }

    CashControlService(CashControlRepository repository, CurrentActorService currentActors,
                       CashActionPinVerifier pinVerifier, Clock clock) {
        this.repository = repository;
        this.currentActors = currentActors;
        this.pinVerifier = pinVerifier;
        this.clock = clock;
    }

    @Transactional
    public CashControlViews.TransferResult transfer(String rawIdempotencyKey,
                                                    CashControlRequests.Transfer command,
                                                    HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        requireFundManager(actor);
        if (command == null) throw validation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        String toAccount = requireDrawer(command.getToAccount());
        CashDenominationQuantities quantities = requireDenominations(command.getDenominations());
        long amount = quantities.validatedTotal();
        String reason = normalizeOptional(command.getReason());
        String effectiveReason = reason == null ? "金種指定による内部資金移動" : reason;
        String key = commandKey("transfer", rawIdempotencyKey);
        pinVerifier.verify(actor, requirePin(command.getPin()));

        List<String> accounts = sortedAccounts(SAFE, toAccount);
        Map<String, CashControlRepository.AccountState> states = lockStates(accounts);
        Map<String, CashControlRepository.PeriodState> periods = lockPeriods(accounts);

        var existing = repository.findTransferByIdempotencyKey(key);
        if (existing.isPresent()) {
            assertSameTransfer(existing.get(), actor, toAccount, amount, effectiveReason, quantities);
            return transferResult(existing.get(), quantitiesFromEvent(existing.get().eventId()));
        }
        ServerTime serverTime = serverTime();
        periods = ensureOperationalPeriodsForNewWrite(accounts, periods, serverTime.businessDate());
        requireWritablePeriods(accounts, periods, serverTime.businessDate());
        ensurePostingAllowed(states, accounts);

        UUID transferId = UUID.randomUUID();
        LocalDate businessDate = serverTime.businessDate();
        OffsetDateTime occurredAt = serverTime.occurredAt();
        boolean claimed = repository.insertTransfer(transferId, SAFE, toAccount, amount,
                businessDate, occurredAt, actor.operatorId(), key);
        if (!claimed) {
            CashControlRepository.TransferRow winner = repository.findTransferByIdempotencyKey(key)
                    .orElseThrow(() -> conflict("CASH_IDEMPOTENCY_RACE", "同一操作の確定結果を取得できません"));
            assertSameTransfer(winner, actor, toAccount, amount, effectiveReason, quantities);
            return transferResult(winner, quantitiesFromEvent(winner.eventId()));
        }

        long eventId = repository.insertEvent("INTERNAL_TRANSFER", businessDate, occurredAt, amount,
                "CASH_TRANSFER", transferId.toString(), transferId, childKey("transfer-event", key),
                actor.operatorId(), effectiveReason);
        for (String account : accounts) {
            repository.insertPosting(eventId, account,
                    account.equals(SAFE) ? -amount : amount, true);
        }
        quantities.asOrderedMap().forEach((denomination, quantity) ->
                repository.insertDenominationLine(eventId, denomination, quantity));
        repository.insertApproval("FUND_MANAGEMENT", "CASH_TRANSFER", transferId.toString(),
                actor.operatorId(), actor.operatorId(), effectiveReason,
                childKey("transfer-approval", key));
        return new CashControlViews.TransferResult(transferId, eventId, SAFE, toAccount, amount,
                businessDate, occurredAt, responseVector(quantities.asOrderedMap()));
    }

    @Transactional
    public CashControlViews.ExternalCashResult externalCash(String rawIdempotencyKey,
                                                            CashControlRequests.ExternalCash command,
                                                            HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        requireFundManager(actor);
        if (command == null) throw validation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        String direction = enumValue(command.getDirection(), "direction", "IN", "OUT");
        String eventType = direction.equals("IN") ? "BANK_TO_SAFE_IN" : "SAFE_EXTERNAL_OUT";
        String source = enumValue(command.getSource(), "source", "BANK", "OTHER_WALLET");
        String reference = requiredText(command.getExternalReference(), "CASH_EXTERNAL_REFERENCE_REQUIRED",
                "外部照合番号は必須です", 160);
        String reason = requiredText(command.getReason(), "CASH_REASON_REQUIRED", "理由は必須です", MAX_REASON);
        CashDenominationQuantities quantities = requireDenominations(command.getDenominations());
        long amount = quantities.validatedTotal();
        String key = commandKey("external", rawIdempotencyKey);
        pinVerifier.verify(actor, requirePin(command.getPin()));

        List<String> accounts = List.of(SAFE);
        Map<String, CashControlRepository.AccountState> states = lockStates(accounts);
        Map<String, CashControlRepository.PeriodState> periods = lockPeriods(accounts);

        var existing = repository.findEventByIdempotencyKey(key);
        if (existing.isPresent()) {
            assertSameExternal(existing.get(), actor, eventType, source, reference, reason, amount, quantities);
            return externalResult(existing.get(), quantitiesFromEvent(existing.get().id()));
        }
        ServerTime serverTime = serverTime();
        periods = ensureOperationalPeriodsForNewWrite(accounts, periods, serverTime.businessDate());
        requireWritablePeriods(accounts, periods, serverTime.businessDate());
        ensurePostingAllowed(states, accounts);

        LocalDate businessDate = serverTime.businessDate();
        OffsetDateTime occurredAt = serverTime.occurredAt();
        var claimed = repository.insertExternalEvent(eventType, businessDate, occurredAt, amount,
                source, reference, key, actor.operatorId(), reason);
        if (claimed.isEmpty()) {
            var winner = repository.findEventByIdempotencyKey(key);
            if (winner.isPresent()) {
                assertSameExternal(winner.get(), actor, eventType, source, reference, reason, amount, quantities);
                return externalResult(winner.get(), quantitiesFromEvent(winner.get().id()));
            }
            if (repository.findExternalBySource(eventType, source, reference).isPresent()) {
                throw conflict("CASH_EXTERNAL_REFERENCE_CONFLICT", "同じ外部照合番号は既に記帳されています");
            }
            throw conflict("CASH_IDEMPOTENCY_RACE", "同一操作の確定結果を取得できません");
        }
        long eventId = claimed.get();
        long signedAmount = eventType.equals("BANK_TO_SAFE_IN") ? amount : -amount;
        repository.insertPosting(eventId, SAFE, signedAmount, true);
        quantities.asOrderedMap().forEach((denomination, quantity) -> {
            if (quantity > 0) repository.insertDenominationLine(eventId, denomination, quantity);
        });
        repository.insertApproval("FUND_MANAGEMENT", "CASH_EVENT", Long.toString(eventId),
                actor.operatorId(), actor.operatorId(), reason, childKey("external-approval", key));
        return new CashControlViews.ExternalCashResult(eventId, eventType, source, reference, amount,
                businessDate, occurredAt, responseVector(quantities.asOrderedMap()));
    }

    @Transactional
    public CashControlViews.CustodyResult initiateCustody(String accountCode, String rawIdempotencyKey,
                                                          CashControlRequests.CustodyInitiate command,
                                                          HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        String account = requireDrawer(accountCode);
        if (command == null || command.getIncomingOperatorId() == null) {
            throw validation("CUSTODY_INCOMING_REQUIRED", "引継先の操作員は必須です");
        }
        String reason = normalizeOptional(command.getReason());
        String key = commandKey("custody-init", rawIdempotencyKey);
        if (command.getIncomingOperatorId().equals(actor.operatorId())) {
            throw validation("CUSTODY_PEOPLE_MUST_DIFFER", "引継元と引継先は別の操作員にしてください");
        }

        CashControlRepository.AccountState state = lockStates(List.of(account)).get(account);
        CashControlRepository.PeriodState period = lockPeriods(List.of(account)).get(account);
        var existing = repository.findHandoverByIdempotencyKey(key);
        if (existing.isPresent()) {
            assertSameHandover(existing.get(), account, actor.operatorId(), command.getIncomingOperatorId(), reason);
            return custodyResult(existing.get(), null, "PENDING", existing.get().outgoingOperatorId(), reason);
        }
        requireCustodyTransitionAllowed(period);
        CashControlRepository.OperatorRow incoming = repository.findActiveOperator(command.getIncomingOperatorId())
                .orElseThrow(() -> validation("CUSTODY_INCOMING_INVALID", "引継先は現役の操作員を指定してください"));
        if (state.currentCustodianOperatorId() == null) {
            throw conflict("CUSTODY_NOT_INITIALIZED", "初回管理者は baseline cutover で設定する必要があります");
        }
        if (!state.currentCustodianOperatorId().equals(actor.operatorId())) {
            throw forbidden("CUSTODY_OUTGOING_REQUIRED", "現在の管理者本人だけが引継ぎを開始できます");
        }
        if (state.pendingHandoverId() != null) {
            throw conflict("CUSTODY_HANDOVER_PENDING", "この現金箱には未完了の引継ぎがあります");
        }

        UUID handoverId = UUID.randomUUID();
        if (!repository.insertHandover(handoverId, account, actor.operatorId(), incoming.id(), reason, key)) {
            var winner = repository.findHandoverByIdempotencyKey(key)
                    .orElseThrow(() -> conflict("CASH_IDEMPOTENCY_RACE", "同一操作の確定結果を取得できません"));
            assertSameHandover(winner, account, actor.operatorId(), incoming.id(), reason);
            return custodyResult(winner, null, "PENDING", winner.outgoingOperatorId(), reason);
        }
        repository.setPendingHandover(account, handoverId);
        var handover = repository.findHandoverById(handoverId).orElseThrow();
        return custodyResult(handover, null, "PENDING", actor.operatorId(), reason);
    }

    @Transactional
    public CashControlViews.CustodyResult confirmCustody(UUID handoverId, String rawIdempotencyKey,
                                                         CashControlRequests.PinAction command,
                                                         HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        if (command == null) throw validation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        var handover = requireHandover(handoverId);
        if (handover.incomingOperatorId() != actor.operatorId()) {
            throw forbidden("CUSTODY_INCOMING_REQUIRED", "指定された引継先本人だけが確認できます");
        }
        String key = commandKey("custody-confirm", rawIdempotencyKey);
        pinVerifier.verify(actor, requirePin(command.getPin()));
        CashControlRepository.AccountState state = lockStates(List.of(handover.accountCode()))
                .get(handover.accountCode());
        CashControlRepository.PeriodState period = lockPeriods(List.of(handover.accountCode()))
                .get(handover.accountCode());
        var replay = repository.findHandoverActionByIdempotencyKey(key);
        if (replay.isPresent()) {
            assertSameAction(replay.get(), handoverId, "CONFIRMED", actor.operatorId(), null);
            return custodyResult(handover, replay.get(), "CONFIRMED", actor.operatorId(), null);
        }
        requireCustodyTransitionAllowed(period);
        requirePending(state, handoverId);
        ensureNoTerminalAction(handoverId);
        ActionClaim claim = claimHandoverAction(handoverId, "CONFIRMED", actor.operatorId(),
                null, null, key);
        if (claim.created()) {
            repository.completeHandover(handover.accountCode(), actor.operatorId());
        }
        return custodyResult(handover, claim.action(), "CONFIRMED", actor.operatorId(), null);
    }

    @Transactional
    public CashControlViews.CustodyResult cancelCustody(UUID handoverId, String rawIdempotencyKey,
                                                        CashControlRequests.ReasonAction command,
                                                        HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        var handover = requireHandover(handoverId);
        if (handover.outgoingOperatorId() != actor.operatorId()) {
            throw forbidden("CUSTODY_OUTGOING_REQUIRED", "引継元本人だけが取消できます");
        }
        String reason = requiredText(command == null ? null : command.getReason(),
                "CASH_REASON_REQUIRED", "取消理由は必須です", MAX_REASON);
        String key = commandKey("custody-cancel", rawIdempotencyKey);
        CashControlRepository.AccountState state = lockStates(List.of(handover.accountCode()))
                .get(handover.accountCode());
        var replay = repository.findHandoverActionByIdempotencyKey(key);
        if (replay.isPresent()) {
            assertSameAction(replay.get(), handoverId, "CANCELLED", actor.operatorId(), reason);
            return custodyResult(handover, replay.get(), "CANCELLED", actor.operatorId(), reason);
        }
        requirePending(state, handoverId);
        ensureNoTerminalAction(handoverId);
        ActionClaim claim = claimHandoverAction(handoverId, "CANCELLED", actor.operatorId(),
                null, reason, key);
        if (claim.created()) {
            repository.completeHandover(handover.accountCode(), actor.operatorId());
        }
        return custodyResult(handover, claim.action(), "CANCELLED", actor.operatorId(), reason);
    }

    @Transactional
    public CashControlViews.CustodyResult emergencyTakeover(UUID handoverId,
                                                            String rawIdempotencyKey,
                                                            CashControlRequests.EmergencyTakeover command,
                                                            HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        if (!actor.isAdmin()) {
            throw forbidden("CASH_ADMIN_REQUIRED", "緊急引継ぎは現役 ADMIN だけが実行できます");
        }
        String reason = requiredText(command == null ? null : command.getReason(),
                "CASH_REASON_REQUIRED", "緊急引継ぎの理由は必須です", MAX_REASON);
        String key = commandKey("custody-emergency", rawIdempotencyKey);
        pinVerifier.verify(actor, requirePin(command == null ? null : command.getPin()));
        var handover = requireHandover(handoverId);
        CashControlRepository.AccountState state = lockStates(List.of(handover.accountCode()))
                .get(handover.accountCode());
        CashControlRepository.PeriodState period = lockPeriods(List.of(handover.accountCode()))
                .get(handover.accountCode());
        var replay = repository.findHandoverActionByIdempotencyKey(key);
        if (replay.isPresent()) {
            assertSameAction(replay.get(), handoverId, "EMERGENCY_TAKEOVER", actor.operatorId(), reason);
            return custodyResult(handover, replay.get(), "EMERGENCY_TAKEOVER", actor.operatorId(), reason);
        }
        requireCustodyTransitionAllowed(period);
        requirePending(state, handoverId);
        ensureNoTerminalAction(handoverId);
        long approvalId = repository.insertApproval("EMERGENCY_CUSTODY_TAKEOVER",
                "CASH_CUSTODY_HANDOVER", handoverId.toString(), actor.operatorId(), actor.operatorId(),
                reason, childKey("custody-emergency-approval:" + handoverId, key));
        ActionClaim claim = claimHandoverAction(handoverId, "EMERGENCY_TAKEOVER",
                actor.operatorId(), approvalId, reason, key);
        if (claim.created()) {
            repository.completeHandover(handover.accountCode(), actor.operatorId());
        }
        return custodyResult(handover, claim.action(), "EMERGENCY_TAKEOVER", actor.operatorId(), reason);
    }

    @Transactional
    public CashControlViews.Overview overview(HttpServletRequest request) {
        requireActor(request);
        lockClosingAccounts(ALL_ACCOUNTS);
        // This legacy response has primitive amount fields and cannot express coherent global
        // redaction.  Fail closed while any blind session is active; the V60 workspace remains
        // available and returns the count actions with nullable amounts.
        if (repository.hasAnyBlindCountInProgress()) {
            throw new CashControlException(HttpStatus.CONFLICT,
                    "CASH_COUNT_IN_PROGRESS_REDACTED",
                    "点検中は旧現金サマリーの金額を表示できません");
        }
        List<CashControlRepository.OverviewRow> rows = repository.overviewRows();
        long restricted = rows.isEmpty() ? 0L : rows.getFirst().sealedRestrictedTotal();
        List<CashControlViews.AccountOverview> accounts = new ArrayList<>();
        Long safeControlled = null;
        for (CashControlRepository.OverviewRow row : rows) {
            long accountRestricted = row.accountCode().equals(SAFE) ? row.sealedRestrictedTotal() : 0L;
            Long controlled = row.availableBalance() == null ? null
                    : Math.addExact(row.availableBalance(), accountRestricted);
            if (row.accountCode().equals(SAFE)) safeControlled = controlled;
            CashControlViews.OperatorView custodian = operatorView(row.currentCustodianId(),
                    row.custodianLogin(), row.custodianName());
            CashControlViews.PendingCustody pending = row.pendingHandoverId() == null ? null
                    : new CashControlViews.PendingCustody(row.pendingHandoverId(),
                    operatorView(row.outgoingId(), row.outgoingLogin(), row.outgoingName()),
                    operatorView(row.incomingId(), row.incomingLogin(), row.incomingName()),
                    row.handoverInitiatedAt());
            CashControlViews.LastEvent lastEvent = row.lastEventId() == null ? null
                    : new CashControlViews.LastEvent(row.lastEventId(), row.lastEventType(),
                    row.lastAccountSeq(), row.lastSignedAmount(), row.lastBusinessDate(), row.lastOccurredAt());
            CashControlViews.PeriodView period = row.periodId() == null ? null
                    : new CashControlViews.PeriodView(row.periodId(), row.periodStart(), row.periodEnd(),
                    row.periodState(), row.activeCloseVersionId(), row.closeRevision(), row.closeState(), row.closedAt());
            String readiness = row.availableBalance() == null ? "UNINITIALIZED" : "READY";
            accounts.add(new CashControlViews.AccountOverview(row.accountCode(), row.displayName(), row.cadence(),
                    readiness, row.availableBalance(), accountRestricted, controlled, custodian, pending,
                    lastEvent, period, new CashControlViews.VarianceSummary(row.varianceCount(),
                    row.shortageTotal(), row.overageTotal()), row.diagnosticPostingCount()));
        }
        return new CashControlViews.Overview(List.copyOf(accounts), restricted, safeControlled);
    }

    @Transactional
    public CashControlViews.EventDetail eventDetail(long eventId, HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        lockClosingAccounts(ALL_ACCOUNTS);
        if (repository.hasAnyBlindCountInProgress()) {
            throw new CashControlException(HttpStatus.CONFLICT,
                    "CASH_COUNT_IN_PROGRESS_REDACTED", "点検中は現金イベントの金額を表示できません");
        }
        CashControlRepository.EventRow event = repository.findEventById(eventId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_EVENT_NOT_FOUND", "現金イベントが見つかりません"));
        return new CashControlViews.EventDetail(event.id(), event.eventType(), event.businessDate(),
                event.occurredAt(), event.amount(), event.sourceType(), event.sourceId(), event.reason(),
                new CashControlViews.OperatorView(event.actorOperatorId(), event.actorLoginCode(), event.actorName()),
                event.transferId(), event.varianceCaseId(), event.envelopeId(), event.reversalOfEventId(),
                repository.transferView(event.transferId()), repository.varianceView(event.varianceCaseId()),
                repository.envelopeView(event.envelopeId()), repository.postings(event.id()),
                responseVector(repository.denominationVector(event.id())),
                repository.approvalsForEvent(event), cashReturnContext(event, actor));
    }

    private CashControlViews.CashReturnContext cashReturnContext(
            CashControlRepository.EventRow payout, CurrentActor actor) {
        var definition = CashPayoutReturnPolicy.definitionFor(payout.eventType()).orElse(null);
        if (definition == null) return null;

        LocalDate businessDate = businessServerTime().businessDate();
        LocalDate rangeStart = definition.accountCode().equals(SAFE)
                ? businessDate.withDayOfMonth(1) : businessDate;
        LocalDate rangeEnd = definition.accountCode().equals(SAFE)
                ? businessDate.withDayOfMonth(businessDate.lengthOfMonth()) : businessDate;
        CashControlRepository.CashReturnReadState state = repository.cashReturnReadState(
                        definition.accountCode(), definition.returnEventType(), payout.id(),
                        rangeStart, rangeEnd)
                .orElse(null);

        String blockingReason = cashReturnBlockingReason(
                definition.accountCode(), actor, state, businessDate, rangeStart);
        Set<CashClosingViews.AllowedAction> actions = blockingReason == null
                ? Set.of(CashClosingViews.AllowedAction.RETURN_CASH_PAYOUT) : Set.of();
        return new CashControlViews.CashReturnContext(payout.id(), definition.accountCode(),
                payout.amount(), state == null ? null : state.returnEventId(), actions,
                blockingReason);
    }

    private String cashReturnBlockingReason(String accountCode, CurrentActor actor,
                                            CashControlRepository.CashReturnReadState state,
                                            LocalDate businessDate, LocalDate rangeStart) {
        if (state == null) return "現金口座の状態を確認できないため返還を記録できません。";
        if (state.returnEventId() != null) return "この現金交付は既に返還済みです。";
        if (!cashReturnPeriodWritable(state, businessDate, rangeStart)) {
            return "対象口座は現在書き込み可能な管理期間ではありません。";
        }
        if (state.pendingHandoverId() != null) {
            return "現金箱の引継ぎ完了後に返還を記録してください。";
        }
        if (SAFE.equals(accountCode)) {
            if (!actor.has(OperatorCapability.CASH_FUND_MANAGE)) {
                return "CASH_FUND_MANAGE 権限を持つ担当者だけが返還を記録できます。";
            }
        } else if (!Objects.equals(state.currentCustodianOperatorId(), actor.operatorId())) {
            return "現在の現金箱管理者本人だけが返還を記録できます。";
        }
        return null;
    }

    private boolean cashReturnPeriodWritable(CashControlRepository.CashReturnReadState state,
                                              LocalDate businessDate, LocalDate rangeStart) {
        if (state.periodState() != null) {
            return (state.periodState().equals("OPEN") || state.periodState().equals("REOPENED"))
                    && !businessDate.isBefore(state.periodStart())
                    && !businessDate.isAfter(state.periodEnd());
        }
        return state.operationalHorizon() != null
                && !businessDate.isBefore(state.operationalHorizon())
                && !state.hasPostingInCurrentRange()
                && state.latestTerminalPeriodEnd() != null
                && state.latestTerminalPeriodEnd().isBefore(rangeStart);
    }

    /** Locked cash boundary shared by business modules; no business row is touched here. */
    CurrentActor requireBusinessActor(HttpServletRequest request) {
        return requireActor(request);
    }

    BusinessCommandContext beginBusinessCommand(CurrentActor actor, String accountCode,
                                                String namespace, String rawIdempotencyKey,
                                                String pin, boolean requireFundCapability) {
        verifyBusinessPin(actor, pin);
        return beginBusinessCommandAfterVerified(actor, accountCode, namespace,
                rawIdempotencyKey, requireFundCapability);
    }

    void verifyBusinessPin(CurrentActor actor, String pin) {
        pinVerifier.verify(actor, requirePin(pin));
    }

    /** Serialize two-wallet dispatch with baseline start using the existing account lock order. */
    void lockBusinessAccounts() {
        lockClosingAccounts(ALL_ACCOUNTS);
    }

    void requireClosingAdmin(CurrentActor actor) {
        if (actor == null || !actor.isAdmin()) {
            throw forbidden("CASH_ADMIN_REQUIRED", "この操作は現役 ADMIN だけが実行できます");
        }
    }

    void requireClosingFundManager(CurrentActor actor) {
        requireFundManager(actor);
    }

    void verifyClosingPin(CurrentActor actor, String pin) {
        verifyBusinessPin(actor, pin);
    }

    String requireClosingReason(String reason) {
        return requiredText(reason, "CASH_REASON_REQUIRED", "理由は必須です", MAX_REASON);
    }

    BusinessCommandContext beginBusinessCommandAfterVerified(
            CurrentActor actor, String accountCode, String namespace,
            String rawIdempotencyKey, boolean requireFundCapability) {
        String key = commandKey(namespace, rawIdempotencyKey);
        if (requireFundCapability) requireFundManager(actor);
        List<String> accounts = sortedAccounts(accountCode);
        Map<String, CashControlRepository.AccountState> states = lockStates(accounts);
        Map<String, CashControlRepository.PeriodState> periods = lockPeriods(accounts);
        return new BusinessCommandContext(actor, accountCode, key, states.get(accountCode),
                periods.get(accountCode));
    }

    /** New-write guards are intentionally separate so an authenticated same-key replay wins first. */
    BusinessServerTime requireBusinessWriteAllowed(BusinessCommandContext context,
                                                   boolean requireCurrentCustodian) {
        BusinessServerTime time = businessServerTime();
        Map<String, CashControlRepository.PeriodState> periods =
                context.period() == null ? Map.of() : Map.of(context.accountCode(), context.period());
        periods = ensureOperationalPeriodsForNewWrite(
                List.of(context.accountCode()), periods, time.businessDate());
        requireWritablePeriods(List.of(context.accountCode()), periods, time.businessDate());
        ensurePostingAllowed(Map.of(context.accountCode(), context.accountState()),
                List.of(context.accountCode()));
        if (requireCurrentCustodian
                && !Objects.equals(context.accountState().currentCustodianOperatorId(),
                context.actor().operatorId())) {
            throw forbidden("CASH_CUSTODIAN_REQUIRED", "現在の現金箱管理者本人だけが操作できます");
        }
        return time;
    }

    /** Narrow Task 4 seam: reuse the existing DB-current actor and command-key contract. */
    String closingCommandKey(String namespace, String rawIdempotencyKey) {
        return commandKey(namespace, rawIdempotencyKey);
    }

    ClosingLockContext lockClosingAccounts(List<String> accountCodes) {
        List<String> accounts = accountCodes.stream().distinct().sorted().toList();
        return new ClosingLockContext(lockStates(accounts), lockPeriods(accounts));
    }

    /**
     * Serializes the legacy-write decision with baseline-start. Once any V60 period exists, the
     * legacy mutable tables are read-only so there cannot be two cash books.
     */
    void requireLegacyWriteAllowed() {
        lockClosingAccounts(ALL_ACCOUNTS);
        if (repository.hasCashControlStarted()) {
            throw new CashControlException(HttpStatus.GONE, "CASH_LEGACY_WRITE_RETIRED",
                    "三口座現金管理の開始後は旧現金画面から更新できません。"
                            + "現金管理ワークスペースを使用してください。");
        }
    }

    /**
     * Uses the same cash-account mutex order as start-count. A read that loses that race observes
     * COUNTING and fails closed instead of disclosing denominations or theoretical balances.
     */
    void requireLegacyAmountReadAllowed(LocalDate from, LocalDate to) {
        lockClosingAccounts(ALL_ACCOUNTS);
        if (repository.hasBlindCountAffectingBalanceThrough(to)) {
            throw new CashControlException(HttpStatus.CONFLICT, "CASH_BLIND_COUNT_IN_PROGRESS",
                    "盲点検中のため、旧現金画面では金額を表示できません。"
                            + "点検完了後にもう一度開いてください。");
        }
    }

    /** Account-scoped variant for a legacy book that belongs to one physical drawer only. */
    void requireLegacyAmountReadAllowed(String accountCode, LocalDate from, LocalDate to) {
        lockClosingAccounts(List.of(accountCode));
        if (repository.hasBlindCountAffectingBalanceThrough(accountCode, to)) {
            throw new CashControlException(HttpStatus.CONFLICT, "CASH_BLIND_COUNT_IN_PROGRESS",
                    "盲点検中のため、旧現金画面では金額を表示できません。"
                            + "点検完了後にもう一度開いてください。");
        }
    }

    Map<String, CashControlRepository.AccountState> lockClosingAccountStates(
            List<String> accountCodes) {
        return lockStates(accountCodes.stream().distinct().sorted().toList());
    }

    BusinessServerTime closingServerTime() {
        return businessServerTime();
    }

    CashControlException closingForbidden(String code, String message) {
        return forbidden(code, message);
    }

    record BusinessCommandContext(CurrentActor actor, String accountCode, String idempotencyKey,
                                  CashControlRepository.AccountState accountState,
                                  CashControlRepository.PeriodState period) { }

    record BusinessServerTime(OffsetDateTime occurredAt, LocalDate businessDate) { }

    record ClosingLockContext(Map<String, CashControlRepository.AccountState> accountStates,
                              Map<String, CashControlRepository.PeriodState> periods) { }

    CashControlException businessValidation(String code, String message) {
        return validation(code, message);
    }

    CashControlException businessConflict(String code, String message) {
        return conflict(code, message);
    }

    CashControlException businessIdempotencyConflict() {
        return idempotencyConflict();
    }

    private BusinessServerTime businessServerTime() {
        ServerTime time = serverTime();
        return new BusinessServerTime(time.occurredAt(), time.businessDate());
    }

    private CurrentActor requireActor(HttpServletRequest request) {
        return currentActors.resolve(request).orElseThrow(() -> new CashControlException(
                HttpStatus.UNAUTHORIZED, "CASH_AUTH_REQUIRED", "有効な操作員の認証が必要です"));
    }

    private void requireFundManager(CurrentActor actor) {
        try {
            currentActors.requireFundManager(actor);
        } catch (ForbiddenOperationException exception) {
            throw forbidden("CASH_FUND_MANAGE_REQUIRED", exception.getMessage());
        }
    }

    private Map<String, CashControlRepository.AccountState> lockStates(List<String> accounts) {
        List<CashControlRepository.AccountState> locked = repository.lockAccountStates(accounts);
        if (locked.size() != accounts.size()) {
            throw new CashControlException(HttpStatus.NOT_FOUND, "CASH_ACCOUNT_NOT_FOUND",
                    "現金口座の状態行が不足しています");
        }
        LinkedHashMap<String, CashControlRepository.AccountState> result = new LinkedHashMap<>();
        locked.forEach(state -> result.put(state.accountCode(), state));
        return result;
    }

    private Map<String, CashControlRepository.PeriodState> lockPeriods(List<String> accounts) {
        Map<String, CashControlRepository.PeriodState> periods = new LinkedHashMap<>();
        repository.lockActivePeriods(accounts).forEach(period -> periods.put(period.accountCode(), period));
        return periods;
    }

    private void requireWritablePeriods(List<String> accounts,
                                        Map<String, CashControlRepository.PeriodState> periods,
                                        LocalDate businessDate) {
        for (String account : accounts) {
            CashControlRepository.PeriodState period = periods.get(account);
            if (period == null) {
                throw conflict("CASH_PERIOD_NOT_WRITABLE", account + " に書込み可能な管理期間がありません");
            }
            if (period.state().equals("BASELINE_REQUIRED")) {
                throw conflict("CASH_BASELINE_REQUIRED", account + " は初期基準の確定が必要です");
            }
            if (!period.state().equals("OPEN") && !period.state().equals("REOPENED")) {
                throw conflict("CASH_PERIOD_NOT_WRITABLE", account + " の期間は現在書込みできません");
            }
            if (businessDate.isBefore(period.start()) || businessDate.isAfter(period.end())) {
                throw conflict("CASH_PERIOD_NOT_WRITABLE",
                        account + " の期間はサーバー業務日 " + businessDate + " を含みません");
            }
        }
    }

    private Map<String, CashControlRepository.PeriodState> ensureOperationalPeriodsForNewWrite(
            List<String> accounts, Map<String, CashControlRepository.PeriodState> lockedPeriods,
            LocalDate businessDate) {
        if (accounts.stream().allMatch(lockedPeriods::containsKey)) return lockedPeriods;
        LocalDate horizon = repository.findOperationalHorizon();
        if (horizon == null || businessDate.isBefore(horizon)) {
            throw conflict("CASH_CUTOVER_NOT_READY",
                    "初期基準が完了していないため現金期間を開始できません");
        }
        for (String account : accounts.stream().distinct().sorted().toList()) {
            if (lockedPeriods.containsKey(account)) continue;
            LocalDate start = account.equals(SAFE) ? businessDate.withDayOfMonth(1) : businessDate;
            LocalDate end = account.equals(SAFE) ? businessDate.withDayOfMonth(
                    businessDate.lengthOfMonth()) : businessDate;
            if (repository.hasPostingInRange(account, start, end)) {
                throw conflict("CASH_PERIOD_NOT_WRITABLE",
                        account + " に当期の現金記録がありますが管理期間が見つかりません");
            }
        }
        for (String account : accounts.stream().distinct().sorted().toList()) {
            if (lockedPeriods.containsKey(account)) continue;
            CashControlRepository.TerminalClose previous = repository.findLatestTerminalClose(account)
                    .orElseThrow(() -> conflict("CASH_CUTOVER_NOT_READY",
                            account + " の直前確定期間が見つかりません"));
            LocalDate start = account.equals(SAFE) ? businessDate.withDayOfMonth(1) : businessDate;
            LocalDate end = account.equals(SAFE) ? businessDate.withDayOfMonth(
                    businessDate.lengthOfMonth()) : businessDate;
            if (!previous.periodEnd().isBefore(start)) {
                throw conflict("CASH_PERIOD_NOT_WRITABLE",
                        account + " の当期は既に確定済みです");
            }
            repository.insertOperationalPeriod(account, start, end,
                    account.equals(SAFE) ? "MONTHLY" : "DAILY", previous.closeVersionId());
        }
        Map<String, CashControlRepository.PeriodState> actual = lockPeriods(accounts);
        if (!actual.keySet().containsAll(accounts)) {
            throw conflict("CASH_PERIOD_NOT_WRITABLE", "書込み可能な管理期間を確定できません");
        }
        return actual;
    }

    private ServerTime serverTime() {
        Instant instant = clock.instant();
        return new ServerTime(OffsetDateTime.ofInstant(instant, ZoneOffset.UTC),
                instant.atZone(JST).toLocalDate());
    }

    private record ServerTime(OffsetDateTime occurredAt, LocalDate businessDate) { }

    private record ActionClaim(CashControlRepository.HandoverActionRow action, boolean created) { }

    private void ensurePostingAllowed(Map<String, CashControlRepository.AccountState> states,
                                      List<String> accounts) {
        for (String account : accounts) {
            if (states.get(account).pendingHandoverId() != null) {
                throw conflict("CUSTODY_HANDOVER_PENDING", account + " は引継ぎ完了まで現金を動かせません");
            }
        }
    }

    private void requirePending(CashControlRepository.AccountState state, UUID handoverId) {
        if (!handoverId.equals(state.pendingHandoverId())) {
            throw conflict("CUSTODY_HANDOVER_NOT_PENDING", "この引継ぎは現在の未完了引継ぎではありません");
        }
    }

    private void requireCustodyTransitionAllowed(CashControlRepository.PeriodState period) {
        if (period != null
                && (period.state().equals("COUNTING") || period.state().equals("VARIANCE_PENDING"))) {
            throw conflict("CASH_CUSTODY_PERIOD_LOCKED",
                    period.accountCode() + " は点検または差異精算中のため管理者を変更できません");
        }
    }

    private void ensureNoTerminalAction(UUID handoverId) {
        if (repository.findHandoverAction(handoverId).isPresent()) {
            throw conflict("CUSTODY_HANDOVER_TERMINAL", "この引継ぎは既に完了しています");
        }
    }

    private CashControlRepository.HandoverRow requireHandover(UUID handoverId) {
        if (handoverId == null) throw validation("CUSTODY_HANDOVER_ID_REQUIRED", "引継ぎ ID は必須です");
        CashControlRepository.HandoverRow row = repository.findHandoverById(handoverId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CUSTODY_HANDOVER_NOT_FOUND", "現金箱の引継ぎが見つかりません"));
        requireDrawer(row.accountCode());
        return row;
    }

    private void assertSameTransfer(CashControlRepository.TransferRow row, CurrentActor actor,
                                    String toAccount, long amount, String reason,
                                    CashDenominationQuantities quantities) {
        boolean same = row.fromAccount().equals(SAFE) && row.toAccount().equals(toAccount)
                && row.amount() == amount && row.actorOperatorId() == actor.operatorId()
                && Objects.equals(row.reason(), reason) && row.eventId() > 0
                && repository.denominationVector(row.eventId()).equals(quantities.asOrderedMap());
        if (!same) throw idempotencyConflict();
    }

    private void assertSameExternal(CashControlRepository.EventRow row, CurrentActor actor,
                                    String eventType, String source, String reference, String reason,
                                    long amount, CashDenominationQuantities quantities) {
        boolean same = row.eventType().equals(eventType) && row.sourceType().equals(source)
                && row.sourceId().equals(reference) && row.amount() == amount
                && row.actorOperatorId() == actor.operatorId() && Objects.equals(row.reason(), reason)
                && repository.denominationVector(row.id()).equals(quantities.asOrderedMap());
        if (!same) throw idempotencyConflict();
    }

    private void assertSameHandover(CashControlRepository.HandoverRow row, String account,
                                    long outgoing, long incoming, String reason) {
        if (!row.accountCode().equals(account) || row.outgoingOperatorId() != outgoing
                || row.incomingOperatorId() != incoming || !Objects.equals(row.reason(), reason)) {
            throw idempotencyConflict();
        }
    }

    private void assertSameAction(CashControlRepository.HandoverActionRow action, UUID handoverId,
                                  String type, long actorId, String reason) {
        if (!action.handoverId().equals(handoverId) || !action.actionType().equals(type)
                || action.actorOperatorId() != actorId || !Objects.equals(action.reason(), reason)) {
            throw idempotencyConflict();
        }
    }

    private ActionClaim claimHandoverAction(UUID handoverId, String type, long actorId,
                                            Long approvalId, String reason, String key) {
        var inserted = repository.insertHandoverAction(
                handoverId, type, actorId, approvalId, reason, key);
        if (inserted.isPresent()) {
            return new ActionClaim(inserted.get(), true);
        }
        var winner = repository.findHandoverActionByIdempotencyKey(key);
        if (winner.isPresent()) {
            assertSameAction(winner.get(), handoverId, type, actorId, reason);
            return new ActionClaim(winner.get(), false);
        }
        throw conflict("CUSTODY_HANDOVER_TERMINAL", "この引継ぎは既に完了しています");
    }

    private CashControlViews.TransferResult transferResult(CashControlRepository.TransferRow row,
                                                           Map<Integer, Integer> vector) {
        return new CashControlViews.TransferResult(row.id(), row.eventId(), row.fromAccount(),
                row.toAccount(), row.amount(), row.businessDate(), row.occurredAt(), responseVector(vector));
    }

    private CashControlViews.ExternalCashResult externalResult(CashControlRepository.EventRow event,
                                                                Map<Integer, Integer> vector) {
        return new CashControlViews.ExternalCashResult(event.id(), event.eventType(), event.sourceType(),
                event.sourceId(), event.amount(), event.businessDate(), event.occurredAt(), responseVector(vector));
    }

    private CashControlViews.CustodyResult custodyResult(CashControlRepository.HandoverRow handover,
                                                         CashControlRepository.HandoverActionRow action,
                                                         String state, long currentCustodianId,
                                                         String reason) {
        CashControlRepository.OperatorRow outgoing = repository.findOperator(handover.outgoingOperatorId())
                .orElseThrow(() -> conflict("CUSTODY_OPERATOR_MISSING", "引継元の操作員が見つかりません"));
        CashControlRepository.OperatorRow incoming = repository.findOperator(handover.incomingOperatorId())
                .orElseThrow(() -> conflict("CUSTODY_OPERATOR_MISSING", "引継先の操作員が見つかりません"));
        CashControlRepository.OperatorRow current = repository.findOperator(currentCustodianId)
                .orElseThrow(() -> conflict("CUSTODY_OPERATOR_MISSING", "現在の管理者が見つかりません"));
        return new CashControlViews.CustodyResult(handover.id(), handover.accountCode(), state,
                outgoing.view(), incoming.view(), current.view(), handover.initiatedAt(),
                action == null ? null : action.actedAt(), reason);
    }

    private CashDenominationQuantities requireDenominations(CashDenominationQuantities quantities) {
        if (quantities == null) {
            throw validation("CASH_DENOMINATIONS_INCOMPLETE", "9 金種は空白にせず、0 枚も明示してください");
        }
        return quantities;
    }

    private String requireDrawer(String raw) {
        String account = raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
        if (!account.equals(PURCHASE) && !account.equals(PETTY)) {
            throw validation("CASH_TRANSFER_ROUTE_INVALID",
                    "対象は PURCHASE_DRAWER または PETTY_CASH に限ります");
        }
        return account;
    }

    private String enumValue(String raw, String field, String... allowed) {
        String normalized = raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
        for (String value : allowed) if (value.equals(normalized)) return value;
        throw validation("CASH_" + field.toUpperCase(Locale.ROOT) + "_INVALID",
                field + " の値が不正です");
    }

    private String requirePin(String pin) {
        if (pin == null || pin.isBlank()) {
            throw validation("CASH_PIN_REQUIRED", "操作員本人の PIN は必須です");
        }
        if (pin.length() > 128) throw validation("CASH_PIN_INVALID_FORMAT", "PIN の形式が不正です");
        return pin;
    }

    private String requiredText(String raw, String code, String message, int maxLength) {
        String normalized = normalizeOptional(raw);
        if (normalized == null) throw validation(code, message);
        if (normalized.length() > maxLength) throw validation(code, message + "（長すぎます）");
        return normalized;
    }

    private String normalizeOptional(String raw) {
        if (raw == null) return null;
        String normalized = raw.trim();
        if (normalized.isEmpty()) return null;
        if (normalized.length() > MAX_REASON) {
            throw validation("CASH_REASON_TOO_LONG", "理由が長すぎます");
        }
        return normalized;
    }

    private String commandKey(String namespace, String rawKey) {
        String normalized = rawKey == null ? null : rawKey.trim();
        if (normalized == null || normalized.isEmpty()) {
            throw validation("IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key ヘッダーは必須です");
        }
        if (normalized.length() > MAX_IDEMPOTENCY_KEY) {
            throw validation("IDEMPOTENCY_KEY_INVALID", "Idempotency-Key が長すぎます");
        }
        return namespace + ":" + sha256(normalized);
    }

    private String childKey(String namespace, String rootKey) {
        return namespace + ":" + sha256(rootKey);
    }

    private String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private List<String> sortedAccounts(String... values) {
        return java.util.Arrays.stream(values).distinct().sorted(Comparator.naturalOrder()).toList();
    }

    private Map<Integer, Integer> quantitiesFromEvent(long eventId) {
        if (eventId <= 0) throw conflict("CASH_LEDGER_INCOMPLETE", "現金イベントが未完成です");
        return repository.denominationVector(eventId);
    }

    private LinkedHashMap<String, Integer> responseVector(Map<Integer, Integer> vector) {
        LinkedHashMap<String, Integer> result = new LinkedHashMap<>();
        vector.forEach((value, quantity) -> result.put("yen" + value, quantity));
        return result;
    }

    private CashControlViews.OperatorView operatorView(Long id, String login, String name) {
        return id == null ? null : new CashControlViews.OperatorView(id, login, name);
    }

    private CashControlException idempotencyConflict() {
        return conflict("IDEMPOTENCY_PAYLOAD_CONFLICT",
                "同じ Idempotency-Key が別の操作内容に使われています");
    }

    private CashControlException validation(String code, String message) {
        return new CashControlException(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
    }

    private CashControlException conflict(String code, String message) {
        return new CashControlException(HttpStatus.CONFLICT, code, message);
    }

    private CashControlException forbidden(String code, String message) {
        return new CashControlException(HttpStatus.FORBIDDEN, code, message);
    }
}
