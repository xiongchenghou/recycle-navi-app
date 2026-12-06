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
 * 出納帳の統計区が要る集計SQL（第二批 Step7）。
 *
 * <h2>なぜ BaseMapper を継承しないのか</h2>
 * <p>このマッパーは<b>読むだけ</b>。継承すれば insert/update/delete が生えてしまう —
 * ここは集計専用で、書き込みの入口がそもそも要らない。先例: {@link SalesRecordMapper}。</p>
 *
 * <h2>口径の錨（最重要・2026-08-22 改訂）</h2>
 * <p>錨は {@code cash_ledger_entries} ＋ <b>「その伝票が仕入であること」</b>。</p>
 *
 * <p>⚠️ <b>以前ここには「行が在る＝PURCHASE・非VOID・記入済み だから slip_type の条件は要らない」
 * と書いてあった。その前提は本番で崩れていた。</b> 記帳の SALE ガードは<i>書き込み時</i>にしか
 * 働かないのに、ガードが見ている {@code slips.slip_type} は
 * {@code SlipService.updateExistingFromVba} が Excel の再 push のたびに
 * {@code customers.is_sales_partner} から引き直す。V19（2026-08-02）で買主フラグを立てた後、
 * 既に記帳済みの伝票が売りへ反転し、<b>出納帳の行だけが残った</b>。
 * だから {@code slip_type} の条件は<b>書く</b>。</p>
 *
 * <p>いっぽう status・VOID の条件は<b>引き続き書かない</b>。取消（出納帳から外す）は
 * 物理削除＋FK CASCADE＋{@code uk_ledger_slip} UNIQUE なので「行が在る＝非VOID・記入済み」は
 * <b>今も成立している</b>（{@code batchVoid} は先に {@code cancelLedgerBySlipId} を呼ぶ）。
 * 崩れていたのは売買区分だけ。一度に2つ変えると、次に崩れたとき原因が特定できない。</p>
 *
 * <p>述語は {@link CashLedgerEntryMapper#PURCHASE_ONLY} をそのまま借りる —— 8 本が
 * 1 文字も違わない同じ EXISTS を持つので、テスト定数 1 個で全部を守れる。
 * JOIN にしないのは {@code slips} にも {@code payment_method} 列があり、
 * 外側の裸の列参照が曖昧になるため（詳細は借り先の Javadoc）。</p>
 */
@Mapper
public interface LedgerAnalyticsMapper {

    /**
     * 品目別集計。件数のみだった前端の暫定表示を実数（重量・金額・加重平均単価）に
     * 差し替えるための本体。
     *
     * <p>{@code slip_ids} はカンマ区切りの文字列（PostgreSQL 配列型は本プロジェクトに
     * 前例が無く、JDBC 側の型変換を新たに持ち込むリスクがあるため {@code string_agg} で
     * 済ませる）。前端の連動絞込みが「品目名の文字列一致」ではなく「伝票IDの完全一致」で
     * 判定できるようにするためのもの（「銅」が「銅線」に誤って一致する事故を防ぐ）。</p>
     *
     * <p>{@code unit} は {@code product_name} と<b>組</b>で GROUP BY する。タイヤ（本）と
     * それ以外（kg）が同じ品名で混在することは想定していないが、混在した場合に
     * 単位の違う重量を足し合わせて「円/kg」を捏造するよりは、2行に分けて出すほうが安全。</p>
     */
    @Select("SELECT si.product_name AS product_name, " +
            "" + UnitSql.EFFECTIVE_UNIT + " AS unit, " +
            "COUNT(*) AS line_count, " +
            "COALESCE(SUM(si.net_weight), 0) AS total_weight, " +
            "COALESCE(SUM(si.amount), 0) AS total_amount, " +
            "string_agg(DISTINCT cle.slip_id::text, ',') AS slip_ids " +
            "FROM cash_ledger_entries cle " +
            "JOIN slip_items si ON si.slip_id = cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            CashLedgerEntryMapper.PURCHASE_ONLY +
            "AND si.product_name IS NOT NULL " +
            "GROUP BY si.product_name, " + UnitSql.EFFECTIVE_UNIT + " " +
            "ORDER BY total_amount DESC")
    List<Map<String, Object>> findProductSummary(@Param("dateFrom") LocalDate dateFrom,
                                                  @Param("dateTo") LocalDate dateTo);

    // 現金計算とは別の分析専用SQL。母数は上の品目一覧と同じ記帳行＋PURCHASE_ONLY。
    // status条件は加えない。旧 unit='kg' の行に含まれたNULLも確認済kgへ変換しない。
    String QUANTITY_SOURCE = "WITH ledger_quantity_items AS (SELECT si.product_name, " +
            "COALESCE(" + UnitSql.EFFECTIVE_UNIT + ",'kg') AS legacy_unit, " +
            UnitSql.EFFECTIVE_UNIT + " AS unit, " +
            "si.net_weight, si.amount, si.id AS item_id, sl.total_net_weight AS header_net_weight " +
            "FROM cash_ledger_entries cle JOIN slips sl ON sl.id=cle.slip_id " +
            "LEFT JOIN slip_items si ON si.slip_id=cle.slip_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            CashLedgerEntryMapper.PURCHASE_ONLY + ") ";
    String QUANTITY_TOTALS = "COALESCE(SUM(net_weight) FILTER (WHERE unit IS NOT NULL),0) AS quantity, " +
            "COUNT(*) FILTER (WHERE item_id IS NOT NULL AND unit IS NULL AND COALESCE(net_weight,0) <> 0) AS unknown_unit_rows, " +
            "COUNT(*) FILTER (WHERE item_id IS NULL AND COALESCE(header_net_weight,0) <> 0) AS missing_detail_slips, " +
            "COALESCE(SUM(amount) FILTER (WHERE unit IS NOT NULL AND COALESCE(net_weight,0) <> 0),0) AS amount_with_quantity, " +
            "COALESCE(SUM(amount) FILTER (WHERE item_id IS NOT NULL AND COALESCE(net_weight,0) = 0),0) AS zero_quantity_amount, " +
            "COALESCE(SUM(amount) FILTER (WHERE unit IS NULL AND COALESCE(net_weight,0) <> 0),0) AS unknown_unit_amount ";

    /** 品名未設定の明細も含める。明細が無い非ゼロ数量の伝票は別の警告件数で返す。 */
    @Select(QUANTITY_SOURCE + "SELECT unit, " + QUANTITY_TOTALS +
            "FROM ledger_quantity_items GROUP BY unit")
    List<Map<String, Object>> findQuantitySummary(@Param("dateFrom") LocalDate dateFrom,
                                                 @Param("dateTo") LocalDate dateTo);

    /** 従来の品名＋COALESCE(unit,'kg')行の中を、実際の記録時単位でさらに分ける。 */
    @Select(QUANTITY_SOURCE + "SELECT product_name, legacy_unit, unit, " + QUANTITY_TOTALS +
            "FROM ledger_quantity_items WHERE product_name IS NOT NULL " +
            "GROUP BY product_name, legacy_unit, unit")
    List<Map<String, Object>> findProductQuantityAnalysis(@Param("dateFrom") LocalDate dateFrom,
                                                         @Param("dateTo") LocalDate dateTo);

    /**
     * 日別合計（毎日の推移・曜日別統計の元データ）。
     *
     * <p>⚠️ <b>{@link com.scrapmetalrecycling.service.CashManagementService#getLedgerEntriesByRange}
     * を90日窓に使い回さない。</b> あちらは {@code enrichLedgerSequences} で
     * {@code selectBatchIds} + {@code findDaySequences} + {@code findBySlipIds} を追加で走らせる —
     * 曜日別統計は日付・件数・現金/非現金の内訳だけで足りるのに、
     * 摘要や通番まで持ってくるのは無駄な負担（計画書の関鍵陷阱⑧）。</p>
     */
    @Select("SELECT entry_date, " +
            "COUNT(*) AS count, " +
            "COALESCE(SUM(amount) FILTER (WHERE COALESCE(payment_method,'CASH') = 'CASH'), 0) AS cash_out, " +
            "COALESCE(SUM(amount) FILTER (WHERE COALESCE(payment_method,'CASH') <> 'CASH'), 0) AS non_cash_out " +
            "FROM cash_ledger_entries cle " +
            "WHERE entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            CashLedgerEntryMapper.PURCHASE_ONLY +
            "GROUP BY entry_date " +
            "ORDER BY entry_date")
    List<Map<String, Object>> findDailyTotals(@Param("dateFrom") LocalDate dateFrom,
                                               @Param("dateTo") LocalDate dateTo);

    /**
     * 出納帳に居てはいけない/居るのが怪しい行（2026-08-22）。
     *
     * <p>上の 2 本と {@link CashLedgerEntryMapper} が仕入だけを返すようになったので、
     * 外れた行は<b>誰の目にも触れなくなる</b>。行そのものは残り、{@code uk_ledger_slip} も
     * 在庫入庫も買掛金も抱えたままなので、<b>数えずに隠すのは元のバグより悪い</b>。
     * これはその行を人へ戻すための窓。</p>
     *
     * <p>拾うのは 2 種類:</p>
     * <ol>
     *   <li>伝票が既に <b>SALE</b> — この行はそもそも存在してはいけない（VBA 反転の残骸）</li>
     *   <li>伝票は PURCHASE だが相手が <b>売り先フラグ付き</b> — 要人手確認。
     *       <b>自動で直さない</b>（いつも売る相手から一回買うこともある）</li>
     * </ol>
     *
     * <p>{@code customers} は LEFT JOIN — 顧客未登録の伝票（{@code customer_id IS NULL}）を
     * 落とすと、①の残骸のうち顧客が引けないものが窓から消える。</p>
     */
    @Select("SELECT cle.id AS entry_id, cle.entry_date AS entry_date, cle.slip_id AS slip_id, " +
            "cle.slip_no AS slip_no, cle.customer_name AS customer_name, cle.amount AS amount, " +
            "cle.payment_method AS payment_method, " +
            "COALESCE(s.slip_type,'PURCHASE') AS slip_type, s.version AS slip_version, " +
            "COALESCE(c.is_sales_partner, FALSE) AS customer_sales_partner " +
            "FROM cash_ledger_entries cle " +
            "JOIN slips s ON s.id = cle.slip_id " +
            "LEFT JOIN customers c ON c.id = s.customer_id " +
            "WHERE cle.entry_date BETWEEN #{dateFrom} AND #{dateTo} " +
            "AND (COALESCE(s.slip_type,'PURCHASE') = 'SALE' OR COALESCE(c.is_sales_partner, FALSE)) " +
            "ORDER BY cle.entry_date DESC, cle.slip_no DESC")
    List<Map<String, Object>> findMisfiled(@Param("dateFrom") LocalDate dateFrom,
                                            @Param("dateTo") LocalDate dateTo);

    /**
     * まだ出納帳に届いていない・届いたら {@link #findMisfiled} と同じ形の事故になる伝票（2026-08-22）。
     *
     * <p>大王が本番で見つけた実例: 北村金属・富山繫・西田金属（V19 の売り先フラグ付き）の
     * 伝票が印刷済みのまま 84〜115 日も未記入で残っていた。この 8 枚は<b>いま</b>は
     * {@code slip_type='PURCHASE'} だが、それは創建後 Excel から一度も再送されていないから
     * そう見えているだけ —— もし今後 1 回でも {@code SlipService.updateExistingFromVba} が
     * この行を再送すれば、{@code resolveSlipType} が売り先フラグから自動で SALE へ判定し直す
     * （2026-08-22 に足した凍結は<b>記帳済み</b>の伝票しか守らない。この行はまだ status=PRINTED
     * ＝記帳前なので対象外）。つまり誰かが「確認入帳」を押した瞬間に、また同じ形の事故を
     * 作れる状態のまま転がっている。数えて人へ返す窓をここにも置く。</p>
     *
     * <p>{@link #findMisfiled} と違い<b>出納帳の選択期間を取らない</b> —— 出納帳の月選択に
     * 連動させると、選んでいる月の外にある古い伝票が見えなくなり、先出しする意味が無くなる。
     * 「印刷済み・日をまたいで未記入」帯（{@code LedgerPendingList}）と同じ「現在時点の
     * 残骸を全部出す」姿勢。</p>
     *
     * <p>⚠️ <b>ただし floor は要る。</b> その帯（{@code useLedgerStats.ts} の {@code pending}
     * 実装コメント）が既に実測している通り、2024-05〜2026-03 は Excel 時代の一括移行データが
     * 毎月700〜1600件、全行 {@code status='PRINTED'} のまま永久に記帳されない状態で入っている。
     * floor を付けないと、たまたま売り先フラグ付き客先の移行データが混ざった瞬間、
     * 大王が実際に見つけた8枚の「先出し」が数百件の移行ノイズに埋もれる —— 先出しする意味が無い。
     * 同じ {@code app.cash.pending-floor-date} の境界をパラメータで受け取る。</p>
     *
     * <p>INNER JOIN でよい —— 客先が引けない伝票はこの判定自体ができない。</p>
     */
    @Select("SELECT s.id AS slip_id, s.slip_no AS slip_no, s.customer_name AS customer_name, " +
            "s.total_amount AS amount, s.payment_method AS payment_method, " +
            "s.printed_at AS printed_at, s.version AS slip_version " +
            "FROM slips s JOIN customers c ON c.id = s.customer_id " +
            "WHERE s.status = 'PRINTED' " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND c.is_sales_partner = TRUE " +
            "AND s.printed_at >= #{floor} " +
            "ORDER BY s.printed_at ASC")
    List<Map<String, Object>> findUnconfirmedSalesPartnerPurchases(@Param("floor") LocalDate floor);

    /**
     * 印刷済み・出納帳未記入の伝票（未記入帯の母数）。
     *
     * <p>前端 {@code useLedgerStats.ts} が {@code /slips/search}（status=PRINTED +
     * dateFrom='2026-04-01' 硬編碼）で代用していたのを後端の専用窓にしたもの。
     * floor（Excel 一括移行データの崖 — 上の {@link #findUnconfirmedSalesPartnerPurchases}
     * の Javadoc 参照）は SQL に焼き込まず {@code app.cash.pending-floor-date} から
     * パラメータで渡す。売り先の未記入一覧にも同じ設定を使う。</p>
     *
     * <p>{@code nonCashOnly} は「現金以外だけ見たい」画面向けの絞り
     * （現金は印刷の瞬間に金が出るので即記帳が普通、月結・振込は後日まとめて記帳が普通）。
     * 口径は記帳分流と同じ {@code COALESCE(payment_method,'CASH')}。</p>
     */
    @Select("SELECT s.id AS id, s.slip_no AS slip_no, s.customer_name AS customer_name, " +
            "s.plate_no AS plate_no, s.total_amount AS total_amount, " +
            "s.payment_method AS payment_method, s.status AS status, " +
            "COALESCE(s.slip_type,'PURCHASE') AS slip_type, " +
            "s.printed_at AS printed_at, s.version AS version, s.transaction_date AS transaction_date, " +
            // Excel(VBA) 同期で作られた伝票か（一覧の「Excel／Web」札）。印は vba_sync_logs の CREATED（source=excel-vba）。
            // 読むだけ — 伝票・出納帳・同期ログのどれにも書かない
            "EXISTS (SELECT 1 FROM vba_sync_logs l WHERE l.slip_no = s.slip_no AND l.status = 'CREATED' " +
            "AND l.source = 'excel-vba') AS from_excel " +
            "FROM slips s " +
            "WHERE s.status = 'PRINTED' " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            // テスト伝票は「記入すべき未記入」ではない（出納帳はテストを除く: V123 の列注釈）。V123 より前の単は is_test=FALSE の一律
            "AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND s.printed_at >= #{floor} " +
            "AND (#{nonCashOnly} = FALSE OR COALESCE(s.payment_method,'CASH') <> 'CASH') " +
            // 後日払いは「払った日」に「未払い一覧」から入るので、ここ（未記入の催促）には出さない（大王 2026-09-27）
            "AND COALESCE(s.payment_method,'CASH') <> 'PAY_LATER' " +
            "ORDER BY s.printed_at ASC")
    List<Map<String, Object>> findPendingPrintedPurchases(@Param("floor") LocalDate floor,
                                                           @Param("nonCashOnly") boolean nonCashOnly);
}
