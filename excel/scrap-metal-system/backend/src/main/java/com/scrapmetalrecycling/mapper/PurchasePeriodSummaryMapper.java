package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import com.scrapmetalrecycling.util.UnitSql;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 現金日結の「月／四半期／年」まとめの読み口（{@code PurchasePeriodSummaryService}）。読むだけ。
 *
 * <p>口径はダッシュボード（{@link SlipMapper#aggregateSummary}）と同じ: 仕入だけ・作廃／テスト／未印刷（SAVED）を外す。
 * 別名は {@code s}。期間は半開区間 [dateFrom, dateTo)。</p>
 */
@Mapper
public interface PurchasePeriodSummaryMapper {

    /** 数える仕入伝票の述語（期間なし・別名 s） */
    String LIVE_PURCHASE = "COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' ";

    /** 期間に入る仕入伝票の述語（別名 s） */
    String PURCHASE_IN_RANGE = "s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} AND " + LIVE_PURCHASE;

    /** 支払方法（列は NOT NULL・空は念のため現金）。BANK_TRANSFER（古い綴り）は振込に寄せる */
    String PAYMENT_METHOD = "CASE COALESCE(NULLIF(s.payment_method,''),'CASH') WHEN 'BANK_TRANSFER' THEN 'TRANSFER' " +
            "ELSE COALESCE(NULLIF(s.payment_method,''),'CASH') END";

    /** お客様の束ね方: 顧客 id、無い伝票は控え名（{@link SlipMapper#aggregateTopCustomers} と同じ考え方） */
    String CUSTOMER_KEY = "CASE WHEN s.customer_id IS NOT NULL THEN 'c' || s.customer_id " +
            "ELSE 'n' || COALESCE(BTRIM(s.customer_name), '') END";

    @Select("SELECT " + PAYMENT_METHOD + " AS method, COUNT(*) AS slip_count, " +
            "COALESCE(SUM(s.total_amount), 0) AS total_amount " +
            "FROM slips s WHERE " + PURCHASE_IN_RANGE +
            "GROUP BY 1")
    List<Map<String, Object>> sumByPayment(@Param("dateFrom") LocalDateTime dateFrom,
                                           @Param("dateTo") LocalDateTime dateTo);

    /** bucketUnit は 'day' か 'month'（サービスが決める・利用者の値は通さない） */
    @Select("SELECT CAST(date_trunc(#{bucketUnit}, s.transaction_date) AS DATE) AS bucket, COUNT(*) AS slip_count, " +
            "COALESCE(SUM(s.total_amount), 0) AS total_amount, " +
            "COALESCE(SUM(s.total_amount) FILTER (WHERE " + PAYMENT_METHOD + " = 'CASH'), 0) AS cash_amount " +
            "FROM slips s WHERE " + PURCHASE_IN_RANGE +
            "GROUP BY 1 ORDER BY 1")
    List<Map<String, Object>> sumByBucket(@Param("dateFrom") LocalDateTime dateFrom,
                                          @Param("dateTo") LocalDateTime dateTo,
                                          @Param("bucketUnit") String bucketUnit);

    /** 品目ごと（品名の無い行は product_name が NULL の 1 行にまとまる）。金額順 */
    @Select("WITH items AS (SELECT si.product_name, si.amount, si.net_weight, " + UnitSql.EFFECTIVE_UNIT + " AS unit " +
            "FROM slips s JOIN slip_items si ON si.slip_id = s.id WHERE " + PURCHASE_IN_RANGE + ") " +
            "SELECT NULLIF(BTRIM(product_name), '') AS product_name, COALESCE(SUM(amount), 0) AS total_amount, " +
            "COALESCE(SUM(net_weight) FILTER (WHERE unit = 'kg'), 0) AS kg_weight, " +
            "COALESCE(SUM(net_weight) FILTER (WHERE unit <> 'kg'), 0) AS other_quantity, " +
            "MIN(unit) FILTER (WHERE unit <> 'kg') AS other_unit " +
            "FROM items GROUP BY 1 ORDER BY total_amount DESC")
    List<Map<String, Object>> sumByProduct(@Param("dateFrom") LocalDateTime dateFrom,
                                           @Param("dateTo") LocalDateTime dateTo);

    /**
     * お客様ごと（期間内の伝票数・金額）と、その客の<b>最初の仕入伝票</b>の日時（全期間・同じ口径）、
     * 主档の作成日時、Web の伝票が始まった日時（全仕入伝票の最小）。新規の判定はサービス側。
     */
    @Select("WITH cur AS (SELECT " + CUSTOMER_KEY + " AS k, s.customer_id, s.customer_name, s.total_amount " +
            "FROM slips s WHERE " + PURCHASE_IN_RANGE + "), " +
            "firsts AS (SELECT " + CUSTOMER_KEY + " AS k, MIN(s.transaction_date) AS first_at FROM slips s " +
            "WHERE " + LIVE_PURCHASE + "AND s.transaction_date < #{dateTo} " +
            "AND " + CUSTOMER_KEY + " IN (SELECT k FROM cur) GROUP BY 1) " +
            "SELECT cur.k AS customer_key, MAX(cur.customer_id) AS customer_id, " +
            "COALESCE(MAX(c.name), MAX(cur.customer_name)) AS customer_name, COUNT(*) AS slip_count, " +
            "COALESCE(SUM(cur.total_amount), 0) AS total_amount, MIN(f.first_at) AS first_at, " +
            "MAX(c.created_at) AS customer_created_at, " +
            "(SELECT MIN(s.transaction_date) FROM slips s WHERE " + LIVE_PURCHASE + ") AS history_from " +
            "FROM cur LEFT JOIN customers c ON c.id = cur.customer_id LEFT JOIN firsts f ON f.k = cur.k " +
            "GROUP BY cur.k ORDER BY total_amount DESC")
    List<Map<String, Object>> sumByCustomer(@Param("dateFrom") LocalDateTime dateFrom,
                                            @Param("dateTo") LocalDateTime dateTo);

    /** 合計に入らない「未印刷（SAVED）のまま残った仕入伝票」（作廃・テストは外す・別名 s） */
    String UNPRINTED_PURCHASE_IN_RANGE = "s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} AND " +
            "COALESCE(s.status,'SAVED') = 'SAVED' AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' ";

    /** 未印刷の枚数と金額（一覧の上限に関係なく全部） */
    @Select("SELECT COUNT(*) AS slip_count, COALESCE(SUM(s.total_amount), 0) AS total_amount " +
            "FROM slips s WHERE " + UNPRINTED_PURCHASE_IN_RANGE)
    Map<String, Object> sumUnprinted(@Param("dateFrom") LocalDateTime dateFrom,
                                     @Param("dateTo") LocalDateTime dateTo);

    /** 未印刷の一覧（古い順・limit はサービスが決める） */
    @Select("SELECT s.id, s.slip_no, s.transaction_date, s.total_amount, s.plate_no, " + PAYMENT_METHOD + " AS method " +
            "FROM slips s WHERE " + UNPRINTED_PURCHASE_IN_RANGE +
            "ORDER BY s.transaction_date, s.id LIMIT #{limit}")
    List<Map<String, Object>> listUnprinted(@Param("dateFrom") LocalDateTime dateFrom,
                                            @Param("dateTo") LocalDateTime dateTo,
                                            @Param("limit") int limit);
}
