package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.UnitSql;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * 仕入記録の升目集計SQL。全て {@link CashLedgerEntryMapper#PURCHASE_ONLY} を共有し、
 * 出納帳・統計区と同じ口径（記帳済みのみ）を保つ（設計 Global Constraints）。
 */
@Mapper
public interface PurchaseMatrixMapper {

    /**
     * 粒度別・品目別の升目本体。{@code granularity} は day/week/month/year のみを許す
     * （Service 層でホワイトリスト検証してから渡す — SQL 文字列に直接混ぜないための防御）。
     */
    @Select("<script>" +
            "SELECT " +
            "  <choose>" +
            "    <when test='granularity == \"day\"'>cle.entry_date::text</when>" +
            "    <when test='granularity == \"week\"'>date_trunc('week', cle.entry_date)::date::text</when>" +
            "    <when test='granularity == \"month\"'>to_char(cle.entry_date, 'YYYY-MM')</when>" +
            "    <otherwise>to_char(cle.entry_date, 'YYYY')</otherwise>" +
            "  </choose> AS bucket, " +
            "  si.product_name AS product_name, " +
            "  " + UnitSql.EFFECTIVE_UNIT + " AS unit, " +
            "  COUNT(*) AS line_count, " +
            "  COALESCE(SUM(si.net_weight), 0) AS total_weight, " +
            "  COALESCE(SUM(si.amount), 0) AS total_amount " +
            "FROM cash_ledger_entries cle " +
            "JOIN slip_items si ON si.slip_id = cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "  AND EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id " +
            "              AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND " + SlipTestScope.NOT_TEST_S + ") " +
            "  AND si.product_name IS NOT NULL " +
            "GROUP BY bucket, si.product_name, " + UnitSql.EFFECTIVE_UNIT + " " +
            "ORDER BY bucket, si.product_name" +
            "</script>")
    List<Map<String, Object>> findMatrixRows(@Param("dateFrom") LocalDate dateFrom,
                                              @Param("dateTo") LocalDate dateTo,
                                              @Param("granularity") String granularity);

    /** 支払方法別の内訳（品目を問わない集計）。裁定11「支払方法内訳」 */
    @Select("SELECT COALESCE(cle.payment_method, 'CASH') AS payment_method, " +
            "COALESCE(SUM(si.net_weight), 0) AS total_weight, " +
            "COALESCE(SUM(si.amount), 0) AS total_amount " +
            "FROM cash_ledger_entries cle " +
            "JOIN slip_items si ON si.slip_id = cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "  AND EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id " +
            "              AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND " + SlipTestScope.NOT_TEST_S + ") " +
            "GROUP BY COALESCE(cle.payment_method, 'CASH')")
    List<Map<String, Object>> findPaymentBreakdown(@Param("dateFrom") LocalDate dateFrom,
                                                    @Param("dateTo") LocalDate dateTo);

    /**
     * 印刷済み・出納帳未記入の伝票(期間内)。カバレッジカードの「未記入」母数。
     *
     * <p>以前は {@code findCoveredDayCount}(記帳済みの行がある日数)を使い、
     * 総日数との差分を「未記入日数」としていた。だがこれは「その日に仕入が
     * 1件も無かった」日まで異常として数える誤検知を持つうえ、"日"の粒度でしか
     * 答えられず、具体的にどの伝票が印刷済みのまま止まっているかを示せなかった。</p>
     *
     * <p>{@link com.scrapmetalrecycling.mapper.LedgerAnalyticsMapper#findPendingPrintedPurchases}
     * と同じ判定条件(印刷済み・仕入・floor)を流用するが、こちらは統計期間
     * [dateFrom, dateTo] でも絞る —— 現金ページの「現在時点すべて」窓(月に連動させない
     * 設計)とは用途が違い、升目は選んだ期間の覆盖率を答える必要があるため。floor は
     * 現金ページと同じ {@code app.cash.pending-floor-date}(Excel一括移行データの崖)を
     * そのまま使う——同じ業務上の定数を機能ごとに別の設定値へ分裂させない。</p>
     *
     * <p>{@code cash_ledger_entries} を経由しない —— 「未記入」の定義そのものが
     * 「まだそこに行が無い」ことなので、他の3本と違い PURCHASE_ONLY の EXISTS 対象には
     * ならない({@code MapperSqlScopeTest.testPurchaseMatrixMapperPurchaseScope} の対象外。
     * 専用の {@code testPurchaseMatrixPendingPurchasesScope} で口径を固定する)。</p>
     */
    @Select("SELECT s.id AS id, s.slip_no AS slip_no, s.customer_name AS customer_name, " +
            "s.plate_no AS plate_no, s.total_amount AS total_amount, " +
            "s.payment_method AS payment_method, " +
            "s.printed_at AS printed_at, s.version AS version " +
            "FROM slips s " +
            "WHERE s.status = 'PRINTED' " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND s.printed_at >= GREATEST(#{floor}, #{dateFrom}) " +
            "AND s.printed_at < (#{dateTo}::date + 1) " +
            "ORDER BY s.printed_at ASC")
    List<Map<String, Object>> findPendingPurchasesInRange(@Param("floor") LocalDate floor,
                                                           @Param("dateFrom") LocalDate dateFrom,
                                                           @Param("dateTo") LocalDate dateTo);

    /**
     * 品目 → カテゴリの対応表（第2便 ⑨）。列を「鉄類 / 銅類 / …」で束ねるための材料。
     *
     * <p><b>升目本体（{@link #findMatrixRows}）には category を足さない。</b> あれは1回の
     * リクエストで2回叩かれる最重要 SQL で、GROUP BY を1軸増やすと行数も merge の分岐も増える。
     * 対応表だけ別に引いて、解決は Service で1回やる。</p>
     *
     * <p>⚠️ <b>{@code slip_items.category} は V12 のスナップショット列。生きた
     * {@code products} への JOIN に戻してはいけない</b> —— 品目を改名した瞬間に過去の集計が
     * 崩れる（それが直したバグそのもの）。{@code MapperSqlScopeTest} の V12 系ガードが落ちる。</p>
     *
     * <p>⚠️ 旧行は category が NULL。既存の作法どおり {@code COALESCE(si.category,'未分類')}。
     * <b>'未分類' は「別の分類」ではなく「不明」</b>なので、解決規則（Service 側）で
     * 単純多数決に使わないこと。</p>
     */
    @Select("SELECT si.product_name AS product_name, " +
            "COALESCE(si.category, '未分類') AS category, " +
            "COALESCE(SUM(si.amount), 0) AS total_amount " +
            "FROM cash_ledger_entries cle " +
            "JOIN slip_items si ON si.slip_id = cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "  AND EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id " +
            "              AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND " + SlipTestScope.NOT_TEST_S + ") " +
            "  AND si.product_name IS NOT NULL " +
            "GROUP BY si.product_name, COALESCE(si.category, '未分類')")
    List<Map<String, Object>> findProductCategories(@Param("dateFrom") LocalDate dateFrom,
                                                     @Param("dateTo") LocalDate dateTo);

    /**
     * 仕入先別の集計（第2便 ⑧）。「誰にいくら払ったか」。
     *
     * <p>この SQL は<b>6つの決めごと</b>で出来ている。どれも外すと「それらしい嘘」を返す:</p>
     *
     * <ol>
     *   <li><b>外側の {@code slips} 別名は {@code sl}。{@code s} にしない。</b> 仕入の絞りの
     *       EXISTS が内側で {@code FROM slips s} を宣言するので、外側も {@code s} だと遮蔽が起きる。
     *       SQL としては動くが、{@code slips} にも {@code amount} / {@code payment_method} が
     *       在るため裸の列参照が曖昧になり、読んだ人が「この EXISTS は自己参照で無意味」と
     *       消しに来る経路も生む。</li>
     *   <li><b>金額・重量は {@code si} から取る。{@code SUM(cle.amount)} と書かない。</b>
     *       {@code cle.amount} は伝票合計なので、{@code slip_items} を JOIN した後に SUM すると
     *       <b>品目数だけ倍</b>になる（2品目の伝票が2倍）。しかも桁が飛ぶわけではなく
     *       「それらしい」数字になるので、目視では気づけない。</li>
     *   <li><b>件数は2種類を別々に返す。</b> {@code COUNT(DISTINCT cle.slip_id)} が伝票枚数、
     *       {@code COUNT(*)} が明細行数。升目側の「件」は明細行数なので、片方だけ返して
     *       「件」と名乗ると出納帳の件数と必ず食い違う。</li>
     *   <li><b>{@code si.product_name IS NOT NULL} を必ず付ける。</b> {@link #findMatrixRows} が
     *       同じ条件で落としているので、付けないと<b>仕入先の合計 Σ ≠ 升目の総計</b>になる。</li>
     *   <li><b>単価の分母は kg 明細だけ</b>（{@code FILTER}）。ただし品目単位の規則
     *       （単位が混在したら全部 null）とは<b>わざと違える</b> —— 仕入先は品目をまたぐので
     *       混在が常態であり、鉄を大量に納めた相手がタイヤ2本のせいで単価を失うのは損。
     *       代わりに {@code non_kg_line_count} を返して画面に「一部品目を除く」と言わせる。</li>
     *   <li><b>{@code is_sales_partner} を返す。</b> V19 の売り先フラグ付きは伝票が PURCHASE の
     *       まま升目に入っており、売りは1枚が大きいので<b>金額順で上位に来やすい</b>。
     *       印を付けないと「最大の仕入先が実は売り先だった」を見逃す。</li>
     * </ol>
     *
     * <p>⚠️ <b>{@code cle.customer_name} で GROUP BY してはいけない。</b> あれは控えの
     * スナップショットなので、改名・名寄せで同一相手が複数行に割れる（本番実測99件）。
     * {@code slips.customer_id} へ JOIN する（手本は {@code SlipMapper.aggregateCustomerContribution}）。
     * {@code customers} は LEFT JOIN —— INNER にすると顧客マスタ未登録の伝票が消える。</p>
     */
    @Select("SELECT sl.customer_id AS customer_id, " +
            "COALESCE(c.name, sl.customer_name) AS customer_name, " +
            // 集約する。GROUP BY へ足すより安全 —— フラグを束ねのキーにすると、
            // 名寄せ途中でフラグが食い違う瞬間に同じ相手が2行へ割れる
            "BOOL_OR(COALESCE(c.is_sales_partner, FALSE)) AS is_sales_partner, " +
            "COUNT(DISTINCT cle.slip_id) AS slip_count, " +
            "COUNT(*) AS line_count, " +
            "COALESCE(SUM(si.net_weight), 0) AS total_weight, " +
            "COALESCE(SUM(si.amount), 0) AS total_amount, " +
            "COALESCE(SUM(si.net_weight) FILTER (WHERE " + UnitSql.EFFECTIVE_UNIT + " = 'kg'), 0) AS kg_weight, " +
            "COALESCE(SUM(si.amount) FILTER (WHERE " + UnitSql.EFFECTIVE_UNIT + " = 'kg'), 0) AS kg_amount, " +
            "COUNT(*) FILTER (WHERE " + UnitSql.EFFECTIVE_UNIT + " <> 'kg') AS non_kg_line_count, " +
            "MAX(cle.entry_date) AS last_entry_date " +
            "FROM cash_ledger_entries cle " +
            "JOIN slips sl ON sl.id = cle.slip_id " +
            "LEFT JOIN customers c ON c.id = sl.customer_id " +
            "JOIN slip_items si ON si.slip_id = cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "  AND EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id " +
            "              AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND " + SlipTestScope.NOT_TEST_S + ") " +
            "  AND si.product_name IS NOT NULL " +
            "GROUP BY sl.customer_id, COALESCE(c.name, sl.customer_name) " +
            "ORDER BY total_amount DESC")
    List<Map<String, Object>> findSupplierSummary(@Param("dateFrom") LocalDate dateFrom,
                                                   @Param("dateTo") LocalDate dateTo);

    // 旧集計のNULL=kg・混合重量は互換用に残す。追加分析だけは記録時単位を区別する。
    String RECORDED_UNIT = UnitSql.EFFECTIVE_UNIT;
    String QUANTITY_TOTALS = "COALESCE(SUM(net_weight) FILTER (WHERE unit IS NOT NULL),0) AS quantity, " +
            "COUNT(*) FILTER (WHERE unit IS NULL AND COALESCE(net_weight,0) != 0) AS unknown_unit_rows, " +
            "COALESCE(SUM(amount) FILTER (WHERE unit IS NOT NULL AND COALESCE(net_weight,0) != 0),0) AS amount_with_quantity, " +
            "COALESCE(SUM(amount) FILTER (WHERE COALESCE(net_weight,0) = 0),0) AS zero_quantity_amount, " +
            "COALESCE(SUM(amount) FILTER (WHERE unit IS NULL AND COALESCE(net_weight,0) != 0),0) AS unknown_unit_amount ";

    /** 升目と同じ品名あり明細だけ。分類は既存の品目→分類解決をService側でそのまま使う。 */
    @Select("<script>WITH matrix_quantity_items AS (SELECT " +
            "<choose>" +
            "<when test='granularity == \"day\"'>cle.entry_date::text</when>" +
            "<when test='granularity == \"week\"'>date_trunc('week', cle.entry_date)::date::text</when>" +
            "<when test='granularity == \"month\"'>to_char(cle.entry_date, 'YYYY-MM')</when>" +
            "<otherwise>to_char(cle.entry_date, 'YYYY')</otherwise>" +
            "</choose> AS bucket, si.product_name, " + RECORDED_UNIT + " AS unit, si.net_weight, si.amount " +
            "FROM cash_ledger_entries cle JOIN slip_items si ON si.slip_id=cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            CashLedgerEntryMapper.PURCHASE_ONLY + "AND si.product_name IS NOT NULL) " +
            "SELECT bucket, product_name, unit, " + QUANTITY_TOTALS +
            "FROM matrix_quantity_items GROUP BY bucket, product_name, unit</script>")
    List<Map<String, Object>> findMatrixQuantityRows(@Param("dateFrom") LocalDate dateFrom,
                                                   @Param("dateTo") LocalDate dateTo,
                                                   @Param("granularity") String granularity);

    /** 顧客IDと現在名/控え名の元の組を保つ。同名の別顧客を混ぜない。 */
    @Select("WITH supplier_quantity_items AS (SELECT sl.customer_id, COALESCE(c.name,sl.customer_name) AS customer_name, " +
            RECORDED_UNIT + " AS unit, si.net_weight, si.amount " +
            "FROM cash_ledger_entries cle JOIN slips sl ON sl.id=cle.slip_id " +
            "LEFT JOIN customers c ON c.id=sl.customer_id JOIN slip_items si ON si.slip_id=cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            CashLedgerEntryMapper.PURCHASE_ONLY + "AND si.product_name IS NOT NULL) " +
            "SELECT customer_id, customer_name, unit, " + QUANTITY_TOTALS +
            "FROM supplier_quantity_items GROUP BY customer_id, customer_name, unit")
    List<Map<String, Object>> findSupplierQuantityRows(@Param("dateFrom") LocalDate dateFrom,
                                                     @Param("dateTo") LocalDate dateTo);

    /** 支払方法内訳は従来どおり品名未設定も含む。升目の母数へ無理に合わせない。 */
    @Select("WITH payment_quantity_items AS (SELECT COALESCE(cle.payment_method,'CASH') AS payment_method, " +
            RECORDED_UNIT + " AS unit, si.net_weight, si.amount " +
            "FROM cash_ledger_entries cle JOIN slip_items si ON si.slip_id=cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            CashLedgerEntryMapper.PURCHASE_ONLY + ") " +
            "SELECT payment_method, unit, " + QUANTITY_TOTALS +
            "FROM payment_quantity_items GROUP BY payment_method, unit")
    List<Map<String, Object>> findPaymentQuantityRows(@Param("dateFrom") LocalDate dateFrom,
                                                    @Param("dateTo") LocalDate dateTo);

    /** 升目クリックのドリルダウン: その期間・その品目の伝票明細一覧 */
    @Select("SELECT cle.id AS entry_id, cle.slip_id AS slip_id, cle.slip_no AS slip_no, " +
            "cle.customer_name AS customer_name, cle.entry_date AS entry_date, " +
            "cle.payment_method AS payment_method, " +
            "si.net_weight AS net_weight, si.amount AS amount, " + UnitSql.EFFECTIVE_UNIT + " AS unit, " + UnitSql.EFFECTIVE_UNIT + " AS recorded_unit " +
            "FROM cash_ledger_entries cle " +
            "JOIN slip_items si ON si.slip_id = cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "  AND si.product_name = #{productName} " +
            "  AND EXISTS (SELECT 1 FROM slips s WHERE s.id = cle.slip_id " +
            "              AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' AND " + SlipTestScope.NOT_TEST_S + ") " +
            "ORDER BY cle.confirmed_at")
    List<Map<String, Object>> findCellSlips(@Param("dateFrom") LocalDate dateFrom,
                                             @Param("dateTo") LocalDate dateTo,
                                             @Param("productName") String productName);
}
