package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.dto.SyncHealthDTO;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 欠番検査SQLの口径ガードテスト（F5）
 *
 * <p>欠番の定義そのものは1本のSQLに畳み込まれている。定義が壊れると
 * 「作廃伝票を欠番と誤報する」「飛行中の予約を欠番と誤報する」といった
 * 誤警報を出し、逆に条件を足しすぎると本物の取込漏れを黙って見逃す。
 * どちらも運用が監視を信用しなくなる方向に効くため、SQL の形を明示的に固定する。</p>
 */
@DisplayName("同期健全性SQL 口径ガードテスト（F5）")
class SyncHealthMapperSqlScopeTest {

    private String sqlOf(Class<?> mapper, String methodName) {
        Method method = Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        if (select != null) return String.join(" ", select.value());
        Insert insert = method.getAnnotation(Insert.class);
        if (insert != null) return String.join(" ", insert.value());
        throw new AssertionError("@Select/@Insert がありません: " + methodName);
    }

    // ================================================================
    // 欠番検出は SQL 1本（Java でループしない）
    // ================================================================

    @Test
    @DisplayName("欠番検出は generate_series で番号軸を作る（Java で番号を回さない）")
    void gapScanUsesGenerateSeries() {
        for (String method : List.of("findGaps", "countGaps")) {
            assertThat(sqlOf(SyncHealthMapper.class, method))
                    .as(method + ": 番号軸は SQL 側で展開すること")
                    .contains("generate_series(#{minNo}, #{maxNo})");
        }
        // 分簇走査も同じ — クラスタを LATERAL で展開して1本にまとめる
        for (String method : List.of("countGapsClustered", "findGapsClustered")) {
            assertThat(sqlOf(SyncHealthMapper.class, method))
                    .as(method + ": クラスタの番号軸も SQL 側で展開すること")
                    .contains("CROSS JOIN LATERAL generate_series(c.scan_from, c.scan_to)");
        }
        // 範囲表示も日数ぶんのラウンドトリップを作らず、LATERAL で1本にまとめる
        assertThat(sqlOf(SyncHealthMapper.class, "countGapsByDay"))
                .contains("CROSS JOIN LATERAL generate_series(d.scan_from, d.scan_to)");
    }

    // ================================================================
    // 分簇走査 — 双号段（VBA 4.9万台 / Web 9万台）の並存で誤報しない
    //
    //   1本の窓 [当日min, 当日max] で走査すると、両号段の間にある
    //   一度も採番されていない約4万個の番号を全部欠番と数える
    //   （2026-07-31 実測 40407 件 = 全件誤報）。
    // ================================================================

    @Test
    @DisplayName("クラスタは隣接番号差 > clusterGap で切る（LAG + 累積和で cid を振る）")
    void clustersAreCutWhereTheNumberGapIsTooLarge() {
        for (String method : List.of("findScanClusters", "countGapsClustered", "findGapsClustered")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method + ": 断点は隣接差で立てること")
                    .contains("no - LAG(no) OVER (ORDER BY no) > #{clusterGap}");
            assertThat(sql).as(method + ": 断点の累積和でクラスタIDを振ること")
                    .contains("SUM(brk) OVER (ORDER BY no "
                            + "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cid");
            assertThat(sql).as(method + ": クラスタ境界は cid ごとの min/max")
                    .contains("SELECT MIN(no) AS lo, MAX(no) AS hi FROM grouped GROUP BY cid");
        }
        // 範囲側も同一（日ごとに PARTITION するだけ）
        for (String method : List.of("countGapsByDay", "findRangeStats")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method + ": 日ごとに同じ分簇を行うこと")
                    .contains("no - LAG(no) OVER (PARTITION BY biz_date ORDER BY no) " + "> #{clusterGap}")
                    .contains("SUM(brk) OVER (PARTITION BY biz_date ORDER BY no "
                            + "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cid");
        }
    }

    // ================================================================
    // 走査窓 — 当日の min から始めると日境界の喪失が永久に見えない
    // ================================================================

    @Test
    @DisplayName("走査窓の下端は「同じ号段の前日までの高水位 + 1」（当日の min ではない）")
    void scanWindowStartsAtPreviousHighWaterMark() {
        // push 時点の検出（B1）が使う全期間の高水位は従来どおり
        assertThat(sqlOf(SyncHealthMapper.class, "findMaxSlipNoBefore"))
                .contains("SELECT MAX(slip_no) FROM slips")
                .contains("transaction_date < #{before}");
        // 日次詳細: クラスタごとに「同号段の前日高水位 + 1」まで下端を伸ばす。
        // 同号段の判定は [lo - clusterGap, lo) の範囲に限る（別号段の高水位を拾わない）。
        for (String method : List.of("findScanClusters", "countGapsClustered", "findGapsClustered")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method + ": 同号段の前日高水位から走査すること")
                    .contains("SELECT MAX(p.slip_no) FROM slips p")
                    .contains("p.transaction_date < #{from}")
                    .contains("p.slip_no >= b.lo - #{clusterGap} AND p.slip_no < b.lo")
                    // 前日が存在しなければクラスタ自身の下端にフォールバックする
                    .contains("+ 1, b.lo) AS scan_from");
        }
        // 範囲表示: 同じ口径を日ごとに組む（口径がずれると trend と詳細で違う日が赤くなる）
        for (String method : List.of("countGapsByDay", "findRangeStats")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method + ": 同号段の前日高水位から走査すること")
                    .contains("SELECT MAX(p.slip_no) FROM slips p")
                    .contains("p.transaction_date < b.biz_date")
                    .contains("p.slip_no >= b.lo - #{clusterGap} AND p.slip_no < b.lo")
                    .contains("+ 1, b.lo) AS scan_from");
        }
    }

    @Test
    @DisplayName("範囲側も同じ幅上限で走査を打ち切る（LATERAL に載せる前にクラスタごと除外）")
    void rangeScanRespectsTheSameWidthGuard() {
        String sql = sqlOf(SyncHealthMapper.class, "countGapsByDay");
        assertThat(sql).contains("c.scan_from <= c.scan_to AND c.scan_to - c.scan_from + 1 <= #{maxScanRange}");
        // 幅の判定は generate_series より手前に置く（除外したクラスタを展開してしまわない）
        assertThat(sql.indexOf("#{maxScanRange}"))
                .as("幅ガードは CROSS JOIN LATERAL より前に評価されること")
                .isLessThan(sql.indexOf("CROSS JOIN LATERAL"));
        // 呼び出し側が「走査省略」を判定できるよう、最大クラスタ幅を返す
        assertThat(sqlOf(SyncHealthMapper.class, "findRangeStats"))
                .contains("MAX(scan_to - scan_from + 1) AS max_cluster_width");
    }

    @Test
    @DisplayName("欠番検出のシグネチャは範囲(min,max)を受ける — 1番号ずつ問い合わせる形になっていない")
    void gapScanTakesRangeNotSingleNumber() {
        Method findGaps = Arrays.stream(SyncHealthMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("findGaps")).findFirst().orElseThrow();
        assertThat(findGaps.getReturnType()).isEqualTo(List.class);
        assertThat(findGaps.getParameterCount()).as("minNo/maxNo/cutoff/limit").isEqualTo(4);
        // 単一の番号を受けて存在確認するだけの「ループ用」APIを生やさない
        assertThat(Arrays.stream(SyncHealthMapper.class.getDeclaredMethods()).map(Method::getName))
                .doesNotContain("existsSlipNo", "isGap", "findGapAt");
    }

    // ================================================================
    // 作廃(VOID)は番号を占有する
    // ================================================================

    @Test
    @DisplayName("作廃伝票は欠番でない — slips への結合を status で絞らない")
    void voidedSlipsStillOccupyTheirNumber() {
        for (String method : List.of("findGaps", "countGaps", "countGapsByDay",
                "countGapsClustered", "findGapsClustered")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql)
                    .as(method + ": 番号の占有判定は slip_no の存在だけで行うこと")
                    .contains("LEFT JOIN slips s ON s.slip_no = g.no");
            // status で絞ると作廃伝票の番号が欠番として誤検出される
            assertThat(sql).as(method + ": status フィルターを持たないこと").doesNotContain("status");
            assertThat(sql).as(method + ": VOID を除外しないこと").doesNotContain("VOID");
        }
    }

    @Test
    @DisplayName("番号の占有判定は全期間で行う（取引日で絞ると日跨ぎの伝票を欠番と誤報する）")
    void occupancyIsNotDateScoped() {
        for (String method : List.of("findGaps", "countGaps")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            // 結合先 slips に日付条件を持ち込まない（範囲 min/max は呼び出し側が決める）
            assertThat(sql).as(method + ": 占有判定に transaction_date を混ぜないこと")
                    .doesNotContain("transaction_date");
        }
        // 分簇版は当日の番号を集めるために transaction_date を使うが、
        // <占有判定の結合そのもの>には日付条件を持ち込まない（日跨ぎの伝票を欠番と誤報しない）
        for (String method : List.of("countGapsClustered", "findGapsClustered", "countGapsByDay")) {
            assertThat(sqlOf(SyncHealthMapper.class, method))
                    .as(method + ": 占有判定の結合は slip_no だけで行うこと")
                    .contains("LEFT JOIN slips s ON s.slip_no = g.no " + "LEFT JOIN slip_no_reservations");
        }
    }

    // ================================================================
    // 予約（飛行中の番号）の扱い
    // ================================================================

    @Test
    @DisplayName("有効な予約は欠番でない — reserved_at のカットオフで飛行中の番号を除外する")
    void liveReservationsAreExcluded() {
        // 件数側: 有効予約だけを結合し、結合できた番号を落とす
        assertThat(sqlOf(SyncHealthMapper.class, "countGaps"))
                .contains("LEFT JOIN slip_no_reservations r ON r.slip_no = g.no "
                        + "AND r.reserved_at >= #{reservationCutoff}")
                .contains("WHERE s.slip_no IS NULL AND r.slip_no IS NULL");
        for (String method : List.of("countGapsByDay", "countGapsClustered")) {
            assertThat(sqlOf(SyncHealthMapper.class, method)).as(method)
                    .contains("LEFT JOIN slip_no_reservations r ON r.slip_no = g.no "
                            + "AND r.reserved_at >= #{reservationCutoff}")
                    .contains("WHERE s.slip_no IS NULL AND r.slip_no IS NULL");
        }
        // 明細側: kind を出すため全予約を結合し、有効な行だけ WHERE で落とす
        for (String method : List.of("findGaps", "findGapsClustered")) {
            assertThat(sqlOf(SyncHealthMapper.class, method)).as(method)
                    .contains("LEFT JOIN slip_no_reservations r ON r.slip_no = g.no")
                    .contains("AND (r.slip_no IS NULL OR r.reserved_at < #{reservationCutoff})");
        }
    }

    @Test
    @DisplayName("期限切れ予約が残る番号は RECYCLED_OR_MISSING、痕跡ごと無ければ MISSING")
    void gapKindDistinguishesRecycledFromMissing() {
        for (String method : List.of("findGaps", "findGapsClustered")) {
            assertThat(sqlOf(SyncHealthMapper.class, method)).as(method)
                    .contains("CASE WHEN r.slip_no IS NOT NULL "
                            + "THEN 'RECYCLED_OR_MISSING' ELSE 'MISSING' END AS kind");
        }
    }

    @Test
    @DisplayName("明細は必ず上限付き（1日の異常で無制限の行を返さない）")
    void gapDetailIsBounded() {
        for (String method : List.of("findGaps", "findGapsClustered")) {
            assertThat(sqlOf(SyncHealthMapper.class, method)).as(method)
                    .contains("ORDER BY g.no LIMIT #{lim}");
        }
    }

    // ================================================================
    // 由来（VBA経路 / Web経路）の判定
    // ================================================================

    @Test
    @DisplayName("VBA由来は vba_sync_logs の CREATED 実績のみ（UPDATED は Web 生まれの上書きを含むため数えない）")
    void vbaOriginCountsCreatedOnly() {
        for (String method : List.of("findDayStats", "findRangeStats")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method).contains("FROM vba_sync_logs v WHERE v.slip_no = s.slip_no "
                    + "AND v.status = 'CREATED'");
            assertThat(sql).as(method + ": UPDATED を由来判定に混ぜないこと").doesNotContain("'UPDATED'");
        }
    }

    @Test
    @DisplayName("当日件数は作廃も含む（番号を占有する以上、内訳の母数から外さない）")
    void dayStatsIncludeVoided() {
        for (String method : List.of("findDayStats", "findRangeStats")) {
            assertThat(sqlOf(SyncHealthMapper.class, method))
                    .as(method + ": status フィルターを持たないこと")
                    .doesNotContain("s.status");
        }
    }

    // ================================================================
    // 同期の鮮度・エラー
    // ================================================================

    @Test
    @DisplayName("最終成功時刻は ERROR 以外（EXISTED も経路が生きている証拠）")
    void lastSuccessExcludesErrorsOnly() {
        assertThat(sqlOf(SyncHealthMapper.class, "findLastSuccessfulSyncAt"))
                .contains("SELECT MAX(created_at) FROM vba_sync_logs WHERE status <> 'ERROR'");
    }

    @Test
    @DisplayName("エラー件数は status='ERROR' かつ期間内（半開区間）")
    void errorCountScope() {
        for (String method : List.of("findErrorStats", "findErrorStatsByDay")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method).contains("e.status = 'ERROR'");
            assertThat(sql).as(method).contains("e.created_at >= #{from} AND e.created_at < #{to}");
        }
    }

    @Test
    @DisplayName("一過性エラーは数えない — 同じ伝票番号が同日中に成功していれば解消済み")
    void transientErrorsAreSuperseded() {
        for (String method : List.of("findErrorStats", "findErrorStatsByDay")) {
            String sql = sqlOf(SyncHealthMapper.class, method);
            assertThat(sql).as(method + ": 同一 slip_no の後続成功で解消と見なす")
                    .contains("WHERE s2.slip_no = e.slip_no AND s2.status IN ('CREATED', 'UPDATED')")
                    .contains("s2.created_at > e.created_at");
            // 判定に使うのは未解消分。実数も同時に返して隠さない。
            assertThat(sql).as(method + ": 実数と未解消数の両方を返すこと")
                    .contains("COUNT(*) AS raw_count")
                    .contains("COUNT(*) FILTER (WHERE t.superseded_at IS NULL) AS unresolved_count");
        }
    }

    // ================================================================
    // スナップショットの冪等保存
    // ================================================================

    @Test
    @DisplayName("スナップショットは business_date の UPSERT で1営業日1行（再生成しても増えない）")
    void snapshotUpsertIsIdempotent() {
        String sql = sqlOf(SyncHealthSnapshotMapper.class, "upsert");
        assertThat(sql).contains("ON CONFLICT (business_date) DO UPDATE SET");
        assertThat(sql).contains("status = EXCLUDED.status");
        assertThat(sql).contains("gap_count = EXCLUDED.gap_count");
        // created_at は上書きしない（初回検査の時刻を残す）
        assertThat(sql).doesNotContain("created_at = EXCLUDED.created_at");
    }

    @Test
    @DisplayName("Gap DTO は slip_no/kind に自動マッピングできる形（map-underscore-to-camel-case 前提）")
    void gapDtoMapsFromSnakeCase() throws Exception {
        // no-arg コンストラクタ + セッターが無いと MyBatis の自動マッピングが効かない
        assertThat(SyncHealthDTO.Gap.class.getDeclaredConstructor()).isNotNull();
        assertThat(SyncHealthDTO.Gap.class.getMethod("setSlipNo", Integer.class)).isNotNull();
        assertThat(SyncHealthDTO.Gap.class.getMethod("setKind", String.class)).isNotNull();
    }

    // ================================================================
    // push 時点の欠番検出（V14 / B1）— 号段内の隣接高水位の口径
    // ================================================================

    @Test
    @DisplayName("隣接高水位は1本のSQLで左右まとめて取る（往復を2回にしない）")
    void clusterNeighborMaxUsesASingleQuery() throws Exception {
        String sql = sqlOf(SyncHealthMapper.class, "findClusterNeighborMaxSlipNos");
        // 「往復1回」の実体は、左右の値が1つの @Select から同時に返ること。
        // 子問い合わせの個数で数えると、口径を変えるたびにこのテストが誤って落ちる。
        assertThat(sql).contains("MAX(slip_no) FILTER (WHERE slip_no < #{slipNo}) AS max_below");
        assertThat(sql).contains("MAX(slip_no) FILTER (WHERE slip_no > #{slipNo}) AS max_above");
        assertThat(sql).as("文を分けない（1回の往復で完結する）").doesNotContain(";");
        assertThat(SyncHealthMapper.class
                        .getDeclaredMethod("findClusterNeighborMaxSlipNos", int.class, int.class)
                        .getReturnType())
                .as("1行を1回で受け取る（List にすると呼び出し側が番号を回し始める）")
                .isEqualTo(java.util.Map.class);
    }

    @Test
    @DisplayName("隣接高水位は取引日でもステータスでも絞らない（占有判定は全期間・作廃を含む）")
    void clusterNeighborMaxIsNotScopedByDateOrStatus() {
        String sql = sqlOf(SyncHealthMapper.class, "findClusterNeighborMaxSlipNos");
        // 日付で絞ると、遡り入力や日跨ぎの伝票が「存在しない」ことになり
        // 正当なバックフィルを新規欠番と誤検出する
        assertThat(sql).as("取引日で絞らない").doesNotContain("transaction_date");
        // 作廃(VOID)伝票も番号を占有し続ける — status で絞ると作廃の番号を欠番と誤報する
        assertThat(sql).as("status で絞らない").doesNotContain("status");
    }

    @Test
    @DisplayName("max_above は「後追いの穴埋め push」の判定材料だが、号段内に閉じないと永久に誤抑止する")
    void clusterScopedMaxAboveIsWhatSuppressesBackfillFalseAlarms() {
        // PushMissingSlips は欠けている伝票を 50件ずつ順不同で再送する。
        // 「自分より大きい番号が既に存在する」ことだけが、その push を
        // 新規入力ではなくバックフィルだと断定できる材料。
        //
        // ただし本番は 4.9万番台(VBA/Excel) と 9万番台(Web) が並存しており、
        // 全表の max_above は常に9万番台のものになる。全表で取ると 4.9万番台の push が
        // 毎回「バックフィル」と誤判定され、この防線が永久に無効化される
        // （2026-07-28〜30 の事故で 284枚が素通りした形）。よって窓を号段幅に閉じる。
        String sql = sqlOf(SyncHealthMapper.class, "findClusterNeighborMaxSlipNos");
        assertThat(sql).contains("AS max_above");
        assertThat(sql).as("max_below / max_above は号段（クラスタ）幅の窓に閉じること")
                .contains("slip_no >= #{slipNo} - #{clusterGap}")
                .contains("slip_no <= #{slipNo} + #{clusterGap}");
        assertThat(sql).as("幅は呼び出し側（SyncHealthService.CLUSTER_GAP）から渡す — 定数を埋め込まない")
                .doesNotContain("1000");
    }

    // ================================================================
    // ハートビート（V14 / B3）— 補助信号
    // ================================================================

    @Test
    @DisplayName("ハートビートは単一行（id=1）を読むだけ（集計も走査もしない）")
    void heartbeatReadsTheSingleRow() {
        assertThat(sqlOf(SyncHealthMapper.class, "findVbaHeartbeatAt"))
                .isEqualTo("SELECT last_seen_at FROM vba_channel_heartbeat WHERE id = 1");
    }

    @Test
    @DisplayName("ハートビートの記録は追記ではなく UPSERT（ポーリング経路で行を増やさない）")
    void heartbeatWriteIsAnUpsert() {
        java.lang.reflect.Method touch = Arrays.stream(
                        VbaChannelHeartbeatMapper.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("touch"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("touch が見つかりません"));
        String sql = String.join(" ", touch.getAnnotation(
                org.apache.ibatis.annotations.Update.class).value());
        assertThat(sql).contains("INSERT INTO vba_channel_heartbeat");
        assertThat(sql).contains("ON CONFLICT (id) DO UPDATE SET");
        assertThat(sql).contains("hit_count = vba_channel_heartbeat.hit_count + 1");
    }

@Test
    @DisplayName("同期ラグの基準は書き込み実績だけ（EXISTED は「Excel から届いた」証拠にならない）")
    void lagBaselineCountsWritesOnly() {
        // 採番カウンタ巻き戻し・旧ブック復元では push が全部 EXISTED になる。
        // ERROR も新規伝票も無いまま基準だけが進むと、全信号が緑のまま1日ぶんが消える。
        assertThat(sqlOf(SyncHealthMapper.class, "findLastWriteSyncAt"))
                .isEqualTo("SELECT MAX(created_at) FROM vba_sync_logs "
                        + "WHERE status IN ('CREATED', 'UPDATED')");
        // 表示用(staleMinutes)は従来どおり ERROR 以外 — 2つのクエリを1本にまとめない
        assertThat(sqlOf(SyncHealthMapper.class, "findLastSuccessfulSyncAt"))
                .as("表示用に書き込み限定の条件を持ち込まないこと")
                .doesNotContain("'CREATED'");
    }

}
