package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CashAuditLog;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;

@Mapper
public interface CashAuditLogMapper extends BaseMapper<CashAuditLog> {

    /** 結算（closed_at）の後に、その日の出納帳へ入った変更（取消・金額修正）の件数。通常の記入（CONFIRM）は数えない */
    @Select("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type = 'LEDGER' AND action IN ('CANCEL', 'AMOUNT_EDIT', 'MOVE', 'AFTER_CHANGE') "
            + "AND entry_date = #{date} AND created_at > #{closedAt}")
    long countLedgerChangesAfter(@Param("date") LocalDate date, @Param("closedAt") LocalDateTime closedAt);

    /** 同・最後の変更の時刻（無ければ null） */
    @Select("SELECT MAX(created_at) FROM cash_audit_log WHERE entity_type = 'LEDGER' AND action IN ('CANCEL', 'AMOUNT_EDIT', 'MOVE', 'AFTER_CHANGE') "
            + "AND entry_date = #{date} AND created_at > #{closedAt}")
    LocalDateTime lastLedgerChangeAfter(@Param("date") LocalDate date, @Param("closedAt") LocalDateTime closedAt);

    /** 結算の後に、その日の補充（入金）を訂正・削除・戻した件数（追加は cash_deposits 側の時刻で数える。RESTORE は V167） */
    @Select("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type = 'DEPOSIT' AND action IN ('UPDATE', 'DELETE', 'RESTORE') "
            + "AND entry_date = #{date} AND created_at > #{closedAt}")
    long countDepositChangesAfter(@Param("date") LocalDate date, @Param("closedAt") LocalDateTime closedAt);

    @Select("SELECT MAX(created_at) FROM cash_audit_log WHERE entity_type = 'DEPOSIT' AND action IN ('UPDATE', 'DELETE', 'RESTORE') "
            + "AND entry_date = #{date} AND created_at > #{closedAt}")
    LocalDateTime lastDepositChangeAfter(@Param("date") LocalDate date, @Param("closedAt") LocalDateTime closedAt);

    /** 結算の後に、その日の開始残高（①）を決めた・直した・外した件数 */
    @Select("SELECT COUNT(*) FROM cash_audit_log WHERE entity_type = 'CASH_OPENING' "
            + "AND entry_date = #{date} AND created_at > #{closedAt}")
    long countOpeningChangesAfter(@Param("date") LocalDate date, @Param("closedAt") LocalDateTime closedAt);

    @Select("SELECT MAX(created_at) FROM cash_audit_log WHERE entity_type = 'CASH_OPENING' "
            + "AND entry_date = #{date} AND created_at > #{closedAt}")
    LocalDateTime lastOpeningChangeAfter(@Param("date") LocalDate date, @Param("closedAt") LocalDateTime closedAt);

    /**
     * 結算の後の変更の明細（古い順）。画面の「決算後に修正あり」が「誰が・いつ・何を」を並べる材料。
     * 出納帳の取消・金額修正、補充の追加・訂正・取消・戻し（V167）、開始残高の変更（通常の記入 CONFIRM は数えない）
     */
    @Select("SELECT * FROM cash_audit_log WHERE entry_date = #{date} AND created_at > #{closedAt} AND ("
            + "(entity_type = 'LEDGER' AND action IN ('CANCEL', 'AMOUNT_EDIT', 'MOVE', 'AFTER_CHANGE')) "
            + "OR (entity_type = 'DEPOSIT' AND action IN ('UPDATE', 'DELETE', 'REPLENISH', 'RESTORE')) "
            + "OR entity_type = 'CASH_OPENING') ORDER BY created_at, id")
    java.util.List<com.scrapmetalrecycling.entity.CashAuditLog> findChangesAfter(@Param("date") LocalDate date,
                                                                                @Param("closedAt") LocalDateTime closedAt);

    /**
     * 今日の変更（v3 ⑥）の材料（古い順）: 出納帳の取消・金額修正・補記、補充の全記録、開始残高、
     * 経費の訂正・取消、精算の入れ直し。伝票ごとの通常の記入（CONFIRM 相当）はここに無い。
     * 旧ページでこの日から<b>別の日へ移した</b>入金の訂正は、記録の entry_date が移した先の日なので before の日付で拾う
     */
    @Select("SELECT * FROM cash_audit_log WHERE (entry_date = #{date} AND ("
            + "(entity_type = 'LEDGER' AND action IN ('CANCEL', 'AMOUNT_EDIT', 'ADD', 'MOVE', 'AFTER_CHANGE')) "
            + "OR entity_type IN ('DEPOSIT', 'CASH_OPENING') "
            + "OR (entity_type = 'EXPENSE' AND action IN ('UPDATE', 'DELETE', 'MOVE')) "
            + "OR (entity_type = 'CASH_COUNT' AND action = 'UPDATE'))) "
            + "OR (entity_type = 'DEPOSIT' AND action = 'UPDATE' AND entry_date <> #{date} "
            + "AND detail LIKE 'before: date=' || to_char(CAST(#{date} AS date), 'YYYY-MM-DD') || ' %') "
            + "ORDER BY created_at, id")
    java.util.List<com.scrapmetalrecycling.entity.CashAuditLog> findDayTimeline(@Param("date") LocalDate date);

    /** その日の入金の監査（古い順）。補充 1 行ごとの履歴（記録・訂正・取消）に使う */
    @Select("SELECT * FROM cash_audit_log WHERE entity_type = 'DEPOSIT' AND entry_date = #{date} ORDER BY created_at, id")
    java.util.List<com.scrapmetalrecycling.entity.CashAuditLog> findDepositAudits(@Param("date") LocalDate date);

    /** 出納帳 1 行の金額修正の履歴（古い順）。detail は JSON {before, after, reason} */
    @Select("SELECT * FROM cash_audit_log WHERE entity_type = 'LEDGER' AND action = 'AMOUNT_EDIT' AND entity_id = #{ledgerId} "
            + "ORDER BY created_at, id")
    java.util.List<com.scrapmetalrecycling.entity.CashAuditLog> findAmountEdits(@Param("ledgerId") Long ledgerId);

    /** その日の手書き経費の金額修正（v3 ③・古い順）。detail は {@code expense-amend beforeAmount=X amount=Y reason=Z} */
    @Select("SELECT * FROM cash_audit_log WHERE entity_type = 'EXPENSE' AND action = 'UPDATE' AND detail LIKE 'expense-amend %' "
            + "AND entity_id IN (SELECT id FROM cash_expenses WHERE expense_date = #{date}) ORDER BY created_at, id")
    java.util.List<com.scrapmetalrecycling.entity.CashAuditLog> findExpenseAmends(@Param("date") LocalDate date);

    /** その日の入金の削除の記録（古い順）。補充の取消の痕跡として読む（経費資金の削除は呼び側で除く） */
    @Select("SELECT * FROM cash_audit_log WHERE entity_type = 'DEPOSIT' AND action = 'DELETE' AND entry_date = #{date} "
            + "ORDER BY created_at, id")
    java.util.List<com.scrapmetalrecycling.entity.CashAuditLog> findDepositDeletes(@Param("date") LocalDate date);
}
