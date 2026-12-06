package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * 出納帳の行。
 *
 * <h2>口径の錨は「伝票が仕入であること」（2026-08-22）</h2>
 * <p>出納帳は<b>仕入だけ</b>を載せる。支払方法（現金・月結・振込）は全部載せる（V7）が、
 * 売りは載せない —— 売りは売鉄記録・売掛金の世界。</p>
 *
 * <p>以前この決まりは<b>書き込み時の1か所だけ</b>で守られていた
 * （{@code CashManagementService.confirmSlipToLedgerDetailed} の SALE ガード）。
 * だがその門番が見ている {@code slips.slip_type} は<b>記帳した後から書き換えられる</b> ——
 * {@code SlipService.updateExistingFromVba} は Excel の再 push で
 * {@code customers.is_sales_partner} から区分を引き直すので、V19（2026-08-02）で
 * 買主フラグを立てた後の再 push で、既に記帳済みの伝票が SALE へ反転し、
 * <b>出納帳の行だけが残った</b>。本番の /ledger に富山繫・北村金属などの売りが並んでいた。</p>
 *
 * <p>だから読む側にも口径を置く。CLAUDE.md「作廃(VOID)伝票の防護」の教訓と同じ形:
 * <i>ガードが見ている値のほうを先に書き換えられるなら、書き換える経路にもガードが要る</i>。</p>
 *
 * <h2>なぜ JOIN ではなく EXISTS か</h2>
 * <p>{@code slips} にも {@code payment_method} 列がある（V7 が両方へ足した）。
 * JOIN すると外側の裸の {@code payment_method} / {@code amount} が<b>曖昧になって落ちる</b>。
 * EXISTS なら外側の FROM は {@code cash_ledger_entries} 1 枚のままなので、
 * 既存の列参照も既存の口径ガードテストもそのまま生きる。
 * 副次的な利点として、8 本すべてが<b>1 文字も違わない同じ述語</b>を持つので、
 * テスト定数 1 個で全部を守れる。</p>
 */
@Mapper
public interface CashLedgerEntryMapper extends BaseMapper<CashLedgerEntry> {

    /**
     * 仕入だけに絞る述語（このマッパーと {@link LedgerAnalyticsMapper} の共有正本）。
     *
     * <p>{@code COALESCE(...,'PURCHASE')} は外せない —— {@code slip_type} は V3 で
     * 追加された列で、既存行には DEFAULT が届いていない。外すと V3 以前の日の出納帳が
     * 丸ごと空になる。中身の文字列は {@code MapperSqlScopeTest.PURCHASE_FILTER_ALIASED} と同一。</p>
     */
    String PURCHASE_ONLY =
            " AND EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id "
          + " AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' "
          // テストの伝票（V123・BOARD #66 部分 2）: 出納帳の行は書くが、読む側は全部外す
          + " AND " + SlipTestScope.NOT_TEST_S + ") ";

    @Select("SELECT * FROM cash_ledger_entries cle WHERE entry_date = #{date} "
            + PURCHASE_ONLY + "ORDER BY confirmed_at DESC")
    List<CashLedgerEntry> findByDate(@Param("date") LocalDate date);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_ledger_entries cle WHERE entry_date = #{date} "
            + PURCHASE_ONLY)
    BigDecimal sumByDate(@Param("date") LocalDate date);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_ledger_entries cle "
            + "WHERE entry_date BETWEEN #{dateFrom} AND #{dateTo} " + PURCHASE_ONLY)
    BigDecimal sumByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    /** 現金口径: 日次締め（理論残高）に算入するのは payment_method='CASH' の記帳のみ（V7） */
    /**
     * 日結の「今日の仕入で払った現金」の材料（現金・仕入の出納帳行）＋その伝票の束の合計。
     * <b>印紙の判定はここではしない</b>（StampDutyRule は Java 側に 1 つだけ）。束の合計は
     * 「この伝票の束の 1 枚目（自分が続きなら continuation_of_slip_id、1 枚目なら自分）と、それを指す続き」の、非作廃・印刷済以上の全枚の税込合計。
     */
    @Select("SELECT cle.id, cle.slip_id, cle.slip_no, cle.customer_name, cle.operator_name, "
            + "cle.confirmed_at, cle.entry_date, cle.amount, "
            // 「束の頭なら NULL・そうでなければ頭の id」（続き伝票と拆单の両方）。列名は旧来のまま（Java は null＝頭で判定）
            + com.scrapmetalrecycling.util.SlipBundleSql.LEDGER_ROW_HEAD_OF + " AS continuation_of_slip_id, "
            + "(SELECT sl.customer_id FROM slips sl WHERE sl.id = cle.slip_id) AS customer_id, "
            + com.scrapmetalrecycling.util.SlipBundleSql.LEDGER_ROW_BUNDLE_TOTAL + " AS bundle_total, "
            + com.scrapmetalrecycling.util.SlipBundleSql.LEDGER_ROW_BUNDLE_SIZE + " AS bundle_size "
            + "FROM cash_ledger_entries cle "
            + "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} "
            + "AND COALESCE(cle.payment_method,'CASH') = 'CASH' " + PURCHASE_ONLY
            + "ORDER BY cle.confirmed_at, cle.id")
    List<com.scrapmetalrecycling.dto.CashSpentRaw> findCashSpentRaw(
            @Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    /**
     * 出納帳 CSV の「1 回の取引」列（大王 2026-10-12 草稿 8KscRGhP7uAtguVQ8jX5qw）: 期間の<b>全支払方法</b>の仕入行と、
     * その伝票が属する束（続き伝票・拆单）の頭・合計・枚数。印紙の判定は Java（{@code CashSpentService}）だけがする。
     */
    @Select("SELECT cle.id, cle.slip_id, cle.slip_no, cle.entry_date, cle.amount, "
            + "COALESCE(cle.payment_method,'CASH') AS payment_method, "
            + com.scrapmetalrecycling.util.SlipBundleSql.LEDGER_ROW_HEAD_OF + " AS continuation_of_slip_id, "
            + com.scrapmetalrecycling.util.SlipBundleSql.LEDGER_ROW_BUNDLE_TOTAL + " AS bundle_total, "
            + com.scrapmetalrecycling.util.SlipBundleSql.LEDGER_ROW_BUNDLE_SIZE + " AS bundle_size "
            + "FROM cash_ledger_entries cle "
            + "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " + PURCHASE_ONLY
            + "ORDER BY cle.entry_date, cle.confirmed_at, cle.id")
    List<com.scrapmetalrecycling.dto.CashSpentRaw> findLedgerBundleRaw(
            @Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_ledger_entries cle WHERE entry_date = #{date} "
            + "AND COALESCE(payment_method,'CASH') = 'CASH' " + PURCHASE_ONLY)
    BigDecimal sumCashByDate(@Param("date") LocalDate date);

    /** 現金口径（期間版）: 期間サマリーの理論残高用 */
    @Select("SELECT COALESCE(SUM(amount), 0) FROM cash_ledger_entries cle "
            + "WHERE entry_date BETWEEN #{dateFrom} AND #{dateTo} "
            + "AND COALESCE(payment_method,'CASH') = 'CASH' " + PURCHASE_ONLY)
    BigDecimal sumCashByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    @Select("SELECT * FROM cash_ledger_entries cle WHERE entry_date BETWEEN #{dateFrom} AND #{dateTo} "
            + PURCHASE_ONLY + "ORDER BY entry_date DESC, confirmed_at DESC")
    List<CashLedgerEntry> findByDateRange(@Param("dateFrom") LocalDate dateFrom, @Param("dateTo") LocalDate dateTo);

    /**
     * 記帳の冪等キー（{@code uk_ledger_slip} と対）。
     *
     * <p>⚠️ <b>ここに {@link #PURCHASE_ONLY} を足してはいけない。</b> 足すと、売りへ反転して
     * 残骸になった行が「無い」ことになり、同じ伝票にもう 1 本記帳できてしまう
     * （UNIQUE 制約で 500 になるか、現金が二重に引かれる）。
     * 「行が在るか」を素直に答えるのがこのメソッドの仕事。</p>
     */
    @Select("SELECT COUNT(*) > 0 FROM cash_ledger_entries WHERE slip_id = #{slipId}")
    boolean existsBySlipId(@Param("slipId") Long slipId);

    /**
     * 伝票 1 枚分の出納帳の行。
     *
     * <p>⚠️ <b>ここにも {@link #PURCHASE_ONLY} を足してはいけない。</b>
     * {@code CashManagementService.cancelLedgerBySlipId}（＝残骸の後始末の唯一の経路）が使う。
     * 絞ると「出納帳に記録されていません」で弾かれ、<b>片付けが残骸に届かなくなる</b>。</p>
     */
    @Select("SELECT * FROM cash_ledger_entries WHERE slip_id = #{slipId} LIMIT 1")
    CashLedgerEntry findBySlipId(@Param("slipId") Long slipId);

    /**
     * 金額修正（V141）。{@code expectedVersion} と一致したときだけ更新して version を +1 する（0 行＝他で更新された）。
     * 伝票は触らない。時刻はアプリが JST で渡す。
     */
    @org.apache.ibatis.annotations.Update("UPDATE cash_ledger_entries SET amount = #{amount}, version = version + 1, "
            + "amount_edited_at = #{at}, amount_edited_by = #{by} WHERE id = #{id} AND version = #{expectedVersion}")
    int amendAmount(@Param("id") Long id, @Param("amount") BigDecimal amount,
                    @Param("expectedVersion") int expectedVersion,
                    @Param("at") java.time.LocalDateTime at, @Param("by") String by);
}
