package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.util.UnitSql;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Mapper
public interface SlipItemMapper extends BaseMapper<SlipItem> {

    // 数量専用の読み口。既存の金額/件数/ランキング SQL の GROUP BY と LIMIT は変更しない。
    // 半角・全角の空白だけの単位は未確認。現在の商品マスタから補完しない。
    String QUANTITY_SOURCE = "WITH quantity_items AS (SELECT s.transaction_date, si.product_name, " +
            "COALESCE(si.category, '未分類') AS category_name, " +
            UnitSql.EFFECTIVE_UNIT + " AS unit, " +
            "si.net_weight, si.id AS item_id, s.total_net_weight AS header_net_weight " +
            "FROM slips s LEFT JOIN slip_items si ON si.slip_id = s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE') ";
    String QUANTITY_TOTALS = "COALESCE(SUM(net_weight) FILTER (WHERE unit IS NOT NULL), 0) AS quantity, " +
            "COUNT(*) FILTER (WHERE item_id IS NOT NULL AND unit IS NULL AND COALESCE(net_weight,0) <> 0) AS unknown_unit_rows, " +
            "COUNT(*) FILTER (WHERE item_id IS NULL AND COALESCE(header_net_weight,0) <> 0) AS missing_detail_slips ";

    @Select(QUANTITY_SOURCE + "SELECT unit, " + QUANTITY_TOTALS +
            "FROM quantity_items GROUP BY unit ORDER BY unit NULLS LAST")
    List<Map<String, Object>> aggregateQuantitySummary(@Param("dateFrom") LocalDateTime dateFrom,
                                                     @Param("dateTo") LocalDateTime dateTo);

    @Select(QUANTITY_SOURCE + "SELECT CAST(transaction_date AS DATE) AS tx_date, unit, " + QUANTITY_TOTALS +
            "FROM quantity_items GROUP BY CAST(transaction_date AS DATE), unit ORDER BY tx_date, unit NULLS LAST")
    List<Map<String, Object>> aggregateDailyQuantities(@Param("dateFrom") LocalDateTime dateFrom,
                                                     @Param("dateTo") LocalDateTime dateTo);

    @Select(QUANTITY_SOURCE + "SELECT category_name, unit, " + QUANTITY_TOTALS +
            "FROM quantity_items WHERE item_id IS NOT NULL GROUP BY category_name, unit ORDER BY category_name, unit NULLS LAST")
    List<Map<String, Object>> aggregateCategoryQuantities(@Param("dateFrom") LocalDateTime dateFrom,
                                                        @Param("dateTo") LocalDateTime dateTo);

    @Select(QUANTITY_SOURCE + "SELECT product_name, unit, " + QUANTITY_TOTALS +
            "FROM quantity_items WHERE item_id IS NOT NULL AND product_name IS NOT NULL " +
            "GROUP BY product_name, unit ORDER BY product_name, unit NULLS LAST")
    List<Map<String, Object>> aggregateProductQuantities(@Param("dateFrom") LocalDateTime dateFrom,
                                                       @Param("dateTo") LocalDateTime dateTo);

    // 分析専用の明細読み口。旧金額/順位/状態契約を変えず、平均には数量のある明細金額だけを使う。
    String REPORT_ANALYSIS_TOTALS = QUANTITY_TOTALS + ", " +
            "COALESCE(SUM(amount) FILTER (WHERE unit IS NOT NULL AND COALESCE(net_weight,0) <> 0), 0) AS amount_with_quantity, " +
            "COALESCE(SUM(amount) FILTER (WHERE item_id IS NOT NULL AND COALESCE(net_weight,0) = 0), 0) AS zero_quantity_amount, " +
            "COALESCE(SUM(amount) FILTER (WHERE unit IS NULL AND COALESCE(net_weight,0) <> 0), 0) AS unknown_unit_amount ";

    @Select("WITH quantity_items AS (SELECT s.customer_id, COALESCE(c.name,s.customer_name) AS customer_name, " +
            UnitSql.EFFECTIVE_UNIT + " AS unit, " +
            "si.net_weight, si.amount, si.id AS item_id, s.total_net_weight AS header_net_weight " +
            "FROM slips s LEFT JOIN slip_items si ON si.slip_id=s.id LEFT JOIN customers c ON c.id=s.customer_id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND COALESCE(c.name,s.customer_name) IS NOT NULL AND COALESCE(c.name,s.customer_name) <> '') " +
            "SELECT customer_id, customer_name, unit, " + REPORT_ANALYSIS_TOTALS +
            "FROM quantity_items GROUP BY customer_id, customer_name, unit")
    List<Map<String, Object>> aggregateCustomerUnitAnalysis(@Param("dateFrom") LocalDateTime dateFrom,
                                                           @Param("dateTo") LocalDateTime dateTo);

    String REPORT_ITEM_SOURCE = "WITH quantity_items AS (SELECT s.transaction_date, si.product_name, " +
            "COALESCE(si.category,'未分類') AS category_name, " +
            UnitSql.EFFECTIVE_UNIT + " AS unit, " +
            "si.net_weight, si.amount, si.id AS item_id, s.total_net_weight AS header_net_weight " +
            "FROM slips s JOIN slip_items si ON si.slip_id=s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = #{slipType}) ";

    @Select(REPORT_ITEM_SOURCE + "SELECT product_name, unit, " + REPORT_ANALYSIS_TOTALS +
            "FROM quantity_items WHERE product_name IS NOT NULL GROUP BY product_name, unit")
    List<Map<String, Object>> aggregateProductUnitAnalysis(@Param("dateFrom") LocalDateTime dateFrom,
                                                          @Param("dateTo") LocalDateTime dateTo,
                                                          @Param("slipType") String slipType);

    @Select(REPORT_ITEM_SOURCE + "SELECT CAST(transaction_date AS DATE) AS tx_date, unit, " + REPORT_ANALYSIS_TOTALS +
            "FROM quantity_items WHERE category_name=#{category} GROUP BY CAST(transaction_date AS DATE), unit")
    List<Map<String, Object>> aggregateCategoryDailyUnitAnalysis(@Param("dateFrom") LocalDateTime dateFrom,
                                                                @Param("dateTo") LocalDateTime dateTo,
                                                                @Param("slipType") String slipType,
                                                                @Param("category") String category);

    /** 税理士月次報告（F2）: 対象伝票群の明細を一括取得（N+1回避）。行順は line_no */
    @Select("<script>" +
            "SELECT * FROM slip_items WHERE slip_id IN " +
            "<foreach item='sid' collection='slipIds' open='(' separator=',' close=')'>" +
            "#{sid}" +
            "</foreach> " +
            "ORDER BY slip_id, line_no" +
            "</script>")
    List<SlipItem> findBySlipIds(@Param("slipIds") List<Long> slipIds);

    /**
     * カテゴリ別構成（ダッシュボード/レポートの円グラフ）。
     * 口径: PURCHASE のみ・VOID除外。
     *
     * <p>⚠️ カテゴリは <strong>slip_items.category（記録時のスナップショット）</strong>
     * から直接読む。products を名前で結合してはならない（V12/F4）。
     * 以前は {@code LEFT JOIN products p ON si.product_name = p.name} して
     * {@code COALESCE(p.category,'その他')} で束ねていたため、品目を改名すると
     * 結合の相方が消え、その品目の過去実績が黙って 'その他' に落ちて
     * 構成比が狂っていた（金額合計は LEFT JOIN で保たれるので気付きにくい）。</p>
     *
     * <p>色は今も master（product_categories）由来だが、結合キーは
     * <strong>スナップショットのカテゴリ名</strong>。product_categories.name は
     * UNIQUE なので行は増えず、master から消えたカテゴリは
     * color が NULL になるだけで <strong>行は落ちない</strong>（LEFT JOIN）。
     * NULL は StatisticsService 側でパレット色にフォールバックする。</p>
     */
    @Select("SELECT COALESCE(si.category, '未分類') as category_name, " +
            "MIN(pc.color) as color, " +
            "COALESCE(SUM(si.amount), 0) as total_amount, " +
            "COALESCE(SUM(si.net_weight), 0) as total_weight, " +
            "COUNT(*) as item_count " +
            "FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id " +
            "LEFT JOIN product_categories pc ON pc.name = COALESCE(si.category, '未分類') " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "GROUP BY COALESCE(si.category, '未分類') " +
            "ORDER BY total_amount DESC")
    List<Map<String, Object>> aggregateCategoryBreakdown(@Param("dateFrom") LocalDateTime dateFrom,
                                                          @Param("dateTo") LocalDateTime dateTo);

    /** 品目別集計（Reports用 — N+1回避のSQL集計版） */
    @Select("SELECT si.product_name, " +
            "COALESCE(SUM(si.net_weight), 0) as total_weight, " +
            "COALESCE(SUM(si.amount), 0) as total_amount, " +
            "COUNT(*) as count " +
            "FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND si.product_name IS NOT NULL " +
            "GROUP BY si.product_name " +
            "ORDER BY total_amount DESC")
    List<Map<String, Object>> aggregateByProduct(@Param("dateFrom") LocalDateTime dateFrom,
                                                   @Param("dateTo") LocalDateTime dateTo);

    /** 日付×商品別の重量集計（仕入統計マトリクス用） */
    @Select("SELECT DATE(s.transaction_date) as tx_date, si.product_name, " +
            "COALESCE(SUM(si.net_weight), 0) as total_weight " +
            "FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND si.product_name IS NOT NULL " +
            "GROUP BY DATE(s.transaction_date), si.product_name " +
            "ORDER BY tx_date, si.product_name")
    List<Map<String, Object>> aggregateByDateAndProduct(@Param("dateFrom") LocalDateTime dateFrom,
                                                         @Param("dateTo") LocalDateTime dateTo);

    /**
     * 品目別取引ランキング（ダッシュボード TOP N）。口径: PURCHASE のみ・VOID除外。
     *
     * <p>⚠️ カテゴリ（ラベル用）は <strong>slip_items.category（記録時のスナップショット）</strong>
     * から読む。products を名前で結合してはならない（V12/F4）。
     * 以前は {@code LEFT JOIN products p ON si.product_name = p.name} していたため、
     * 品目を改名するとその品目のラベルが黙って '' に落ちていた。</p>
     *
     * <p>グルーピングは <strong>品目名のみ</strong>（1品目=1行）。カテゴリを
     * GROUP BY に足すと、途中でカテゴリを付け替えた品目がランキング内で
     * 2行に割れてしまう（フロントは productName を React key にしている）。
     * ラベルは MIN() で1つ選ぶ。NULL は無視されるので、一部の行だけ
     * スナップショットが埋まっていない品目でも実カテゴリが優先される。</p>
     */
    @Select("SELECT si.product_name, COALESCE(MIN(si.category), '未分類') as category, " +
            "COALESCE(SUM(si.net_weight), 0) as total_weight, " +
            "COALESCE(SUM(si.amount), 0) as total_amount, " +
            "COUNT(*) as tx_count " +
            "FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND si.product_name IS NOT NULL " +
            "GROUP BY si.product_name " +
            "ORDER BY total_amount DESC LIMIT #{lim}")
    List<Map<String, Object>> aggregateTopProducts(@Param("dateFrom") LocalDateTime dateFrom,
                                                    @Param("dateTo") LocalDateTime dateTo,
                                                    @Param("lim") int lim);

    /** 品目別集計 — 売鉄(SALE)側（品目マージン分析用）。口径: SALE のみ・VOID除外 */
    @Select("SELECT si.product_name, " +
            "COALESCE(SUM(si.net_weight), 0) as total_weight, " +
            "COALESCE(SUM(si.amount), 0) as total_amount, " +
            "COUNT(*) as count " +
            "FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'SALE' " +
            "AND si.product_name IS NOT NULL " +
            "GROUP BY si.product_name " +
            "ORDER BY total_amount DESC")
    List<Map<String, Object>> aggregateSaleByProduct(@Param("dateFrom") LocalDateTime dateFrom,
                                                      @Param("dateTo") LocalDateTime dateTo);

    /**
     * 指定カテゴリの日別仕入重量/金額（銅価連動チャート用）。
     * 口径: PURCHASE のみ・VOID除外。
     *
     * <p>⚠️ カテゴリは <strong>slip_items.category（記録時のスナップショット）</strong>
     * から直接読む。products を名前で結合してはならない（V12/F4）。</p>
     *
     * <p>以前はここで {@code LEFT JOIN products p ON si.product_name = p.name} し
     * {@code p.category} で絞っていた。product_name は「その時そう記録した」
     * スナップショットなので、品目を改名すると現在の products.name と一致しなくなり、
     * その品目の過去実績が結合の相方を失う。INNER JOIN 時代は行ごと消え、
     * LEFT JOIN + COALESCE にしても {@code COALESCE(p.category,'未分類')} が
     * '未分類' に落ちるだけで、'銅類' を指定するこのチャートからは
     * <strong>やはり消えたまま</strong>だった（レポート側が '未分類' を
     * 問い合わせることは無い）。結合をやめてスナップショット列を読めば、
     * 後からの改名に一切影響されない。</p>
     */
    @Select("SELECT DATE(s.transaction_date) as tx_date, " +
            "COALESCE(SUM(si.net_weight), 0) as total_weight, " +
            "COALESCE(SUM(si.amount), 0) as total_amount " +
            "FROM slip_items si " +
            "JOIN slips s ON si.slip_id = s.id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND COALESCE(si.category, '未分類') = #{category} " +
            "GROUP BY DATE(s.transaction_date) " +
            "ORDER BY tx_date")
    List<Map<String, Object>> aggregateCategoryDaily(@Param("dateFrom") LocalDateTime dateFrom,
                                                      @Param("dateTo") LocalDateTime dateTo,
                                                      @Param("category") String category);

    /**
     * 前回売値の参照（品目ごとに直近1件の売り単価）。売鉄の開単時に
     * 「前はいくらで売ったか」を出すためのもので、集計ではなく参照。
     *
     * <p>口径: SALE のみ・VOID 除外。下書き(SAVED)は<b>除外しない</b> — 参照したいのは
     * 「最後に付けた値段」であって「成立した取引」ではない（書きかけでも直近の相場観として
     * 意味がある）。products への JOIN は持たない（V12 の規約 — ここは単価の参照なので
     * そもそもマスタに用が無い）。</p>
     *
     * <p>{@code DISTINCT ON} + {@code ORDER BY 品目名, 取引日 DESC, id DESC} で
     * 品目につき必ず1行・最新を選ぶ（PostgreSQL 方言。先例: CollectionLogMapper の
     * {@code findLatestPerCustomer}）。</p>
     */
    @Select("SELECT DISTINCT ON (si.product_name) " +
            "si.product_name, si.unit_price, si.price_tax_mode, s.tax_rate, s.transaction_date " +
            "FROM slip_items si " +
            "JOIN slips s ON s.id = si.slip_id " +
            "WHERE COALESCE(s.slip_type,'PURCHASE') = 'SALE' " +
            "AND COALESCE(s.status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND si.product_name IS NOT NULL " +
            "ORDER BY si.product_name, s.transaction_date DESC, s.id DESC")
    List<Map<String, Object>> findSalePriceReferences();
}
