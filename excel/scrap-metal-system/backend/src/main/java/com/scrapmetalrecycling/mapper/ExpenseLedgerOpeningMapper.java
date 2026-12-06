package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ExpenseLedgerOpening;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;

@Mapper
public interface ExpenseLedgerOpeningMapper extends BaseMapper<ExpenseLedgerOpening> {

    /** 対象日以前でいちばん新しい起点（同じ日付なら後から入れた方）。無ければ null */
    @Select("SELECT * FROM expense_ledger_opening WHERE as_of_date <= #{date} ORDER BY as_of_date DESC, id DESC LIMIT 1")
    ExpenseLedgerOpening findLatestOnOrBefore(@Param("date") LocalDate date);

    @Select("SELECT * FROM expense_ledger_opening ORDER BY as_of_date DESC, id DESC LIMIT 1")
    ExpenseLedgerOpening findLatest();

    /** 変更履歴（新しい設定が先）。画面が「誰・いつ・旧→新」を出す */
    @Select("SELECT * FROM expense_ledger_opening ORDER BY set_at DESC, id DESC")
    java.util.List<ExpenseLedgerOpening> findAllNewestFirst();
}
