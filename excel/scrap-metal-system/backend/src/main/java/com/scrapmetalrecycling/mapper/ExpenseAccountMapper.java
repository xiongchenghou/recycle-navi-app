package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.ExpenseAccount;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ExpenseAccountMapper extends BaseMapper<ExpenseAccount> {

    /** 全科目（無効含む）。大分類 → sort_order の順 */
    @Select("SELECT * FROM expense_accounts ORDER BY sort_order, code")
    List<ExpenseAccount> findAllOrdered();

    /** 有効な科目のみ（分類・入力の選択肢） */
    @Select("SELECT * FROM expense_accounts WHERE is_active = true ORDER BY sort_order, code")
    List<ExpenseAccount> findActiveOrdered();

    /**
     * その場作成（小口現金 V6）の同名検査とコード採番を、同時に 1 本だけ通すための排他。
     * 取引の終わりに自動で外れる。同名・同コードの二重作成は一意制約も最後の砦として守っている。
     */
    // ⚠️ pg_advisory_xact_lock の戻りは PostgreSQL の void 型で、MyBatis は void 列を読めない（実 DB で落ちる）。
    //    int へ包んで返す。
    @Select("SELECT 1 FROM (SELECT pg_advisory_xact_lock(#{key})) AS locked")
    int lockQuickCreate(@Param("key") long key);

    @Select("SELECT * FROM expense_accounts WHERE code = #{code}")
    ExpenseAccount findByCode(@Param("code") String code);

    /**
     * この科目を参照している経費の件数。
     * 0件なら物理削除してよく、1件以上なら無効化に留める
     * （記録済みの分類が宙に浮くのを避ける）。
     */
    @Select("SELECT COUNT(*) FROM cash_expenses WHERE account_id = #{accountId}")
    int countExpensesUsingAccount(@Param("accountId") Long accountId);
}
