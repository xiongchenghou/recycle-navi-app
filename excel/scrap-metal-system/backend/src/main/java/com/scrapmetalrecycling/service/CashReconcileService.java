package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.mapper.CashReconcileMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 出納帳と伝票の突合（2b・大王 2026-10-08）。
 *
 * <p>口径: 母数＝仕入・非作廃・印刷済以上の伝票。<b>帳側の日付は出納帳の記入日</b>、伝票側（伝票日）は漏記探しにだけ使う。
 * 出納帳の記入額は伝票合計のまま（印紙控除との差は金額不符に数えない＝{@code stampNote} で説明する）。
 * 「別日に記入」「金額を直した行」は誤りではない（crossDay／edited として単列で出す）。</p>
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class CashReconcileService {

    private final CashReconcileMapper mapper;
    private final com.scrapmetalrecycling.mapper.CashAuditLogMapper cashAuditLogMapper;

    public Map<String, Object> reconcile(LocalDate date) {
        List<Map<String, Object>> slips = mapper.slipRows(date);
        List<Map<String, Object>> ledgers = mapper.ledgerRows(date);

        List<Map<String, Object>> slipRows = new ArrayList<>();
        List<Map<String, Object>> missing = new ArrayList<>();
        List<Map<String, Object>> crossDay = new ArrayList<>();
        BigDecimal slipTotal = BigDecimal.ZERO;
        for (Map<String, Object> s : slips) {
            BigDecimal amount = dec(s.get("slipAmount"));
            boolean cash = "CASH".equals(s.get("paymentMethod"));
            BigDecimal stamp = stampOf(cash, s.get("continuationOfSlipId"), s.get("bundleTotal"));
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("slipId", s.get("slipId"));
            r.put("slipNo", s.get("slipNo"));
            r.put("customerName", s.get("customerName"));
            r.put("paymentMethod", s.get("paymentMethod"));
            r.put("slipAmount", amount);
            r.put("stampDeduction", stamp);
            r.put("paidAmount", cash ? amount.subtract(stamp) : BigDecimal.ZERO);
            r.put("slipDate", dateOf(s.get("slipDate")));
            r.put("status", s.get("status"));
            r.put("ledgerId", s.get("ledgerId"));
            r.put("printedAt", timeOf(s.get("printedAt")));
            r.put("items", s.get("items"));
            r.put("customerKana", s.get("customerKana"));
            slipRows.add(r);
            slipTotal = slipTotal.add(amount);
            if (s.get("ledgerId") == null) {
                missing.add(row(s, null, "出納帳に記入がありません"));
            } else if (!date.toString().equals(dateOf(s.get("entryDate")))) {
                crossDay.add(row(s, s, "別の日（" + dateOf(s.get("entryDate")) + "）に記入されています"));
            }
        }

        List<Map<String, Object>> ledgerRows = new ArrayList<>();
        List<Map<String, Object>> extra = new ArrayList<>();
        List<Map<String, Object>> mismatch = new ArrayList<>();
        List<Map<String, Object>> edited = new ArrayList<>();
        BigDecimal ledgerTotal = BigDecimal.ZERO;
        BigDecimal ledgerCash = BigDecimal.ZERO;
        BigDecimal stampTotal = BigDecimal.ZERO;
        for (Map<String, Object> l : ledgers) {
            BigDecimal amount = dec(l.get("amount"));
            boolean cash = "CASH".equals(l.get("paymentMethod"));
            boolean isEdited = l.get("editedAt") != null;
            String status = String.valueOf(l.get("slipStatus"));
            boolean live = "PRINTED".equals(status) || "LEDGER_CONFIRMED".equals(status);
            BigDecimal stamp = stampOf(cash, l.get("continuationOfSlipId"), l.get("bundleTotal"));
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("ledgerId", l.get("ledgerId"));
            r.put("slipId", l.get("slipId"));
            r.put("slipNo", l.get("slipNo"));
            r.put("customerName", l.get("customerName"));
            r.put("amount", amount);
            r.put("stampDeduction", stamp);
            r.put("entryDate", dateOf(l.get("entryDate")));
            r.put("paymentMethod", l.get("paymentMethod"));
            r.put("edited", isEdited);
            r.put("version", l.get("version") == null ? 0 : l.get("version"));
            r.put("confirmedAt", timeOf(l.get("confirmedAt")));
            r.put("operatorName", l.get("operatorName"));
            r.put("items", l.get("items"));
            r.put("customerKana", l.get("customerKana"));
            r.put("slipAmount", dec(l.get("slipAmount")));
            r.put("checked", l.get("checkedAt") != null);
            r.put("checkedAt", timeOf(l.get("checkedAt")));
            r.put("checkedBy", l.get("checkedBy"));
            ledgerRows.add(r);
            ledgerTotal = ledgerTotal.add(amount);
            if (cash) ledgerCash = ledgerCash.add(amount);
            if (cash && live) stampTotal = stampTotal.add(stamp);

            if (!live) {
                extra.add(row(l, l, "伝票が" + ("VOID".equals(status) ? "作廃" : "未印刷") + "なのに出納帳に行があります"));
                continue;
            }
            if (isEdited) {
                edited.add(row(l, l, "金額を直した行です（伝票 ¥" + dec(l.get("slipAmount")).toPlainString() + "）"));
            } else if (amount.compareTo(dec(l.get("slipAmount"))) != 0) {
                mismatch.add(row(l, l, "出納帳 ¥" + amount.toPlainString() + " ≠ 伝票 ¥" + dec(l.get("slipAmount")).toPlainString()));
            }
            if (!date.toString().equals(dateOf(l.get("slipDate")))) {
                crossDay.add(row(l, l, "伝票日（" + dateOf(l.get("slipDate")) + "）と記入日が違います"));
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", date.toString());
        out.put("ledgerSide", Map.of("count", ledgers.size(), "amount", ledgerTotal, "cashAmount", ledgerCash));
        out.put("slipSide", Map.of("count", slips.size(), "amount", slipTotal));
        out.put("slipRows", slipRows);
        out.put("ledgerRows", ledgerRows);
        out.put("missing", missing);
        out.put("extra", extra);
        out.put("mismatch", mismatch);
        out.put("edited", edited);
        out.put("crossDay", crossDay);
        out.put("outsideRows", outsideRows(date));
        out.put("stampDeductionTotal", stampTotal);
        if (stampTotal.signum() > 0) {
            out.put("stampNote", "出納帳の合計と実付額の差 ¥" + stampTotal.toPlainString() + " は収入印紙代（金額不符ではありません）");
        }
        return out;
    }

    /**
     * 日結の式に入らない行（v3 ③・大王 10-17「保持现口径」＝③ は仕入の現金支払だけ）。販売伝票の出納帳の行と手書きの経費。
     * 差額・突合・確認済みには関わらない。表で灰色に「日結に入らない」と見せて、対象外だと分かるようにするだけ
     */
    private List<Map<String, Object>> outsideRows(LocalDate date) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> l : mapper.saleLedgerRows(date)) {
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("kind", "SALE");
            r.put("ledgerId", l.get("ledgerId"));
            r.put("slipId", l.get("slipId"));
            r.put("slipNo", l.get("slipNo"));
            r.put("customerName", l.get("customerName"));
            r.put("customerKana", l.get("customerKana"));
            r.put("items", l.get("items"));
            r.put("amount", dec(l.get("amount")));
            r.put("paymentMethod", l.get("paymentMethod"));
            r.put("at", timeOf(l.get("confirmedAt")));
            r.put("operatorName", l.get("operatorName"));
            rows.add(r);
        }
        Map<Long, List<Map<String, Object>>> expenseHistory = expenseHistory(date);
        for (Map<String, Object> e : mapper.expenseRows(date)) {
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("kind", "EXPENSE");
            r.put("expenseId", e.get("expenseId"));
            r.put("customerName", e.get("categoryName"));
            r.put("items", e.get("description"));
            r.put("amount", dec(e.get("amount")));
            r.put("paymentMethod", "CASH");
            r.put("at", timeOf(e.get("expenseTime")));
            r.put("operatorName", e.get("operatorName"));
            // 伝票の無い手書きの行だけ金額を直す・取り消すことができる（第 4 批）。現金支払の事実がある行は locked
            r.put("locked", Boolean.TRUE.equals(e.get("locked")));
            Long expenseId = e.get("expenseId") instanceof Number n ? n.longValue() : null;
            r.put("history", expenseHistory.getOrDefault(expenseId, List.of()));
            rows.add(r);
        }
        return rows;
    }

    private static final java.util.regex.Pattern EXPENSE_AMEND =
            java.util.regex.Pattern.compile("^expense-amend beforeAmount=(\\S*) amount=(\\S*) reason=.*$", java.util.regex.Pattern.DOTALL);

    /** 手書き経費 1 行ごとの金額修正の履歴（古い順）: いつ・誰が・前後の金額・理由 */
    private Map<Long, List<Map<String, Object>>> expenseHistory(LocalDate date) {
        Map<Long, List<Map<String, Object>>> out = new java.util.HashMap<>();
        List<com.scrapmetalrecycling.entity.CashAuditLog> audits = cashAuditLogMapper.findExpenseAmends(date);
        if (audits == null) return out;
        for (com.scrapmetalrecycling.entity.CashAuditLog a : audits) {
            if (a.getEntityId() == null) continue;
            java.util.regex.Matcher m = EXPENSE_AMEND.matcher(a.getDetail() == null ? "" : a.getDetail());
            if (!m.matches()) continue;
            Map<String, Object> h = new LinkedHashMap<>();
            h.put("at", a.getCreatedAt() == null ? null : a.getCreatedAt().toString());
            h.put("by", a.getOperatorName());
            h.put("beforeAmount", amountOf(m.group(1)));
            h.put("amount", amountOf(m.group(2)));
            h.put("reason", CashReplenishService.reasonOf(a.getDetail()));
            out.computeIfAbsent(a.getEntityId(), k -> new ArrayList<>()).add(h);
        }
        return out;
    }

    private static BigDecimal amountOf(String s) {
        try {
            return s == null || s.equals("null") ? null : new BigDecimal(s);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * 「確認済み」の印を付ける／外す（大王 2026-10-16 v3 ③）。目印だけ —— 金額・差額・version・決算には効かない。
     * 決算済みの日でも付け外しできる（「決算後に修正があります」にも出さない＝帳簿は変わっていない）。
     */
    @Transactional
    public Map<String, Object> setChecked(Long ledgerId, boolean checked, String operator) {
        java.time.LocalDateTime at = checked ? java.time.LocalDateTime.now(JstBusinessDate.ZONE).withNano(0) : null;
        if (mapper.setChecked(ledgerId, at, checked ? operator : null) == 0) {
            throw new CashCodedException(org.springframework.http.HttpStatus.NOT_FOUND, "LEDGER_NOT_FOUND", "出納帳の行が見つかりません");
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ledgerId", ledgerId);
        out.put("checked", checked);
        out.put("checkedAt", at == null ? null : at.toString());
        out.put("checkedBy", checked ? operator : null);
        return out;
    }

    private static BigDecimal stampOf(boolean cash, Object continuationOfSlipId, Object bundleTotal) {
        return CashSpentService.stampDeduction(cash, continuationOfSlipId, dec(bundleTotal));
    }

    /** 1 行の説明（伝票側 {@code s}、出納帳側 {@code l}。無ければ null） */
    private static Map<String, Object> row(Map<String, Object> s, Map<String, Object> l, String note) {
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("slipId", s.get("slipId"));
        r.put("slipNo", s.get("slipNo"));
        r.put("customerName", s.get("customerName"));
        r.put("slipAmount", dec(s.get("slipAmount")));
        r.put("slipDate", dateOf(s.get("slipDate")));
        if (l != null) {
            r.put("ledgerId", l.get("ledgerId"));
            r.put("ledgerAmount", dec(l.containsKey("ledgerAmount") ? l.get("ledgerAmount") : l.get("amount")));
            r.put("entryDate", dateOf(l.get("entryDate")));
        }
        r.put("note", note);
        return r;
    }

    private static BigDecimal dec(Object o) {
        return o == null ? BigDecimal.ZERO : o instanceof BigDecimal b ? b : new BigDecimal(o.toString());
    }

    /** 時刻は JST の壁時計のまま ISO（秒まで）で返す。画面は先頭から時刻を切り出す */
    private static String timeOf(Object o) {
        if (o == null) return null;
        if (o instanceof Timestamp t) return t.toLocalDateTime().withNano(0).toString();
        if (o instanceof java.time.LocalDateTime t) return t.withNano(0).toString();
        return o.toString();
    }

    private static String dateOf(Object o) {
        if (o == null) return null;
        if (o instanceof Timestamp t) return t.toLocalDateTime().toLocalDate().toString();
        if (o instanceof java.sql.Date d) return d.toLocalDate().toString();
        if (o instanceof java.time.LocalDateTime t) return t.toLocalDate().toString();
        return o.toString();
    }
}
