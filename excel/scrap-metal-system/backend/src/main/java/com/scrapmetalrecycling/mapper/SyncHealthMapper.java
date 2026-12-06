package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.dto.SyncHealthDTO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * 同期健全性の検査SQL（F5）。
 *
 * <p><b>欠番検査は必ず1本のSQLで行う。</b> Java 側で [from,to] を回して
 * 1番号ずつ問い合わせると、月4000番の範囲で数千往復になる。
 * PostgreSQL の {@code generate_series} で番号軸を作り、
 * {@code slips} と {@code slip_no_reservations} に LEFT JOIN して
 * 「どちらにも居ない番号」だけを残す。</p>
 *
 * <h2>走査窓（F5 レビュー指摘の修正 + 分簇走査）</h2>
 * <p>走査窓は<b>クラスタ（号段）ごと</b>に
 * 「同じ号段の前日までの最高番号の次から、そのクラスタの最大番号まで」。
 * 当日の {@code MIN(slip_no)} から始めると、その日の<b>末尾</b>が落ちた場合
 * （15:00 の同期障害で以降が全滅、等）に当日の max がそのまま縮み、
 * 落ちた番号が当日の窓と翌日の窓の<b>すき間</b>に落ちてどの日にも走査されない。
 * 走査窓を前日の高水位から始めることで、連続する営業日の窓が
 * その号段の番号軸を<b>隙間なく・重複なく</b>敷き詰める（tiling）。</p>
 *
 * <p><b>なぜクラスタに分けるのか。</b> 本番では VBA/Excel 経路が 4.9万番台、
 * Web 経路が 9万番台と<b>2つの号段が同じ日に並存</b>する。走査窓を
 * 「当日の最小〜最大」で1本にすると、一度も採番されていない
 * 4万個の番号を全部欠番と数えてしまう（実測 40407 件の誤報）。
 * 隣り合う番号の差が {@code clusterGap} を超えたところでクラスタを切り、
 * <b>クラスタ内部の穴だけ</b>を欠番に数える。クラスタ間のすき間は数えない。
 * 詳細は {@code SyncHealthService} のクラスコメント参照。</p>
 *
 * <p>口径（同上）:</p>
 * <ul>
 *   <li>{@code slips} への結合は <b>status で絞らない</b> — 作廃(VOID)伝票も
 *       その番号を占有し続けるため、欠番ではない。</li>
 *   <li>{@code slips} への結合は <b>日付で絞らない</b> — 番号が使われているか
 *       どうかは全期間で判定する。走査窓を前日の高水位まで広げても
 *       誤検出が出ないのは、この「日付で絞らない占有判定」が支えている。</li>
 *   <li>{@code slip_no_reservations} の <b>有効な</b>（24時間以内）予約は飛行中の
 *       番号なので欠番に数えない。一括精算(F3)の連番予約も同じ表に入るため
 *       同じ条件で除外される。</li>
 * </ul>
 */
@Mapper
public interface SyncHealthMapper {

    // ================================================================
    // 1) 伝票番号ギャップ検出（F5 の中核）
    // ================================================================

    /**
     * 欠番の明細（先頭 lim 件）。
     * kind は「期限切れ予約行が残っているか」で分ける:
     *   - 残っている → RECYCLED_OR_MISSING（採番で再利用される。後から見分けが付かない）
     *   - 残っていない → MISSING（予約痕跡ごと消えている＝実体が失われた疑い）
     */
    @Select("SELECT g.no AS slip_no, " +
            "CASE WHEN r.slip_no IS NOT NULL THEN 'RECYCLED_OR_MISSING' ELSE 'MISSING' END AS kind " +
            "FROM generate_series(#{minNo}, #{maxNo}) AS g(no) " +
            "LEFT JOIN slips s ON s.slip_no = g.no " +
            "LEFT JOIN slip_no_reservations r ON r.slip_no = g.no " +
            "WHERE s.slip_no IS NULL " +
            "AND (r.slip_no IS NULL OR r.reserved_at < #{reservationCutoff}) " +
            "ORDER BY g.no LIMIT #{lim}")
    List<SyncHealthDTO.Gap> findGaps(@Param("minNo") int minNo,
                                     @Param("maxNo") int maxNo,
                                     @Param("reservationCutoff") LocalDateTime reservationCutoff,
                                     @Param("lim") int lim);

    /** 欠番の総数（明細は打ち切られ得るため、件数は必ずこちらから取る） */
    @Select("SELECT COUNT(*) FROM generate_series(#{minNo}, #{maxNo}) AS g(no) " +
            "LEFT JOIN slips s ON s.slip_no = g.no " +
            "LEFT JOIN slip_no_reservations r ON r.slip_no = g.no AND r.reserved_at >= #{reservationCutoff} " +
            "WHERE s.slip_no IS NULL AND r.slip_no IS NULL")
    int countGaps(@Param("minNo") int minNo,
                  @Param("maxNo") int maxNo,
                  @Param("reservationCutoff") LocalDateTime reservationCutoff);

    /**
     * 走査窓の下端を決める「前日までの高水位」。
     * {@code transaction_date < before} の全伝票の最大番号。該当が無ければ NULL
     * （＝観測史上初日。呼び出し側が当日の min にフォールバックする）。
     */
    @Select("SELECT MAX(slip_no) FROM slips WHERE slip_no IS NOT NULL AND transaction_date < #{before}")
    Integer findMaxSlipNoBefore(@Param("before") LocalDateTime before);

    // ----------------------------------------------------------------
    // 1b) 分簇走査（双号段の並存に対応）
    //
    //   day_nos  … 当日に実在する伝票番号（昇順）
    //   marked   … LAG で「直前の番号との差 > clusterGap」に断点を立てる
    //   grouped  … 断点の累積和でクラスタID(cid)を振る
    //   bounds   … cid ごとの [lo, hi]
    //   clusters … lo を「同じ号段の前日高水位 + 1」まで下に伸ばす
    //              （同号段の判定 = 前日伝票のうち slip_no ∈ [lo - clusterGap, lo) の最大値）
    //
    //   走査は clusters を CROSS JOIN LATERAL generate_series で展開するだけ。
    //   Java 側で番号を回さない（1日 4万番の空白を1本のSQLで正しく無視する）。
    // ----------------------------------------------------------------

    /** 分簇走査の共通CTE。{@code clusters(cluster_lo, cluster_hi, scan_from, scan_to)} を作る */
    String DAY_CLUSTER_CTE =
            "WITH day_nos AS ( " +
            "  SELECT DISTINCT slip_no AS no FROM slips " +
            "  WHERE transaction_date >= #{from} AND transaction_date < #{to} AND slip_no IS NOT NULL " +
            "), marked AS ( " +
            "  SELECT no, CASE WHEN no - LAG(no) OVER (ORDER BY no) > #{clusterGap} " +
            "    THEN 1 ELSE 0 END AS brk FROM day_nos " +
            "), grouped AS ( " +
            "  SELECT no, SUM(brk) OVER (ORDER BY no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cid " +
            "  FROM marked " +
            "), bounds AS ( " +
            "  SELECT MIN(no) AS lo, MAX(no) AS hi FROM grouped GROUP BY cid " +
            "), clusters AS ( " +
            "  SELECT b.lo AS cluster_lo, b.hi AS cluster_hi, b.hi AS scan_to, " +
            "    COALESCE((SELECT MAX(p.slip_no) FROM slips p " +
            "       WHERE p.slip_no IS NOT NULL AND p.transaction_date < #{from} " +
            "         AND p.slip_no >= b.lo - #{clusterGap} AND p.slip_no < b.lo) + 1, b.lo) AS scan_from " +
            "  FROM bounds b " +
            ") ";

    /**
     * 当日の走査クラスタ一覧（下端は同号段の前日高水位まで延ばした後の値）。
     *
     * <p>件数を数える前にこれを引くのは、<b>幅の上限（安全弁）をクラスタ単位で
     * 掛けるため</b>と、走査した号段を notes に正直に書くため。
     * generate_series を展開しないので安い。</p>
     */
    @Select(DAY_CLUSTER_CTE +
            "SELECT c.cluster_lo AS cluster_lo, c.cluster_hi AS cluster_hi, " +
            "c.scan_from AS scan_from, c.scan_to AS scan_to " +
            "FROM clusters c ORDER BY c.scan_from")
    List<Map<String, Object>> findScanClusters(@Param("from") LocalDateTime from,
                                               @Param("to") LocalDateTime to,
                                               @Param("clusterGap") int clusterGap);

    /** 分簇走査での欠番総数（クラスタ間のすき間は数えない）。口径は {@code countGaps} と同一 */
    @Select(DAY_CLUSTER_CTE +
            "SELECT COUNT(*) FROM clusters c " +
            "CROSS JOIN LATERAL generate_series(c.scan_from, c.scan_to) AS g(no) " +
            "LEFT JOIN slips s ON s.slip_no = g.no " +
            "LEFT JOIN slip_no_reservations r ON r.slip_no = g.no AND r.reserved_at >= #{reservationCutoff} " +
            "WHERE s.slip_no IS NULL AND r.slip_no IS NULL AND g.no >= #{gapFloor}")
    int countGapsClustered(@Param("from") LocalDateTime from,
                           @Param("to") LocalDateTime to,
                           @Param("reservationCutoff") LocalDateTime reservationCutoff,
                           @Param("clusterGap") int clusterGap,
                           @Param("gapFloor") int gapFloor);

    /** 分簇走査での欠番明細（先頭 lim 件）。kind の分け方は {@code findGaps} と同一 */
    @Select(DAY_CLUSTER_CTE +
            "SELECT g.no AS slip_no, " +
            "CASE WHEN r.slip_no IS NOT NULL THEN 'RECYCLED_OR_MISSING' ELSE 'MISSING' END AS kind " +
            "FROM clusters c " +
            "CROSS JOIN LATERAL generate_series(c.scan_from, c.scan_to) AS g(no) " +
            "LEFT JOIN slips s ON s.slip_no = g.no " +
            "LEFT JOIN slip_no_reservations r ON r.slip_no = g.no " +
            "WHERE s.slip_no IS NULL " +
            "AND (r.slip_no IS NULL OR r.reserved_at < #{reservationCutoff}) " +
            "AND g.no >= #{gapFloor} " +
            "ORDER BY g.no LIMIT #{lim}")
    List<SyncHealthDTO.Gap> findGapsClustered(@Param("from") LocalDateTime from,
                                              @Param("to") LocalDateTime to,
                                              @Param("reservationCutoff") LocalDateTime reservationCutoff,
                                              @Param("clusterGap") int clusterGap,
                                              @Param("gapFloor") int gapFloor,
                                              @Param("lim") int lim);

    /**
     * push 時点の欠番検出（B1）用: 指定番号の<b>同じ号段（クラスタ）内での</b>
     * 左右の隣接高水位を1本で返す。
     *
     * <h3>なぜ号段内に限るのか（2026-07-28〜30 の事故で判った致命傷）</h3>
     * <p>以前はこの2値を<b>全表</b>から取っていた。本番では VBA/Excel 経路（4.9万番台・
     * 毎日 60〜90枚が届く）と Web 経路（9万番台）が長期に並存しており、
     * 全表の {@code MAX(slip_no)} は<b>常に</b>9万番台のものになる。その結果、
     * 4.9万番台の伝票が届くたびに {@code max_above} が非 NULL となり、
     * 呼び出し側は毎回「後追いの穴埋めだから評価しない」に落ちていた。
     * つまり push 時点の欠番検出は<b>本番で一度も評価に入っていない</b>。
     * 284枚が3営業日ぶん落ちた事故当日も、この防線は無言のまま素通りしている。</p>
     *
     * <ul>
     *   <li>{@code max_below} — {@code [slipNo - clusterGap, slipNo)} の最大値
     *       （＝同じ号段の直前の番号）。NULL なら<b>その号段の1枚目</b>
     *       （観測史上初、または新しい号段への切り替え）。呼び出し側は評価しない —
     *       9万番台の1枚目で「4万個の欠番」を報告させないため。</li>
     *   <li>{@code max_above} — {@code (slipNo, slipNo + clusterGap]} の最大値。
     *       <b>NULL でない＝同じ号段の中に自分より先の番号が既に居る</b>、
     *       すなわち後追いの穴埋め（{@code PushMissingSlips} のバッチ再送）である。
     *       この場合は欠番判定を一切行わない — 穴埋めの途中経過を「新たな欠番」として
     *       鳴らすと、正常なバックフィルが毎回アラートになるため。
     *       他の号段の最先端（9万番台）はこの窓に入らないので、もう抑止に効かない。</li>
     * </ul>
     *
     * <p><b>窓が近似ではない理由。</b> クラスタは「昇順の隣接差が {@code clusterGap} を
     * 超えたら別号段」で定義される（{@link #DAY_CLUSTER_CTE} と同じ）。よって
     * {@code [slipNo - clusterGap, slipNo)} の最大値は<u>ちょうど</u>同号段の直前番号であり、
     * 上側も「窓内に1件でもあるか」が「同号段の後続が居るか」と等価になる。
     * 幅は {@code SyncHealthService.CLUSTER_GAP} を呼び出し側から渡す — 口径を2セット持つと、
     * 日次検査と push 時点検出で別々の日が赤くなる。</p>
     *
     * <p>取引日でもステータスでも絞らない。番号が使われているかどうかは全期間で判定する
     * （{@code countGaps} の占有判定と同じ理由。作廃(VOID)も番号を占有し続ける）。</p>
     */
    @Select("SELECT MAX(slip_no) FILTER (WHERE slip_no < #{slipNo}) AS max_below, " +
            "MAX(slip_no) FILTER (WHERE slip_no > #{slipNo}) AS max_above " +
            "FROM slips WHERE slip_no IS NOT NULL " +
            "AND slip_no >= #{slipNo} - #{clusterGap} AND slip_no <= #{slipNo} + #{clusterGap}")
    Map<String, Object> findClusterNeighborMaxSlipNos(@Param("slipNo") int slipNo,
                                                      @Param("clusterGap") int clusterGap);

    /**
     * VBA 読み取り経路の生存ハートビート（V14 / B3）。行が無ければ NULL。
     *
     * <p><b>補助信号であり権威ではない。</b> VBA の定期プルタイマーは現状
     * 誰も起動していない（{@code StartWebPull}/{@code StartFullSync} を呼ぶ箇所が無く、
     * {@code Workbook_Open()} は空）ため、ここに入るのはユーザー操作起点の
     * アクセスだけである。NULL のときは従来どおり同期ラグだけで判定する。</p>
     */
    @Select("SELECT last_seen_at FROM vba_channel_heartbeat WHERE id = 1")
    LocalDateTime findVbaHeartbeatAt();

    /**
     * 範囲表示用の分簇CTE。日ごと・クラスタごとに {@code (biz_date, lo, hi, scan_from)} を作る。
     * 口径は {@link #DAY_CLUSTER_CTE} と同一（違うと trend と詳細で違う日が赤くなる）。
     */
    String RANGE_CLUSTER_CTE =
            "WITH day_nos AS ( " +
            "  SELECT DISTINCT CAST(transaction_date AS DATE) AS biz_date, slip_no AS no FROM slips " +
            "  WHERE transaction_date >= #{from} AND transaction_date < #{to} AND slip_no IS NOT NULL " +
            "), marked AS ( " +
            "  SELECT biz_date, no, " +
            "    CASE WHEN no - LAG(no) OVER (PARTITION BY biz_date ORDER BY no) > #{clusterGap} " +
            "    THEN 1 ELSE 0 END AS brk FROM day_nos " +
            "), grouped AS ( " +
            "  SELECT biz_date, no, " +
            "    SUM(brk) OVER (PARTITION BY biz_date ORDER BY no " +
            "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cid FROM marked " +
            "), bounds AS ( " +
            "  SELECT biz_date, cid, MIN(no) AS lo, MAX(no) AS hi FROM grouped GROUP BY biz_date, cid " +
            "), clusters AS ( " +
            "  SELECT b.biz_date, b.lo AS cluster_lo, b.hi AS scan_to, " +
            "    COALESCE((SELECT MAX(p.slip_no) FROM slips p " +
            "       WHERE p.slip_no IS NOT NULL AND p.transaction_date < b.biz_date " +
            "         AND p.slip_no >= b.lo - #{clusterGap} AND p.slip_no < b.lo) + 1, b.lo) AS scan_from " +
            "  FROM bounds b " +
            ") ";

    /**
     * 範囲表示用: 日毎の欠番件数を1本のSQLで返す。
     *
     * <p>走査窓は日次詳細（{@code countGapsClustered}）と<b>同一の口径</b>:
     * 日ごとにクラスタへ分け、各クラスタの下端を<b>同じ号段の</b>前日高水位 + 1 まで伸ばす。
     * クラスタ間のすき間（4.9万番台と9万番台の間の未採番領域）は走査しない。</p>
     *
     * <p>{@code maxScanRange} は日次詳細と同じ幅上限で、<b>クラスタ単位</b>に掛ける。
     * これを超えるクラスタは LATERAL に渡す前に除外する（generate_series を無制限に広げない）。
     * 除外されたぶんは呼び出し側が {@code findRangeStats} の
     * {@code max_cluster_width} を見て「走査省略」として扱う。</p>
     */
    @Select(RANGE_CLUSTER_CTE +
            "SELECT d.biz_date AS biz_date, COUNT(*) AS gap_count FROM ( " +
            "  SELECT c.biz_date, c.scan_from, c.scan_to FROM clusters c " +
            "  WHERE c.scan_from <= c.scan_to AND c.scan_to - c.scan_from + 1 <= #{maxScanRange} " +
            ") d " +
            "CROSS JOIN LATERAL generate_series(d.scan_from, d.scan_to) AS g(no) " +
            "LEFT JOIN slips s ON s.slip_no = g.no " +
            "LEFT JOIN slip_no_reservations r ON r.slip_no = g.no AND r.reserved_at >= #{reservationCutoff} " +
            "WHERE s.slip_no IS NULL AND r.slip_no IS NULL AND g.no >= #{gapFloor} " +
            "GROUP BY d.biz_date ORDER BY d.biz_date")
    List<Map<String, Object>> countGapsByDay(@Param("from") LocalDateTime from,
                                             @Param("to") LocalDateTime to,
                                             @Param("reservationCutoff") LocalDateTime reservationCutoff,
                                             @Param("clusterGap") int clusterGap,
                                             @Param("maxScanRange") int maxScanRange,
                                             @Param("gapFloor") int gapFloor);

    // ================================================================
    // 2) 件数の内訳（VBA経路 / Web経路）
    // ================================================================

    /**
     * 対象日の伝票番号レンジと件数内訳、および当日最後の伝票がWebに載った時刻。
     * 由来の判定: slips に origin 列は無い（V13 でも足していない — 過去分を
     * 後から埋められないため、あると嘘の権威になる）。唯一の実証は
     * vba_sync_logs の CREATED 実績。UPDATED は Web 生まれの伝票を VBA が
     * 上書きした場合も含むため「VBA 生まれ」には数えない。
     * VOID も番号を占有するため件数から除外しない。
     *
     * <p>{@code last_slip_at} は同期ラグ判定（{@code SyncHealthService} 参照）の基準。
     * created_at（V9 で追加・バックフィル済）を優先し、無ければ transaction_date。</p>
     */
    @Select("SELECT MIN(slip_no) AS min_no, MAX(slip_no) AS max_no, COUNT(*) AS slip_count, " +
            "MAX(COALESCE(s.created_at, s.transaction_date)) AS last_slip_at, " +
            "COUNT(*) FILTER (WHERE EXISTS (" +
            "  SELECT 1 FROM vba_sync_logs v WHERE v.slip_no = s.slip_no AND v.status = 'CREATED'" +
            ")) AS vba_count " +
            "FROM slips s WHERE s.transaction_date >= #{from} AND s.transaction_date < #{to} " +
            "AND s.slip_no IS NOT NULL")
    Map<String, Object> findDayStats(@Param("from") LocalDateTime from,
                                     @Param("to") LocalDateTime to);

    /** Web 日常運用への切替後に受け入れた Excel/VBA 書込み。拒否せず知らせるための実数。 */
    @Select("SELECT COUNT(*) AS emergency_count, MAX(created_at) AS last_emergency_at " +
            "FROM vba_write_events WHERE emergency_after_web_primary = TRUE " +
            "AND created_at >= #{from} AND created_at < #{to}")
    Map<String, Object> findEmergencyVbaWriteStats(@Param("from") LocalDateTime from,
                                                    @Param("to") LocalDateTime to);

    /**
     * 範囲表示用: 日毎の伝票番号レンジと件数内訳、および走査クラスタの概要。
     * クラスタの求め方は {@code countGapsByDay} と同一（両者の口径が
     * ずれると trend と詳細で違う日が赤くなる）。
     *
     * <ul>
     *   <li>{@code scan_from} / {@code scan_to} — 最下位クラスタの下端と最上位クラスタの上端
     *       （＝走査したクラスタ群の概要。連続した1本の窓ではない）</li>
     *   <li>{@code cluster_count} — その日のクラスタ数（2以上なら号段が並存している）</li>
     *   <li>{@code max_cluster_width} — 最も広いクラスタの幅。呼び出し側が
     *       {@code MAX_GAP_SCAN_RANGE} と比べて「走査省略」を判定する
     *       （しきい値は Java 側の1箇所だけに置く）</li>
     * </ul>
     */
    @Select(RANGE_CLUSTER_CTE +
            ", scan AS ( " +
            "  SELECT biz_date, MIN(scan_from) AS scan_from, MAX(scan_to) AS scan_to, " +
            "         COUNT(*) AS cluster_count, MAX(scan_to - scan_from + 1) AS max_cluster_width " +
            "  FROM clusters GROUP BY biz_date " +
            "), stats AS ( " +
            "  SELECT CAST(s.transaction_date AS DATE) AS biz_date, " +
            "  MIN(s.slip_no) AS min_no, MAX(s.slip_no) AS max_no, COUNT(*) AS slip_count, " +
            "  MAX(COALESCE(s.created_at, s.transaction_date)) AS last_slip_at, " +
            "  COUNT(*) FILTER (WHERE EXISTS (" +
            "    SELECT 1 FROM vba_sync_logs v WHERE v.slip_no = s.slip_no AND v.status = 'CREATED'" +
            "  )) AS vba_count " +
            "  FROM slips s WHERE s.transaction_date >= #{from} AND s.transaction_date < #{to} " +
            "  AND s.slip_no IS NOT NULL " +
            "  GROUP BY CAST(s.transaction_date AS DATE) " +
            ") " +
            "SELECT b.biz_date AS biz_date, b.min_no AS min_no, b.max_no AS max_no, " +
            "b.slip_count AS slip_count, b.vba_count AS vba_count, b.last_slip_at AS last_slip_at, " +
            "w.scan_from AS scan_from, w.scan_to AS scan_to, " +
            "w.cluster_count AS cluster_count, w.max_cluster_width AS max_cluster_width " +
            "FROM stats b JOIN scan w ON w.biz_date = b.biz_date ORDER BY b.biz_date")
    List<Map<String, Object>> findRangeStats(@Param("from") LocalDateTime from,
                                             @Param("to") LocalDateTime to,
                                             @Param("clusterGap") int clusterGap);

    // ================================================================
    // 3) 同期健全性（vba_sync_logs / V4）
    // ================================================================

    /**
     * 最後に成功した VBA 同期の時刻（全期間）。ERROR 以外は「経路が生きている」証拠として扱う。
     *
     * <p><b>これは表示用（staleMinutes）専用である。同期ラグの判定には使わない。</b>
     * EXISTED（同じ伝票番号が既に Web にある）もここに含まれるため、
     * 「Excel から新しい伝票が届いた」証拠にはならない。判定は
     * {@link #findLastWriteSyncAt()} を使う。</p>
     */
    @Select("SELECT MAX(created_at) FROM vba_sync_logs WHERE status <> 'ERROR'")
    LocalDateTime findLastSuccessfulSyncAt();

    /**
     * 最後に<b>書き込み実績</b>が立った時刻（全期間）。同期ラグの基準はこれだけを使う。
     *
     * <p><b>なぜ {@link #findLastSuccessfulSyncAt()} と分けるのか。</b>
     * {@code SyncToWeb.bas} の単票 push は、同じ伝票番号が既に Web にあると
     * {@code EXISTED} を返す（{@code updateIfExists} は JSON に入っていない — .bas 全体で
     * 一度も出現しない）。したがって <b>Excel の採番カウンタが巻き戻された・工作簿が
     * 古いバックアップから復元された</b>場合、その日の push は全部 EXISTED になる。
     * このとき ERROR 行は1行も立たず、新しい伝票も1枚も増えないのに
     * 「ERROR 以外の最新時刻」だけが毎分更新される — 4つの信号が同時に緑のまま
     * Excel 側の1日ぶんの伝票が丸ごと失われる。</p>
     *
     * <p>CREATED / UPDATED は「Web の行が実際に増えた/更新された」実績なので、
     * これだけを基準に採る。一度も無ければ null（＝同期ラグは測らない）。</p>
     */
    @Select("SELECT MAX(created_at) FROM vba_sync_logs WHERE status IN ('CREATED', 'UPDATED')")
    LocalDateTime findLastWriteSyncAt();

    /**
     * 対象日のエラー件数。
     *
     * <p>{@code raw_count} は ERROR 行の実数。{@code unresolved_count} は
     * <b>同じ伝票番号がその後同日中に CREATED / UPDATED で成功していない</b> ERROR だけ。
     * VBA は失敗しても次の同期で同じ番号を再送するため、09:10 の一過性エラーが
     * 09:11 に成功しても raw だけ見ると当日が永久に WARN のままになる。
     * 状態判定には {@code unresolved_count} を使う。</p>
     *
     * <p>slip_no が NULL のエラー（伝票番号が空/非数値でVBAが落ちた場合）は
     * どの成功行とも結び付けられないため、決して「解消済み」にならない
     * （{@code s2.slip_no = e.slip_no} が NULL では成立しないので自然にそうなる）。</p>
     */
    @Select("SELECT COUNT(*) AS raw_count, " +
            "COUNT(*) FILTER (WHERE t.superseded_at IS NULL) AS unresolved_count FROM ( " +
            "  SELECT e.id, (SELECT MAX(s2.created_at) FROM vba_sync_logs s2 " +
            "    WHERE s2.slip_no = e.slip_no AND s2.status IN ('CREATED', 'UPDATED') " +
            "      AND s2.created_at > e.created_at " +
            "      AND s2.created_at >= #{from} AND s2.created_at < #{to}) AS superseded_at " +
            "  FROM vba_sync_logs e " +
            "  WHERE e.status = 'ERROR' AND e.created_at >= #{from} AND e.created_at < #{to} " +
            ") t")
    Map<String, Object> findErrorStats(@Param("from") LocalDateTime from,
                                       @Param("to") LocalDateTime to);

    /** 範囲表示用: 日毎のエラー件数（解消済みの扱いは {@code findErrorStats} と同一） */
    @Select("SELECT t.biz_date AS biz_date, COUNT(*) AS raw_count, " +
            "COUNT(*) FILTER (WHERE t.superseded_at IS NULL) AS unresolved_count FROM ( " +
            "  SELECT CAST(e.created_at AS DATE) AS biz_date, " +
            "    (SELECT MAX(s2.created_at) FROM vba_sync_logs s2 " +
            "      WHERE s2.slip_no = e.slip_no AND s2.status IN ('CREATED', 'UPDATED') " +
            "        AND s2.created_at > e.created_at " +
            "        AND CAST(s2.created_at AS DATE) = CAST(e.created_at AS DATE)) AS superseded_at " +
            "  FROM vba_sync_logs e " +
            "  WHERE e.status = 'ERROR' AND e.created_at >= #{from} AND e.created_at < #{to} " +
            ") t GROUP BY t.biz_date ORDER BY t.biz_date")
    List<Map<String, Object>> findErrorStatsByDay(@Param("from") LocalDateTime from,
                                                  @Param("to") LocalDateTime to);

    /**
     * 指定期間に VBA 経路から届いた同期記録の行数（status を問わない）。
     *
     * <p><b>Excel 連携を「廃止した」と宣言した後にだけ使う。</b>
     * {@code app.sync-health.vba-enabled=false} なのにこの数が 0 でなければ、
     * どこかの PC で Excel がまだ生きている＝二重入力と伝票番号帯の再並存が起きている。
     * 設定と現実の食い違いは他のどの信号にも映らない（廃止時はエラーもラグも測らないため）。</p>
     *
     * <p>ERROR も EXISTED も数える。ここで問うているのは「同期が成功したか」ではなく
     * <b>「この経路がまだ叩かれているか」</b>だから。</p>
     */
    @Select("SELECT COUNT(*) FROM vba_sync_logs " +
            "WHERE created_at >= #{from} AND created_at < #{to}")
    int countVbaSyncLogsBetween(@Param("from") LocalDateTime from,
                                @Param("to") LocalDateTime to);
}
