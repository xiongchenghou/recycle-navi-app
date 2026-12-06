package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.NewCustomerSql;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.baomidou.mybatisplus.core.toolkit.Constants;
import com.scrapmetalrecycling.util.SlipIdEvidenceSql;
import com.scrapmetalrecycling.util.SlipSearchSql;
import com.scrapmetalrecycling.util.SlipSequenceSql;
import com.scrapmetalrecycling.util.SlipTestScope;
import com.scrapmetalrecycling.util.UnitSql;
import com.scrapmetalrecycling.util.VbaOriginSql;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.Slip;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Mapper
public interface SlipMapper extends BaseMapper<Slip> {

    /** Serializes ledger projection and explicit cash-handover decisions for one slip. */
    @Select("SELECT * FROM slips WHERE id = #{id} FOR UPDATE")
    Slip selectByIdForUpdate(@Param("id") Long id);

    /**
     * 紙が出た伝票か（状態＋印刷の控え）。🔴 状態は後から SAVED へ戻せるので控えも見る。
     * 「署名を解く」「元へ戻すときの自動の作廃」の両方がこの 1 文を使う（書き写さない）
     */
    String PAPER_OUT = "(status NOT IN ('SAVED','VOID') OR EXISTS(SELECT 1 FROM slip_print_snapshots p WHERE p.slip_id=slips.id))";

    /** 紙が出ていればその伝票番号、出ていなければ null */
    @Select("SELECT slip_no FROM slips WHERE id = #{id} AND " + PAPER_OUT)
    Integer findSlipNoIfPaperOut(@Param("id") Long id);

    @Select("SELECT MAX(slip_no) FROM slips")
    Integer findMaxSlipNo();

    @Select("SELECT nextval('slip_no_seq')")
    @Options(useCache = false, flushCache = Options.FlushCachePolicy.TRUE)
    Integer nextSlipNo();

    @Select("SELECT last_value FROM slip_no_seq")
    Integer getCurrentSlipNo();

    /**
     * この伝票を印刷した記録が在るか（PRINT の監査・成功の印刷記録・受理された代理印刷）。
     * 印刷取消で printed_at が消えても残る側。Excel の伝票はここに無いので {@code SlipDeletionRule} が列も見る。
     */
    @Select("SELECT EXISTS (SELECT 1 FROM slip_audit_log WHERE slip_id = #{id} AND action = 'PRINT') "
            + "OR EXISTS (SELECT 1 FROM print_logs WHERE slip_id = #{id} AND result = 'SUCCESS') "
            + "OR EXISTS (SELECT 1 FROM slip_agent_print_jobs WHERE status = 'ACCEPTED' AND #{id} = ANY(slip_ids))")
    boolean hasPrintRecord(@Param("id") Long id);

    @Select("SELECT * FROM slips WHERE CAST(transaction_date AS DATE) = CURRENT_DATE AND COALESCE(status,'SAVED') != 'VOID' ORDER BY transaction_date DESC")
    List<Slip> findTodaySlips();

    /**
     * 同じ車番で、その業務日（JST）にもう印刷した Web の伝票（外場タブの黄帯・大王 2026-10-20）。新しい順に 20 枚まで。
     * 作廃・未印刷（下書き）・テストの回・Excel（VBA）由来（大王「Vba已经彻底作废了」）・続き伝票の 2 枚目以降は数えない。
     * 日付の境は呼び手が JST で渡す（{@code CURRENT_DATE} は DB の時区＝本番 UTC なので使わない）
     */
    @Select("SELECT * FROM slips WHERE plate_no = #{plateNo} AND transaction_date >= #{dateFrom} AND transaction_date < #{dateTo}"
            + " AND printed_at IS NOT NULL AND COALESCE(status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST
            + " AND continuation_of_slip_id IS NULL AND NOT " + VbaOriginSql.CREATED_EXISTS
            + " ORDER BY printed_at DESC, id DESC LIMIT 20")
    List<Slip> findPrintedByPlateBetween(@Param("plateNo") String plateNo,
                                         @Param("dateFrom") LocalDateTime dateFrom, @Param("dateTo") LocalDateTime dateTo);

    @Select("SELECT * FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND COALESCE(status,'SAVED') != 'VOID' ORDER BY transaction_date DESC")
    List<Slip> findByDateRange(@Param("dateFrom") LocalDateTime dateFrom, @Param("dateTo") LocalDateTime dateTo);

    @Select("<script>" +
            "SELECT * FROM slips WHERE " +
            "<if test='customerName != null and customerName != \"\"'>" +
            "UPPER(customer_name) LIKE UPPER(CONCAT('%', #{customerName}, '%')) AND " +
            "</if>" +
            "<if test='plateNo != null and plateNo != \"\"'>" +
            "plate_no = #{plateNo} AND " +
            "</if>" +
            "transaction_date &gt;= #{dateFrom} AND transaction_date &lt; #{dateTo} " +
            "AND COALESCE(status,'SAVED') != 'VOID' " +
            "ORDER BY transaction_date DESC" +
            "</script>")
    List<Slip> searchSlips(@Param("customerName") String customerName,
                           @Param("plateNo") String plateNo,
                           @Param("dateFrom") LocalDateTime dateFrom,
                           @Param("dateTo") LocalDateTime dateTo);

    @Select("SELECT * FROM slips WHERE customer_name = #{customerName} AND transaction_date >= #{dayStart} AND transaction_date < #{dayEnd} AND total_amount = #{amount} AND COALESCE(status,'SAVED') != 'VOID'")
    List<Slip> findDuplicateCandidates(@Param("customerName") String customerName, @Param("dayStart") LocalDateTime dayStart, @Param("dayEnd") LocalDateTime dayEnd, @Param("amount") BigDecimal amount);

    // ステータス一括マイグレーション（初回起動時に既存データを修正）
    @Update("UPDATE slips SET status = 'LEDGER_CONFIRMED', ledger_confirmed_at = " +
            "(SELECT confirmed_at FROM cash_ledger_entries WHERE cash_ledger_entries.slip_id = slips.id LIMIT 1) " +
            "WHERE status IS NULL AND id IN (SELECT slip_id FROM cash_ledger_entries)")
    int migrateLedgerConfirmedStatuses();

    @Update("UPDATE slips SET status = 'SAVED' WHERE status IS NULL")
    int migrateDefaultStatuses();

    // ===== 集計クエリ (Dashboard V2 パフォーマンス最適化) =====

    @Select("SELECT COUNT(*) as slip_count, COALESCE(SUM(total_amount), 0) as total_amount, " +
            "COALESCE(SUM(total_net_weight), 0) as total_weight " +
            "FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "AND COALESCE(slip_type,'PURCHASE') = 'PURCHASE'")
    Map<String, Object> aggregateSummary(@Param("dateFrom") LocalDateTime dateFrom,
                                          @Param("dateTo") LocalDateTime dateTo);

    /** 計上済み SALE の合計金額 — V48 以降は印刷状態でなく sale_confirmed_at を見る。 */
    @Select("SELECT COALESCE(SUM(total_amount), 0) " +
            "FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND COALESCE(status,'SAVED') != 'VOID' AND " + SlipTestScope.NOT_TEST + " " +
            "AND COALESCE(slip_type,'PURCHASE') = 'SALE' AND sale_confirmed_at IS NOT NULL")
    BigDecimal aggregateSaleAmount(@Param("dateFrom") LocalDateTime dateFrom,
                                    @Param("dateTo") LocalDateTime dateTo);

    @Select("SELECT CAST(transaction_date AS DATE) as tx_date, COUNT(*) as slip_count, " +
            "COALESCE(SUM(total_amount), 0) as total_amount, " +
            "COALESCE(SUM(total_net_weight), 0) as total_weight " +
            "FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "AND COALESCE(slip_type,'PURCHASE') = 'PURCHASE' " +
            "GROUP BY CAST(transaction_date AS DATE) ORDER BY tx_date")
    List<Map<String, Object>> aggregateDailyTrend(@Param("dateFrom") LocalDateTime dateFrom,
                                                    @Param("dateTo") LocalDateTime dateTo);

    @Select("SELECT EXTRACT(HOUR FROM transaction_date)::int as hour, COUNT(*) as slip_count, " +
            "COALESCE(SUM(total_amount), 0) as total_amount " +
            "FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST + " " +
            "GROUP BY EXTRACT(HOUR FROM transaction_date) ORDER BY hour")
    List<Map<String, Object>> aggregateHourlyActivity(@Param("dateFrom") LocalDateTime dateFrom,
                                                       @Param("dateTo") LocalDateTime dateTo);

    /**
     * 状態（保存/印刷/記帳）の内訳。<b>仕入と売鉄の両方を数える</b>。
     *
     * <p>これは「まだ印刷していない伝票が何枚あるか」という現場の作業残の数で、
     * 買いも売りも同じように処理が要るので合算が正しい。</p>
     *
     * <p>ただし<b>隣に並ぶ「仕入 N件」は仕入だけ</b>で、口径の違う数が並ぶ。
     * オーナーが「仕入合計は売鉄と合算では？」と疑ったのは、実はこの並びが原因だった
     * （保存+印刷+記帳 が ちょうど 仕入+売鉄 と一致していた）。
     * <b>画面側でこれが全体の数であることを明示すること。</b></p>
     */
    @Select("SELECT COALESCE(status, 'SAVED') as status, COUNT(*) as cnt " +
            "FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND COALESCE(status,'SAVED') != 'VOID' AND " + SlipTestScope.NOT_TEST + " " +
            "GROUP BY COALESCE(status, 'SAVED')")
    List<Map<String, Object>> aggregateStatusSummary(@Param("dateFrom") LocalDateTime dateFrom,
                                                      @Param("dateTo") LocalDateTime dateTo);

    /**
     * 首页「未処理」の片方: 印刷したが出納帳へ記入していない買取（作廃・テストを除く）。
     * 販売は印刷で完了（09-26 裁定）なので数えない。後日払い（PAY_LATER）は払った日に記入されるので、
     * 印刷済みのまま「後日払い」の行に出る —— ここでは数えない（二重に数えない・1.0 経由 Q1 推荐）。
     */
    @Select("SELECT COUNT(*) FROM slips WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} " +
            "AND status = 'PRINTED' AND COALESCE(slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND COALESCE(payment_method,'CASH') <> 'PAY_LATER' AND " + SlipTestScope.NOT_TEST)
    int countPrintedUnrecordedPurchase(@Param("dateFrom") LocalDateTime dateFrom,
                                       @Param("dateTo") LocalDateTime dateTo);

    /**
     * SALE(売鉄)伝票の件数 — 仕入と並べて別掲するため。
     * 金額側の相方は {@link #aggregateSaleAmount}。計上済み SALE・VOID 除外の口径を揃える。
     */
    @Select("SELECT COUNT(*) FROM slips " +
            "WHERE transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} " +
            "AND COALESCE(status,'SAVED') != 'VOID' AND " + SlipTestScope.NOT_TEST + " " +
            "AND COALESCE(slip_type,'PURCHASE') = 'SALE' AND sale_confirmed_at IS NOT NULL")
    Long aggregateSaleCount(@Param("dateFrom") LocalDateTime dateFrom,
                            @Param("dateTo") LocalDateTime dateTo);

    /**
     * 指定された車番リストについて、各車番の最初の伝票番号を取得する。
     * 新規顧客判定に使用（伝票番号が最小 = 初回取引）。
     */
    @Select("<script>" +
            "SELECT plate_no, MIN(slip_no) as first_slip_no " +
            "FROM slips " +
            "WHERE plate_no IN " +
            "<foreach item='pn' collection='plateNos' open='(' separator=',' close=')'>" +
            "#{pn}" +
            "</foreach> " +
            "AND COALESCE(status,'SAVED') != 'VOID' " +
            "GROUP BY plate_no" +
            "</script>")
    List<Map<String, Object>> findFirstSlipNoByPlateNos(@Param("plateNos") List<String> plateNos);

    /**
     * 取引先ランキング（ダッシュボード用）。
     *
     * <h2>束ねる単位は customer_id（2026-08-12 大王の裁定）</h2>
     * <p>以前は控え名（{@code slips.customer_name}）で GROUP BY していたため、
     * <b>顧客が改名するたび・名寄せするたびに同じ相手が 2 行に割れていた</b>。
     * 控えは「取引時点の記録」であって同一人物の識別子ではない。
     * 実測（本番同等データ）で 99 件が既に割れていた —
     * 富山繫/富山繁、jump-2 / JUMP-2 /（同）JUMP-2 のような具合。</p>
     *
     * <p>表示名はマスタの<b>現在名</b>。控え名を出すと、同じ id の中でどの表記を
     * 代表にするかという答えの無い問いが生まれる。</p>
     *
     * <p>customer_id が NULL の伝票（実測 1,213 / 35,621）は id で束ねられないので、
     * 従来どおり控え名で束ねる。GROUP BY に id と名前の両方を置くと、
     * id 有りは id ごと（名前はマスタ名で一定）、id 無しは名前ごとに分かれる。</p>
     */
    @Select("SELECT COALESCE(c.name, s.customer_name) as customer_name, " +
            "MIN(s.plate_no) as plate_no, COUNT(*) as slip_count, " +
            "COALESCE(SUM(s.total_amount), 0) as total_amount " +
            "FROM slips s LEFT JOIN customers c ON c.id = s.customer_id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND COALESCE(c.name, s.customer_name) IS NOT NULL " +
            "AND COALESCE(c.name, s.customer_name) != '' " +
            "GROUP BY s.customer_id, COALESCE(c.name, s.customer_name) " +
            "ORDER BY total_amount DESC LIMIT #{lim}")
    List<Map<String, Object>> aggregateTopCustomers(@Param("dateFrom") LocalDateTime dateFrom,
                                                     @Param("dateTo") LocalDateTime dateTo,
                                                     @Param("lim") int lim);

    /**
     * 顧客貢献度ランキング（Reports用）。
     * 口径: PURCHASE のみ・VOID除外。金額/伝票数/総重量を顧客単位で集計。
     * 束ね方は {@link #aggregateTopCustomers} と同じ（customer_id、無い行は控え名）。
     * <b>2つのランキングで束ね方がズレると、同じ相手の順位が画面ごとに変わる。</b>
     */
    @Select("SELECT s.customer_id, COALESCE(c.name, s.customer_name) as customer_name, " +
            "MIN(s.plate_no) as plate_no, COUNT(*) as slip_count, " +
            "COALESCE(SUM(s.total_amount), 0) as total_amount, " +
            "COALESCE(SUM(s.total_net_weight), 0) as total_weight " +
            "FROM slips s LEFT JOIN customers c ON c.id = s.customer_id " +
            "WHERE s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND COALESCE(s.status,'SAVED') NOT IN ('VOID','SAVED') AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND COALESCE(s.slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND COALESCE(c.name, s.customer_name) IS NOT NULL " +
            "AND COALESCE(c.name, s.customer_name) != '' " +
            "GROUP BY s.customer_id, COALESCE(c.name, s.customer_name) " +
            "ORDER BY total_amount DESC LIMIT #{lim}")
    List<Map<String, Object>> aggregateCustomerContribution(@Param("dateFrom") LocalDateTime dateFrom,
                                                             @Param("dateTo") LocalDateTime dateTo,
                                                             @Param("lim") int lim);

    // ===== 税理士月次報告（F2） =====

    /**
     * 税理士CSV「仕入記録」の行ソース: PURCHASE伝票を対象月（半開区間）から
     * 取引日昇順・同日内はid昇順で取得する。
     * VOID（作廃）も含めて返す — 作廃仕入一覧CSV・件数集計に必要なため、
     * 仕入記録本体への採否は Service 層で status!='VOID' フィルターする。
     */
    @Select("SELECT * FROM slips WHERE COALESCE(slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND transaction_date >= #{dateFrom} AND transaction_date < #{dateTo} AND " + SlipTestScope.NOT_TEST + " " +
            "ORDER BY transaction_date, id")
    List<Slip> findPurchaseInRangeForTaxReport(@Param("dateFrom") LocalDateTime dateFrom,
                                               @Param("dateTo") LocalDateTime dateTo);

    /**
     * プリフライト検査12（売上の取りこぼし）: 対象月の SALE 伝票のうち、
     * **派生出荷を持たないもの**を取引日昇順で返す。
     *
     * <p>税理士CSV「売上記録」の行ソースは shipments × shipment_items だけで、
     * slips へのフォールバックが無い。したがって派生出荷が無い売鉄は、
     * 伝票が存在していても申告売上のどこにも現れない。
     * 実際に本番では AR チェーン投入前の売鉄 619 枚がこれに当たり、
     * 生成済みレポート8件すべての売上記録CSVがヘッダのみ（0行）だった。
     * 気づく仕組みが無かったのが問題なので、ここで検出できるようにする。</p>
     */
    @Select("SELECT s.* FROM slips s WHERE COALESCE(s.slip_type,'PURCHASE') = 'SALE' " +
            "AND COALESCE(s.status,'SAVED') != 'VOID' AND " + SlipTestScope.NOT_TEST_S + " " +
            "AND s.transaction_date >= #{dateFrom} AND s.transaction_date < #{dateTo} " +
            "AND NOT EXISTS (SELECT 1 FROM shipments sh WHERE sh.slip_id = s.id " +
            "                AND COALESCE(sh.status,'') != 'voided') " +
            "ORDER BY s.transaction_date, s.id")
    List<Slip> findSaleSlipsWithoutShipment(@Param("dateFrom") LocalDateTime dateFrom,
                                            @Param("dateTo") LocalDateTime dateTo);

    /**
     * プリフライト検査2（異常年・未来日付）: 対象月と同じ「月」だが年が対象年より
     * 未来の PURCHASE 伝票のうち、対象期間の周辺（対象月初から2ヶ月未満）に
     * **作成**された行だけを検出する（実物サンプルの 2027年6月2日 型の誤入力 =
     * 2026年6月中に入力された年typo）。
     * 過去年の同月データは正当な履歴のため対象外。
     * 対象期間の締め後に作成された行（例: 翌年6月に正当に入力された翌年データ）も
     * 対象外 — これが無いと1年後に正当な翌年データが過去月の再生成を永久ブロックする。
     * created_at が NULL の行は判定不能のため安全側（異常扱い）に倒す。
     */
    @Select("SELECT * FROM slips WHERE COALESCE(status,'SAVED') != 'VOID' AND " + SlipTestScope.NOT_TEST + " " +
            "AND COALESCE(slip_type,'PURCHASE') = 'PURCHASE' " +
            "AND EXTRACT(MONTH FROM transaction_date) = #{month} " +
            "AND EXTRACT(YEAR FROM transaction_date) > #{year} " +
            "AND (created_at IS NULL OR created_at < make_date(#{year}, #{month}, 1) + INTERVAL '2 months')")
    List<Slip> findFutureYearAnomalies(@Param("year") int year, @Param("month") int month);

    /**
     * 当日序号（取引履歴表示用）: <b>渡された日の</b>各伝票が「その取引日の何件目か」。
     * VOID は採番に参加しない（枠外 — 表示は「—」）。順序は slip_no（開単順）。
     *
     * <h3>なぜ「日の集合」で、期間の端から端まででは駄目なのか</h3>
     * <p>旧口径は<b>ページ内の最小日〜最大日</b>を一続きの窓にしていた。日付順に並んでいる
     * 限りその窓は 1〜2 日だが、金額降順や伝票No順にすると 20 行が何年にも散らばるので、
     * 窓が<b>実質テーブル全体</b>になる。しかも翻ページのたびに毎回。</p>
     *
     * <p>実測（2026-09-16、退避スキーマ 37,336 行・索引なし）: 一続きの窓は
     * Seq Scan 37,292 行 → Sort 3,269kB → WindowAgg で <b>27.4ms/ページ</b>。
     * 日の集合（OR の範囲）へ変えると PostgreSQL が {@code BitmapOr} で
     * {@code idx_slip_date} を日ごとに引き、同じ 3 日ぶんで <b>0.23ms</b>。</p>
     *
     * <p>⚠️ <b>日付で JOIN する形にはしないこと。</b> 同じデータで実測 124ms
     * （Nested Loop が 707,436 行を捨てる）—— 旧口径より遅い。</p>
     *
     * <p>⚠️ <b>「日付順のときだけ序号を出す」という手抜きもしないこと。</b>
     * 他の並びにした瞬間この列が全部「—」になり、利用者には壊れたようにしか見えない。</p>
     */
    @Select("<script>"
            + "SELECT id, ROW_NUMBER() OVER (PARTITION BY CAST(transaction_date AS DATE) "
            + "ORDER BY slip_no NULLS LAST, id) AS seq "
            + "FROM slips "
            + "WHERE ("
            + "<foreach collection='days' item='d' separator=' OR '>"
            + "(transaction_date &gt;= #{d} AND transaction_date &lt; #{d} + INTERVAL '1 day')"
            + "</foreach>"
            + ") AND " + SlipSequenceSql.COUNTED
            + "</script>")
    List<java.util.Map<String, Object>> findDaySequences(@Param("days") List<java.time.LocalDate> days);

    /**
     * 顧客別通算序号（取引履歴表示用）: 各伝票が「その顧客の何回目の取引か」。
     * seq==1 が「初回」。VOID は数えない。customer_id が NULL の伝票は対象外。
     *
     * <p><b>V79: 履歴退避の基線を足す。</b> 2026-09-01 に取引履歴を archive スキーマへ退避したので、
     * public の ROW_NUMBER だけだと 500 回来ている客の次の 1 枚が seq=1（緑の「初回」）になる
     * （本番実測 2026-09-06: 退避後に来た 279 人中 229 人が誤標）。
     * {@code customers.archived_transactions}（退避した成立伝票の枚数）を足して通算にする。
     * JOIN ではなくスカラー副問合せ — {@code id} の曖昧さも、顧客行が無い伝票の脱落も起きない。
     * ⚠️ public 側は下書きも数える（{@code != 'VOID'}、一覧が下書きを見せる契約）が、基線側は
     * 成立伝票だけ（{@code NOT IN ('VOID','SAVED')}）。退避データでの差は SAVED 7 枚。意図的に揃えない。</p>
     *
     * <p><b>first_visit（2026-10-20 総司令）</b>: 緑の「初回」はこちらを見る。seq==1 に加えて
     * {@link com.scrapmetalrecycling.util.NewCustomerSql}（その日より前の建档・退避の初回日時が無い）を通った伝票だけ true。
     * 取引履歴の「初回」絞り込み（{@code SlipSequenceSql.FIRST_VISIT}）・Slack の札・日報の新規客数と同じ判定。
     * 「N回目」の数字は seq のまま変えない。</p>
     */
    @Select("<script>"
            + "SELECT q.id, q.seq, (q.seq = 1 AND " + NewCustomerSql.OPEN + "q.customer_id" + NewCustomerSql.MID
            + "q.transaction_date" + NewCustomerSql.CLOSE + ") AS first_visit FROM ("
            + "SELECT id, customer_id, transaction_date, ROW_NUMBER() OVER (PARTITION BY customer_id "
            + "ORDER BY slip_no NULLS LAST, id) "
            + "+ COALESCE((SELECT c.archived_transactions FROM customers c WHERE c.id = slips.customer_id), 0) AS seq "
            + "FROM slips "
            + "WHERE customer_id IN "
            + "<foreach collection='customerIds' item='cid' open='(' separator=',' close=')'>#{cid}</foreach> "
            + "AND " + SlipSequenceSql.COUNTED
            + ") q"
            + "</script>")
    List<java.util.Map<String, Object>> findCustomerSequences(@Param("customerIds") List<Long> customerIds);

    /**
     * 伝票ごとに<b>最新の印刷スナップショット</b>に刷った登録番号（{@code customerInvoiceRegistration} の値だけ）。
     * 出納帳の摘要に「紙に刷った登録番号」を添えるために使う（大王 09-27「法人客户一定要带上登録番号」）。
     *
     * <p>🔴 <b>本文（snapshot_json）を丸ごと返さない。</b> 控えには署名の PNG（平均 70KB）が入っており、
     * 月表示（2026-10 は 1,579 枚 = 106MB）を Java へ運ぶと 512MB のヒープが尽きて
     * 出納帳の「月」が読めなかった（2026-10-25 本番 OutOfMemoryError 7 回）。番号だけを SQL で抜く。</p>
     * <p>jsonb への変換は SQL でしない —— 1 行でも壊れた JSON があると問い合わせごと落ちる。
     * 正規表現なら壊れた行は null になるだけ（その行は顧客マスタへ回る）。形の検査は読む側の validRegistration。</p>
     * <p>探すのは本文の頭だけ（{@link com.scrapmetalrecycling.util.SnapshotRegistrationSql}・10 月の月表示で 628ms → 125ms）。</p>
     */
    @Select("<script>" +
            "SELECT DISTINCT ON (slip_id) slip_id AS \"slipId\", " +
            com.scrapmetalrecycling.util.SnapshotRegistrationSql.OPEN + "snapshot_json"
            + com.scrapmetalrecycling.util.SnapshotRegistrationSql.CLOSE + " AS \"registration\" " +
            "FROM slip_print_snapshots WHERE slip_id IN " +
            "<foreach item='sid' collection='slipIds' open='(' separator=',' close=')'>" +
            "#{sid}" +
            "</foreach> " +
            "ORDER BY slip_id, version DESC" +
            "</script>")
    List<Map<String, Object>> findLatestPrintedRegistration(@Param("slipIds") List<Long> slipIds);

    // ===== 取引履歴の期間集計（/slips/search/summary）=====
    // 条件は SlipSearchConditions が組んだ wrapper をそのまま ${ew.customSqlSegment} で差し込む。
    // 一覧と同じ WHERE で数えるための唯一の入口 —— ここに独自の条件を足さない。

    /** 件数・金額・状態・支払の分布。CTE の別名を slips にして SlipSearchSql の断片を原样で使う */
    @Select("WITH f AS (SELECT id, slip_no, customer_id, slip_type, status, total_amount, sale_confirmed_at,"
            + " transaction_date, is_test, total_net_weight, payment_method, operator_name"
            + " FROM slips ${ew.customSqlSegment}),"
            // MATERIALIZED: 証件の態は重い相関副問い。畳み込まれると FILTER の数だけ（今は 7 回）評価される
            + " x AS MATERIALIZED (SELECT slips.*, COALESCE(slips.slip_type,'PURCHASE') AS k, COALESCE(slips.status,'SAVED') AS st,"
            + " (" + SlipSearchSql.IN_TOTALS + ") AS tot, (" + SlipIdEvidenceSql.STATE + ") AS ev FROM f AS slips)"
            + " SELECT COUNT(*) AS total,"
            + " COUNT(*) FILTER (WHERE st='VOID') AS void_count,"
            + " COUNT(*) FILTER (WHERE is_test) AS test_count,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE') AS purchase_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE tot AND k='PURCHASE'),0) AS purchase_amount,"
            + " COUNT(*) FILTER (WHERE st='SAVED' AND k='PURCHASE') AS purchase_saved_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE st='SAVED' AND k='PURCHASE'),0) AS purchase_saved_amount,"
            + " COUNT(*) FILTER (WHERE tot AND k='SALE') AS sale_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE tot AND k='SALE'),0) AS sale_amount,"
            + " COUNT(*) FILTER (WHERE st<>'VOID' AND k='SALE' AND sale_confirmed_at IS NULL) AS sale_unconfirmed_count,"
            + " COUNT(*) FILTER (WHERE st='SAVED') AS status_saved,"
            + " COUNT(*) FILTER (WHERE st='PRINTED') AS status_printed,"
            + " COUNT(*) FILTER (WHERE st='LEDGER_CONFIRMED') AS status_ledger,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='THIS_SLIP') AS ev_this_slip,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='REUSED') AS ev_reused,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='ON_FILE') AS ev_on_file,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='NONE') AS ev_none,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='CORP_QUICK') AS ev_corp_quick,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='EXCEL') AS ev_excel,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND ev='UNKNOWN') AS ev_unknown,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND NOT EXISTS"
            + "   (SELECT 1 FROM counter_session_slips c WHERE c.slip_id = slips.id)) AS no_reception,"
            + " COUNT(*) FILTER (WHERE tot AND k='PURCHASE' AND EXISTS"
            + "   (SELECT 1 FROM slip_legal_ledger WHERE slip_id = slips.id AND " + SlipLegalLedgerService.COPPER_NOT_PRESENTED
            + ")) AS copper_unpresented,"
            + " COUNT(*) FILTER (WHERE " + SlipSearchSql.MISSING_DETAIL + ") AS missing_detail_slips,"
            + " COUNT(*) FILTER (WHERE " + SlipSequenceSql.FIRST_VISIT + ") AS first_visit_count,"
            + " COUNT(*) FILTER (WHERE tot AND COALESCE(payment_method,'CASH')='CASH') AS pay_cash_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE tot AND COALESCE(payment_method,'CASH')='CASH'),0) AS pay_cash_amount,"
            + " COUNT(*) FILTER (WHERE tot AND payment_method='MONTHLY') AS pay_monthly_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE tot AND payment_method='MONTHLY'),0) AS pay_monthly_amount,"
            + " COUNT(*) FILTER (WHERE tot AND payment_method='TRANSFER') AS pay_transfer_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE tot AND payment_method='TRANSFER'),0) AS pay_transfer_amount,"
            + " COUNT(*) FILTER (WHERE tot AND payment_method='PAY_LATER') AS pay_later_count,"
            + " COALESCE(SUM(total_amount) FILTER (WHERE tot AND payment_method='PAY_LATER'),0) AS pay_later_amount"
            + " FROM x AS slips")
    Map<String, Object> summarizeHead(@Param(Constants.WRAPPER) Wrapper<Slip> ew);

    /**
     * 正味（kg／本）。明細を別に集計する（伝票を明細の行数ぶん重複して数えない）。
     * 呼び出し側は wrapper に {@link SlipSearchSql#IN_TOTALS} を足してから渡す。
     * 重量は明細の {@code net_weight}（ヘッダの total_net_weight は kg と本を足してしまう）。
     * 単位は {@link UnitSql#EFFECTIVE_UNIT}（空なら品名で kg／本）。
     */
    @Select("SELECT"
            + " COALESCE(SUM(si.net_weight) FILTER (WHERE f.k='PURCHASE' AND eu.u='kg'),0) AS purchase_kg,"
            + " COALESCE(SUM(si.net_weight) FILTER (WHERE f.k='PURCHASE' AND eu.u='本'),0) AS purchase_hon,"
            + " COALESCE(SUM(si.net_weight) FILTER (WHERE f.k='SALE' AND eu.u='kg'),0) AS sale_kg,"
            + " COALESCE(SUM(si.net_weight) FILTER (WHERE f.k='SALE' AND eu.u='本'),0) AS sale_hon,"
            + " COUNT(*) FILTER (WHERE eu.u NOT IN ('kg','本')) AS other_unit_rows"
            + " FROM (SELECT id, COALESCE(slip_type,'PURCHASE') AS k FROM slips ${ew.customSqlSegment}) f"
            + " JOIN slip_items si ON si.slip_id = f.id"
            + " CROSS JOIN LATERAL (SELECT " + UnitSql.EFFECTIVE_UNIT + " AS u) eu")
    Map<String, Object> summarizeNet(@Param(Constants.WRAPPER) Wrapper<Slip> ew);

    /** 入力者ごとの件数（多い順 20 人）。件数は条件に当たった全伝票（作廃・下書きも含む） */
    @Select("SELECT COALESCE(operator_name,'') AS name, COUNT(*) AS n FROM slips ${ew.customSqlSegment}"
            + " GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 20")
    List<Map<String, Object>> summarizeOperators(@Param(Constants.WRAPPER) Wrapper<Slip> ew);

    /** このページの伝票のうち、台帳の電話（数字だけ）が {@code digits} に等しいものの id（「現：○○」の印の判定用） */
    @Select("<script>SELECT l.slip_id FROM slip_legal_ledger l WHERE l.slip_id IN "
            + "<foreach collection='slipIds' item='sid' open='(' separator=',' close=')'>#{sid}</foreach> "
            + "AND regexp_replace(translate(COALESCE(l.counterparty_phone,''),'０１２３４５６７８９','0123456789'),'[^0-9]','','g') = #{digits}"
            + "</script>")
    List<Long> findSlipIdsWithLedgerPhone(@Param("slipIds") List<Long> slipIds, @Param("digits") String digits);

    /** 条件に当たった伝票の顧客 id（重複なし）。区分の推定対象を数えるのに使う（上限判定のため LIMIT 付き） */
    // ══════ Slack の伝票カード（大王 2026-10-18 草稿 v2）: 「この伝票の時点で」の累計 ══════
    // 印刷の瞬間に送るので、母数は「その時点までに印刷済みの伝票」＋この伝票自身。
    // 自身を id で足すのは、executeActions の Slack 枝が印刷の状態遷移より先に走る便があるため。
    // 束（続き伝票・拆単）は 1 回の来店として数える（CashSpentService と同じ定義）。

    /** その日・その区分の、この伝票の時点までの件数・金額・重量。 */
    @Select("SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS amount, " +
            "COALESCE(SUM(total_net_weight), 0) AS weight FROM slips " +
            "WHERE transaction_date >= #{dayStart} AND transaction_date < #{dayEnd} AND " + SlipTestScope.NOT_TEST + " " +
            "AND COALESCE(slip_type,'PURCHASE') = #{slipType} " +
            "AND (id = #{slipId} OR (COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') " +
            "AND COALESCE(printed_at, transaction_date) <= #{asOf}))")
    Map<String, Object> notifyDayProgress(@Param("slipType") String slipType,
                                          @Param("dayStart") LocalDateTime dayStart,
                                          @Param("dayEnd") LocalDateTime dayEnd,
                                          @Param("asOf") LocalDateTime asOf,
                                          @Param("slipId") Long slipId);

    /**
     * この客の来店回数と今年の金額、前回の来店日時。区分別（visits 以下）と、
     * 新規客の判定に使う区分を問わない通算（all_visits）を分けて返す
     * —— 買取の常連が初めて販売に来ても「新規客」にしない（新規客の人数の口径と揃える）。
     * prior_record ＝ 老客の印（Excel の退避履歴・この取引日より前の建档）がある（{@link NewCustomerSql}）。
     */
    @Select("SELECT COUNT(DISTINCT CASE WHEN continuation_of_slip_id IS NULL " +
            "THEN COALESCE(split_group_key::text, 'id' || id) END) AS all_visits, " +
            "NOT (" + NewCustomerSql.OPEN + "#{customerId}" + NewCustomerSql.MID + "#{txDate}" + NewCustomerSql.CLOSE + ") AS prior_record, " +
            "COUNT(DISTINCT CASE WHEN continuation_of_slip_id IS NULL AND COALESCE(slip_type,'PURCHASE') = #{slipType} " +
            "THEN COALESCE(split_group_key::text, 'id' || id) END) AS visits, " +
            "COUNT(DISTINCT CASE WHEN continuation_of_slip_id IS NULL AND COALESCE(slip_type,'PURCHASE') = #{slipType} " +
            "AND transaction_date >= #{yearStart} " +
            "THEN COALESCE(split_group_key::text, 'id' || id) END) AS year_visits, " +
            "COALESCE(SUM(total_amount) FILTER (WHERE COALESCE(slip_type,'PURCHASE') = #{slipType} " +
            "AND transaction_date >= #{yearStart}), 0) AS year_amount, " +
            "MAX(transaction_date) FILTER (WHERE COALESCE(slip_type,'PURCHASE') = #{slipType} " +
            "AND id <> #{slipId} AND transaction_date < #{txDate} " +
            "AND continuation_of_slip_id IS DISTINCT FROM #{slipId}) AS prev_at " +
            "FROM slips WHERE customer_id = #{customerId} AND " + SlipTestScope.NOT_TEST + " " +
            "AND (id = #{slipId} OR (COALESCE(status,'SAVED') NOT IN ('VOID','SAVED') " +
            "AND COALESCE(printed_at, transaction_date) <= #{asOf}))")
    Map<String, Object> notifyCustomerStats(@Param("customerId") Long customerId,
                                            @Param("slipType") String slipType,
                                            @Param("yearStart") LocalDateTime yearStart,
                                            @Param("txDate") LocalDateTime txDate,
                                            @Param("asOf") LocalDateTime asOf,
                                            @Param("slipId") Long slipId);

    /**
     * 初めて来た客の数（今日・今月、この伝票の時点まで）。「初めて」＝その顧客の有効な伝票で最も早いもの
     * （買取・販売を問わない。Excel 時代の伝票も数える＝老客は新規に化けない）。
     * 退避した Excel の履歴がある客・最初の来店日より前に建档した客は数えない（{@link NewCustomerSql}）。
     */
    @Select("SELECT COUNT(*) FILTER (WHERE first_at >= #{dayStart}) AS today, COUNT(*) AS month FROM (" +
            "SELECT customer_id, MIN(COALESCE(printed_at, transaction_date)) AS first_at FROM slips " +
            "WHERE customer_id IS NOT NULL AND " + SlipTestScope.NOT_TEST + " " +
            "AND (id = #{slipId} OR COALESCE(status,'SAVED') NOT IN ('VOID','SAVED')) " +
            "GROUP BY customer_id) f WHERE first_at >= #{monthStart} AND first_at <= #{asOf} " +
            "AND " + NewCustomerSql.OPEN + "f.customer_id" + NewCustomerSql.MID + "f.first_at" + NewCustomerSql.CLOSE)
    Map<String, Object> notifyNewCustomerCounts(@Param("dayStart") LocalDateTime dayStart,
                                                @Param("monthStart") LocalDateTime monthStart,
                                                @Param("asOf") LocalDateTime asOf,
                                                @Param("slipId") Long slipId);

    @Select("SELECT DISTINCT customer_id FROM slips ${ew.customSqlSegment} LIMIT #{limit}")
    List<Long> selectDistinctCustomerIds(@Param(Constants.WRAPPER) Wrapper<Slip> ew, @Param("limit") int limit);
}
