package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CashExpense;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Mapper
public interface CashExpenseMapper extends BaseMapper<CashExpense> {

    @Select("SELECT * FROM cash_expenses WHERE expense_date = #{date} ORDER BY expense_time")
    List<CashExpense> findByDate(@Param("date") LocalDate date);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE expense_date = #{date}")
    BigDecimal sumByDate(@Param("date") LocalDate date);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE expense_date BETWEEN #{dateFrom} AND #{dateTo}")
    BigDecimal sumByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    @Select("SELECT * FROM cash_expenses WHERE expense_date BETWEEN #{dateFrom} AND #{dateTo} ORDER BY expense_date, expense_time")
    List<CashExpense> findByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    /** 経費合計 — 指定日より前の全期間（P0-7 経費帳期首繰越用） */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE expense_date < #{date}")
    BigDecimal sumBeforeDate(@Param("date") LocalDate date);

    /** 経費合計 — [from, to) の半開区間（起点 ExpenseLedgerOpening からの積み上げ用） */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE expense_date >= #{from} AND expense_date < #{to}")
    BigDecimal sumBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    @Select("SELECT COUNT(*) FROM cash_expenses WHERE expense_date >= #{from} AND expense_date < #{to}")
    long countBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /**
     * 未分類（受控科目が未設定）の経費。V11/F4 の分類ウィザードと
     * 税理士報告プリフライト検査10 が共有する口径 = account_id IS NULL。
     */
    @Select("SELECT * FROM cash_expenses WHERE account_id IS NULL " +
            "AND expense_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "ORDER BY expense_date, expense_time, id")
    List<CashExpense> findUnclassifiedByDateRange(@Param("dateFrom") LocalDate dateFrom,
                                                   @Param("dateTo") LocalDate dateTo);

    /** 期間指定なしの未分類経費（過去分の一括分類用） */
    @Select("SELECT * FROM cash_expenses WHERE account_id IS NULL " +
            "ORDER BY expense_date, expense_time, id")
    List<CashExpense> findAllUnclassified();

    @Select("SELECT EXISTS(SELECT 1 FROM cash_events "
            + "WHERE event_type='PETTY_EXPENSE_PAID_OUT' AND source_type='CASH_EXPENSE' "
            + "AND source_id=CAST(#{expenseId} AS text) AND source_version=1)")
    boolean hasCashPayoutEvent(@Param("expenseId") long expenseId);
}
