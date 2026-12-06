package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.dto.RetentionVisitRow;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 引き留め（裁定 306〔仮番〕）の来場の読み取り。書き込みは無い。
 *
 * <p>口径は 2026-11-21 の取証（本番只読・共有メモ FINDINGS-price-sensitive-retention）と同じ:
 * 買取だけ・作廃を除く・試験伝票を除く・客の付いた伝票だけ・1 日 1 行。
 * 重点品目は<b>記録時の分類スナップショット</b>（{@code slip_items.category}）で見る ——
 * 生きた {@code products} へ JOIN すると改名・分類替えで過去が動く（V12 の教訓）。
 * 分類名は本番に実在する値（10-06 の統合で「真鍮・砲金」。種子は今も 真鍮類／砲金類）。</p>
 */
@Mapper
public interface RetentionVisitMapper {

    String KEY_CATEGORIES = "('銅類','真鍮・砲金','真鍮類','砲金類')";

    @Select("SELECT s.customer_id AS customer_id, CAST(s.transaction_date AS date) AS visit_day, " +
            "BOOL_OR(si.category IN " + KEY_CATEGORIES + ") AS key_item, " +
            "COALESCE(SUM(si.amount) FILTER (WHERE si.category IN " + KEY_CATEGORIES + "), 0) AS key_amount, " +
            "COALESCE(SUM(si.amount), 0) AS total_amount " +
            "FROM slips s JOIN slip_items si ON si.slip_id = s.id " +
            "WHERE COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND COALESCE(s.status,'SAVED') <> 'VOID' " +
            "AND COALESCE(s.is_test, FALSE) = FALSE AND s.customer_id IS NOT NULL " +
            "AND s.transaction_date >= #{since} AND s.transaction_date < #{until} " +
            "GROUP BY s.customer_id, CAST(s.transaction_date AS date)")
    List<RetentionVisitRow> visitsBetween(@Param("since") LocalDateTime since, @Param("until") LocalDateTime until);

    /**
     * 客ごとに、その期間に重点品目で売った品名を額の大きい順に全部（rn = 1 から）。
     * 上位 2 つが「よく売る」の表示、全部が候補の「その客の品目が相手より安かったか」に使う。
     * 品名は伝票に書かれた名前（{@code slip_items.product_name}）＝その時の名前で数える。
     */
    @Select("<script>SELECT customer_id, product_name, rn FROM (" +
            "SELECT s.customer_id, si.product_name, ROW_NUMBER() OVER (PARTITION BY s.customer_id " +
            "ORDER BY SUM(si.amount) DESC, si.product_name) AS rn " +
            "FROM slips s JOIN slip_items si ON si.slip_id = s.id " +
            "WHERE COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND COALESCE(s.status,'SAVED') &lt;&gt; 'VOID' " +
            "AND COALESCE(s.is_test, FALSE) = FALSE AND si.category IN " + KEY_CATEGORIES + " " +
            "AND si.product_name IS NOT NULL AND s.transaction_date &gt;= #{since} " +
            "AND s.customer_id IN <foreach collection='ids' item='id' open='(' separator=',' close=')'>#{id}</foreach> " +
            "GROUP BY s.customer_id, si.product_name) x ORDER BY customer_id, rn</script>")
    List<java.util.Map<String, Object>> keyProductsByAmount(@Param("ids") java.util.Collection<Long> ids,
                                                       @Param("since") LocalDateTime since);

    /** 連絡した後に来たか（効果の集計）。連絡の時刻より後の買取の来場日の最初 */
    @Select("SELECT MIN(CAST(s.transaction_date AS date)) FROM slips s " +
            "WHERE s.customer_id = #{customerId} AND s.transaction_date > #{after} " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND COALESCE(s.status,'SAVED') <> 'VOID' " +
            "AND COALESCE(s.is_test, FALSE) = FALSE")
    LocalDate firstVisitAfter(@Param("customerId") Long customerId, @Param("after") LocalDateTime after);
}
