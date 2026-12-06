package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CashExpenseRequest;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.PayablePaymentRequest;
import com.scrapmetalrecycling.entity.CashExpense;
import com.scrapmetalrecycling.mapper.CashBusinessReceiptRepository;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;

/** Called only after the outer business command verifies PIN and locks ALL cash accounts. */
@Service
@Transactional(propagation = Propagation.MANDATORY)
public class CashTwoWalletCommandService {
    private final CashControlService cashControl;
    private final CashControlRepository cash;
    private final CashBusinessReceiptRepository receipts;
    private final CashManagementService cashManagement;
    private final PayableService payables;
    private final AuthService auth;
    private final PinPolicyService pinPolicy;
    private final ObjectMapper json;
    private final PettyExpenseDateGuard dateGuard;

    public CashTwoWalletCommandService(CashControlService cashControl, CashControlRepository cash,
            CashBusinessReceiptRepository receipts, CashManagementService cashManagement, PayableService payables,
            AuthService auth, PinPolicyService pinPolicy, ObjectMapper json, PettyExpenseDateGuard dateGuard) {
        this.cashControl = cashControl;
        this.cash = cash;
        this.receipts = receipts;
        this.cashManagement = cashManagement;
        this.payables = payables;
        this.auth = auth;
        this.pinPolicy = pinPolicy;
        this.json = json;
        this.dateGuard = dateGuard;
    }

    public Optional<CashExpense> expense(CurrentActor actor, String rawKey, CashExpenseRequest command) {
        String namespace = "business-petty";
        String key = cashControl.closingCommandKey(namespace, rawKey);
        Map<String, Object> payload = new TreeMap<>();
        payload.put("date", command.getDate());
        payload.put("receiptDate", command.getReceiptDate());
        payload.put("categoryId", command.getCategoryId());
        payload.put("categoryName", command.getCategoryName());
        payload.put("accountId", command.getAccountId());
        payload.put("amount", command.getAmount());
        payload.put("description", command.getDescription());
        String digest = digest(payload);
        var receipt = receipts.find(namespace, key);
        if (receipt.isPresent()) {
            requireReplay(receipt.get(), actor, digest, "CASH_EXPENSE");
            CashExpense result = decode(receipt.get(), CashExpense.class);
            result.setCashCommandDisposition("REPLAYED_SNAPSHOT");
            return Optional.of(result);
        }
        if (cash.findEventByIdempotencyKey(key).isPresent() || cash.hasCashControlStarted()) return Optional.empty();
        requireTwoWalletActor(actor);
        // PIN の有効期限（requireCurrentPin）も見ない: 支出の記録はもう PIN を使わないので、
        // 期限切れの PIN が「PIN を打っていないのに記録できない」理由になってしまう
        if (command.getAmount() == null || command.getAmount() <= 0) {
            throw cashControl.businessValidation("CASH_AMOUNT_INVALID", "金額は正の整数で指定してください");
        }
        if (command.getDate() == null) {
            throw cashControl.businessValidation("CASH_EXPENSE_DATE_REQUIRED", "費用日付が必要です");
        }
        // 日付の門: 今日だけ通す。同じキーの再送（上の receipt）はこの前に返しているので、翌日の再送を弾かない
        dateGuard.require(command, false);
        CashExpense result = cashManagement.addExpense(command.getDate(), command.getReceiptDate(), command.getCategoryId(),
                command.getCategoryName(), command.getAccountId(), BigDecimal.valueOf(command.getAmount()),
                command.getDescription() == null ? "" : command.getDescription(), actor.name());
        receipts.insert(namespace, key, actor, digest, "CASH_EXPENSE", result.getId(), encode(result));
        result.setCashCommandDisposition("CREATED");
        return Optional.of(result);
    }

    public Optional<PayablePaymentDTO> payable(CurrentActor actor, String rawKey, PayablePaymentRequest command) {
        String namespace = "business-payable";
        String key = cashControl.closingCommandKey(namespace, rawKey);
        if (command.getOperatorName() != null) {
            throw cashControl.businessValidation("CASH_UNKNOWN_FIELD", "現金支払の operatorName はサーバーが確定します");
        }
        // Freeze the original payload before recordPayment resolves/rewrites customerId or defaults the date.
        Map<String, Object> payload = new TreeMap<>();
        payload.put("customerId", command.getCustomerId());
        payload.put("paymentDate", command.getPaymentDate());
        payload.put("method", command.getMethod());
        payload.put("bankName", command.getBankName());
        payload.put("amount", canonicalNumber(command.getAmount()));
        payload.put("note", command.getNote());
        payload.put("usePrepaid", command.getUsePrepaid());
        payload.put("allocations", canonicalAllocations(command));
        payload.put("confirmationAmount", canonicalNumber(command.getCashHandover().getConfirmationAmount()));
        payload.put("handoverState", command.getCashHandover().getHandoverState());
        String digest = digest(payload);
        var receipt = receipts.find(namespace, key);
        if (receipt.isPresent()) {
            requireReplay(receipt.get(), actor, digest, "PURCHASE_PAYMENT");
            PayablePaymentDTO result = decode(receipt.get(), PayablePaymentDTO.class);
            result.setCashCommandDisposition("REPLAYED_SNAPSHOT");
            return Optional.of(result);
        }
        if (cash.findEventByIdempotencyKey(key).isPresent() || cash.hasCashControlStarted()) return Optional.empty();
        requireTwoWalletActor(actor);
        requireCurrentPin(actor);
        if (command.getCustomerId() == null) {
            throw cashControl.businessValidation("CASH_PAYABLE_CUSTOMER_REQUIRED", "支払先の顧客が必要です");
        }
        long amount = positiveAmount(command.getAmount(), "CASH_BUSINESS_AMOUNT_INVALID");
        long confirmation = positiveAmount(command.getCashHandover().getConfirmationAmount(), "CASH_AMOUNT_INVALID");
        if (amount != confirmation) {
            throw cashControl.businessConflict("CASH_CONFIRMATION_AMOUNT_MISMATCH", "確認金額が支払額と一致しません");
        }
        if (!"CASH_DELIVERED".equals(command.getCashHandover().getHandoverState())) {
            throw cashControl.businessValidation("CASH_HANDOVER_STATE_INVALID", "現金を渡したことの確認が必要です");
        }
        PayablePaymentDTO result = payables.recordPayment(command, actor.name());
        if (positiveAmount(result.getAmount(), "CASH_BUSINESS_AMOUNT_INVALID") != confirmation) {
            throw cashControl.businessConflict("CASH_CONFIRMATION_AMOUNT_MISMATCH", "確定した支払額が確認金額と一致しません");
        }
        receipts.insert(namespace, key, actor, digest, "PURCHASE_PAYMENT", result.getId(), encode(result));
        result.setCashCommandDisposition("CREATED");
        return Optional.of(result);
    }

    static void requireTwoWalletActor(CurrentActor actor) {
        if (actor == null || !("ADMIN".equals(actor.role()) || "OPERATOR".equals(actor.role()))) {
            throw new CashControlException(HttpStatus.FORBIDDEN, "CASH_ROLE_REQUIRED", "操作員の権限を確認してください");
        }
    }

    private void requireCurrentPin(CurrentActor actor) {
        if (auth.isPinExpired(actor.operatorId(), pinPolicy.get().getPinMaxAgeDays())) {
            throw new CashControlException(HttpStatus.FORBIDDEN, "CASH_PIN_EXPIRED", "PINの有効期限が切れています。PINを変更してください");
        }
    }

    private void requireReplay(CashBusinessReceiptRepository.Receipt receipt, CurrentActor actor,
                               String digest, String resultType) {
        requireTwoWalletActor(actor);
        // 支出（CASH_EXPENSE）は PIN を使わないので、期限切れの PIN で同じ記録の再送を断らない。
        // 買掛の現金払いなど PIN を使う命令は従来どおり。
        if (!"CASH_EXPENSE".equals(resultType)) requireCurrentPin(actor);
        if (receipt.actorOperatorId() != actor.operatorId() || receipt.payloadVersion() != 1
                || !Objects.equals(receipt.payloadSha256(), digest) || !Objects.equals(receipt.resultType(), resultType)) {
            throw cashControl.businessIdempotencyConflict();
        }
    }

    private Object canonicalAllocations(PayablePaymentRequest command) {
        if (command.getAllocations() == null) return null;
        var rows = new ArrayList<Map<String, Object>>();
        for (var allocation : command.getAllocations()) {
            if (allocation == null) {
                rows.add(null);
            } else {
                Map<String, Object> row = new TreeMap<>();
                row.put("payableId", allocation.getPayableId());
                row.put("amount", canonicalNumber(allocation.getAmount()));
                rows.add(row);
            }
        }
        return rows;
    }

    private String canonicalNumber(BigDecimal number) {
        return number == null ? null : number.stripTrailingZeros().toPlainString();
    }

    private long positiveAmount(BigDecimal amount, String code) {
        try {
            long exact = amount == null ? 0 : amount.longValueExact();
            if (exact <= 0) throw new ArithmeticException("non-positive");
            return exact;
        } catch (ArithmeticException invalid) {
            throw cashControl.businessValidation(code, "金額は正の円整数で指定してください");
        }
    }

    private String digest(Object payload) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(encode(payload).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private String encode(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException failure) {
            throw new IllegalStateException("Cash command receipt serialization failed", failure);
        }
    }

    private <T> T decode(CashBusinessReceiptRepository.Receipt receipt, Class<T> type) {
        try {
            return json.readValue(receipt.resultSnapshot(), type);
        } catch (JsonProcessingException failure) {
            throw new IllegalStateException("Cash command receipt cannot be decoded", failure);
        }
    }
}
