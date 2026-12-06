package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.MonthlyTaxReport;
import com.scrapmetalrecycling.service.SaleTaxNoticeService;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface MonthlyTaxReportMapper extends BaseMapper<MonthlyTaxReport> {

    /** 対象月の最新バージョンのレポートを取得（なければ null = NOT_STARTED） */
    @Select("SELECT * FROM monthly_tax_reports WHERE year_month = #{yearMonth} ORDER BY version DESC LIMIT 1")
    MonthlyTaxReport findLatestByYearMonth(@Param("yearMonth") String yearMonth);

    /** 同月の生成・確認・送信を直列化する PostgreSQL transaction advisory lock。 */
    @Select("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(#{yearMonth}))) tax_report_lock")
    Integer lockYearMonth(@Param("yearMonth") String yearMonth);

    /** advisory lock 取得後の最新版を行ロック付きで再確認する。 */
    @Select("SELECT * FROM monthly_tax_reports WHERE year_month = #{yearMonth} "
            + "ORDER BY version DESC LIMIT 1 FOR UPDATE")
    MonthlyTaxReport findLatestByYearMonthForUpdate(@Param("yearMonth") String yearMonth);

    /** 最終鮮度確認から事務完了まで、CSV・警告メタデータのソース書き込みを止める。 */
    @Update("LOCK TABLE slips, slip_items, shipments, shipment_items, customers, "
            + "cash_deposits, cash_expenses, daily_cash_counts, purchase_payables IN SHARE MODE")
    void lockTaxReportSourceTables();

    /** 対象月の指定バージョンを取得 */
    @Select("SELECT * FROM monthly_tax_reports WHERE year_month = #{yearMonth} AND version = #{version}")
    MonthlyTaxReport findByYearMonthAndVersion(@Param("yearMonth") String yearMonth,
                                               @Param("version") int version);

    /**
     * 税理士資料を作った後に、売上記録 CSV の中身を変え得る動作があった売り伝票の番号（売鉄記録 第 3 便 B・預検 19）。
     *
     * <p>対象は「その版に入り得た伝票」＝取引日時が {@code after}（最新の版を作った時刻）より前の伝票だけ。
     * 月の途中で作った版の後に普通に開いた伝票は、直した伝票ではないので数えない。
     * 区分の訂正（{@code CORRECT_SLIP_TYPE}）は今の区分を問わない —— 売り→仕入へ直した伝票も売上記録から 1 行消えている。</p>
     */
    @Select("SELECT s.slip_no FROM slips s "
            + " WHERE s.transaction_date >= #{from} AND s.transaction_date < #{to} AND s.transaction_date < #{after} "
            + "   AND s.slip_no IS NOT NULL AND " + SlipTestScope.NOT_TEST_S
            + "   AND EXISTS (SELECT 1 FROM slip_audit_log a WHERE a.slip_id = s.id AND a.created_at > #{after} "
            + "         AND (a.action = 'CORRECT_SLIP_TYPE' OR (COALESCE(s.slip_type,'PURCHASE') = 'SALE' "
            + "              AND a.action IN (" + SaleTaxNoticeService.TAX_ACTIONS_SQL + ")))) "
            + " ORDER BY s.slip_no")
    List<Integer> findSaleSlipNosChangedAfter(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to,
                                              @Param("after") LocalDateTime after);

    /** 生成履歴（新しい月・新しいバージョン順） */
    @Select("SELECT * FROM monthly_tax_reports ORDER BY year_month DESC, version DESC LIMIT #{limit}")
    List<MonthlyTaxReport> findHistory(@Param("limit") int limit);
}
