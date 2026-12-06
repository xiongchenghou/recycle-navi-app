package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 金属行情の周报・快报（大王 2026-10-31）の材料。読むだけ。
 *
 * <p>伝票の母数は営業日報と同じ（{@link DailyReportMapper#LIVE}: テスト・作廃・保存だけを除く）。
 * 重量は {@code net_weight}、分類は記録時の控え {@code slip_items.category}（V12）。</p>
 */
@Mapper
public interface MetalMarketReportMapper {

    /** 1 系統の日ごとの値（同じ日に複数あれば最後に入った行）。日付昇順。 */
    @Select("SELECT DISTINCT ON (price_date) price_date, lme_price_usd, exchange_rate, domestic_price FROM market_prices "
            + "WHERE metal_type = #{metalType} AND source = #{source} AND price_date >= #{from} AND price_date <= #{to} "
            + "ORDER BY price_date, id DESC")
    List<Map<String, Object>> series(@Param("metalType") String metalType, @Param("source") String source,
                                     @Param("from") LocalDate from, @Param("to") LocalDate to);

    /** 買取の品目分類ごとの金額・正味重量。 */
    @Select("SELECT COALESCE(NULLIF(i.category,''),'未分類') AS category, COALESCE(SUM(i.amount),0) AS amount, "
            + "COALESCE(SUM(i.net_weight),0) AS weight FROM slip_items i JOIN slips s ON s.id = i.slip_id "
            + "WHERE " + DailyReportMapper.LIVE + "AND s.transaction_date >= #{from} AND s.transaction_date < #{to} "
            + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' "
            + "GROUP BY COALESCE(NULLIF(i.category,''),'未分類')")
    List<Map<String, Object>> purchaseMix(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to);

    /**
     * 品目（記録時の品名）× 取引日の買取。単価・重量が 0 以下の行（調整行・値引き）は外す ——
     * 比率の分母を正しく保つため。
     */
    @Select("SELECT i.product_name, MAX(COALESCE(NULLIF(i.category,''),'未分類')) AS category, "
            + "CAST(s.transaction_date AS DATE) AS day, SUM(i.net_weight) AS weight, SUM(i.amount) AS amount "
            + "FROM slip_items i JOIN slips s ON s.id = i.slip_id "
            + "WHERE " + DailyReportMapper.LIVE + "AND s.transaction_date >= #{from} AND s.transaction_date < #{to} "
            + "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND i.product_name IS NOT NULL "
            + "AND i.net_weight > 0 AND i.unit_price > 0 AND i.amount > 0 "
            + "GROUP BY i.product_name, CAST(s.transaction_date AS DATE)")
    List<Map<String, Object>> productDays(@Param("from") LocalDateTime from, @Param("to") LocalDateTime to);

    /** 稼働中の商品の買値（同名が複数あれば番号の大きいほう）。 */
    @Select("SELECT DISTINCT ON (name) name, unit_price FROM products "
            + "WHERE COALESCE(is_active, TRUE) = TRUE AND unit_price IS NOT NULL ORDER BY name, id DESC")
    List<Map<String, Object>> masterPrices();
}
