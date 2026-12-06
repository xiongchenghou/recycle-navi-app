package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CashDeposit;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Mapper
public interface CashDepositMapper extends BaseMapper<CashDeposit> {

    /**
     * 生きている行だけ（V167・消した＝隠すだけ）。<b>この表を読む SQL は全部これで絞る</b> ——
     * 1 本でも抜けると、消した補充が日結・税理士の経費帳・統計の合計へ黙って戻る。
     * 例外は冪等キーの引き当て（{@link #findByIdempotencyKey}）、消した行を引く 2 本（{@link #findDeletedById}・
     * {@link #findDeletedIdsByDate}）、「今日の変更」の {@link #findByDateWithDeleted} だけ。
     * BaseMapper の selectById / updateById / deleteById は絞らないので、業務の経路では {@link #findLiveById} を使う。
     * 守りは CashDepositSoftDeleteScopeTest。
     */
    String LIVE = "deleted_at IS NULL";

    /** 生きている行を id で（消した行は null） */
    @Select("SELECT * FROM cash_deposits WHERE id = #{id} AND " + LIVE)
    CashDeposit findLiveById(@Param("id") Long id);

    /** 消した行を id で（戻す用。生きている行・無い行は null） */
    @Select("SELECT * FROM cash_deposits WHERE id = #{id} AND deleted_at IS NOT NULL")
    CashDeposit findDeletedById(@Param("id") Long id);

    /** その日に消した（隠した）行の id（② の「取り消した」一覧で「戻せる」を見分ける用） */
    @Select("SELECT id FROM cash_deposits WHERE deposit_date = #{date} AND deleted_at IS NOT NULL")
    List<Long> findDeletedIdsByDate(@Param("date") LocalDate date);

    /** 「今日の変更」専用: 消した行も含めたその日の全行（合計・残高には使わない） */
    @Select("SELECT * FROM cash_deposits WHERE deposit_date = #{date} ORDER BY deposit_time")
    List<CashDeposit> findByDateWithDeleted(@Param("date") LocalDate date);

    @Select("SELECT * FROM cash_deposits WHERE deposit_date = #{date} AND " + LIVE + " ORDER BY deposit_time")
    List<CashDeposit> findByDate(@Param("date") LocalDate date);

    /** 結算（closedAt）の後にその日へ追加された仕入用の入金（補充）の件数・最後の時刻 */
    @Select("SELECT COUNT(*) FROM cash_deposits WHERE deposit_date = #{date} AND deposit_time > #{closedAt} "
            + "AND COALESCE(deposit_type,'') <> 'EXPENSE_FUND' AND " + LIVE)
    long countAddedAfter(@Param("date") LocalDate date, @Param("closedAt") java.time.LocalDateTime closedAt);

    @Select("SELECT MAX(deposit_time) FROM cash_deposits WHERE deposit_date = #{date} AND deposit_time > #{closedAt} "
            + "AND COALESCE(deposit_type,'') <> 'EXPENSE_FUND' AND " + LIVE)
    java.time.LocalDateTime lastAddedAfter(@Param("date") LocalDate date, @Param("closedAt") java.time.LocalDateTime closedAt);

    /**
     * 補充の累計更新の冪等キーで引く（V140）。無ければ null。
     * ⚠️ 消した行も見る（LIVE で絞らない）—— 同じキーの再送が、消した後に別の行を作らないため。
     */
    @Select("SELECT * FROM cash_deposits WHERE idempotency_key = #{key}")
    CashDeposit findByIdempotencyKey(@Param("key") String key);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits WHERE deposit_date = #{date} AND " + LIVE)
    BigDecimal sumByDate(@Param("date") LocalDate date);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits WHERE deposit_date BETWEEN #{dateFrom} AND #{dateTo} AND " + LIVE)
    BigDecimal sumByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    @Select("SELECT * FROM cash_deposits WHERE deposit_date BETWEEN #{dateFrom} AND #{dateTo} AND " + LIVE + " ORDER BY deposit_date, deposit_time")
    List<CashDeposit> findByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    /**
     * 経費帳（税理士・経費一覧）の入金合計 — 指定日より前の全期間（P0-7 期首繰越用）。
     * OPENING も ADDITIONAL も仕入用の現金補充なので除外し、経費用に入れた
     * EXPENSE_FUND だけを数える（V23。TaxReportService.isExpenseLedgerDeposit と同一口径）。
     */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits "
            + "WHERE deposit_date < #{date} AND deposit_type = 'EXPENSE_FUND' AND " + LIVE)
    BigDecimal sumExpenseLedgerBeforeDate(@Param("date") LocalDate date);

    /** 経費帳の入金合計 — [from, to) の半開区間（起点 ExpenseLedgerOpening からの積み上げ用） */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits "
            + "WHERE deposit_date >= #{from} AND deposit_date < #{to} AND deposit_type = 'EXPENSE_FUND' AND " + LIVE)
    BigDecimal sumExpenseLedgerBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    @Select("SELECT COUNT(*) FROM cash_deposits "
            + "WHERE deposit_date >= #{from} AND deposit_date < #{to} AND deposit_type = 'EXPENSE_FUND' AND " + LIVE)
    long countExpenseLedgerBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /**
     * 手元（仕入用）の入金だけを数える。経費用(EXPENSE_FUND)は小口現金という
     * 別の財布なので、手元の理論残高に混ぜない — 混ぜると小口へ入れた日の夕に
     * 必ずそのぶん現金が「足りない」ことになる。
     * deposit_type NULL の旧行は仕入用扱い（isExpenseLedgerDeposit の裏返しで同一口径）。
     */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits "
            + "WHERE deposit_date = #{date} AND COALESCE(deposit_type,'') <> 'EXPENSE_FUND' AND " + LIVE)
    BigDecimal sumPurchaseFundByDate(@Param("date") LocalDate date);

    /**
     * 旧い「開始残高の修正」入金（日結画面が開始残高の増額を ADDITIONAL 入金として記録していた頃の行）。
     * 備考の印 {@code 開始残高の修正} は画面が翻訳せずに書いていた業務データ（DailyCashSettlementPage の
     * OPENING_ADJUST_NOTE）。その日に開始残高を手で決めたら、この行は開始残高の一部なので入金から外す
     * （{@code CashManagementService.computeDayCash}・Codex 査読 #341）。
     */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits "
            + "WHERE deposit_date = #{date} AND deposit_type = 'ADDITIONAL' AND notes = '" 
            + LEGACY_OPENING_ADJUST_NOTE + "' AND " + LIVE)
    BigDecimal sumLegacyOpeningAdjustByDate(@Param("date") LocalDate date);

    /** 旧い日結画面が開始残高の増額入金へ書いた備考（翻訳されない業務データ） */
    String LEGACY_OPENING_ADJUST_NOTE = "開始残高の修正";

    /** 手元（仕入用）の入金合計 — 期間版（両端含む。DATE 型なので半開区間と同義） */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_deposits "
            + "WHERE deposit_date BETWEEN #{dateFrom} AND #{dateTo} "
            + "AND COALESCE(deposit_type,'') <> 'EXPENSE_FUND' AND " + LIVE)
    BigDecimal sumPurchaseFundByDateRange(@Param("dateFrom") LocalDate dateFrom,
                                          @Param("dateTo") LocalDate dateTo);

    /** 小口現金: 経費用(EXPENSE_FUND)の資金補充一覧（期間内・時系列） */
    @Select("SELECT * FROM cash_deposits WHERE deposit_date BETWEEN #{dateFrom} AND #{dateTo} "
            + "AND deposit_type = 'EXPENSE_FUND' AND " + LIVE + " ORDER BY deposit_date, deposit_time")
    List<CashDeposit> findExpenseFundByDateRange(@Param("dateFrom") LocalDate dateFrom,
                                                 @Param("dateTo") LocalDate dateTo);
}
