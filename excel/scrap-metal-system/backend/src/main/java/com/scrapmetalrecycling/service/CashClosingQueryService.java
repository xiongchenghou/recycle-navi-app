package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.Optional;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.stream.Collectors;

/** Coherent read boundary for the Task 4 operator and manager workspaces. */
@Service
public class CashClosingQueryService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final List<String> CASH_READ_LOCK_ORDER = List.of(
            CashControlService.PETTY, CashControlService.PURCHASE, CashControlService.SAFE);

    private final CashClosingRepository closing;
    private final CashControlRepository cash;
    private final CurrentActorService currentActors;
    private final Clock clock;

    /** Spring overrides this from the same cutover flag used by the command service. */
    @Value("${app.sync-health.vba-enabled:true}")
    private boolean vbaWritesEnabled = false;

    @Autowired
    public CashClosingQueryService(CashClosingRepository closing, CashControlRepository cash,
                                   CurrentActorService currentActors,
                                   @Nullable Clock clock) {
        this.closing = closing;
        this.cash = cash;
        this.currentActors = currentActors;
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    @Transactional
    public CashClosingViews.Workspace workspace(HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        lockCashReadBoundary();
        return workspace(actor);
    }

    @Transactional
    public CashClosingViews.ManagerOverview managerOverview(HttpServletRequest request) {
        CurrentActor actor = requireActor(request);
        if (!actor.isAdmin()) {
            throw new CashControlException(HttpStatus.FORBIDDEN,
                    "CASH_ADMIN_REQUIRED", "管理画面は現在の ADMIN のみ閲覧できます");
        }
        lockCashReadBoundary();
        CashClosingViews.Workspace workspace = workspace(actor);
        boolean redactAmounts = workspace.controlledTotalRedacted();
        List<CashClosingViews.ManagerAnomaly> anomalies = closing.managerAnomalies().stream()
                .map(row -> new CashClosingViews.ManagerAnomaly(row.code(), row.severity(),
                        row.accountCode(), row.detectedAt()))
                .toList();
        List<CashClosingViews.ManagerEnvelope> envelopes = closing.managerEnvelopes().stream()
                .map(row -> new CashClosingViews.ManagerEnvelope(row.envelopeId(),
                        row.varianceCaseId(), row.sealNo(), redactAmounts ? null : row.amount(),
                        row.currentState(),
                        operator(row.sealedById(), row.sealedByLogin(), row.sealedByName()),
                        operator(row.receivedById(), row.receivedByLogin(), row.receivedByName()),
                        row.sealedAt()))
                .toList();
        List<CashClosingViews.ManagerEvent> events = closing.managerEvents().stream()
                .map(row -> new CashClosingViews.ManagerEvent(row.eventId(), row.eventType(),
                        row.accountCode(), redactAmounts ? null : row.signedAmount(),
                        row.occurredAt()))
                .toList();
        List<CashClosingRepository.VarianceCaseRow> varianceRows = closing.currentVarianceCases();
        boolean varianceQueueTruncated = varianceRows.size() > 100;
        List<CashClosingViews.VarianceCaseSummary> queue = varianceRows.stream().limit(100)
                .map(row -> new CashClosingViews.VarianceCaseSummary(row.varianceCaseId(), row.kind(), row.state()))
                .toList();
        return new CashClosingViews.ManagerOverview(workspace, anomalies, envelopes, events, queue,
                varianceQueueTruncated);
    }

    /**
     * Linearizes every amount-bearing workspace read with start-count and all cash writers.
     * PostgreSQL read-only transactions cannot take {@code FOR UPDATE} locks, so the public read
     * methods intentionally use a normal READ COMMITTED transaction while holding these mutexes.
     */
    private void lockCashReadBoundary() {
        cash.lockAccountStates(CASH_READ_LOCK_ORDER);
        cash.lockActivePeriods(CASH_READ_LOCK_ORDER);
    }

    private CashClosingViews.Workspace workspace(CurrentActor actor) {
        LocalDate businessDate = LocalDate.now(clock.withZone(JST));
        LocalDate horizon = closing.findOperationalHorizon();
        List<CashControlRepository.OverviewRow> rows = cash.overviewRows(businessDate);
        Map<String, CashClosingRepository.VarianceCaseRow> variances = closing.currentVarianceCasesByAccount()
                .stream().collect(Collectors.toMap(CashClosingRepository.VarianceCaseRow::accountCode,
                        value -> value, (first, ignored) -> first));
        List<CashClosingRepository.OutstandingOrderRow> outstandingRows = horizon != null
                && !businessDate.isBefore(horizon)
                ? closing.outstandingOrders(businessDate) : List.of();
        long outstandingCount = outstandingRows.isEmpty() ? 0L
                : closing.outstandingOrderCount(businessDate);
        boolean fundManager = actor.has(OperatorCapability.CASH_FUND_MANAGE);
        Set<CashClosingViews.AllowedAction> globalActions = globalActions(
                actor, fundManager, businessDate, horizon, rows);
        CashControlRepository.OverviewRow safeRow = rows.stream()
                .filter(row -> CashControlService.SAFE.equals(row.accountCode()))
                .findFirst().orElse(null);
        boolean safeWritable = isOperationallyWritable(safeRow, horizon, businessDate);
        List<CashClosingViews.AccountTask> accounts = new ArrayList<>();
        Map<String, CashClosingRepository.ActiveSessionRow> sessions = new LinkedHashMap<>();
        boolean redacted = cash.hasAnyBlindCountInProgress();
        long controlledTotal = 0L;
        boolean completeControlledTotal = true;

        for (CashControlRepository.OverviewRow row : rows) {
            CashControlViews.PeriodView period = row.periodId() == null ? null
                    : new CashControlViews.PeriodView(row.periodId(), row.periodStart(), row.periodEnd(),
                    row.periodState(), row.activeCloseVersionId(), row.closeRevision(),
                    row.closeState(), row.closedAt());
            CashControlViews.OperatorView custodian = row.currentCustodianId() == null ? null
                    : new CashControlViews.OperatorView(row.currentCustodianId(),
                    row.custodianLogin(), row.custodianName());
            CashControlViews.PendingCustody pending = row.pendingHandoverId() == null ? null
                    : new CashControlViews.PendingCustody(row.pendingHandoverId(),
                    operator(row.outgoingId(), row.outgoingLogin(), row.outgoingName()),
                    operator(row.incomingId(), row.incomingLogin(), row.incomingName()),
                    row.handoverInitiatedAt());
            Optional<CashClosingRepository.ActiveSessionRow> activeSession = row.periodId() == null
                    ? Optional.empty() : closing.findOpenSessionForPeriod(row.periodId());
            activeSession.ifPresent(session -> sessions.put(row.accountCode(), session));
            long restricted = row.accountCode().equals(CashControlService.SAFE)
                    ? row.sealedRestrictedTotal() : 0L;
            boolean openBlindSession = activeSession
                    .map(session -> session.terminalActionType() == null).orElse(false);
            boolean counting = "COUNTING".equals(row.periodState()) || openBlindSession;
            Long available = redacted ? null : row.availableBalance();
            Long visibleRestricted = redacted ? null : restricted;
            Long accountControlled = available == null ? null : Math.addExact(available, restricted);
            boolean hasOutstandingOrder = CashControlService.PURCHASE.equals(row.accountCode())
                    && !outstandingRows.isEmpty();
            CashClosingViews.NextTask nextTask = nextTask(row, businessDate, horizon, activeSession.orElse(null),
                    hasOutstandingOrder);
            boolean safeFinalizeReady = nextTask
                    == CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED
                    && !closing.hasPendingDrawerCustody()
                    && closing.safeDrawerPrerequisitesSatisfied(businessDate);
            Set<CashClosingViews.AllowedAction> actions = accountActions(row, actor, businessDate,
                    horizon, nextTask, activeSession.orElse(null), safeFinalizeReady,
                    fundManager, safeWritable);
            if (accountControlled == null) completeControlledTotal = false;
            else controlledTotal = Math.addExact(controlledTotal, accountControlled);
            accounts.add(new CashClosingViews.AccountTask(row.accountCode(),
                    horizon == null
                            ? (row.baselineEstablished() ? "BASELINE_COMPLETE" : "UNINITIALIZED")
                            : "READY", period, custodian, pending,
                    nextTask, actions, available, visibleRestricted, accountControlled,
                    activeSession.filter(session -> session.terminalActionType() == null
                                    || nextTask == CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED)
                            .map(session -> new CashClosingViews.ActiveCountSession(
                            session.sessionId(), session.attemptCount(), nextTask, actions)).orElse(null),
                    variances.containsKey(row.accountCode())
                    ? new CashClosingViews.VarianceCaseSummary(
                            variances.get(row.accountCode()).varianceCaseId(),
                            variances.get(row.accountCode()).kind(),
                            variances.get(row.accountCode()).state()) : null,
                    row.activeCloseVersionId() == null ? null
                    : new CashClosingViews.CloseSummary(row.activeCloseVersionId(),
                    row.closeRevision() == null ? 0 : row.closeRevision(), row.closeState(), row.closedAt())));
        }
        Long companyTotal = completeControlledTotal && !redacted ? controlledTotal : null;
        CashControlRepository.OverviewRow purchaseDrawer = rows.stream()
                .filter(row -> CashControlService.PURCHASE.equals(row.accountCode()))
                .findFirst().orElse(null);
        Set<CashClosingViews.AllowedAction> orderActions = canHandoverOrder(
                purchaseDrawer, actor, businessDate, horizon)
                ? Set.of(CashClosingViews.AllowedAction.HANDOVER_ORDER_CASH) : Set.of();
        List<CashClosingViews.OutstandingCashOrder> outstanding = outstandingRows.stream()
                .map(row -> new CashClosingViews.OutstandingCashOrder(row.slipId(),
                        row.slipVersion(), Integer.toString(row.slipNo()), row.transactionDate(),
                        row.customerId(), row.customerName(), row.fullPlate(), row.paymentMethod(),
                        row.status(), redacted ? null : row.amount(), row.payoutEventId(),
                        redacted ? Set.of() : orderActions))
                .toList();
        CashClosingViews.PrimaryTask primaryTask = primaryTask(actor, businessDate, horizon, globalActions,
                rows, accounts, outstandingRows, sessions);
        return new CashClosingViews.Workspace(businessDate, horizon, primaryTask, globalActions,
                List.copyOf(accounts), outstanding, outstandingCount, outstandingCount > outstanding.size(),
                companyTotal, redacted, fundManager);
    }

    private Set<CashClosingViews.AllowedAction> globalActions(CurrentActor actor,
                                                              boolean fundManager,
                                                              LocalDate businessDate,
                                                              LocalDate horizon,
                                                              List<CashControlRepository.OverviewRow> rows) {
        LinkedHashSet<CashClosingViews.AllowedAction> actions = new LinkedHashSet<>();
        Map<String, CashControlRepository.OverviewRow> byAccount = rows.stream().collect(
                Collectors.toMap(CashControlRepository.OverviewRow::accountCode, value -> value));
        boolean safeWritable = isOperationallyWritable(
                byAccount.get(CashControlService.SAFE), horizon, businessDate);
        boolean purchaseWritable = isOperationallyWritable(
                byAccount.get(CashControlService.PURCHASE), horizon, businessDate);
        boolean pettyWritable = isOperationallyWritable(
                byAccount.get(CashControlService.PETTY), horizon, businessDate);
        if (fundManager && safeWritable) {
            actions.add(CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_IN);
            actions.add(CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_OUT);
            if (purchaseWritable || pettyWritable) {
                actions.add(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
            }
            actions.add(CashClosingViews.AllowedAction.RECORD_PAYABLE_CASH);
        }
        rows.stream().filter(row -> CashControlService.PETTY.equals(row.accountCode()))
                .filter(row -> pettyWritable)
                .filter(row -> java.util.Objects.equals(row.currentCustodianId(), actor.operatorId()))
                .findFirst().ifPresent(row -> actions.add(
                        CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE));
        if (baselineStartAllowed(actor, fundManager, businessDate, horizon, rows)) {
            actions.add(CashClosingViews.AllowedAction.START_BASELINE);
        }
        return orderedActions(actions);
    }

    private CashClosingViews.NextTask nextTask(CashControlRepository.OverviewRow row,
                                                LocalDate businessDate,
                                                LocalDate horizon,
                                                CashClosingRepository.ActiveSessionRow activeSession,
                                                boolean hasOutstandingOrder) {
        if (row.periodState() != null && row.periodState().equals("BASELINE_REQUIRED")) {
            return CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED;
        }
        // 数え終えた金庫は確定を待っている。⚠️ 実査（V72）は close を作らないので
        // closeVersionId だけを見ると、確定済みの実査がいつまでも「承認待ち」に見え、
        // 金庫がその状態から永久に出られなくなる（ブラウザ実測で踏んだ）
        if (CashControlService.SAFE.equals(row.accountCode())
                && activeSession != null
                && activeSession.closeVersionId() == null
                && !activeSession.spotSettled()
                && ("COMPLETED".equals(activeSession.terminalActionType())
                    || "ADJUDICATED".equals(activeSession.terminalActionType()))) {
            return CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED;
        }
        if (horizon == null) {
            return row.baselineEstablished()
                    ? CashClosingViews.NextTask.READY : CashClosingViews.NextTask.UNINITIALIZED;
        }
        if (row.pendingHandoverId() != null) return CashClosingViews.NextTask.CUSTODY_PENDING;
        if (hasOutstandingOrder && activeSession != null
                && activeSession.terminalActionType() == null) {
            return CashClosingViews.NextTask.BLOCKED;
        }
        if (hasOutstandingOrder) return CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING;
        if (activeSession != null && activeSession.terminalActionType() == null
                && !"COUNTING".equals(row.periodState())) {
            return CashClosingViews.NextTask.BLOCKED;
        }
        if (activeSession != null && activeSession.terminalActionType() == null) {
            return switch (activeSession.attemptCount()) {
                case 0 -> CashClosingViews.NextTask.SUBMIT_COUNT;
                case 1 -> CashClosingViews.NextTask.RECOUNT_SECOND;
                case 2 -> CashClosingViews.NextTask.RECOUNT_THIRD;
                default -> CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED;
            };
        }
        if (row.periodState() != null && row.periodState().equals("COUNTING")) {
            return CashClosingViews.NextTask.BLOCKED;
        }
        if (row.periodState() != null && row.periodState().equals("VARIANCE_PENDING")) {
            return CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED;
        }
        if (row.periodState() != null && row.periodState().equals("REOPENED")) {
            return CashClosingViews.NextTask.REOPENED;
        }
        if (row.activeCloseVersionId() != null) return CashClosingViews.NextTask.CLOSED;
        // nextTask は「今日やること」。金庫を数えるのが<b>やること</b>になるのは月末だけ
        // （月次締めの点検）。月中の実査は「いつでもできること」であって毎日の指示ではない
        // —— 毎朝「金庫を数えてください」と出したら誤報になり、締めが終わった日に
        // 「本日の現金締めは完了しました」と言えなくなる。
        // 月中に数える導線は accountActions が START_COUNT を足して出す（V72）。
        if (CashControlService.SAFE.equals(row.accountCode())
                && isMonthEnd(businessDate)
                && !closing.hasPendingDrawerCustody()
                && closing.safeDrawerPrerequisitesSatisfied(businessDate)
                && isOperationallyWritable(row, horizon, businessDate)) {
            return CashClosingViews.NextTask.START_COUNT;
        }
        if (row.periodId() == null) {
            if (row.hasBusinessDatePosting()) return CashClosingViews.NextTask.BLOCKED;
            return CashControlService.SAFE.equals(row.accountCode())
                    ? CashClosingViews.NextTask.READY
                    : CashClosingViews.NextTask.NO_CLOSE_REQUIRED;
        }
        if (CashControlService.SAFE.equals(row.accountCode())) {
            return CashClosingViews.NextTask.READY;
        }
        return CashClosingViews.NextTask.START_COUNT;
    }

    private Set<CashClosingViews.AllowedAction> accountActions(
            CashControlRepository.OverviewRow row, CurrentActor actor, LocalDate businessDate,
            LocalDate horizon,
            CashClosingViews.NextTask nextTask,
            CashClosingRepository.ActiveSessionRow activeSession,
            boolean safeFinalizeReady,
            boolean fundManager,
            boolean safeWritable) {
        LinkedHashSet<CashClosingViews.AllowedAction> actions = new LinkedHashSet<>();
        if (nextTask == CashClosingViews.NextTask.BLOCKED) return Set.of();
        if (row.pendingHandoverId() != null) {
            return pendingCustodyActions(row, actor);
        }
        if (nextTask == CashClosingViews.NextTask.START_COUNT
                || nextTask == CashClosingViews.NextTask.REOPENED
                || nextTask == CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED) {
            if (row.accountCode().equals(CashControlService.SAFE)
                    || java.util.Objects.equals(row.currentCustodianId(), actor.operatorId())) {
                actions.add(CashClosingViews.AllowedAction.START_COUNT);
            }
        }
        // 月中の実査（V72）。大王の裁定 2026-09-01「我盘点以后就要立刻输入新现金数」——
        // 銀行から下ろした、金庫に入れた、その場で数え直したい、が毎日ある。
        // 今日やること（nextTask）には出さないが、押せるボタンとしては常に在る。
        //
        // ⚠️ 出せる相手を<b>確定まで到達できる人</b>（管理者＋現金管理権限）に絞る。
        // 数え始めると期間が COUNTING になり金庫の収付が止まるので、確定できない人に
        // 出すと「押した本人には終わらせられない」状態を毎日作れてしまう
        // （取消はできるが、それは出口であって、そもそも作らせない方がよい）。
        // ⚠️ 両現物箱の日結証跡はここでは要求しない。あれは「月の帳簿を閉じてよいか」の
        // 前提であって、「今いくら在るか数える」には無関係 —— 課すと営業時間中は
        // 金庫を一度も数えられなくなる。
        if (nextTask == CashClosingViews.NextTask.READY
                && row.accountCode().equals(CashControlService.SAFE)
                && actor.isAdmin() && fundManager
                && !closing.hasPendingDrawerCustody()
                && safeWritable) {
            actions.add(CashClosingViews.AllowedAction.START_COUNT);
        }
        if (activeSession != null && activeSession.terminalActionType() == null) {
            boolean canCount = row.accountCode().equals(CashControlService.SAFE)
                    || java.util.Objects.equals(row.currentCustodianId(), actor.operatorId());
            if (canCount && activeSession.attemptCount() < 3) {
                actions.add(CashClosingViews.AllowedAction.SUBMIT_COUNT);
            }
            boolean canCancel = row.accountCode().equals(CashControlService.SAFE)
                    ? activeSession.openedByOperatorId() == actor.operatorId() || actor.isAdmin()
                    : java.util.Objects.equals(row.currentCustodianId(), actor.operatorId());
            if (canCancel) actions.add(CashClosingViews.AllowedAction.CANCEL_COUNT);
            if (activeSession.attemptCount() >= 3 && actor.isAdmin()) {
                actions.add(CashClosingViews.AllowedAction.VIEW_COUNT_ADJUDICATION);
                actions.add(CashClosingViews.AllowedAction.ADJUDICATE_COUNT);
            }
        }
        if (nextTask == CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED
                && actor.isAdmin()
                && !row.accountCode().equals(CashControlService.SAFE)
                && row.currentCustodianId() != null) {
            actions.add(CashClosingViews.AllowedAction.SETTLE_VARIANCE);
        }
        if (nextTask == CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED
                && safeFinalizeReady && actor.isAdmin()
                && row.accountCode().equals(CashControlService.SAFE)) {
            actions.add(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE);
        }
        // 数え終えた金庫の出口は二つある（V72）。月末なら月次確定、月中なら実査。
        // 出口を出さないと「数えたのに確定できない」行き止まりになる —— 数えた事実が
        // 宙に浮いたまま金庫が COUNTING に据え置かれ、収付が全部止まる。
        if (nextTask == CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED
                && !isMonthEnd(businessDate) && actor.isAdmin() && fundManager
                && row.accountCode().equals(CashControlService.SAFE)) {
            actions.add(CashClosingViews.AllowedAction.SETTLE_SAFE_SPOT_COUNT);
        }
        if (nextTask == CashClosingViews.NextTask.CLOSED && actor.isAdmin()
                && row.pendingHandoverId() == null
                && row.activeCloseVersionId() != null
                && row.periodEnd() != null && row.periodEnd().equals(businessDate)
                && java.util.Objects.equals(row.periodState(), row.closeState())
                && Set.of("BASELINE_CLOSED", "CLOSED_OK", "CLOSED_VARIANCE_SETTLED",
                        "CLOSED_WITH_OPEN_VARIANCE").contains(row.closeState())
                && closing.reopenEligibleForRead(row.activeCloseVersionId(), businessDate,
                        row.lastAccountSeq() == null ? 0L : row.lastAccountSeq())) {
            actions.add(CashClosingViews.AllowedAction.REOPEN_CLOSE);
        }
        boolean custodyWritable = row.periodState() == null
                || row.periodState().equals("OPEN") || row.periodState().equals("REOPENED");
        if (custodyWritable && row.pendingHandoverId() == null
                && !row.accountCode().equals(CashControlService.SAFE)
                && java.util.Objects.equals(row.currentCustodianId(), actor.operatorId())) {
            actions.add(CashClosingViews.AllowedAction.INITIATE_CUSTODY);
        }
        boolean writable = isOperationallyWritable(row, horizon, businessDate);
        if (fundManager && writable) {
            if (row.accountCode().equals(CashControlService.SAFE)) {
                actions.add(CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_IN);
                actions.add(CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_OUT);
                actions.add(CashClosingViews.AllowedAction.RECORD_PAYABLE_CASH);
            } else if (safeWritable) {
                actions.add(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
            }
        }
        if (writable && row.accountCode().equals(CashControlService.PETTY)
                && java.util.Objects.equals(row.currentCustodianId(), actor.operatorId())) {
            actions.add(CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE);
        }
        return orderedActions(actions);
    }

    private Set<CashClosingViews.AllowedAction> pendingCustodyActions(
            CashControlRepository.OverviewRow row, CurrentActor actor) {
        LinkedHashSet<CashClosingViews.AllowedAction> actions = new LinkedHashSet<>();
        boolean transitionAllowed = row.periodState() == null
                || !Set.of("COUNTING", "VARIANCE_PENDING").contains(row.periodState());
        if (transitionAllowed && java.util.Objects.equals(row.incomingId(), actor.operatorId())) {
            actions.add(CashClosingViews.AllowedAction.CONFIRM_CUSTODY);
        }
        if (java.util.Objects.equals(row.outgoingId(), actor.operatorId())) {
            actions.add(CashClosingViews.AllowedAction.CANCEL_CUSTODY);
        }
        if (transitionAllowed && actor.isAdmin()) {
            actions.add(CashClosingViews.AllowedAction.EMERGENCY_CUSTODY_TAKEOVER);
        }
        return orderedActions(actions);
    }

    private CashClosingViews.PrimaryTask primaryTask(
            CurrentActor actor, LocalDate businessDate, LocalDate horizon,
            Set<CashClosingViews.AllowedAction> globalActions,
            List<CashControlRepository.OverviewRow> rows,
            List<CashClosingViews.AccountTask> accounts,
            List<CashClosingRepository.OutstandingOrderRow> outstandingOrders,
            Map<String, CashClosingRepository.ActiveSessionRow> sessions) {
        Map<String, CashClosingViews.AccountTask> tasks = accounts.stream().collect(
                Collectors.toMap(CashClosingViews.AccountTask::accountCode, value -> value));
        Map<String, CashControlRepository.OverviewRow> rowByAccount = rows.stream().collect(
                Collectors.toMap(CashControlRepository.OverviewRow::accountCode, value -> value));

        if (horizon == null) {
            for (String accountCode : List.of(CashControlService.PURCHASE,
                    CashControlService.PETTY, CashControlService.SAFE)) {
                CashClosingViews.AccountTask task = tasks.get(accountCode);
                if (task != null && task.nextTask() != CashClosingViews.NextTask.READY) {
                    if (task.nextTask() == CashClosingViews.NextTask.UNINITIALIZED) {
                        CashClosingViews.AllowedAction action = globalActions.contains(
                                CashClosingViews.AllowedAction.START_BASELINE)
                                ? CashClosingViews.AllowedAction.START_BASELINE : null;
                        return new CashClosingViews.PrimaryTask(task.nextTask(),
                                "現金管理の初期設定が必要です",
                                "三つの現金口座の開始残高を確定してから日々の業務を始めます。",
                                workspaceTarget(), urgency(task.nextTask(), action), action,
                                action == null ? baselineBlockingReason(
                                        actor, businessDate, rows) : null);
                    }
                    return accountPrimary(task, rowByAccount.get(accountCode), null,
                            sessions.get(accountCode), false);
                }
            }
            return blockedPrimary(null, null,
                    "初期残高は完了していますが、運用開始日を確定できません。");
        }

        CashClosingViews.AccountTask purchase = tasks.get(CashControlService.PURCHASE);
        if (!drawerStageComplete(purchase)) {
            CashClosingRepository.OutstandingOrderRow order = outstandingOrders.stream()
                    .findFirst().orElse(null);
            return accountPrimary(purchase, rowByAccount.get(CashControlService.PURCHASE),
                    order, sessions.get(CashControlService.PURCHASE),
                    canHandoverOrder(rowByAccount.get(CashControlService.PURCHASE), actor,
                            businessDate, horizon));
        }
        CashClosingViews.AccountTask petty = tasks.get(CashControlService.PETTY);
        if (!drawerStageComplete(petty)) {
            return accountPrimary(petty, rowByAccount.get(CashControlService.PETTY),
                    null, sessions.get(CashControlService.PETTY), false);
        }
        CashClosingViews.AccountTask safe = tasks.get(CashControlService.SAFE);
        if (purchase != null && petty != null && safe != null
                && drawerStageComplete(purchase) && drawerStageComplete(petty)
                && safe.nextTask() == CashClosingViews.NextTask.READY
                && !isMonthEnd(businessDate)) {
            boolean noClose = purchase.nextTask() == CashClosingViews.NextTask.NO_CLOSE_REQUIRED
                    && petty.nextTask() == CashClosingViews.NextTask.NO_CLOSE_REQUIRED;
            return new CashClosingViews.PrimaryTask(
                    noClose ? CashClosingViews.NextTask.NO_CLOSE_REQUIRED
                            : CashClosingViews.NextTask.CLOSED,
                    noClose ? "本日の現金締めはありません"
                            : "本日の現金締めは完了しました",
                    noClose
                            ? "二つの現物箱に本日の現金活動がなく、金庫の月次締め日でもありません。"
                            : "二つの現物箱の締めが完了し、金庫の月次締め日ではありません。",
                    workspaceTarget(), CashClosingViews.TaskUrgency.INFORMATIONAL, null, null);
        }
        if (safe != null) {
            return accountPrimary(safe, rowByAccount.get(CashControlService.SAFE),
                    null, sessions.get(CashControlService.SAFE), false);
        }
        return blockedPrimary(null, null, "三つの現金口座の状態を取得できません。");
    }

    private boolean drawerStageComplete(CashClosingViews.AccountTask task) {
        return task != null && Set.of(CashClosingViews.NextTask.CLOSED,
                CashClosingViews.NextTask.NO_CLOSE_REQUIRED).contains(task.nextTask());
    }

    private CashClosingViews.PrimaryTask accountPrimary(
            CashClosingViews.AccountTask task, CashControlRepository.OverviewRow row,
            CashClosingRepository.OutstandingOrderRow order,
            CashClosingRepository.ActiveSessionRow session,
            boolean orderActionAllowed) {
        if (task == null || row == null) {
            return blockedPrimary(null, session, "対象口座の状態を取得できません。");
        }
        CashClosingViews.NextTask type = task.nextTask();
        CashClosingViews.AllowedAction action = primaryAction(type, task.allowedActions(),
                orderActionAllowed);
        CashClosingViews.PrimaryTaskTarget target = primaryTarget(type, row, order, session);
        String label;
        String explanation;
        switch (type) {
            case BASELINE_COUNT_REQUIRED -> {
                label = accountName(row.accountCode()) + "の開始残高を数えてください";
                explanation = "この口座の開始残高を確定すると、次の口座へ進みます。";
            }
            case CUSTODY_PENDING -> {
                label = accountName(row.accountCode()) + "の引継ぎを確認してください";
                explanation = "現物箱の担当者を確定してから、現金操作を再開します。";
            }
            case CASH_HANDOVER_OUTSTANDING -> {
                label = order == null ? "買取現金の手渡しを確認してください"
                        : "伝票 " + order.slipNo() + " の現金を手渡してください";
                explanation = "伝票と相手を確認し、現物箱から手渡した事実を記録します。";
            }
            case START_COUNT, REOPENED -> {
                label = accountName(row.accountCode()) + "を点検してください";
                explanation = "空白の九金種入力で現物を数え、サーバー判定へ進みます。";
            }
            case SUBMIT_COUNT -> {
                label = accountName(row.accountCode()) + "の点検を入力してください";
                explanation = "九金種をすべて入力して、最初の点検結果を送信します。";
            }
            case RECOUNT_SECOND -> {
                label = accountName(row.accountCode()) + "をもう一度数えてください";
                explanation = "新しい空白入力で、同じ現物箱を最初から数え直します。";
            }
            case RECOUNT_THIRD -> {
                label = accountName(row.accountCode()) + "を三回目に数えてください";
                explanation = "新しい空白入力で、同じ現物箱をもう一度確認します。";
            }
            case ADMIN_ADJUDICATION_REQUIRED -> {
                label = accountName(row.accountCode()) + "の管理者確認が必要です";
                explanation = "管理者が受理する点検結果を選び、次の処理を決めます。";
            }
            case VARIANCE_SETTLEMENT_REQUIRED -> {
                label = accountName(row.accountCode()) + "の差異処理が必要です";
                explanation = "管理者が現物と記録の処理方法を確定してから締めます。";
            }
            case SAFE_ADMIN_APPROVAL_REQUIRED -> {
                // 数えた後の出口は二つ（V72）。月次締めなら現物箱の結果まで見るが、
                // 月中の実査は「数えた額へ帳簿を合わせる」だけで、締めない
                if (action == CashClosingViews.AllowedAction.SETTLE_SAFE_SPOT_COUNT) {
                    label = "金庫・予備現金の実査を確定してください";
                    explanation = "数えた金額で帳簿を更新します。月次の締めは行いません。";
                } else {
                    label = "金庫・予備現金の締め承認が必要です";
                    explanation = "二つの現物箱の結果を確認し、管理者が月次締めを承認します。";
                }
            }
            case CLOSED -> {
                label = accountName(row.accountCode()) + "の締めは完了しました";
                explanation = "現在の締め結果は確定済みです。";
            }
            case NO_CLOSE_REQUIRED -> {
                label = accountName(row.accountCode()) + "は本日の締めがありません";
                explanation = "本日の現金活動と未処理の手渡しがないため、記録の作成は不要です。";
            }
            case READY -> {
                label = accountName(row.accountCode()) + "は待機中です";
                explanation = "現在この口座で行う締め操作はありません。";
            }
            case BLOCKED -> {
                return blockedPrimary(row, session,
                        "現金の業務事実と点検状態が同時に残っています。管理者の確認が必要です。");
            }
            default -> {
                return blockedPrimary(row, session, "次の合法な操作を確定できません。");
            }
        }
        String blockingReason = action == null && requiresAction(type)
                ? waitingReason(type) : null;
        return new CashClosingViews.PrimaryTask(type, label, explanation, target,
                urgency(type, action), action, blockingReason);
    }

    private CashClosingViews.AllowedAction primaryAction(
            CashClosingViews.NextTask type, Set<CashClosingViews.AllowedAction> actions,
            boolean orderActionAllowed) {
        CashClosingViews.AllowedAction wanted = switch (type) {
            case BASELINE_COUNT_REQUIRED, START_COUNT, REOPENED ->
                    CashClosingViews.AllowedAction.START_COUNT;
            case CUSTODY_PENDING -> CashClosingViews.AllowedAction.CONFIRM_CUSTODY;
            case CASH_HANDOVER_OUTSTANDING -> CashClosingViews.AllowedAction.HANDOVER_ORDER_CASH;
            case SUBMIT_COUNT, RECOUNT_SECOND, RECOUNT_THIRD ->
                    CashClosingViews.AllowedAction.SUBMIT_COUNT;
            case ADMIN_ADJUDICATION_REQUIRED ->
                    CashClosingViews.AllowedAction.VIEW_COUNT_ADJUDICATION;
            case VARIANCE_SETTLEMENT_REQUIRED -> CashClosingViews.AllowedAction.SETTLE_VARIANCE;
            // 数え終えた金庫の出口は月末なら月次確定、月中なら実査（V72）。
            // actions に載っているほうを選ぶ —— 両方載ることはない
            case SAFE_ADMIN_APPROVAL_REQUIRED ->
                    actions.contains(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE)
                            ? CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE
                            : CashClosingViews.AllowedAction.SETTLE_SAFE_SPOT_COUNT;
            default -> null;
        };
        if (wanted == null) return null;
        if (type == CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING) {
            return orderActionAllowed ? wanted : null;
        }
        return actions.contains(wanted) ? wanted : null;
    }

    private CashClosingViews.PrimaryTaskTarget primaryTarget(
            CashClosingViews.NextTask type, CashControlRepository.OverviewRow row,
            CashClosingRepository.OutstandingOrderRow order,
            CashClosingRepository.ActiveSessionRow session) {
        if (type == CashClosingViews.NextTask.CUSTODY_PENDING && row.pendingHandoverId() != null) {
            return new CashClosingViews.PrimaryTaskTarget(
                    CashClosingViews.PrimaryTaskTargetKind.CUSTODY_HANDOVER,
                    row.accountCode(), row.pendingHandoverId(), null, null, null);
        }
        if (type == CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING && order != null) {
            return new CashClosingViews.PrimaryTaskTarget(
                    CashClosingViews.PrimaryTaskTargetKind.CASH_ORDER,
                    row.accountCode(), null, order.slipId(), order.slipVersion(), null);
        }
        if (session != null && Set.of(CashClosingViews.NextTask.SUBMIT_COUNT,
                CashClosingViews.NextTask.RECOUNT_SECOND,
                CashClosingViews.NextTask.RECOUNT_THIRD,
                CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED,
                CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED,
                CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED,
                CashClosingViews.NextTask.BLOCKED).contains(type)) {
            return new CashClosingViews.PrimaryTaskTarget(
                    CashClosingViews.PrimaryTaskTargetKind.COUNT_SESSION,
                    row.accountCode(), null, null, null, session.sessionId());
        }
        return new CashClosingViews.PrimaryTaskTarget(
                CashClosingViews.PrimaryTaskTargetKind.ACCOUNT,
                row.accountCode(), null, null, null, null);
    }

    private CashClosingViews.PrimaryTask blockedPrimary(
            CashControlRepository.OverviewRow row,
            CashClosingRepository.ActiveSessionRow session, String reason) {
        CashClosingViews.PrimaryTaskTarget target = row == null
                ? workspaceTarget()
                : primaryTarget(CashClosingViews.NextTask.BLOCKED, row, null, session);
        return new CashClosingViews.PrimaryTask(CashClosingViews.NextTask.BLOCKED,
                "現金業務を続けられません",
                "状態を更新しても解消しない場合は、管理者が監査記録を確認してください。",
                target, CashClosingViews.TaskUrgency.BLOCKING, null, reason);
    }

    private CashClosingViews.PrimaryTaskTarget workspaceTarget() {
        return new CashClosingViews.PrimaryTaskTarget(
                CashClosingViews.PrimaryTaskTargetKind.WORKSPACE,
                null, null, null, null, null);
    }

    private CashClosingViews.TaskUrgency urgency(CashClosingViews.NextTask type,
                                                  CashClosingViews.AllowedAction action) {
        if (type == CashClosingViews.NextTask.BLOCKED
                || (requiresAction(type) && action == null)) {
            return CashClosingViews.TaskUrgency.BLOCKING;
        }
        return action == null ? CashClosingViews.TaskUrgency.INFORMATIONAL
                : CashClosingViews.TaskUrgency.ACTION_REQUIRED;
    }

    private boolean requiresAction(CashClosingViews.NextTask type) {
        return Set.of(CashClosingViews.NextTask.UNINITIALIZED,
                CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED,
                CashClosingViews.NextTask.CUSTODY_PENDING,
                CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING,
                CashClosingViews.NextTask.START_COUNT,
                CashClosingViews.NextTask.SUBMIT_COUNT,
                CashClosingViews.NextTask.RECOUNT_SECOND,
                CashClosingViews.NextTask.RECOUNT_THIRD,
                CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED,
                CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED,
                CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED,
                CashClosingViews.NextTask.REOPENED).contains(type);
    }

    private String waitingReason(CashClosingViews.NextTask type) {
        return switch (type) {
            case CUSTODY_PENDING -> "引継先の担当者による確認を待っています。";
            case ADMIN_ADJUDICATION_REQUIRED, VARIANCE_SETTLEMENT_REQUIRED,
                    SAFE_ADMIN_APPROVAL_REQUIRED -> "この処理を行える管理者を待っています。";
            default -> "この操作を実行できる担当者を待っています。";
        };
    }

    private String accountName(String accountCode) {
        return switch (accountCode) {
            case CashControlService.PURCHASE -> "買取現金箱（現物箱A）";
            case CashControlService.PETTY -> "小口現金箱（現物箱B）";
            case CashControlService.SAFE -> "金庫・予備現金";
            default -> accountCode;
        };
    }

    private boolean canHandoverOrder(CashControlRepository.OverviewRow row, CurrentActor actor,
                                     LocalDate businessDate, LocalDate horizon) {
        if (!isOperationallyWritable(row, horizon, businessDate)
                || !java.util.Objects.equals(row.currentCustodianId(), actor.operatorId())) {
            return false;
        }
        return true;
    }

    private boolean isOperationallyWritable(CashControlRepository.OverviewRow row,
                                            LocalDate horizon,
                                            LocalDate businessDate) {
        if (row == null || horizon == null || businessDate.isBefore(horizon)
                || !row.baselineEstablished() || row.pendingHandoverId() != null) {
            return false;
        }
        if (row.periodId() == null) {
            return !row.hasBusinessDatePosting();
        }
        return row.activeCloseVersionId() == null
                && row.periodStart() != null && row.periodEnd() != null
                && !businessDate.isBefore(row.periodStart())
                && !businessDate.isAfter(row.periodEnd())
                && Set.of("OPEN", "REOPENED").contains(row.periodState());
    }

    private boolean baselineStartAllowed(CurrentActor actor,
                                         boolean fundManager,
                                         LocalDate businessDate,
                                         LocalDate horizon,
                                         List<CashControlRepository.OverviewRow> rows) {
        // 月末の条件は課さない（2026-09-01 大王の裁定。理由は
        // CashClosingTransactionService.startBaseline のコメント）。
        // 後端の門もここと同時に外してある — 片方だけだと「ボタンは出るのに 409」になる。
        if (!actor.isAdmin() || !fundManager || horizon != null
                || vbaWritesEnabled || rows.size() != 3) {
            return false;
        }
        boolean freshPointers = rows.stream().allMatch(row -> row.periodId() == null
                && row.pendingHandoverId() == null
                && row.currentCustodianId() == null
                && (row.lastAccountSeq() == null || row.lastAccountSeq() == 0));
        return freshPointers && closing.countAnyCashFacts() == 0;
    }

    /**
     * 初期設定を開始できない理由。<b>満たされていない門を全部並べて</b>「／」で結ぶ。
     *
     * <p>以前は最初の1門だけを返していたため、能力（CASH_FUND_MANAGE）が無いときの文案が
     * 「待っています」— 自分が付与する側なのに誰かを待つ形 — で、出口が示されなかった。
     * 門が複数閉じているときに1つずつ直しては次の文言を見る往復も強いていた。
     * 各行が<b>出口（次に何をするか）</b>を含むこと。</p>
     *
     * <p>非 ADMIN の分岐だけは従来どおり権限のことしか言わない —
     * 初期設定の前提の内情（VBA 停止・月末日など）を閲覧権限のない人に並べない。</p>
     *
     * <p>package-private はテストのため（{@code CashClosingBaselineBlockingReasonTest}）。</p>
     */
    String baselineBlockingReason(CurrentActor actor, LocalDate businessDate,
                                  List<CashControlRepository.OverviewRow> rows) {
        if (!actor.isAdmin()) {
            return "現金管理権限を持つ管理者の初期設定を待っています。";
        }
        List<String> reasons = new ArrayList<>();
        if (!actor.has(OperatorCapability.CASH_FUND_MANAGE)) {
            reasons.add("現金管理権限（CASH_FUND_MANAGE）が未付与です。"
                    + "操作員管理の詳細画面から付与してください。");
        }
        // 「月末日にのみ」の門は 2026-09-01 に撤去した（大王の裁定）。ここに戻さないこと —
        // 戻すと画面が「次回 X月X日」と言い、後端は通す、という食い違いになる。
        if (vbaWritesEnabled) {
            reasons.add("Excel/VBA 書き込みが有効のままです。"
                    + "環境変数 SYNC_HEALTH_VBA_ENABLED=false で再起動してください。");
        }
        if (rows.size() != 3 || closing.countAnyCashFacts() != 0) {
            reasons.add("既存の現金管理事実があるため、初期設定の状態を管理者が確認してください。");
        }
        if (reasons.isEmpty()) {
            return "現金口座の初期状態を確認できません。";
        }
        return String.join("／", reasons);
    }

    private boolean isMonthEnd(LocalDate businessDate) {
        return businessDate.equals(businessDate.with(
                java.time.temporal.TemporalAdjusters.lastDayOfMonth()));
    }

    private Set<CashClosingViews.AllowedAction> orderedActions(
            LinkedHashSet<CashClosingViews.AllowedAction> actions) {
        return Collections.unmodifiableSet(new LinkedHashSet<>(actions));
    }

    private CurrentActor requireActor(HttpServletRequest request) {
        return currentActors.resolve(request).orElseThrow(() -> new CashControlException(
                HttpStatus.UNAUTHORIZED, "CASH_AUTH_REQUIRED", "有効な操作員の認証が必要です"));
    }

    private CashControlViews.OperatorView operator(Long id, String login, String name) {
        return id == null ? null : new CashControlViews.OperatorView(id, login, name);
    }
}
