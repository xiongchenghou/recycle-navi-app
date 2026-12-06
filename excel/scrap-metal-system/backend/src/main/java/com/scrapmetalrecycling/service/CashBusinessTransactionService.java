package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.dto.CashExpenseRequest;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.PayablePaymentRequest;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.CashExpense;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.CashExpenseMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;
import java.util.Objects;

/**
 * Thin outer transaction joining immutable cash effects to existing business facts.
 * Account and period locks are always taken before a business row lock.
 */
@Service
public class CashBusinessTransactionService {

    private static final String ORDER_EVENT = "CASH_ORDER_PAID_OUT";
    private static final String ORDER_SOURCE = "CASH_ORDER";
    private static final String ORDER_REASON = "注文現金引渡し";
    private static final String PAYABLE_EVENT = "PAYABLE_CASH_PAID_OUT";
    private static final String PAYABLE_SOURCE = "PURCHASE_PAYMENT";
    private static final String PAYABLE_REASON = "買掛金現金支払";
    private static final String PETTY_EVENT = "PETTY_EXPENSE_PAID_OUT";
    private static final String PETTY_SOURCE = "CASH_EXPENSE";
    private static final String PETTY_REASON = "小口現金費用支払";
    private static final String RETURN_SOURCE = "CASH_PAYOUT_EVENT";
    private static final int MAX_RETURN_REASON = 2_000;

    private final CashControlService cashControl;
    private final CashControlRepository cashRepository;
    private final SlipMapper slipMapper;
    private final CashLedgerEntryMapper ledgerMapper;
    private final CashManagementService cashManagement;
    private final PayableService payableService;
    private final CashExpenseMapper expenseMapper;
    private final CashTwoWalletCommandService twoWalletCommands;
    private final PettyExpenseDateGuard dateGuard;

    public CashBusinessTransactionService(CashControlService cashControl,
                                          CashControlRepository cashRepository,
                                          SlipMapper slipMapper,
                                          CashLedgerEntryMapper ledgerMapper,
                                          CashManagementService cashManagement,
                                          PayableService payableService,
                                          CashExpenseMapper expenseMapper,
                                          CashTwoWalletCommandService twoWalletCommands,
                                          PettyExpenseDateGuard dateGuard) {
        this.cashControl = cashControl;
        this.cashRepository = cashRepository;
        this.slipMapper = slipMapper;
        this.ledgerMapper = ledgerMapper;
        this.cashManagement = cashManagement;
        this.payableService = payableService;
        this.expenseMapper = expenseMapper;
        this.twoWalletCommands = twoWalletCommands;
        this.dateGuard = dateGuard;
    }

    /** Correction audit uses the active database actor; request-supplied names are not trusted. */
    public CurrentActor requireExpenseEditor(HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        CashTwoWalletCommandService.requireTwoWalletActor(actor);
        return actor;
    }

    @Transactional
    public CashExpense createPettyExpense(String rawIdempotencyKey, CashExpenseRequest command,
                                          HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        // 🔴 小口現金の支出の記録に PIN は要らない（大王 2026-10-03 04:21「备用金、小口账这里头什么 PIN 码…都给我删掉」）。
        //    帰属は上の requireBusinessActor（トークンではなく DB の現役の担当者）と、
        //    下の「現在の現金箱管理者本人だけ」（requireBusinessWriteAllowed）で守る。
        //    古い前端が付けて来る pin は読み捨てる（検証しない）—— 後端を先に出しても壊れない。
        //    ⚠️ 補充・返却・日結・現金交接はこの便の対象外（別画面。PIN は従来どおり）。
        cashControl.lockBusinessAccounts();
        var twoWalletResult = twoWalletCommands.expense(actor, rawIdempotencyKey, command);
        if (twoWalletResult.isPresent()) return twoWalletResult.get();
        CashControlService.BusinessCommandContext context = cashControl.beginBusinessCommandAfterVerified(
                actor, CashControlService.PETTY, "business-petty", rawIdempotencyKey, false);
        var replay = cashRepository.findEventByIdempotencyKey(context.idempotencyKey());
        long amount = requirePositiveAmount(command.getAmount());
        if (command.getDate() == null) {
            throw cashControl.businessValidation("CASH_EXPENSE_DATE_REQUIRED", "費用日付が必要です");
        }
        if (replay.isPresent()) {
            assertCanonical(replay.get(), actor, PETTY_EVENT, PETTY_SOURCE,
                    replay.get().sourceId(), amount, null);
            CashExpense expense = expenseResult(replay.get());
            if (!Objects.equals(command.getDate(), expense.getExpenseDate())
                    || !Objects.equals(command.getReceiptDate(), expense.getReceiptDate())) {
                throw cashControl.businessIdempotencyConflict();
            }
            return expense;
        }

        // 日付の門: 今日だけ通す（現金管理モードでは過去の補記は一律不可）。
        // 同じキーの再送（上の replay）はこの前に返しているので、翌日の再送を弾かない
        dateGuard.require(command, true);
        CashControlService.BusinessServerTime serverTime =
                cashControl.requireBusinessWriteAllowed(context, true);
        CashExpense expense = cashManagement.addExpense(command.getDate(), command.getReceiptDate(), command.getCategoryId(),
                command.getCategoryName(), command.getAccountId(), BigDecimal.valueOf(amount),
                command.getDescription() == null ? "" : command.getDescription(), actor.name());
        String sourceId = Long.toString(expense.getId());
        var claimed = cashRepository.insertBusinessEvent(PETTY_EVENT, serverTime.businessDate(),
                serverTime.occurredAt(), amount, PETTY_SOURCE, sourceId,
                context.idempotencyKey(), actor.operatorId(), PETTY_REASON);
        if (claimed.isEmpty()) {
            throw cashControl.businessConflict("CASH_IDEMPOTENCY_RACE",
                    "同一操作の確定結果を取得できません");
        }
        cashRepository.insertPosting(claimed.get(), CashControlService.PETTY, -amount, true);
        CashExpense result = expenseMapper.selectById(expense.getId());
        result.setCashPayoutEventId(claimed.get());
        result.setCashReturnEventId(null);
        result.setCashFactImmutable(true);
        return result;
    }

    @Transactional
    public CashControlViews.BusinessMovementResult returnCashPayout(
            long payoutEventId, String rawIdempotencyKey, CashControlRequests.CashReturn command,
            HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        cashControl.verifyBusinessPin(actor, command.getPin());
        CashControlRepository.EventRow payout = cashRepository.findEventById(payoutEventId)
                .orElseThrow(() -> new CashControlException(HttpStatus.NOT_FOUND,
                        "CASH_PAYOUT_EVENT_NOT_FOUND", "返還元の現金交付イベントが見つかりません"));
        ReturnDefinition definition = returnDefinition(payout.eventType());
        String sourceId = Long.toString(payoutEventId);
        CashControlService.BusinessCommandContext context = cashControl.beginBusinessCommandAfterVerified(
                actor, definition.accountCode(), "business-cash-return", rawIdempotencyKey,
                CashControlService.SAFE.equals(definition.accountCode()));
        var replay = cashRepository.findEventByIdempotencyKey(context.idempotencyKey());
        long confirmationAmount = requirePositiveAmount(command.getConfirmationAmount());
        String reason = normalizeReturnReason(command.getReason());
        if (replay.isPresent()) {
            assertCanonical(replay.get(), actor, definition.returnEvent(), RETURN_SOURCE,
                    sourceId, confirmationAmount, reason);
            return result(replay.get(), definition.accountCode());
        }
        if (cashRepository.findBusinessEventBySource(
                definition.returnEvent(), RETURN_SOURCE, sourceId).isPresent()) {
            throw cashControl.businessConflict("CASH_ALREADY_RETURNED",
                    "この現金交付は既に返還済みです");
        }

        CashControlService.BusinessServerTime serverTime = cashControl.requireBusinessWriteAllowed(
                context, !CashControlService.SAFE.equals(definition.accountCode()));
        validateReturnSource(payout, definition, confirmationAmount);
        var claimed = cashRepository.insertBusinessEvent(definition.returnEvent(),
                serverTime.businessDate(), serverTime.occurredAt(), payout.amount(),
                RETURN_SOURCE, sourceId, context.idempotencyKey(), actor.operatorId(), reason);
        if (claimed.isEmpty()) {
            var keyWinner = cashRepository.findEventByIdempotencyKey(context.idempotencyKey());
            if (keyWinner.isPresent()) {
                assertCanonical(keyWinner.get(), actor, definition.returnEvent(), RETURN_SOURCE,
                        sourceId, confirmationAmount, reason);
                return result(keyWinner.get(), definition.accountCode());
            }
            if (cashRepository.findBusinessEventBySource(
                    definition.returnEvent(), RETURN_SOURCE, sourceId).isPresent()) {
                throw cashControl.businessConflict("CASH_ALREADY_RETURNED",
                        "この現金交付は既に返還済みです");
            }
            throw cashControl.businessConflict("CASH_IDEMPOTENCY_RACE",
                    "同一操作の確定結果を取得できません");
        }
        long eventId = claimed.get();
        cashRepository.insertPosting(eventId, definition.accountCode(), payout.amount(), true);
        return result(cashRepository.findEventById(eventId).orElseThrow(), definition.accountCode());
    }

    @Transactional
    public PayablePaymentDTO recordCashPayable(String rawIdempotencyKey,
                                               PayablePaymentRequest request,
                                               HttpServletRequest servletRequest) {
        CurrentActor actor = cashControl.requireBusinessActor(servletRequest);
        if (request == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        PayablePaymentRequest.CashHandover handover = request.getCashHandover();
        if (handover == null) {
            throw cashControl.businessValidation("CASH_HANDOVER_REQUIRED",
                    "現金支払には cashHandover の確認が必要です");
        }
        cashControl.verifyBusinessPin(actor, handover.getPin());
        cashControl.lockBusinessAccounts();
        var twoWalletResult = twoWalletCommands.payable(actor, rawIdempotencyKey, request);
        if (twoWalletResult.isPresent()) return twoWalletResult.get();
        CashControlService.BusinessCommandContext context = cashControl.beginBusinessCommandAfterVerified(
                actor, CashControlService.SAFE, "business-payable", rawIdempotencyKey, true);
        var replay = cashRepository.findEventByIdempotencyKey(context.idempotencyKey());
        if (request.getOperatorName() != null) {
            throw cashControl.businessValidation("CASH_UNKNOWN_FIELD",
                    "現金支払の operatorName はサーバーが確定します");
        }
        if (request.getCustomerId() == null) {
            throw cashControl.businessValidation("CASH_PAYABLE_CUSTOMER_REQUIRED",
                    "支払先の顧客が必要です");
        }
        Long liveCustomerId = payableService.resolveLiveCustomerId(request.getCustomerId());
        long confirmationAmount = requirePositiveCashAmount(handover.getConfirmationAmount());
        long requestedAmount = requirePositiveAmount(request.getAmount());
        if (requestedAmount != confirmationAmount) {
            throw cashControl.businessConflict("CASH_CONFIRMATION_AMOUNT_MISMATCH",
                    "確認金額が支払額と一致しません");
        }

        if (replay.isPresent()) {
            assertCanonical(replay.get(), actor, PAYABLE_EVENT, PAYABLE_SOURCE,
                    replay.get().sourceId(), confirmationAmount, null);
            PayablePaymentDTO payment = payableResult(replay.get());
            Long persistedLiveCustomerId = payableService.resolveLiveCustomerId(payment.getCustomerId());
            if (!Objects.equals(liveCustomerId, persistedLiveCustomerId)) {
                throw cashControl.businessIdempotencyConflict();
            }
            return payment;
        }
        requireLiteralHandover(handover.getHandoverState());

        CashControlService.BusinessServerTime serverTime =
                cashControl.requireBusinessWriteAllowed(context, false);
        PayablePaymentDTO payment = payableService.recordPayment(request, actor.name());
        long persistedAmount = requirePositiveAmount(payment.getAmount());
        if (persistedAmount != confirmationAmount) {
            throw cashControl.businessConflict("CASH_CONFIRMATION_AMOUNT_MISMATCH",
                    "確定した支払額が確認金額と一致しません");
        }
        String sourceId = Long.toString(payment.getId());
        var claimed = cashRepository.insertBusinessEvent(PAYABLE_EVENT, serverTime.businessDate(),
                serverTime.occurredAt(), persistedAmount, PAYABLE_SOURCE, sourceId,
                context.idempotencyKey(), actor.operatorId(), PAYABLE_REASON);
        if (claimed.isEmpty()) {
            throw cashControl.businessConflict("CASH_IDEMPOTENCY_RACE",
                    "支払作成後に現金イベントを確定できませんでした。再試行してください");
        }
        cashRepository.insertPosting(claimed.get(), CashControlService.SAFE,
                -persistedAmount, true);
        payment.setCashPayoutEventId(claimed.get());
        payment.setCashReturnEventId(null);
        payment.setCashFactImmutable(true);
        return payment;
    }

    @Transactional
    public CashControlViews.BusinessMovementResult handoverCashOrder(
            long slipId, String rawIdempotencyKey, CashControlRequests.OrderCashHandover command,
            HttpServletRequest request) {
        CurrentActor actor = cashControl.requireBusinessActor(request);
        if (command == null) {
            throw cashControl.businessValidation("CASH_BODY_REQUIRED", "リクエスト本文が必要です");
        }
        CashControlService.BusinessCommandContext context = cashControl.beginBusinessCommand(
                actor, CashControlService.PURCHASE, "business-order", rawIdempotencyKey,
                command.getPin(), false);
        String sourceId = Long.toString(slipId);
        var replay = cashRepository.findEventByIdempotencyKey(context.idempotencyKey());
        long confirmationAmount = requirePositiveAmount(command.getConfirmationAmount());
        if (replay.isPresent()) {
            assertCanonical(replay.get(), context.actor(), ORDER_EVENT, ORDER_SOURCE,
                    sourceId, confirmationAmount, null);
            return result(replay.get(), CashControlService.PURCHASE);
        }
        requireLiteralHandover(command.getHandoverState());

        CashControlService.BusinessServerTime actualTime = cashControl.closingServerTime();
        boolean latePeriod = isLatePurchasePeriod(context, actualTime);
        Slip slip = latePeriod ? slipMapper.selectByIdForUpdate(slipId) : null;
        CashControlService.BusinessServerTime serverTime;
        if (latePeriod && slip != null && slip.getTransactionDate() != null
                && slip.getTransactionDate().toLocalDate().equals(context.period().end())) {
            serverTime = requireLateOrderWriteAllowed(context, actualTime);
        } else {
            serverTime = cashControl.requireBusinessWriteAllowed(context, true);
            if (slip == null) {
                slip = slipMapper.selectByIdForUpdate(slipId);
            }
        }
        if (slip == null) {
            throw new CashControlException(HttpStatus.NOT_FOUND, "CASH_ORDER_NOT_FOUND",
                    "現金を渡す注文が見つかりません");
        }
        if (cashRepository.findBusinessEventBySource(ORDER_EVENT, ORDER_SOURCE, sourceId).isPresent()) {
            throw cashControl.businessConflict("CASH_ALREADY_PAID_OUT", "この注文の現金は既に交付済みです");
        }
        validateCashOrder(slip, command, confirmationAmount, serverTime);

        if (!ledgerMapper.existsBySlipId(slipId)) {
            cashManagement.confirmSlipToLedgerDetailedAtomic(slipId);
        }

        var claimed = cashRepository.insertBusinessEvent(ORDER_EVENT, serverTime.businessDate(),
                serverTime.occurredAt(), confirmationAmount, ORDER_SOURCE, sourceId,
                context.idempotencyKey(), context.actor().operatorId(), ORDER_REASON);
        if (claimed.isEmpty()) {
            throw cashControl.businessConflict("CASH_IDEMPOTENCY_RACE",
                    "注文確定後に現金イベントを確定できませんでした。再試行してください");
        }
        long eventId = claimed.get();
        cashRepository.insertPosting(eventId, CashControlService.PURCHASE,
                -confirmationAmount, true);
        return result(cashRepository.findEventById(eventId).orElseThrow(),
                CashControlService.PURCHASE);
    }

    private boolean isLatePurchasePeriod(CashControlService.BusinessCommandContext context,
                                         CashControlService.BusinessServerTime actualTime) {
        CashControlRepository.PeriodState period = context.period();
        return period != null
                && CashControlService.PURCHASE.equals(period.accountCode())
                && (period.state().equals("OPEN") || period.state().equals("REOPENED"))
                && actualTime.businessDate().isAfter(period.end());
    }

    private CashControlService.BusinessServerTime requireLateOrderWriteAllowed(
            CashControlService.BusinessCommandContext context,
            CashControlService.BusinessServerTime actualTime) {
        if (context.accountState().pendingHandoverId() != null) {
            throw cashControl.businessConflict("CUSTODY_HANDOVER_PENDING",
                    CashControlService.PURCHASE + " は引継ぎ完了まで現金を動かせません");
        }
        if (!Objects.equals(context.accountState().currentCustodianOperatorId(),
                context.actor().operatorId())) {
            throw cashControl.closingForbidden("CASH_CUSTODIAN_REQUIRED",
                    "現在の現金箱管理者本人だけが操作できます");
        }
        return new CashControlService.BusinessServerTime(
                actualTime.occurredAt(), context.period().end());
    }

    private void validateCashOrder(Slip slip, CashControlRequests.OrderCashHandover command,
                                   long confirmationAmount,
                                   CashControlService.BusinessServerTime serverTime) {
        if (command.getSlipVersion() == null) {
            throw cashControl.businessValidation("CASH_ORDER_VERSION_REQUIRED",
                    "確認した注文バージョンが必要です");
        }
        if (!Objects.equals(command.getSlipVersion(), slip.getVersion())) {
            throw cashControl.businessConflict("CASH_ORDER_VERSION_CONFLICT",
                    "注文が更新されています。最新内容を確認してください");
        }
        if (slip.getTransactionDate() == null
                || !slip.getTransactionDate().toLocalDate().equals(serverTime.businessDate())) {
            throw cashControl.businessValidation("CASH_ORDER_NOT_TODAY",
                    "現金交付できるのはサーバー業務日当日の注文だけです");
        }
        if (!"PURCHASE".equals(slip.getSlipType())) {
            throw cashControl.businessValidation("CASH_ORDER_TYPE_INVALID", "仕入注文だけが対象です");
        }
        if (!"CASH".equals(slip.getPaymentMethod())) {
            throw cashControl.businessValidation("CASH_ORDER_PAYMENT_METHOD_INVALID",
                    "現金支払の注文だけが対象です");
        }
        if ("VOID".equals(slip.getStatus())) {
            throw cashControl.businessConflict("CASH_ORDER_VOID", "作廃済みの注文には現金交付できません");
        }
        // 現金交付はこの注文の出納帳への初回記入でもある。金額と PIN が合っているだけで、保存しただけの
        // 注文（未印刷）が「支払済み・記帳済み」になってはいけない（P1-2・Codex 14470ae1 の後端部分だけ移植）。
        // PRINTED / LEDGER_CONFIRMED が既存の注文フローの門
        if (!"PRINTED".equals(slip.getStatus()) && !"LEDGER_CONFIRMED".equals(slip.getStatus())) {
            throw cashControl.businessConflict("CASH_ORDER_NOT_PRINTED",
                    "印刷済みの注文だけ現金を交付できます。先に印刷を完了してください");
        }
        long lockedAmount = requirePositiveAmount(slip.getTotalAmount());
        if (lockedAmount != confirmationAmount) {
            throw cashControl.businessConflict("CASH_CONFIRMATION_AMOUNT_MISMATCH",
                    "確認金額が現在の注文合計と一致しません");
        }
    }

    private void requireLiteralHandover(String state) {
        if (!"CASH_DELIVERED".equals(state)) {
            throw cashControl.businessValidation("CASH_HANDOVER_STATE_INVALID",
                    "現金交付の確認には CASH_DELIVERED が必要です");
        }
    }

    private ReturnDefinition returnDefinition(String payoutEvent) {
        return CashPayoutReturnPolicy.definitionFor(payoutEvent)
                .map(definition -> new ReturnDefinition(
                        definition.returnEventType(), definition.accountCode()))
                .orElseThrow(() -> cashControl.businessValidation("CASH_RETURN_SOURCE_INVALID",
                        "返還できるのは注文・小口費用・買掛金の現金交付イベントだけです"));
    }

    private void validateReturnSource(CashControlRepository.EventRow payout,
                                      ReturnDefinition definition, long confirmationAmount) {
        if (payout.amount() != confirmationAmount) {
            throw cashControl.businessConflict("CASH_CONFIRMATION_AMOUNT_MISMATCH",
                    "返還確認額が元の現金交付額と一致しません");
        }
        List<CashControlViews.PostingView> postings = cashRepository.postings(payout.id());
        boolean valid = postings.size() == 1
                && postings.getFirst().accountCode().equals(definition.accountCode())
                && postings.getFirst().signedAmount() == -payout.amount()
                && postings.getFirst().affectsOperatingExpected();
        if (!valid) {
            throw cashControl.businessConflict("CASH_LEDGER_INCOMPLETE",
                    "返還元の現金交付イベントと口座記帳が一致しません");
        }
    }

    private String normalizeReturnReason(String reason) {
        String normalized = reason == null ? "" : reason.strip();
        if (normalized.isEmpty()) {
            throw cashControl.businessValidation("CASH_REASON_REQUIRED", "現金返還理由は必須です");
        }
        if (normalized.length() > MAX_RETURN_REASON) {
            throw cashControl.businessValidation("CASH_REASON_TOO_LONG", "現金返還理由が長すぎます");
        }
        return normalized;
    }

    private long requirePositiveAmount(Long amount) {
        if (amount == null || amount <= 0) {
            throw cashControl.businessValidation("CASH_AMOUNT_INVALID", "金額は正の整数で指定してください");
        }
        return amount;
    }

    private long requirePositiveAmount(BigDecimal amount) {
        try {
            long exact = amount == null ? 0 : amount.longValueExact();
            if (exact <= 0) throw new ArithmeticException("non-positive");
            return exact;
        } catch (ArithmeticException exception) {
            throw cashControl.businessValidation("CASH_BUSINESS_AMOUNT_INVALID",
                    "注文合計は正の円整数である必要があります");
        }
    }

    private long requirePositiveCashAmount(BigDecimal amount) {
        try {
            long exact = amount == null ? 0 : amount.longValueExact();
            if (exact <= 0) throw new ArithmeticException("non-positive");
            return exact;
        } catch (ArithmeticException exception) {
            throw cashControl.businessValidation("CASH_AMOUNT_INVALID",
                    "現金確認額は正の円整数で指定してください");
        }
    }

    private PayablePaymentDTO payableResult(CashControlRepository.EventRow event) {
        try {
            PayablePaymentDTO payment = payableService.paymentResult(Long.valueOf(event.sourceId()));
            payment.setCashPayoutEventId(event.id());
            payment.setCashReturnEventId(cashRepository.findBusinessEventBySource(
                            "PAYABLE_CASH_RETURN_IN", RETURN_SOURCE, Long.toString(event.id()))
                    .map(CashControlRepository.EventRow::id).orElse(null));
            payment.setCashFactImmutable(true);
            return payment;
        } catch (NumberFormatException exception) {
            throw cashControl.businessConflict("CASH_LEDGER_INCOMPLETE",
                    "現金イベントの支払参照が不正です");
        }
    }

    private CashExpense expenseResult(CashControlRepository.EventRow event) {
        try {
            CashExpense expense = expenseMapper.selectById(Long.valueOf(event.sourceId()));
            if (expense != null) {
                expense.setCashPayoutEventId(event.id());
                expense.setCashReturnEventId(cashRepository.findBusinessEventBySource(
                                "PETTY_EXPENSE_RETURN_IN", RETURN_SOURCE, Long.toString(event.id()))
                        .map(CashControlRepository.EventRow::id).orElse(null));
                expense.setCashFactImmutable(true);
                return expense;
            }
        } catch (NumberFormatException ignored) {
            // handled by the stable ledger-incomplete response below
        }
        throw cashControl.businessConflict("CASH_LEDGER_INCOMPLETE", "現金イベントの費用参照が不正です");
    }

    private void assertCanonical(CashControlRepository.EventRow event, CurrentActor actor,
                                 String eventType, String sourceType, String sourceId,
                                 long amount, String reason) {
        boolean same = event.eventType().equals(eventType)
                && event.sourceType().equals(sourceType)
                && event.sourceId().equals(sourceId)
                && event.sourceVersion() == 1
                && event.amount() == amount
                && event.actorOperatorId() == actor.operatorId()
                && (reason == null || Objects.equals(event.reason(), reason));
        if (!same) throw cashControl.businessIdempotencyConflict();
    }

    private CashControlViews.BusinessMovementResult result(CashControlRepository.EventRow event,
                                                            String accountCode) {
        return new CashControlViews.BusinessMovementResult(event.id(), event.eventType(), accountCode,
                event.amount(), event.businessDate(), event.occurredAt(), event.sourceType(), event.sourceId());
    }

    private record ReturnDefinition(String returnEvent, String accountCode) { }
}
