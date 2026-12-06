package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.UnitSql;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 売鉄記録の集計SQL（F8-B4）。
 *
 * <h2>なぜ BaseMapper を継承しないのか</h2>
 * <p>このマッパーは<b>読むだけ</b>。{@code BaseMapper} を継承すると
 * {@code insert}/{@code updateById}/{@code deleteById} が生えてしまい、
 * 「歴史データは書き換えない」という業主の決定が、コードの形の上では
 * 守られていない状態になる。継承しなければその操作は<b>そもそも存在しない</b>。
 * 先例: {@link SyncHealthMapper}。金額の訂正は元の伝票を直す経路だけ。</p>
 *
 * <h2>「この伝票は売りか」の判定（本ページの核心）</h2>
 * <pre>
 *   売り = ( slip_type = 'SALE' AND 計上済み(sale_confirmed_at IS NOT NULL) )
 *       OR ( 伝票日 &lt; epoch AND 相手が売り先フラグ )
 * </pre>
 *
 * <p><b>なぜ前半にだけ「計上済み」が付くのか（V48・2026-08-18）</b>:
 * 印刷しただけの売り伝票を売上に数えないため。売掛金は既に同じ口径で、
 * 下書き由来の出荷を母数から外している（{@code ShipmentMapper.NOT_FROM_DRAFT_SLIP}）。
 * このページだけが「作廃以外は全部」で数えており、**同じ 1 枚について
 * 売掛金が「数えない」・売鉄記録が「数える」**という状態だった
 * （本番実測 2026-08-18: 伝票 90026・山口・¥341,880 がまさにこれ）。</p>
 *
 * <p>⚠️ <b>救済節（後半）には絶対に足さない。</b> あちらの伝票は slip_type が
 * PURCHASE のままなので sale_confirmed_at は永久に NULL。条件を足した瞬間、
 * 264 枚（本番実測）が丸ごと画面から消える — 北村金属 ¥4.38 億がゼロになる。</p>
 * <p>後半は<b>歴史の救済</b>。Excel 時代に顧客名の表記ゆれで売買判定を取りこぼし、
 * 買い手名義なのに仕入として記録された伝票が 265 枚 ¥5.55 億ある（V19 のコメントに経緯）。
 * V19 は「これからの判定」を直したが、過去の伝票の slip_type は書き換えていない。
 * これを救わないと、売鉄記録ページで北村金属が ¥0 になる（実際は ¥4.38 億）。</p>
 *
 * <p><b>epoch 以降は slip_type だけを信じる。</b> 開単画面には取引区分スイッチも
 * 買い手クイック選択も橙タブもある（F8-B1）ので、これからの伝票は区分が正しく入る。
 * 買い手からの正当な買い戻し（PURCHASE）を売上に混ぜないため、境界を切る。</p>
 *
 * <p>epoch は 2026-09-01（財年の起点）。この日から本番データを作り直すことも
 * 決まっているので、境界の前後で母数の性質がはっきり分かれる。</p>
 */
@Mapper
public interface SalesRecordMapper {

    /**
     * 売り判定の共通述語。全メソッドがこの1本を使う。
     * 述語がメソッドごとにズレると、一覧と集計で件数が食い違う。
     */
    String SALE_PREDICATE =
            " COALESCE(s.status,'SAVED') &lt;&gt; 'VOID' AND " + SlipTestScope.NOT_TEST_S + " " +
            " AND ( (COALESCE(s.slip_type,'PURCHASE') = 'SALE' AND s.sale_confirmed_at IS NOT NULL) " +
            "       OR (s.transaction_date &lt; #{epoch} AND c.is_sales_partner IS TRUE) ) ";

    String FROM_SALE =
            " FROM slips s LEFT JOIN customers c ON c.id = s.customer_id " +
            " WHERE " + SALE_PREDICATE +
            " AND s.transaction_date &gt;= #{from} AND s.transaction_date &lt; #{to} ";

    /**
     * 明細一覧（1行 = 1品目）。大王の裁定（2026-08-21）で最新が最上段になるよう、
     * 日付降順 → 伝票番号降順（Excel の売鉄記録シートとは逆順）。同じ伝票の
     * 複数行は明細行番号昇順のまま連続して見える（1車=複数行が途切れない）。
     */
    @Select("<script>" +
            "SELECT s.id AS slip_id, s.slip_no, s.transaction_date, s.customer_name, s.customer_id, " +
            "       s.tax_rate, s.slip_type, c.is_sales_partner, " +
            "       si.line_no, si.product_name, si.category, " +
            "       si.gross_weight, si.empty_weight, si.dust_rate, si.dust_deduction, " +
            "       si.weight_deduction, si.net_weight, si.unit_price, si.price_tax_mode, si.amount, " + UnitSql.EFFECTIVE_UNIT + " AS recorded_unit " +
            "  FROM slips s " +
            "  LEFT JOIN customers c ON c.id = s.customer_id " +
            "  JOIN slip_items si ON si.slip_id = s.id " +
            " WHERE " + SALE_PREDICATE +
            "   AND s.transaction_date &gt;= #{from} AND s.transaction_date &lt; #{to} " +
            "<if test='customerId != null'> AND s.customer_id = #{customerId} </if>" +
            "<if test='productName != null'> AND si.product_name = #{productName} </if>" +
            " ORDER BY s.transaction_date DESC, s.slip_no DESC NULLS LAST, si.line_no " +
            " LIMIT #{limit} OFFSET #{offset}" +
            "</script>")
    List<Map<String, Object>> findRows(@Param("from") LocalDateTime from,
                                       @Param("to") LocalDateTime to,
                                       @Param("epoch") LocalDateTime epoch,
                                       @Param("customerId") Long customerId,
                                       @Param("productName") String productName,
                                       @Param("limit") int limit,
                                       @Param("offset") int offset);

    /** 明細一覧の総行数（ページング用） */
    @Select("<script>" +
            "SELECT count(*) " +
            "  FROM slips s " +
            "  LEFT JOIN customers c ON c.id = s.customer_id " +
            "  JOIN slip_items si ON si.slip_id = s.id " +
            " WHERE " + SALE_PREDICATE +
            "   AND s.transaction_date &gt;= #{from} AND s.transaction_date &lt; #{to} " +
            "<if test='customerId != null'> AND s.customer_id = #{customerId} </if>" +
            "<if test='productName != null'> AND si.product_name = #{productName} </if>" +
            "</script>")
    long countRows(@Param("from") LocalDateTime from,
                   @Param("to") LocalDateTime to,
                   @Param("epoch") LocalDateTime epoch,
                   @Param("customerId") Long customerId,
                   @Param("productName") String productName);

    /**
     * サマリー。<b>伝票単位</b>で集計する — {@code slips.total_amount} は売買とも
     * 常に税込で、明細の単価が税抜/税込どちらでも影響を受けない。
     * 明細単位で足すと V25 以降の外税伝票と旧内税伝票が混ざる。
     */
    @Select("<script>SELECT count(*) AS slip_count, " +
            "       COALESCE(sum(s.total_amount),0) AS total_incl_tax, " +
            "       COALESCE(sum(s.tax_amount),0) AS tax_amount, " +
            "       COALESCE(sum(s.total_net_weight),0) AS net_weight, " +
            "       count(*) FILTER (WHERE COALESCE(s.slip_type,'PURCHASE') &lt;&gt; 'SALE') AS rescued_count " +
            FROM_SALE + "</script>")
    Map<String, Object> findSummary(@Param("from") LocalDateTime from,
                                    @Param("to") LocalDateTime to,
                                    @Param("epoch") LocalDateTime epoch);

    /** 買主別。統合済み顧客は統合先に寄せて数える（customer_id で束ねる） */
    @Select("<script>SELECT s.customer_id, " +
            "       COALESCE(max(c.name), max(s.customer_name)) AS customer_name, " +
            "       count(*) AS slip_count, " +
            "       COALESCE(sum(s.total_amount),0) AS total_incl_tax, " +
            "       COALESCE(sum(s.total_net_weight),0) AS net_weight, " +
            "       max(s.transaction_date) AS last_date " +
            FROM_SALE +
            " GROUP BY s.customer_id " +
            " ORDER BY sum(s.total_amount) DESC</script>")
    List<Map<String, Object>> findByCustomer(@Param("from") LocalDateTime from,
                                             @Param("to") LocalDateTime to,
                                             @Param("epoch") LocalDateTime epoch);

    /**
     * 品目別。<b>明細金額の単純和になる</b> — 外税伝票の明細は税抜、
     * 旧内税伝票の明細は税込。混在期間では金額同士を足す意味が薄いので、
     * 呼び出し側は重量を主指標にし、混在フラグ（mixed_tax）を画面に出すこと。
     */
    @Select("<script>SELECT si.product_name, " +
            "       COALESCE(max(si.category), '未分類') AS category, " +
            "       count(*) AS line_count, " +
            "       COALESCE(sum(si.net_weight),0) AS net_weight, " +
            "       COALESCE(sum(si.amount),0) AS line_amount, " +
            "       count(*) FILTER (WHERE (s.tax_rate IS NULL OR si.price_tax_mode = 'INCL')) AS legacy_inclusive_lines " +
            "  FROM slips s " +
            "  LEFT JOIN customers c ON c.id = s.customer_id " +
            "  JOIN slip_items si ON si.slip_id = s.id " +
            " WHERE " + SALE_PREDICATE +
            "   AND s.transaction_date &gt;= #{from} AND s.transaction_date &lt; #{to} " +
            " GROUP BY si.product_name " +
            " ORDER BY sum(si.net_weight) DESC</script>")
    List<Map<String, Object>> findByProduct(@Param("from") LocalDateTime from,
                                            @Param("to") LocalDateTime to,
                                            @Param("epoch") LocalDateTime epoch);

    /** 月次推移（財年12ヶ月ぶんを呼び出し側が組み立てる） */
    @Select("<script>SELECT date_trunc('month', s.transaction_date) AS ym, " +
            "       count(*) AS slip_count, " +
            "       COALESCE(sum(s.total_amount),0) AS total_incl_tax, " +
            "       COALESCE(sum(s.total_net_weight),0) AS net_weight " +
            FROM_SALE +
            " GROUP BY date_trunc('month', s.transaction_date) " +
            " ORDER BY 1</script>")
    List<Map<String, Object>> findMonthly(@Param("from") LocalDateTime from,
                                          @Param("to") LocalDateTime to,
                                          @Param("epoch") LocalDateTime epoch);

    /** Snapshot-only additive analysis. The legacy SALE_PREDICATE and dates remain authoritative. */
    String RECORDED_UNIT = UnitSql.EFFECTIVE_UNIT;
    String TAX_BASIS = "CASE WHEN s.slip_type = 'SALE' AND s.tax_rate IS NOT NULL AND COALESCE(si.price_tax_mode,'EXCL') = 'EXCL' " +
            "THEN 'EXCLUSIVE' ELSE 'INCLUSIVE' END";
    String QUANTITY_TOTALS =
            " COALESCE(SUM(si.net_weight),0) AS quantity, " +
            " COUNT(*) FILTER (WHERE si.id IS NOT NULL AND " + RECORDED_UNIT +
            " IS NULL AND COALESCE(si.net_weight,0) &lt;&gt; 0) AS unknown_unit_rows, " +
            " COUNT(DISTINCT s.id) FILTER (WHERE si.id IS NULL AND COALESCE(s.total_net_weight,0) &lt;&gt; 0) AS missing_detail_slips, " +
            " COALESCE(SUM(si.amount) FILTER (WHERE " + RECORDED_UNIT +
            " IS NOT NULL AND COALESCE(si.net_weight,0) &lt;&gt; 0),0) AS amount_with_quantity, " +
            " COALESCE(SUM(si.amount) FILTER (WHERE si.id IS NOT NULL AND COALESCE(si.net_weight,0) = 0),0) AS zero_quantity_amount, " +
            " COALESCE(SUM(si.amount) FILTER (WHERE " + RECORDED_UNIT +
            " IS NULL AND COALESCE(si.net_weight,0) &lt;&gt; 0),0) AS unknown_unit_amount ";
    String FROM_SALE_DETAILS =
            " FROM slips s LEFT JOIN customers c ON c.id = s.customer_id " +
            " LEFT JOIN slip_items si ON si.slip_id = s.id " +
            " WHERE " + SALE_PREDICATE +
            " AND s.transaction_date &gt;= #{from} AND s.transaction_date &lt; #{to} ";

    @Select("<script>SELECT " + TAX_BASIS + " AS tax_basis, " + RECORDED_UNIT + " AS recorded_unit, " +
            QUANTITY_TOTALS + FROM_SALE_DETAILS + " GROUP BY " + TAX_BASIS + ", " + RECORDED_UNIT + "</script>")
    List<Map<String, Object>> findSummaryQuantities(@Param("from") LocalDateTime from,
            @Param("to") LocalDateTime to, @Param("epoch") LocalDateTime epoch);

    @Select("<script>SELECT s.customer_id, " + TAX_BASIS + " AS tax_basis, " + RECORDED_UNIT + " AS recorded_unit, " +
            QUANTITY_TOTALS + FROM_SALE_DETAILS + " GROUP BY s.customer_id, " + TAX_BASIS + ", " + RECORDED_UNIT + "</script>")
    List<Map<String, Object>> findCustomerQuantities(@Param("from") LocalDateTime from,
            @Param("to") LocalDateTime to, @Param("epoch") LocalDateTime epoch);

    @Select("<script>SELECT si.product_name, " + TAX_BASIS + " AS tax_basis, " + RECORDED_UNIT + " AS recorded_unit, " +
            QUANTITY_TOTALS + FROM_SALE_DETAILS + " AND si.id IS NOT NULL " +
            " GROUP BY si.product_name, " + TAX_BASIS + ", " + RECORDED_UNIT + "</script>")
    List<Map<String, Object>> findProductQuantities(@Param("from") LocalDateTime from,
            @Param("to") LocalDateTime to, @Param("epoch") LocalDateTime epoch);

    @Select("<script>SELECT date_trunc('month', s.transaction_date) AS ym, " +
            TAX_BASIS + " AS tax_basis, " + RECORDED_UNIT + " AS recorded_unit, " +
            QUANTITY_TOTALS + FROM_SALE_DETAILS +
            " GROUP BY date_trunc('month', s.transaction_date), " + TAX_BASIS + ", " + RECORDED_UNIT + "</script>")
    List<Map<String, Object>> findMonthlyQuantities(@Param("from") LocalDateTime from,
            @Param("to") LocalDateTime to, @Param("epoch") LocalDateTime epoch);

    /**
     * 取りこぼし警告: epoch <b>以降</b>に「買い手名義なのに仕入で切られた」伝票。
     * epoch 前は救済対象なので警告しない（それは既知の歴史）。
     */
    @Select("<script>SELECT s.id, s.slip_no, s.transaction_date, s.customer_name, s.total_amount " +
            "  FROM slips s JOIN customers c ON c.id = s.customer_id " +
            " WHERE COALESCE(s.status,'SAVED') &lt;&gt; 'VOID' " +
            "   AND COALESCE(s.slip_type,'PURCHASE') &lt;&gt; 'SALE' " +
            "   AND c.is_sales_partner IS TRUE " +
            "   AND s.transaction_date &gt;= #{epoch} " +
            " ORDER BY s.transaction_date DESC LIMIT 50</script>")
    List<Map<String, Object>> findMisclassifiedAfterEpoch(@Param("epoch") LocalDateTime epoch);

    /**
     * 顧客未紐付の「売り疑い」伝票の件数だけ。
     * 名前一致で拾って集計に混ぜるのは<b>やらない</b> — 表記ゆれで 5.5 億を
     * 取りこぼした事故の原因がまさに名前一致だった。人が確認するための件数表示に留める。
     */
    @Select("<script>SELECT count(*) FROM slips s " +
            " WHERE COALESCE(s.status,'SAVED') &lt;&gt; 'VOID' " +
            "   AND s.customer_id IS NULL " +
            "   AND COALESCE(s.slip_type,'PURCHASE') = 'SALE' " +
            "   AND s.transaction_date &gt;= #{from} AND s.transaction_date &lt; #{to}</script>")
    long countUnlinkedSaleSlips(@Param("from") LocalDateTime from,
                                @Param("to") LocalDateTime to);
}
