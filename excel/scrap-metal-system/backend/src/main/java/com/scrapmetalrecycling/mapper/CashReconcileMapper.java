package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/** 出納帳と伝票の突合（2b）の材料。母数は「仕入・非作廃・印刷済以上」。判定は {@code CashReconcileService} が 1 か所で行う */
@Mapper
public interface CashReconcileMapper {

    String BUNDLE_TOTAL_OF_S = com.scrapmetalrecycling.util.SlipBundleSql.SLIP_BUNDLE_TOTAL;
    /** 束の頭なら NULL・そうでなければ頭の id（続き伝票と拆单の両方） */
    String HEAD_OF_S = com.scrapmetalrecycling.util.SlipBundleSql.SLIP_HEAD_OF;
    /** 品目名を「、」で並べた摘要（出納帳の摘要と同じ形。画面の検索・表示用） */
    String ITEMS_OF_S = "(SELECT string_agg(si.product_name, '、' ORDER BY si.line_no, si.id) FROM slip_items si "
            + "WHERE si.slip_id = s.id AND COALESCE(si.product_name, '') <> '')";
    String ITEMS_OF_L = "(SELECT string_agg(si.product_name, '、' ORDER BY si.line_no, si.id) FROM slip_items si "
            + "WHERE si.slip_id = l.slip_id AND COALESCE(si.product_name, '') <> '')";

    /** 伝票日が {@code date} の伝票（母数）。出納帳の行が（どの日でも）あれば添える */
    @Select("SELECT s.id AS \"slipId\", s.slip_no AS \"slipNo\", s.customer_name AS \"customerName\", "
            + "COALESCE(s.payment_method, 'CASH') AS \"paymentMethod\", s.total_amount AS \"slipAmount\", "
            + "s.transaction_date AS \"slipDate\", s.status AS \"status\", "
            + HEAD_OF_S + " AS \"continuationOfSlipId\", " + BUNDLE_TOTAL_OF_S + " AS \"bundleTotal\", "
            + "l.id AS \"ledgerId\", l.entry_date AS \"entryDate\", l.amount AS \"ledgerAmount\", "
            + "s.printed_at AS \"printedAt\", " + ITEMS_OF_S + " AS \"items\", "
            + "(SELECT c.name_kana FROM customers c WHERE c.id = s.customer_id) AS \"customerKana\" "
            + "FROM slips s LEFT JOIN cash_ledger_entries l ON l.slip_id = s.id "
            + "WHERE COALESCE(s.slip_type, 'PURCHASE') = 'PURCHASE' AND s.status IN ('PRINTED', 'LEDGER_CONFIRMED') "
            + "AND s.transaction_date >= #{date} AND s.transaction_date < #{date} + 1 AND " + SlipTestScope.NOT_TEST_S
            + " ORDER BY s.slip_no")
    List<Map<String, Object>> slipRows(@Param("date") LocalDate date);

    /** 記入日が {@code date} の出納帳の行（その日の全行）。伝票の状態・日付・合計を添える */
    @Select("SELECT l.id AS \"ledgerId\", l.slip_id AS \"slipId\", l.slip_no AS \"slipNo\", l.customer_name AS \"customerName\", "
            + "l.amount AS \"amount\", l.entry_date AS \"entryDate\", COALESCE(l.payment_method, 'CASH') AS \"paymentMethod\", "
            + "l.version AS \"version\", l.amount_edited_at AS \"editedAt\", s.total_amount AS \"slipAmount\", "
            + "l.confirmed_at AS \"confirmedAt\", l.operator_name AS \"operatorName\", "
            + "l.checked_at AS \"checkedAt\", l.checked_by AS \"checkedBy\", " + ITEMS_OF_L + " AS \"items\", "
            + "(SELECT c.name_kana FROM customers c WHERE c.id = s.customer_id) AS \"customerKana\", "
            + "s.transaction_date AS \"slipDate\", s.status AS \"slipStatus\", "
            + HEAD_OF_S + " AS \"continuationOfSlipId\", " + BUNDLE_TOTAL_OF_S + " AS \"bundleTotal\" "
            + "FROM cash_ledger_entries l JOIN slips s ON s.id = l.slip_id "
            + "WHERE l.entry_date = #{date} AND COALESCE(s.slip_type, 'PURCHASE') = 'PURCHASE' AND " + SlipTestScope.NOT_TEST_S
            + " ORDER BY l.confirmed_at, l.id")
    List<Map<String, Object>> ledgerRows(@Param("date") LocalDate date);

    /**
     * 記入日が {@code date} の<b>販売</b>伝票の出納帳の行（v3 ③ の灰色の行・大王 10-17「保持现口径」）。
     * 日結の式（仕入の現金支払だけ）には入らない。表に「日結に入らない」と並べて見せるだけ
     */
    @Select("SELECT l.id AS \"ledgerId\", l.slip_id AS \"slipId\", l.slip_no AS \"slipNo\", l.customer_name AS \"customerName\", "
            + "l.amount AS \"amount\", COALESCE(l.payment_method, 'CASH') AS \"paymentMethod\", "
            + "l.confirmed_at AS \"confirmedAt\", l.operator_name AS \"operatorName\", " + ITEMS_OF_L + " AS \"items\", "
            + "(SELECT c.name_kana FROM customers c WHERE c.id = s.customer_id) AS \"customerKana\" "
            + "FROM cash_ledger_entries l JOIN slips s ON s.id = l.slip_id "
            + "WHERE l.entry_date = #{date} AND s.slip_type = 'SALE' AND " + SlipTestScope.NOT_TEST_S
            + " ORDER BY l.confirmed_at, l.id")
    List<Map<String, Object>> saleLedgerRows(@Param("date") LocalDate date);

    /** 支払日が {@code date} の手書きの経費（小口現金）。日結の式には入らない（大王 2026-08-07「経費は小口現金」）。表で灰色に見せるだけ */
    @Select("SELECT e.id AS \"expenseId\", e.amount AS \"amount\", e.expense_time AS \"expenseTime\", "
            + "e.category_name AS \"categoryName\", e.description AS \"description\", e.operator_name AS \"operatorName\", "
            // 現金支払の事実（V71 の PETTY_EXPENSE_PAID_OUT）がある行は金額を直せない・取り消せない（CashExpenseMapper.hasCashPayoutEvent と同じ条件）
            + "EXISTS(SELECT 1 FROM cash_events ev WHERE ev.event_type = 'PETTY_EXPENSE_PAID_OUT' AND ev.source_type = 'CASH_EXPENSE' "
            + "AND ev.source_id = CAST(e.id AS text) AND ev.source_version = 1) AS \"locked\" "
            + "FROM cash_expenses e WHERE e.expense_date = #{date} ORDER BY e.expense_time, e.id")
    List<Map<String, Object>> expenseRows(@Param("date") LocalDate date);

    /** 「確認済み」の印を付ける／外す（{@code at}・{@code by} が null なら外す）。金額・version は動かさない */
    @org.apache.ibatis.annotations.Update("UPDATE cash_ledger_entries SET checked_at = #{at}, checked_by = #{by} WHERE id = #{id}")
    int setChecked(@Param("id") Long id, @Param("at") java.time.LocalDateTime at, @Param("by") String by);
}
