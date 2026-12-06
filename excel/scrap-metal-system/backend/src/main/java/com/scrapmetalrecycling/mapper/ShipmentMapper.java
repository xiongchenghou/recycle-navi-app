package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.SlipTestScope;
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.Shipment;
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
public interface ShipmentMapper extends BaseMapper<Shipment> {

    @Select("SELECT * FROM shipments WHERE CAST(shipment_date AS DATE) = CURRENT_DATE AND status != 'voided' ORDER BY shipment_date DESC")
    List<Shipment> findTodayShipments();

    /**
     * 派生出荷（source='SLIP'）が在るか。<b>MyBatis の一次キャッシュを通さない</b>（{@code flushCache=TRUE}）。
     * 同じ取引の中で先に「無い」を読んだ後でも、同じ接続の未コミット行まで含めて DB を読み直す。
     * 使い道は {@code ShipmentService.existsDerivedBySlipIdFresh} だけ（理由はそちらの Javadoc）。
     * 作廃済み（voided）も「在る」と数える —— {@code findDerivedBySlipId} と同じ口径。
     */
    @Select("SELECT EXISTS (SELECT 1 FROM shipments WHERE slip_id = #{slipId} AND source = 'SLIP')")
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    boolean existsDerivedBySlipIdUncached(@Param("slipId") Long slipId);

    /**
     * その日の出荷番号（S-YYYYMMDD-NNN）の連番部分の<b>最大値</b>を返す。該当が無ければ 0。
     *
     * <p><b>COUNT ではなく MAX である理由</b>: 派生出荷は SALE伝票の作廃で
     * {@code ShipmentService.removeDerivedShipmentBySlipId} により<b>物理削除</b>される。
     * COUNT だと途中の1件が消えた瞬間に採番が1つ巻き戻り、生き残っている番号を
     * 再発行して {@code shipment_no} の UNIQUE 制約（V1__baseline.sql）に当たる。
     * 「同日に2件売り、途中の1件を取消し、3件目で必ず落ちる」形で再現した傷はこれ。
     * MAX は削除で戻らないので、その日の番号は単調増加する。</p>
     *
     * <p>連番部分が数字でない行（手入力・旧形式）は正規表現で除外する —
     * CAST が落ちると採番そのものが失敗するため。WHERE は集約の入力より先に
     * 適用されるので、除外された行が CAST に入ることはない。</p>
     */
    @Select("SELECT COALESCE(MAX(CAST(SUBSTR(shipment_no, LENGTH(#{prefix}) + 1) AS INTEGER)), 0) " +
            "FROM shipments WHERE shipment_no LIKE CONCAT(#{prefix}, '%') " +
            "AND SUBSTR(shipment_no, LENGTH(#{prefix}) + 1) ~ '^[0-9]+$'")
    int maxDailySeqByNoPrefix(@Param("prefix") String prefix);

    @Select("<script>" +
            "SELECT * FROM shipments WHERE status != 'voided'" +
            "<if test='customerName != null and customerName != \"\"'>" +
            " AND UPPER(customer_name) LIKE UPPER(CONCAT('%', #{customerName}, '%'))" +
            "</if>" +
            "<if test='status != null and status != \"\"'>" +
            " AND status = #{status}" +
            "</if>" +
            "<if test='dateFrom != null'>" +
            " AND shipment_date &gt;= #{dateFrom}" +
            "</if>" +
            "<if test='dateTo != null'>" +
            " AND shipment_date &lt; #{dateTo}" +
            "</if>" +
            " ORDER BY shipment_date DESC" +
            " LIMIT #{limit} OFFSET #{offset}" +
            "</script>")
    List<Shipment> searchPaged(@Param("customerName") String customerName,
                               @Param("status") String status,
                               @Param("dateFrom") LocalDateTime dateFrom,
                               @Param("dateTo") LocalDateTime dateTo,
                               @Param("limit") int limit,
                               @Param("offset") int offset);

    @Select("<script>" +
            "SELECT COUNT(*) FROM shipments WHERE status != 'voided'" +
            "<if test='customerName != null and customerName != \"\"'>" +
            " AND UPPER(customer_name) LIKE UPPER(CONCAT('%', #{customerName}, '%'))" +
            "</if>" +
            "<if test='status != null and status != \"\"'>" +
            " AND status = #{status}" +
            "</if>" +
            "<if test='dateFrom != null'>" +
            " AND shipment_date &gt;= #{dateFrom}" +
            "</if>" +
            "<if test='dateTo != null'>" +
            " AND shipment_date &lt; #{dateTo}" +
            "</if>" +
            "</script>")
    int searchCount(@Param("customerName") String customerName,
                    @Param("status") String status,
                    @Param("dateFrom") LocalDateTime dateFrom,
                    @Param("dateTo") LocalDateTime dateTo);

    /**
     * 下書き(SAVED)の売鉄伝票から派生した出荷を、売掛金の母数から外す条件。
     *
     * <p><b>なぜ外すのか</b>: 仕入側は既に同じ結論に到達している
     * （{@code TaxReportService.settledPurchases()} の javadoc・大王確認 2026-08-11）——
     * <b>SAVED は一円も動いていない下書き</b>であり、取引が成立していない。
     * 売り側に同じ言葉を向ければ「実在しない売上／実在しない債権」になる。</p>
     *
     * <p><b>2026-08-14 に本番で実測</b>: 伝票 90015（SALE・SAVED・東光金属・¥11,519,274）が
     * 保存の瞬間に awaiting_payment の派生出荷を生み、売掛金の未収に混ざっていた
     * （未収 7 件 ¥44,195,682 のうち 1 件 ¥11,519,274 がこれ）。
     * {@code SlipService:830} が status を見ずに {@code createFromSaleSlip()} を呼ぶため。</p>
     *
     * <p><b>出荷は消さない</b>——伝票が確定した瞬間に自動で母数へ戻ってくる形にしてある。
     * 「作らない」設計にすると、確定時の補作成をどこかが取りこぼした場合に
     * <b>実在する債権が消える</b>（間違える方向が危険な側）。こちらは最悪でも
     * 「確定前の売上が一時的に数えられない」だけで済む。</p>
     *
     * <p>⚠️ {@code slip_id IS NULL} の独立出荷（伝票由来でない手動作成）は
     * NOT EXISTS が真になるので<b>残る</b>。本番実測 0 件だが将来のために壊さないこと。</p>
     *
     * <p>⚠️ VOID はここでは見ない。作廃側は
     * {@code ShipmentService.assertSlipVoidableForReceivable} が 409 で作廃自体を止める設計
     * （タスク#57）。ここで VOID も落とすと、消込済みなのに作廃された出荷が
     * 画面から消えて<b>金が見えなくなる</b>。</p>
     */
    /**
     * 伝票の派生出荷を<b>行ロック</b>つきで読む（改単の守門が paid／請求書を読む前に取る。判断と書き込みの間に
     * 別の窓が入金を登録しても、ここで待たされるので漏れない）。作廃済みの行も返す。
     * 🔒 錠順: 伝票 → 出荷（SlipService.update が先に伝票を FOR UPDATE している）。入金側は出荷しか取らないので逆順にならない。
     */
    @org.apache.ibatis.annotations.Options(flushCache = org.apache.ibatis.annotations.Options.FlushCachePolicy.TRUE)
    @Select("SELECT * FROM shipments WHERE slip_id = #{slipId} AND source = 'SLIP' LIMIT 1 FOR UPDATE")
    Shipment lockDerivedBySlipId(@Param("slipId") Long slipId);

    /**
     * 入金の消込（手動・自動）が出荷の<b>残高を読む前</b>に取る行ロック。改単の守門（{@link #lockDerivedBySlipId}）と同じ行を取るので、
     * 「入金が古い額で残高を読む → 改単が paid=0 と見て額を下げて確定 → 入金が確定」の競合を塞ぐ（A 指摘 2026-10-10）。
     * 🔒 錠順: 伝票 → 出荷（改単）／出荷だけ（入金）。入金側は伝票錠を取らないので逆順にならない。
     */
    @org.apache.ibatis.annotations.Options(flushCache = org.apache.ibatis.annotations.Options.FlushCachePolicy.TRUE)
    @Select("SELECT * FROM shipments WHERE id = #{id} FOR UPDATE")
    Shipment lockById(@Param("id") Long id);

    String NOT_FROM_DRAFT_SLIP =
            "AND NOT EXISTS (SELECT 1 FROM slips sl WHERE sl.id = shipments.slip_id "
            + "                AND sl.sale_confirmed_at IS NULL) ";

    /** 顧客の未決済出荷伝票（支払期日順）。下書き由来は除く（{@link #NOT_FROM_DRAFT_SLIP}） */
    @Select("SELECT * FROM shipments WHERE customer_id = #{customerId} " +
            "AND status IN ('awaiting_payment', 'partial_paid') " +
            NOT_FROM_DRAFT_SLIP +
            "ORDER BY payment_due_date ASC NULLS LAST, shipment_date ASC")
    List<Shipment> findUnpaidByCustomerId(@Param("customerId") Long customerId);

    /**
     * 未決済の出荷すべて（期日の古い順。売掛金サマリーの母数、F8-C）。
     * 下書き由来は除く（{@link #NOT_FROM_DRAFT_SLIP}）。
     * ここを直すと売掛金ワークベンチ・サマリー・自動催収リマインダが一度に揃う
     * （3者とも {@code PaymentService.listReceivableShipments()} / {@code getReceivableSummary()} 経由）。
     */
    @Select("SELECT * FROM shipments WHERE status IN ('awaiting_payment', 'partial_paid') " +
            NOT_FROM_DRAFT_SLIP +
            "ORDER BY payment_due_date ASC NULLS LAST, id ASC")
    List<Shipment> findAllUnpaid();

    /**
     * 入金予定日の単筆変更（期日 + 監査スタンプ + updated_at の3列だけ）。
     * notes への追記を SQL 側で行う — Java で読んで結合して書き戻すと、
     * 複数タブの同時変更で片方の監査スタンプが静かに消える（read-modify-write 競合）。
     */
    @Update("UPDATE shipments SET payment_due_date = #{due}, " +
            "notes = CASE WHEN notes IS NULL OR notes = '' THEN #{stamp} " +
            "        ELSE notes || chr(10) || #{stamp} END, " +
            "updated_at = #{at} WHERE id = #{id}")
    int updateDueDateWithStamp(@Param("id") Long id,
                               @Param("due") java.time.LocalDate due,
                               @Param("stamp") String stamp,
                               @Param("at") LocalDateTime at);

    /**
     * 売掛金リマインダの通知履歴を刻む（V41）。
     * <b>この 3 列の唯一の書き手</b> — 必ず「送信に成功した直後」に呼ぶ。
     * 整行 update（updateById 等）にこの 3 列を含めると、再検査のたびに履歴が消えて
     * 同じ欠款で毎朝鳴り続ける（sync_health_snapshots の V14/B2 と同じ事故形）。
     * 期日スナップショット（dueDate）も刻む — 再約定で期日が変わった行を
     * 「未通知」として扱えるようにするため（判定は ReceivableReminderService 側）。
     */
    @Update("UPDATE shipments SET reminder_notified_at = #{at}, " +
            "reminder_notified_severity = #{severity}, " +
            "reminder_notified_due_date = #{dueDate} WHERE id = #{id}")
    int markReminderNotified(@Param("id") Long id,
                             @Param("severity") String severity,
                             @Param("dueDate") java.time.LocalDate dueDate,
                             @Param("at") LocalDateTime at);

    /**
     * 顧客別の期日超過<b>未回収残高</b>。
     * 旧実装は SUM(total_incl_tax) の毛額で、partial_paid の出荷が全額で計上されていた
     * （消込済みを引いていなかった）。payment_allocations を LEFT JOIN して純額にする。
     */
    @Select("SELECT s.customer_id, s.customer_name, " +
            "COALESCE(SUM(s.total_incl_tax), 0) - COALESCE(SUM(pa.paid), 0) as total_amount, " +
            "COUNT(*) as shipment_count, " +
            "MIN(s.payment_due_date) as earliest_due " +
            "FROM shipments s " +
            "LEFT JOIN (SELECT shipment_id, SUM(allocated_amount) AS paid " +
            "           FROM payment_allocations GROUP BY shipment_id) pa ON pa.shipment_id = s.id " +
            "WHERE s.status IN ('awaiting_payment', 'partial_paid') " +
            "AND s.payment_due_date < CURRENT_DATE " +
            "GROUP BY s.customer_id, s.customer_name ORDER BY total_amount DESC")
    List<Map<String, Object>> getOverdueSummary();

    // ===== 税理士月次報告（F2） =====

    /**
     * 税理士CSV「売上記録」の行ソース: 出荷（V6以降の売上正本台帳）を対象月
     * （半開区間）から出荷日昇順・同日内はid昇順で取得する。
     * voided（作廃）も含めて返す — 件数集計に必要なため、売上記録本体への
     * 採否は Service 層で status!='voided' フィルターする。
     */
    @Select("SELECT * FROM shipments WHERE shipment_date >= #{dateFrom} AND shipment_date < #{dateTo} " +
            // テストの販売伝票から出た出荷は税理士 CSV に載せない（V123・BOARD #66 部分 2）
            "AND (slip_id IS NULL OR EXISTS (SELECT 1 FROM slips s WHERE s.id = shipments.slip_id AND " + SlipTestScope.NOT_TEST_S + ")) " +
            "ORDER BY shipment_date, id")
    List<Shipment> findInRangeForTaxReport(@Param("dateFrom") LocalDateTime dateFrom,
                                           @Param("dateTo") LocalDateTime dateTo);

    /**
     * プリフライト検査2（異常年・未来日付）: 対象月と同じ「月」だが年が対象年より
     * 未来の出荷のうち、対象期間の周辺（対象月初から2ヶ月未満）に**作成**された
     * 行だけを検出する（実物サンプルの 2027年6月2日 型 = 2026年6月中の年typo）。
     * 過去年の同月データは正当な履歴のため対象外。
     * 対象期間の締め後に作成された行（翌年の正当な業務データ）も対象外 —
     * これが無いと1年後に正当な翌年データが過去月の再生成を永久ブロックする。
     * created_at が NULL の行は判定不能のため安全側（異常扱い）に倒す。
     */
    @Select("SELECT * FROM shipments WHERE status != 'voided' " +
            "AND EXTRACT(MONTH FROM shipment_date) = #{month} " +
            "AND EXTRACT(YEAR FROM shipment_date) > #{year} " +
            "AND (created_at IS NULL OR created_at < make_date(#{year}, #{month}, 1) + INTERVAL '2 months')")
    List<Shipment> findFutureYearAnomalies(@Param("year") int year, @Param("month") int month);
}
