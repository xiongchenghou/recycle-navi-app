package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.DailyCashCountMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 出納帳の金額修正（2b・大王 2026-10-08）。<b>現金行だけ</b>、理由必須、伝票は動かさない。
 *
 * <p>修正後の金額から印紙控除（束の 1 枚目に載る ¥200）を引いて負になる修正は拒否する（実付額が負になるため）。
 * 楽観ロックは version（V141）。監査（cash_audit_log の LEDGER／AMOUNT_EDIT）は修正と同一トランザクション。
 * 結算済みの日の修正は {@code summary.postCloseChanges} に出る（保存済みの expected は動かさない）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CashLedgerAmendService {

    static final int REASON_MAX = 200;

    private final CashLedgerEntryMapper ledgerMapper;
    private final CashAuditLogMapper cashAuditLogMapper;
    private final DailyCashCountMapper cashCountMapper;
    private final CashSpentService spentService;
    private final CashControlService cashControlService;
    private final ObjectMapper objectMapper;

    @Transactional
    public Map<String, Object> amend(Long id, BigDecimal amount, String reason, Integer expectedVersion, String operator) {
        cashControlService.requireLegacyWriteAllowed();
        String r = reason == null ? "" : reason.trim();
        if (r.isEmpty()) throw new IllegalArgumentException("修正の理由を入力してください");
        if (r.length() > REASON_MAX) throw new IllegalArgumentException("修正の理由は" + REASON_MAX + "文字以内で入力してください");
        if (amount == null || amount.signum() < 0 || amount.stripTrailingZeros().scale() > 0) {
            throw new IllegalArgumentException("金額は 0 以上の整数で指定してください");
        }
        if (expectedVersion == null) throw new IllegalArgumentException("expectedVersion は必須です");

        CashLedgerEntry first = ledgerMapper.selectById(id);
        if (first == null) {
            throw new CashCodedException(HttpStatus.NOT_FOUND, "LEDGER_NOT_FOUND", "出納帳の行が見つかりません");
        }
        // 結算・補充と同じ日の鍵（結算の再計算の最中に金額が変わるのを防ぐ）
        cashCountMapper.lockDay(CashManagementService.dayLockKey(first.getEntryDate()));
        CashLedgerEntry entry = ledgerMapper.selectById(id);
        if (entry == null) {
            throw new CashCodedException(HttpStatus.NOT_FOUND, "LEDGER_NOT_FOUND", "出納帳の行が見つかりません");
        }
        if (entry.getPaymentMethod() != null && !"CASH".equals(entry.getPaymentMethod())) {
            throw new CashCodedException(HttpStatus.BAD_REQUEST, "NOT_CASH", "金額を直せるのは現金の行だけです");
        }
        // 伝票の行は出納帳で金額を直さない（大王 2026-10-16 晩）: 伝票が違えば伝票を直す／二重なら「記入を取り消す」／漏れは「補記」。
        // 出納帳の行は必ず伝票に結び付いている（slip_id NOT NULL）ので、今の帳簿ではどの行もここで止まる
        if (entry.getSlipId() != null) {
            throw new CashCodedException(HttpStatus.BAD_REQUEST, "SLIP_ROW_FIX_AT_SLIP",
                    "伝票の行は出納帳では金額を直せません。伝票が違うときは伝票を直し、二重に記入したときは「記入を取り消す」を使ってください");
        }
        int version = entry.getVersion() == null ? 0 : entry.getVersion();
        if (version != expectedVersion) {
            throw new CashCodedException(HttpStatus.CONFLICT, "LEDGER_VERSION_CONFLICT",
                    "他の方がこの行を更新しました。最新の内容をご確認ください", Map.of("current", view(entry)));
        }
        if (entry.getAmount() != null && entry.getAmount().compareTo(amount) == 0) {
            throw new IllegalArgumentException("金額が変わっていません");
        }
        BigDecimal stamp = spentService.rows(entry.getEntryDate(), entry.getEntryDate()).stream()
                .filter(x -> id.equals(x.ledgerId())).map(CashSpentService.Row::stampDeduction)
                .findFirst().orElse(BigDecimal.ZERO);
        if (amount.subtract(stamp).signum() < 0) {
            throw new CashCodedException(HttpStatus.BAD_REQUEST, "AMOUNT_BELOW_STAMP",
                    "印紙代（¥" + stamp.toPlainString() + "）を引くと実付額が負になるため、この金額には直せません",
                    Map.of("stampDeduction", stamp));
        }
        LocalDateTime now = LocalDateTime.now();
        if (ledgerMapper.amendAmount(id, amount, expectedVersion, now, operator) == 0) {
            CashLedgerEntry latest = ledgerMapper.selectById(id);
            throw new CashCodedException(HttpStatus.CONFLICT, "LEDGER_VERSION_CONFLICT",
                    "他の方がこの行を更新しました。最新の内容をご確認ください",
                    latest == null ? Map.of() : Map.of("current", view(latest)));
        }
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("before", entry.getAmount());
        detail.put("after", amount);
        detail.put("reason", r);
        detail.put("slipId", entry.getSlipId());
        try {
            cashAuditLogMapper.insert(CashAuditLog.builder()
                    .entityType("LEDGER").entityId(id).action("AMOUNT_EDIT")
                    .entryDate(entry.getEntryDate()).amount(amount)
                    .detail(objectMapper.writeValueAsString(detail))
                    .operatorName(operator).createdAt(now).build());
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("監査を書けません", e);
        }
        // 理由の原文はアプリログに残さない（長さだけ）
        log.info("出納帳の金額を修正: ledgerId={} before={} after={} by={} reasonLength={}",
                id, entry.getAmount(), amount, operator, r.length());
        return view(ledgerMapper.selectById(id));
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> changes(Long id) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (CashAuditLog a : cashAuditLogMapper.findAmountEdits(id)) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("at", a.getCreatedAt() == null ? null : a.getCreatedAt().toString());
            row.put("operator", a.getOperatorName());
            try {
                JsonNode d = objectMapper.readTree(a.getDetail());
                row.put("before", d.has("before") && !d.get("before").isNull() ? d.get("before").decimalValue() : null);
                row.put("after", d.has("after") && !d.get("after").isNull() ? d.get("after").decimalValue() : null);
                row.put("reason", d.path("reason").asText(""));
            } catch (JsonProcessingException | NullPointerException e) {
                row.put("before", null);
                row.put("after", a.getAmount());
                row.put("reason", "");
            }
            out.add(row);
        }
        return out;
    }

    static Map<String, Object> view(CashLedgerEntry e) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ledgerId", e.getId());
        m.put("slipId", e.getSlipId());
        m.put("slipNo", e.getSlipNo());
        m.put("customerName", e.getCustomerName());
        m.put("amount", e.getAmount());
        m.put("entryDate", e.getEntryDate() == null ? null : e.getEntryDate().toString());
        m.put("paymentMethod", e.getPaymentMethod() == null ? "CASH" : e.getPaymentMethod());
        m.put("amountEditedAt", e.getAmountEditedAt() == null ? null : e.getAmountEditedAt().toString());
        m.put("amountEditedBy", e.getAmountEditedBy());
        m.put("version", e.getVersion() == null ? 0 : e.getVersion());
        m.put("edited", e.getAmountEditedAt() != null);
        return m;
    }
}
