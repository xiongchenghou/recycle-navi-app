package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.InventoryTransaction;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@Mapper
public interface InventoryTransactionMapper extends BaseMapper<InventoryTransaction> {

    /**
     * 商品別在庫集計（入庫-出庫+調整）
     * product_id のみでグルーピングし、名称は MAX(product_name) で解決する
     * （商品名変更後も同一商品の在庫が分裂しないように）
     */
    @Select("SELECT product_id, MAX(product_name) AS product_name, " +
            "COALESCE(SUM(CASE WHEN transaction_type = 'INBOUND' THEN weight ELSE 0 END), 0) AS inbound_weight, " +
            "COALESCE(SUM(CASE WHEN transaction_type = 'OUTBOUND' THEN weight ELSE 0 END), 0) AS outbound_weight, " +
            "COALESCE(SUM(CASE WHEN transaction_type = 'ADJUSTMENT' THEN weight ELSE 0 END), 0) AS adjustment_weight " +
            "FROM inventory_transactions " +
            "GROUP BY product_id " +
            "ORDER BY product_name")
    List<Map<String, Object>> getStockLevels();

    /**
     * 日付範囲の取引一覧
     */
    @Select("<script>" +
            "SELECT * FROM inventory_transactions " +
            "WHERE created_at &gt;= CAST(#{from} AS TIMESTAMP) AND created_at &lt; CAST(#{to} AS TIMESTAMP) + INTERVAL '1 day' " +
            "<if test='type != null and type != \"\"'>" +
            "AND transaction_type = #{type} " +
            "</if>" +
            "ORDER BY created_at DESC" +
            "</script>")
    List<InventoryTransaction> findByDateRange(@Param("from") LocalDate from,
                                                @Param("to") LocalDate to,
                                                @Param("type") String type);

    /**
     * 商品別システム在庫重量（棚卸用・全期間）
     * product_id のみでグルーピングし、名称は MAX(product_name) で解決する
     */
    @Select("SELECT product_id, MAX(product_name) AS product_name, " +
            "COALESCE(SUM(CASE WHEN transaction_type = 'INBOUND' THEN weight " +
            "WHEN transaction_type = 'OUTBOUND' THEN -weight " +
            "ELSE weight END), 0) AS system_weight " +
            "FROM inventory_transactions " +
            "GROUP BY product_id " +
            "HAVING COALESCE(SUM(CASE WHEN transaction_type = 'INBOUND' THEN weight " +
            "WHEN transaction_type = 'OUTBOUND' THEN -weight " +
            "ELSE weight END), 0) != 0 " +
            "ORDER BY product_name")
    List<Map<String, Object>> getSystemStockByProduct();

    /**
     * 商品別システム在庫重量（棚卸用・基準日時点）
     * 指定日の終わり（asOf の翌日 0:00 未満）までの全トランザクションを累計する。
     * 棚卸期間の期末時点のシステム在庫と実地棚卸を突き合わせるために使用。
     */
    @Select("SELECT product_id, MAX(product_name) AS product_name, " +
            "COALESCE(SUM(CASE WHEN transaction_type = 'INBOUND' THEN weight " +
            "WHEN transaction_type = 'OUTBOUND' THEN -weight " +
            "ELSE weight END), 0) AS system_weight " +
            "FROM inventory_transactions " +
            "WHERE created_at < CAST(#{asOf} AS TIMESTAMP) + INTERVAL '1 day' " +
            "GROUP BY product_id " +
            "HAVING COALESCE(SUM(CASE WHEN transaction_type = 'INBOUND' THEN weight " +
            "WHEN transaction_type = 'OUTBOUND' THEN -weight " +
            "ELSE weight END), 0) != 0 " +
            "ORDER BY product_name")
    List<Map<String, Object>> getSystemStockByProductAsOf(@Param("asOf") LocalDate asOf);

    /**
     * 本日の入庫合計重量
     */
    @Select("SELECT COALESCE(SUM(weight), 0) FROM inventory_transactions " +
            "WHERE transaction_type = 'INBOUND' AND CAST(created_at AS DATE) = CURRENT_DATE")
    BigDecimal getTodayInboundTotal();

    /**
     * 本日の出庫合計重量
     */
    @Select("SELECT COALESCE(SUM(weight), 0) FROM inventory_transactions " +
            "WHERE transaction_type = 'OUTBOUND' AND CAST(created_at AS DATE) = CURRENT_DATE")
    BigDecimal getTodayOutboundTotal();

    /**
     * 出納帳エントリIDによるINBOUND取引検索
     */
    @Select("SELECT * FROM inventory_transactions WHERE ledger_entry_id = #{ledgerEntryId} AND transaction_type = 'INBOUND'")
    List<InventoryTransaction> findByLedgerEntryId(@Param("ledgerEntryId") Long ledgerEntryId);

    /** 伝票の入庫行の数（出納帳由来・後日払いの印刷由来の両方）。後日払いの入庫を二重に立てないため */
    @Select("SELECT COUNT(*) FROM inventory_transactions WHERE slip_id = #{slipId} AND transaction_type = 'INBOUND'")
    long countInboundBySlipId(@Param("slipId") Long slipId);

    /**
     * 後日払いの印刷で立てた入庫（出納帳に結び付かない行）を消す。
     * 入庫を書くのは InventoryService だけで、出納帳に結び付かない INBOUND 行は後日払いの物しか無い
     */
    @org.apache.ibatis.annotations.Delete("DELETE FROM inventory_transactions WHERE slip_id = #{slipId} "
            + "AND transaction_type = 'INBOUND' AND ledger_entry_id IS NULL")
    int deleteUnledgeredInboundBySlipId(@Param("slipId") Long slipId);

    /**
     * 日付範囲の取引件数
     */
    @Select("<script>" +
            "SELECT COUNT(*) FROM inventory_transactions " +
            "WHERE created_at &gt;= CAST(#{from} AS TIMESTAMP) AND created_at &lt; CAST(#{to} AS TIMESTAMP) + INTERVAL '1 day' " +
            "<if test='type != null and type != \"\"'>" +
            "AND transaction_type = #{type} " +
            "</if>" +
            "</script>")
    long countByDateRange(@Param("from") LocalDate from,
                          @Param("to") LocalDate to,
                          @Param("type") String type);

    /**
     * ページング付き取引検索
     */
    @Select("<script>" +
            "SELECT * FROM inventory_transactions " +
            "WHERE created_at &gt;= CAST(#{from} AS TIMESTAMP) AND created_at &lt; CAST(#{to} AS TIMESTAMP) + INTERVAL '1 day' " +
            "<if test='type != null and type != \"\"'>" +
            "AND transaction_type = #{type} " +
            "</if>" +
            "ORDER BY created_at DESC " +
            "LIMIT #{size} OFFSET #{offset}" +
            "</script>")
    List<InventoryTransaction> findByDateRangePaged(@Param("from") LocalDate from,
                                                     @Param("to") LocalDate to,
                                                     @Param("type") String type,
                                                     @Param("size") int size,
                                                     @Param("offset") int offset);
}
