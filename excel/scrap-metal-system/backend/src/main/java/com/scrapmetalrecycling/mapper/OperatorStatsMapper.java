package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 操作員の業務実績（開単量・金額・直近の開単日）。
 *
 * <p><b>⚠️ 名前で束ねている。</b> {@code slips} は操作員を
 * {@code operator_name} の文字列でしか持たない（{@code operator_id} 列は存在しない）ので、
 * これが唯一の突き合わせ方になる。したがって:</p>
 * <ul>
 *   <li>改名した人は旧い名前（V222〔仮番〕{@code operator_former_names}）も同じ人として数える
 *       （伝票側は当時の名前で凍っている。それまでは改名前の実績が出なかった）</li>
 *   <li><b>同姓同名は合算される</b></li>
 * </ul>
 * <p>この限界は画面にも明記すること。正確にするには {@code slips} へ
 * {@code operator_id} を足して全履歴を回填する必要があるが、回填の根拠も名前しかないので
 * 精度は上がらない。</p>
 *
 * <p>口径は既存の {@code SlipMapper.aggregateCustomerContribution} に揃える —
 * <b>VOID（作廃）と SAVED（下書き）を除く</b>。下書きは一円も動いていない。
 * 画面ごとに口径が違うと同じ人の数字が場所によって変わる。</p>
 */
@Mapper
public interface OperatorStatsMapper {

    /** 今の名前＋旧い名前（V222〔仮番〕）。id が null なら今の名前だけ */
    String BY_OPERATOR = "(operator_name = #{name} OR operator_name IN "
            + "(SELECT former_name FROM operator_former_names WHERE operator_id = #{id}))";

    /** 直近 30 日の開単枚数（一覧の「30日の伝票」）。口径は aggregateByType と同じ */
    @Select("SELECT COUNT(*) FROM slips WHERE " + BY_OPERATOR + " " +
            "AND transaction_date >= #{dateFrom} " +
            "AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST)
    long countSince(@Param("id") Long id, @Param("name") String name, @Param("dateFrom") LocalDateTime dateFrom);

    /** 旧い名前ごとの枚数（実績の注「旧い名前「…」の N 枚を含む」）。口径は aggregateByType と同じ */
    @Select("SELECT f.former_name AS name, COUNT(s.id) AS slip_count " +
            "FROM operator_former_names f LEFT JOIN slips s ON s.operator_name = f.former_name " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "WHERE f.operator_id = #{id} GROUP BY f.former_name ORDER BY MIN(f.changed_at)")
    List<Map<String, Object>> countByFormerName(@Param("id") Long id);

    /** 仕入/販売ごとの開単枚数・金額・直近開単日 */
    @Select("SELECT COALESCE(slip_type,'PURCHASE') as slip_type, " +
            "COUNT(*) as slip_count, " +
            "COALESCE(SUM(total_amount), 0) as total_amount, " +
            "MAX(transaction_date) as last_date " +
            "FROM slips " +
            "WHERE " + BY_OPERATOR + " " +
            "AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "GROUP BY COALESCE(slip_type,'PURCHASE')")
    List<Map<String, Object>> aggregateByType(@Param("id") Long id, @Param("name") String name);

    /** 月別推移（直近 N ヶ月。グラフ用） */
    @Select("SELECT TO_CHAR(transaction_date,'YYYY-MM') as ym, " +
            "COUNT(*) as slip_count, " +
            "COALESCE(SUM(total_amount), 0) as total_amount " +
            "FROM slips " +
            "WHERE " + BY_OPERATOR + " " +
            "AND transaction_date >= #{dateFrom} " +
            "AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "GROUP BY TO_CHAR(transaction_date,'YYYY-MM') " +
            "ORDER BY ym")
    List<Map<String, Object>> aggregateMonthly(@Param("id") Long id, @Param("name") String name,
                                               @Param("dateFrom") LocalDateTime dateFrom);
}
