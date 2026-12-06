package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashExpense;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Batch-only read projection from Task 3 immutable cash sources to legacy business responses. */
@Service
@Transactional(readOnly = true)
public class CashBusinessLinkProjector {

    private final JdbcTemplate jdbc;

    public CashBusinessLinkProjector(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void projectSlips(List<SlipDTO> rows) {
        List<Long> ids = rows == null ? List.of() : rows.stream()
                .map(SlipDTO::getId).filter(java.util.Objects::nonNull).distinct().toList();
        Map<Long, CashLink> links = links("CASH_ORDER", "CASH_ORDER_PAID_OUT",
                "CASH_ORDER_RETURN_IN", ids);
        if (rows == null) return;
        rows.forEach(row -> apply(row, links.get(row.getId())));
    }

    public void projectPayments(List<PayablePaymentDTO> rows) {
        List<Long> ids = rows == null ? List.of() : rows.stream()
                .map(PayablePaymentDTO::getId).filter(java.util.Objects::nonNull).distinct().toList();
        Map<Long, CashLink> links = links("PURCHASE_PAYMENT", "PAYABLE_CASH_PAID_OUT",
                "PAYABLE_CASH_RETURN_IN", ids);
        if (rows == null) return;
        rows.forEach(row -> apply(row, links.get(row.getId())));
    }

    public void projectExpenses(List<CashExpense> rows) {
        List<Long> ids = rows == null ? List.of() : rows.stream()
                .map(CashExpense::getId).filter(java.util.Objects::nonNull).distinct().toList();
        Map<Long, CashLink> links = links("CASH_EXPENSE", "PETTY_EXPENSE_PAID_OUT",
                "PETTY_EXPENSE_RETURN_IN", ids);
        if (rows == null) return;
        rows.forEach(row -> apply(row, links.get(row.getId())));
    }

    private Map<Long, CashLink> links(String sourceType, String payoutType, String returnType,
                                      List<Long> ids) {
        if (ids.isEmpty()) return Map.of();
        String placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        List<Object> args = new ArrayList<>();
        args.add(sourceType);
        args.add(payoutType);
        args.add(returnType);
        ids.stream().map(id -> id.toString()).forEach(args::add);
        Map<Long, CashLink> result = new HashMap<>();
        List<SourceLink> rows = jdbc.query("""
                        SELECT payout.source_id,payout.id,returned.id
                        FROM cash_events payout
                        LEFT JOIN cash_events returned
                          ON returned.source_type='CASH_PAYOUT_EVENT'
                         AND returned.source_id=payout.id::text
                         AND returned.source_version=1
                         AND returned.event_type=?
                        WHERE payout.source_type=?
                          AND payout.event_type=?
                          AND payout.source_version=1
                          AND payout.source_id IN (""" + placeholders + ")",
                (rs, row) -> new SourceLink(Long.parseLong(rs.getString(1)),
                        rs.getLong(2), (Long) rs.getObject(3)),
                reordered(args).toArray());
        rows.forEach(row -> result.put(row.sourceId(),
                new CashLink(row.payoutEventId(), row.returnEventId())));
        return result;
    }

    private List<Object> reordered(List<Object> args) {
        List<Object> result = new ArrayList<>(args.size());
        result.add(args.get(2));
        result.add(args.get(0));
        result.add(args.get(1));
        result.addAll(args.subList(3, args.size()));
        return result;
    }

    private void apply(SlipDTO row, CashLink link) {
        row.setCashPayoutEventId(link == null ? null : link.payoutEventId());
        row.setCashReturnEventId(link == null ? null : link.returnEventId());
        row.setCashFactImmutable(link != null);
    }

    private void apply(PayablePaymentDTO row, CashLink link) {
        row.setCashPayoutEventId(link == null ? null : link.payoutEventId());
        row.setCashReturnEventId(link == null ? null : link.returnEventId());
        row.setCashFactImmutable(link != null);
    }

    private void apply(CashExpense row, CashLink link) {
        row.setCashPayoutEventId(link == null ? null : link.payoutEventId());
        row.setCashReturnEventId(link == null ? null : link.returnEventId());
        row.setCashFactImmutable(link != null);
    }

    private record CashLink(long payoutEventId, Long returnEventId) { }

    private record SourceLink(long sourceId, long payoutEventId, Long returnEventId) { }
}
