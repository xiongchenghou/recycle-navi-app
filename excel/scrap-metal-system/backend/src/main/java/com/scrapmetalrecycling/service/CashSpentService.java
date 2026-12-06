package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashSpentRaw;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.util.StampDutyRule;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * 「今日の仕入で払った現金」（実付額）の<b>唯一の計算</b>（大王 2026-10-08 裁定 A）。
 *
 * <p>客へ実際に渡す現金は、5 万円以上の現金仕入では「伝票合計 − 印紙代 ¥200」。出納帳の記入額は伝票合計のまま。
 * 日結（日・期間）・統計の残高・前端の式の帯・#592 の導出は<b>すべてこのクラスを通す</b>（跨画面で数字が割れない）。</p>
 *
 * <p>印紙は<b>束合計</b>で判定する（続き伝票と拆单は同じ客・同じ取引の分割で、1 回の取引として扱う・束の定義は {@code SlipBundleSql}）。判定は
 * {@link StampDutyRule#required} の 1 か所。控除は<b>束に 1 回</b>、<b>束の 1 枚目（continuation_of_slip_id が null の行）</b>の
 * 出納帳行に載せる。1 枚目がまだ出納帳に入っていない日は、その束の印紙分はまだ引かない（1 枚目の記入日に出る）。</p>
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class CashSpentService {

    private final CashLedgerEntryMapper ledgerMapper;

    /** 実付額の 1 行。{@code amount = ledgerAmount - stampDeduction} */
    public record Row(Long ledgerId, Long slipId, Integer slipNo, String customerName,
                      String operatorName, java.time.LocalDateTime confirmedAt, LocalDate entryDate,
                      BigDecimal ledgerAmount, BigDecimal stampDeduction, BigDecimal amount,
                      Long headSlipId, int bundleSize, BigDecimal bundleTotal,
                      Long customerId, boolean suspectedSameTransaction,
                      int sameCustomerDayBundles, BigDecimal sameCustomerDayTotal) {}

    /** 期間の合計。{@code gross} は出納帳の現金合計（伝票合計）、{@code net = gross − stampDeduction} が実付額 */
    public record Totals(BigDecimal gross, BigDecimal stampDeduction, BigDecimal net) {}

    /** 出納帳の 1 行が属する 1 回の取引（束）と、その行に載る印紙代。現金以外は印紙 0（現金で払った時だけ引く） */
    public record LedgerBundle(Long ledgerId, Long slipId, String paymentMethod, Long headSlipId, int bundleSize,
                               BigDecimal bundleTotal, BigDecimal stampDeduction) {}

    /** 出納帳 CSV の「取引まとめ・取引の枚数・取引合計・印紙代」（全支払方法）。判定は {@link #stampDeduction} の 1 か所 */
    public List<LedgerBundle> ledgerBundles(LocalDate dateFrom, LocalDate dateTo) {
        return ledgerMapper.findLedgerBundleRaw(dateFrom, dateTo).stream().map(raw -> {
            BigDecimal bundleTotal = raw.getBundleTotal() == null ? BigDecimal.ZERO : raw.getBundleTotal();
            boolean cash = "CASH".equals(raw.getPaymentMethod());
            return new LedgerBundle(raw.getId(), raw.getSlipId(), raw.getPaymentMethod(),
                    raw.getContinuationOfSlipId() != null ? raw.getContinuationOfSlipId() : raw.getSlipId(),
                    raw.getBundleSize() == null ? 1 : raw.getBundleSize(), bundleTotal,
                    stampDeduction(cash, raw.getContinuationOfSlipId(), bundleTotal));
        }).toList();
    }

    public List<Row> rows(LocalDate dateFrom, LocalDate dateTo) {
        return markSuspectedSameTransactions(
                ledgerMapper.findCashSpentRaw(dateFrom, dateTo).stream().map(CashSpentService::toRow).toList());
    }

    /**
     * 「疑似同一取引」の印（表示だけ・金額は動かさない）。同じ客が同じ日に、<b>続きで連ねていない</b>現金伝票を
     * 2 束以上開き、合計が印紙の要る額で、<b>束ごとの印紙の回数が 1 回ではない</b>とき（0 回または 2 回以上）に、
     * その客のその日の全行へ付ける。取引が 1 回なら印紙は 1 回なので、食い違うときだけ操作員に確かめてもらう。
     * 同一取引かどうかは人が決める（上午・下午の 2 回来店は法律上は 2 回の受取）。顧客の無い伝票は対象外。
     */
    static List<Row> markSuspectedSameTransactions(List<Row> rows) {
        record Key(LocalDate date, Long customerId) {}
        java.util.Map<Key, List<Row>> byKey = new java.util.LinkedHashMap<>();
        for (Row r : rows) {
            if (r.customerId() == null || r.entryDate() == null) continue;
            byKey.computeIfAbsent(new Key(r.entryDate(), r.customerId()), k -> new java.util.ArrayList<>()).add(r);
        }
        java.util.Map<Long, Row> marked = new java.util.HashMap<>();
        for (List<Row> group : byKey.values()) {
            java.util.Map<Long, BigDecimal> bundleTotals = new java.util.LinkedHashMap<>();
            BigDecimal deductions = BigDecimal.ZERO;
            for (Row r : group) {
                bundleTotals.putIfAbsent(r.headSlipId(), r.bundleTotal());
                deductions = deductions.add(r.stampDeduction());
            }
            if (bundleTotals.size() < 2) continue;
            BigDecimal total = bundleTotals.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
            if (!StampDutyRule.required(total)) continue;
            if (deductions.compareTo(StampDutyRule.DEDUCTION) == 0) continue; // 1 回取引でも 1 回 → 確認不要
            for (Row r : group) {
                marked.put(r.ledgerId(), new Row(r.ledgerId(), r.slipId(), r.slipNo(), r.customerName(), r.operatorName(),
                        r.confirmedAt(), r.entryDate(), r.ledgerAmount(), r.stampDeduction(), r.amount(), r.headSlipId(),
                        r.bundleSize(), r.bundleTotal(), r.customerId(), true, bundleTotals.size(), total));
            }
        }
        return rows.stream().map(r -> marked.getOrDefault(r.ledgerId(), r)).toList();
    }

    /** 期間の印紙控除の合計（0 以上）。日結は「出納帳の現金合計（SQL）− これ」で実付額を出す */
    public BigDecimal stampDeduction(LocalDate dateFrom, LocalDate dateTo) {
        return totals(dateFrom, dateTo).stampDeduction();
    }

    /** 期間の印紙控除の合計と件数（件数＝¥200 が付いた束の数）。現金日結 STEP 1 の「20 件 × ¥200 ＝ ¥4,000」 */
    public record StampSummary(BigDecimal total, int count) {}

    public StampSummary stampSummary(LocalDate dateFrom, LocalDate dateTo) {
        BigDecimal total = BigDecimal.ZERO;
        int count = 0;
        for (Row r : rows(dateFrom, dateTo)) {
            if (r.stampDeduction().signum() > 0) {
                total = total.add(r.stampDeduction());
                count++;
            }
        }
        return new StampSummary(total, count);
    }

    public Totals totals(LocalDate dateFrom, LocalDate dateTo) {
        BigDecimal gross = BigDecimal.ZERO;
        BigDecimal stamp = BigDecimal.ZERO;
        for (Row r : rows(dateFrom, dateTo)) {
            gross = gross.add(r.ledgerAmount());
            stamp = stamp.add(r.stampDeduction());
        }
        return new Totals(gross, stamp, gross.subtract(stamp));
    }

    /**
     * 印紙控除の<b>唯一の判定</b>: 現金で、束の 1 枚目（続きでない）で、束合計が印紙の要る額なら ¥200、他は 0。
     * 対账（{@code CashReconcileService}）も同じこれを通す。
     */
    public static BigDecimal stampDeduction(boolean cash, Object continuationOfSlipId, BigDecimal bundleTotal) {
        return cash && continuationOfSlipId == null && StampDutyRule.required(bundleTotal == null ? BigDecimal.ZERO : bundleTotal)
                ? StampDutyRule.DEDUCTION : BigDecimal.ZERO;
    }

    static Row toRow(CashSpentRaw raw) {
        BigDecimal ledgerAmount = raw.getAmount() == null ? BigDecimal.ZERO : raw.getAmount();
        boolean head = raw.getContinuationOfSlipId() == null;
        BigDecimal bundleTotal = raw.getBundleTotal() == null ? BigDecimal.ZERO : raw.getBundleTotal();
        BigDecimal deduction = stampDeduction(true, raw.getContinuationOfSlipId(), bundleTotal);
        return new Row(raw.getId(), raw.getSlipId(), raw.getSlipNo(), raw.getCustomerName(),
                raw.getOperatorName(), raw.getConfirmedAt(), raw.getEntryDate(),
                ledgerAmount, deduction, ledgerAmount.subtract(deduction),
                raw.getContinuationOfSlipId() != null ? raw.getContinuationOfSlipId() : raw.getSlipId(),
                raw.getBundleSize() == null ? 1 : raw.getBundleSize(), bundleTotal,
                raw.getCustomerId(), false, 0, BigDecimal.ZERO);
    }
}
