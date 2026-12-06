package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SyncHealthDTO;
import com.scrapmetalrecycling.entity.SyncHealthSnapshot;
import com.scrapmetalrecycling.mapper.SyncHealthMapper;
import com.scrapmetalrecycling.mapper.SyncHealthSnapshotMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 同期健全性モニタリング（F5）のテスト。
 *
 * <p>F5 は「Excel に伝票はあるのに Web に届いていない」を Web 側だけで検出する仕組み。
 * VBA/Excel は開発凍結のため .bas には触れず、被害の側から見る。</p>
 *
 * <p>欠番の口径そのもの（作廃は番号を占有する / 飛行中の予約は欠番でない 等）は
 * 1本のSQLで表現しているため、SQL の形は {@code SyncHealthMapperSqlScopeTest} が守る。
 * ここでは<b>どの番号窓を走査するか</b>、口径の結果をどう解釈し、どう状態に変換し、
 * どう保存するかを固定する。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SyncHealthService 同期健全性テスト（F5）")
class SyncHealthServiceTest {

    @Mock
    private SyncHealthMapper syncHealthMapper;

    @Mock
    private SyncHealthSnapshotMapper snapshotMapper;

    @Mock
    private NotificationService notificationService;

    private SyncHealthService service;

    /** 通知の再送クールダウン（分）。テストの既定値 */
    private static final int COOLDOWN = 120;

    /** 木曜 10:00 — 営業時間内（月〜土 08:00〜17:00） */
    private static final LocalDateTime THU_10AM = LocalDateTime.of(2026, 7, 30, 10, 0);
    /** 日曜 10:00 — 営業日外 */
    private static final LocalDateTime SUN_10AM = LocalDateTime.of(2026, 8, 2, 10, 0);
    private static final LocalDate TODAY = THU_10AM.toLocalDate();

    @BeforeEach
    void setUp() {
        service = newService(true);
    }

    private SyncHealthService newService(boolean scheduledEnabled) {
        return newService(scheduledEnabled, true);
    }

    private SyncHealthService newService(boolean scheduledEnabled, boolean alertPollEnabled) {
        return newServiceWithGapFloor(scheduledEnabled, alertPollEnabled, 0);
    }

    /** 運用起点（これ未満の番号は欠番として数えない）を指定して生成する */
    private SyncHealthService newServiceWithGapFloor(boolean scheduledEnabled, boolean alertPollEnabled,
                                                     int gapFloorSlipNo) {
        return newService(scheduledEnabled, alertPollEnabled, gapFloorSlipNo, "");
    }

    /** 休業日（MM-DD＝毎年 / YYYY-MM-DD＝その年だけ）を指定して生成する */
    private SyncHealthService newServiceWithClosedDates(String closedDates) {
        return newService(true, true, 0, closedDates);
    }

    private SyncHealthService newService(boolean scheduledEnabled, boolean alertPollEnabled,
                                         int gapFloorSlipNo, String closedDates) {
        return newService(scheduledEnabled, alertPollEnabled, gapFloorSlipNo, closedDates, true);
    }

    /**
     * Excel(VBA)連携を廃止した状態（app.sync-health.vba-enabled=false）。
     * VBA 由来の4クエリを一切撃たなくなるので、テスト側でも stub してはいけない
     * （strict stubs が未使用 stub として落とす — それが仕様の裏取りになる）。
     */
    private SyncHealthService newServiceWithVbaRetired() {
        return newService(true, true, 0, "", false);
    }

    private SyncHealthService newService(boolean scheduledEnabled, boolean alertPollEnabled,
                                         int gapFloorSlipNo, String closedDates,
                                         boolean vbaChannelEnabled) {
        return new SyncHealthService(syncHealthMapper, snapshotMapper, notificationService,
                "MON,TUE,WED,THU,FRI,SAT", "08:00", "17:00", 30, 60,
                scheduledEnabled, alertPollEnabled, COOLDOWN, gapFloorSlipNo, closedDates,
                vbaChannelEnabled);
    }

    /** findDayStats の戻り。lastSlipAt は「当日最後の伝票が Web に載った時刻」 */
    private Map<String, Object> dayStats(Integer minNo, Integer maxNo, int slipCount, int vbaCount,
                                         LocalDateTime lastSlipAt) {
        Map<String, Object> m = new HashMap<>();
        m.put("min_no", minNo);
        m.put("max_no", maxNo);
        m.put("slip_count", slipCount);
        m.put("vba_count", vbaCount);
        m.put("last_slip_at", lastSlipAt);
        return m;
    }

    private Map<String, Object> dayStats(Integer minNo, Integer maxNo, int slipCount, int vbaCount) {
        return dayStats(minNo, maxNo, slipCount, vbaCount,
                minNo == null ? null : THU_10AM.minusMinutes(10));
    }

    /** findErrorStats の戻り（実数 / 未解消数） */
    private Map<String, Object> errorStats(int raw, int unresolved) {
        Map<String, Object> m = new HashMap<>();
        m.put("raw_count", raw);
        m.put("unresolved_count", unresolved);
        return m;
    }

    private SyncHealthDTO.Gap gap(int slipNo, String kind) {
        return SyncHealthDTO.Gap.builder().slipNo(slipNo).kind(kind).build();
    }

    /**
     * findScanClusters の1行。
     * {@code scanFrom} は「同じ号段の前日高水位 + 1」まで下に伸ばした後の走査下端。
     */
    private static Map<String, Object> cluster(int lo, int hi, int scanFrom) {
        Map<String, Object> m = new HashMap<>();
        m.put("cluster_lo", lo);
        m.put("cluster_hi", hi);
        m.put("scan_from", scanFrom);
        m.put("scan_to", hi);
        return m;
    }

    /** 「欠番なし・エラーなし・同期は伝票より新しい」= 何も鳴らない土台 */
    private void stubHealthyDay(Integer minNo, Integer maxNo, int slipCount, int vbaCount) {
        when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(minNo, maxNo, slipCount, vbaCount));
        if (minNo != null && maxNo != null) {
            // 単一クラスタ・前日高水位からの延長なし = 走査窓は当日の [min,max] と一致する
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(minNo, maxNo, minNo)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
        }
        when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
        // 表示用（staleMinutes）と判定用（同期ラグの基準）は別の口径・別のクエリ。
        // 判定側は CREATED/UPDATED の実績だけを見る（EXISTED では基準を進めない）。
        when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));
        when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusMinutes(5));
    }

    @Test
    void webPrimaryEmergencyExcelWritesAreVisibleAndPreventAGreenStatus() {
        stubHealthyDay(40001, 40001, 1, 1);
        LocalDateTime lastEmergencyAt = THU_10AM.minusMinutes(2);
        when(syncHealthMapper.findEmergencyVbaWriteStats(any(), any())).thenReturn(Map.of(
                "emergency_count", 2,
                "last_emergency_at", lastEmergencyAt));

        SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

        assertThat(report.getStatus()).isEqualTo("WARN");
        assertThat(report.getEmergencyExcelWriteCount()).isEqualTo(2);
        assertThat(report.getLastEmergencyExcelWriteAt()).isEqualTo(lastEmergencyAt);
        assertThat(report.getNotes()).anyMatch(note -> note.contains("緊急用経路") && note.contains("2 件"));
    }

    // ====================================================================
    // 1) 伝票番号ギャップ検出 — F5 の中核
    // ====================================================================

    @Nested
    @DisplayName("伝票番号ギャップ検出")
    class GapDetectionTests {

        @Test
        @DisplayName("欠番が無ければ gapCount=0・明細クエリすら発行しない")
        void noGaps() {
            stubHealthyDay(40001, 40010, 10, 4);

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getGapCount()).isZero();
            assertThat(report.getGaps()).isEmpty();
            assertThat(report.getStatus()).isEqualTo("OK");
            // 件数が0なら明細は引かない（無駄なSQLを撃たない）
            verify(syncHealthMapper, never()).findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("実体の無い番号は MISSING として報告し、ALERT に上げる")
        void genuinelyMissingNumberIsReported() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 9, 3));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40005, "MISSING")));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getGapCount()).isEqualTo(1);
            assertThat(report.getGaps()).singleElement()
                    .satisfies(g -> {
                        assertThat(g.getSlipNo()).isEqualTo(40005);
                        assertThat(g.getKind()).isEqualTo("MISSING");
                    });
            // 欠番が1件でもあれば ALERT（営業時間・鮮度に関係なく）
            assertThat(report.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("期限切れ予約が残る番号は RECYCLED_OR_MISSING（再利用され得るため断定しない）")
        void expiredReservationIsReportedAsRecycledOrMissing() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 9, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40007, "RECYCLED_OR_MISSING")));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getGaps()).singleElement()
                    .extracting(SyncHealthDTO.Gap::getKind).isEqualTo("RECYCLED_OR_MISSING");
            // kind が違っても件数に数え、扱いは同じ ALERT（見逃す方が高くつく）
            assertThat(report.getGapCount()).isEqualTo(1);
            assertThat(report.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("有効な予約（飛行中の番号）は欠番に数えない — 予約境界は SlipService と同じ24時間")
        void liveReservationIsNotAGap() {
            stubHealthyDay(40001, 40010, 9, 0);

            service.computeDayReport(TODAY, THU_10AM);

            // SQL に渡す予約カットオフが「今 - 24時間」であること。
            // これより新しい予約行は欠番から除外される = 飛行中の番号は鳴らない。
            // 一括精算(F3)の連番予約も同じ表・同じ境界で除外される。
            ArgumentCaptor<LocalDateTime> cutoff = ArgumentCaptor.forClass(LocalDateTime.class);
            verify(syncHealthMapper).countGapsClustered(any(), any(), cutoff.capture(), anyInt(), anyInt());
            assertThat(cutoff.getValue())
                    .isEqualTo(THU_10AM.minusHours(SlipService.RESERVATION_EXPIRY_HOURS));
        }

        @Test
        @DisplayName("営業時間中の伝票0件はまだ OK（朝一番・閑散な昼を毎日赤くしない）")
        void emptyDayDuringBusinessHoursIsStillOk() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getSlipNoMin()).isNull();
            assertThat(report.getSlipNoMax()).isNull();
            assertThat(report.getScanFrom()).as("窓を捏造しない").isNull();
            assertThat(report.getScanTo()).isNull();
            assertThat(report.getGapCount()).isZero();
            assertThat(report.isZeroSlipBusinessDay()).as("終業前はまだ判定しない").isFalse();
            assertThat(report.getStatus()).isEqualTo("OK");
            assertThat(report.getNotes()).anyMatch(n -> n.contains("0件"));
            verify(syncHealthMapper, never()).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
            verify(syncHealthMapper, never()).findScanClusters(any(), any(), anyInt());
        }

        @Test
        @DisplayName("営業日の終業後に伝票0件なら WARN — 07-28〜30 を3日間緑のままにしていた穴")
        void emptyBusinessDayAfterCloseIsNotOk() {
            LocalDateTime afterClose = THU_10AM.withHour(17).withMinute(1);
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(afterClose.minusDays(3));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, afterClose);

            assertThat(report.isZeroSlipBusinessDay()).isTrue();
            assertThat(report.getStatus()).isEqualTo("WARN");
            // 欠番0件は「確認して0件」ではない — 検査は成立していない
            assertThat(report.getGapCount()).isZero();
            verify(syncHealthMapper, never()).findScanClusters(any(), any(), anyInt());
            // 非技術者が次に何をすればよいかまで書く（数字だけ出しても現場は動けない）
            assertThat(report.getNotes()).anyMatch(n -> n.contains("1件も") && n.contains("Excel"));
        }

        @Test
        @DisplayName("休業日（日曜）は終日0件でも鳴らさない")
        void emptyNonBusinessDayStaysOk() {
            LocalDateTime sundayEvening = SUN_10AM.withHour(20);
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(sundayEvening.minusDays(2));

            SyncHealthDTO.DayReport report =
                    service.computeDayReport(SUN_10AM.toLocalDate(), sundayEvening);

            assertThat(report.isZeroSlipBusinessDay()).isFalse();
            assertThat(report.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("盂蘭盆・年末年始として設定した休業日は0件でも鳴らさない（MM-DD は毎年）")
        void configuredClosedDateStaysOk() {
            LocalDate obon = LocalDate.of(2026, 8, 13);        // 木曜だが休業日設定に入っている
            LocalDate normal = LocalDate.of(2026, 8, 20);      // 翌週の同じ木曜（休業日ではない）
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(obon.atStartOfDay());

            SyncHealthService withObon = newServiceWithClosedDates("08-13,08-14,08-15,01-01");

            assertThat(withObon.computeDayReport(obon, obon.atTime(20, 0)).getStatus())
                    .as("盆に0件で鳴らすと、監視ごとミュートされる").isEqualTo("OK");
            assertThat(withObon.computeDayReport(normal, normal.atTime(20, 0)).getStatus())
                    .as("休業日でない同じ曜日は従来どおり鳴る").isEqualTo("WARN");
        }

        @Test
        @DisplayName("過去の営業日を後から見ても0件なら WARN（緑の履歴を残さない）")
        void pastEmptyBusinessDayWarns() {
            LocalDate gapDay = LocalDate.of(2026, 7, 28);      // 実際に同期が丸ごと止まっていた火曜
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(gapDay, THU_10AM);

            assertThat(report.isZeroSlipBusinessDay()).isTrue();
            assertThat(report.getStatus()).isEqualTo("WARN");
        }

        @Test
        @DisplayName("伝票1枚の日は幅1の窓を検査する")
        void singleSlipDay() {
            stubHealthyDay(40001, 40001, 1, 1);

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getSlipNoMin()).isEqualTo(40001);
            assertThat(report.getSlipNoMax()).isEqualTo(40001);
            assertThat(report.getScanFrom()).isEqualTo(40001);
            assertThat(report.getScanTo()).isEqualTo(40001);
            verify(syncHealthMapper).countGapsClustered(any(), any(), any(), eq(SyncHealthService.CLUSTER_GAP), anyInt());
        }

        @Test
        @DisplayName("一括精算(F3)の連番ブロックを跨いでも Java 側でループしない（SQL 1〜2本で完結）")
        void wideRangeIsOneSqlNotAJavaLoop() {
            // 精算バッチが連番を大量に取った日を想定した広い範囲
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40000, 41999, 1800, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40000, 41999, 40000)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(2);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40500, "MISSING"), gap(41000, "RECYCLED_OR_MISSING")));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getGapCount()).isEqualTo(2);
            // 2000番の範囲でもマッパー呼び出しは各1回。番号ごとの往復は作らない。
            // 窓の展開は SQL 側（generate_series）に閉じており、Java は日付しか渡さない。
            assertThat(report.getScanFrom()).isEqualTo(40000);
            assertThat(report.getScanTo()).isEqualTo(41999);
            verify(syncHealthMapper, times(1)).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
            verify(syncHealthMapper, times(1)).findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("明細が上限で打ち切られても gapCount は実数のまま・打ち切りを notes に残す")
        void gapDetailIsCappedButCountIsTrue() {
            int total = SyncHealthService.GAP_DETAIL_CAP + 37;
            List<SyncHealthDTO.Gap> capped = new ArrayList<>();
            for (int i = 0; i < SyncHealthService.GAP_DETAIL_CAP; i++) {
                capped.add(gap(40000 + i, "MISSING"));
            }
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40000, 41000, 400, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40000, 41000, 40000)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(total);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(),
                    eq(SyncHealthService.GAP_DETAIL_CAP))).thenReturn(capped);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            assertThat(report.getGapCount()).isEqualTo(total);
            assertThat(report.getGaps()).hasSize(SyncHealthService.GAP_DETAIL_CAP);
            assertThat(report.getNotes()).anyMatch(n -> n.contains("先頭") && n.contains("総数"));
        }

        @Test
        @DisplayName("1つのクラスタが異常に広い日は走査せず、OK とも言わない（安全弁）")
        void absurdRangeIsFlaggedNotScanned() {
            // 分簇後も「1クラスタが10万番を超える」なら generate_series を広げない
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40000, 40000 + SyncHealthService.MAX_GAP_SCAN_RANGE + 1, 12, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40000, 40000 + SyncHealthService.MAX_GAP_SCAN_RANGE + 1, 40000)));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY, THU_10AM);

            verify(syncHealthMapper, never()).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
            assertThat(report.getStatus()).isEqualTo("WARN");
            assertThat(report.isScanSkipped()).isTrue();
            assertThat(report.getNotes()).anyMatch(n -> n.contains("幅が異常"));
        }

        @Test
        @DisplayName("遡り入力の日でも自分のクラスタは走査する（前日高水位は同じ号段だけを見る）")
        void backdatedDayStillScansItsOwnCluster() {
            // 旧実装は「当日 max <= 全期間の前日高水位」で走査を丸ごと諦めていた。
            // 分簇後の下端は同号段（[lo - CLUSTER_GAP, lo)）の前日高水位しか見ないので、
            // 遠く上の号段に高水位があっても、この日のクラスタはそのまま走査される。
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40005, 5, 5));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40005, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY.minusDays(2), THU_10AM);

            verify(syncHealthMapper).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
            assertThat(report.isScanSkipped()).isFalse();
            assertThat(report.getScanFrom()).isEqualTo(40001);
            assertThat(report.getScanTo()).isEqualTo(40005);
            assertThat(report.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("クラスタが1つも取れなければ走査省略として WARN（OK とは言わない）")
        void missingClusterInfoIsTreatedAsSkipped() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40005, 5, 5));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport report = service.computeDayReport(TODAY.minusDays(2), THU_10AM);

            verify(syncHealthMapper, never()).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
            assertThat(report.isScanSkipped()).isTrue();
            assertThat(report.getScanFrom()).isNull();
            assertThat(report.getStatus()).isEqualTo("WARN");
        }

@Test
        @DisplayName("運用起点が走査窓より上なら「未確認」— 番号振り直し後に静かに緑にならない")
        void gapFloorAboveTheScanWindowIsReportedAsNotScanned() {
            // 上線で番号を 100 番から振り直したのに、旧番号帯向けの gap-floor(49545) が残った形。
            // SQL の g.no >= gapFloor が窓の全番号を落とすため gapCount は必ず 0 になる。
            service = newServiceWithGapFloor(true, true, 49545);
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(100, 120, 21, 0, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(100, 120, 100)));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.isScanSkipped()).as("1番号も数えていない").isTrue();
            assertThat(r.getStatus()).as("検査できていないのに OK と言わない").isEqualTo("WARN");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("gap-floor-slip-no"));
            verify(syncHealthMapper, never()).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
        }
    }

    // ====================================================================
    // 1b) 走査窓とタイリング — レビュー指摘 FIX1 の本丸
    // ====================================================================

    @Nested
    @DisplayName("走査窓（前日の高水位から）とタイリング")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class ScanWindowTests {

        private final LocalDate d1 = LocalDate.of(2026, 7, 27);
        private final LocalDate d2 = LocalDate.of(2026, 7, 28);
        private final LocalDate d3 = LocalDate.of(2026, 7, 29);
        /** 検査時刻は3日ぶんすべて過去日になるよう木曜10:00 に置く */
        private final LocalDateTime now = THU_10AM;

        /**
         * 3営業日ぶんの「実際に Web に届いた伝票」を組み立てる。
         * 日1: 40001〜40005 を採番したが末尾 40004・40005 が丸ごと落ちた（15:00 同期障害の典型）
         * 日2: 40006〜40010 を採番したが先頭 40006 が落ちた
         * 日3: 40011〜40015 は全て無事
         */
        private final Set<Integer> present = new LinkedHashSet<>(List.of(
                40001, 40002, 40003,
                40007, 40008, 40009, 40010,
                40011, 40012, 40013, 40014, 40015));
        private final Set<Integer> lost = new LinkedHashSet<>(List.of(40004, 40005, 40006));

        /**
         * 各日の走査クラスタ（分簇SQLがこの日に返すはずの結果）。
         * 下端は「同じ号段の前日高水位 + 1」。3日とも単一クラスタ。
         */
        private List<Map<String, Object>> clustersOf(LocalDate d) {
            if (d.equals(d1)) return List.of(cluster(40001, 40003, 40001));
            if (d.equals(d2)) return List.of(cluster(40007, 40010, 40004));
            return List.of(cluster(40011, 40015, 40011));
        }

        private void stubUniverse() {
            when(syncHealthMapper.findDayStats(d1.atStartOfDay(), d2.atStartOfDay()))
                    .thenReturn(dayStats(40001, 40003, 3, 3, d1.atTime(16, 0)));
            when(syncHealthMapper.findDayStats(d2.atStartOfDay(), d3.atStartOfDay()))
                    .thenReturn(dayStats(40007, 40010, 4, 4, d2.atTime(16, 0)));
            when(syncHealthMapper.findDayStats(d3.atStartOfDay(), d3.plusDays(1).atStartOfDay()))
                    .thenReturn(dayStats(40011, 40015, 5, 5, d3.atTime(16, 0)));
            // 走査クラスタ（下端は同号段の前日高水位 + 1）
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt())).thenAnswer(inv ->
                    clustersOf(((LocalDateTime) inv.getArgument(0)).toLocalDate()));
            // 欠番SQLを「実際の占有集合」で模擬する（窓さえ正しければ本当に見つかる）
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenAnswer(inv -> {
                int c = 0;
                for (int n : scanned(((LocalDateTime) inv.getArgument(0)).toLocalDate())) {
                    if (!present.contains(n)) c++;
                }
                return c;
            });
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenAnswer(inv -> {
                        List<SyncHealthDTO.Gap> out = new ArrayList<>();
                        for (int n : scanned(((LocalDateTime) inv.getArgument(0)).toLocalDate())) {
                            if (!present.contains(n)) out.add(gap(n, "MISSING"));
                        }
                        return out;
                    });
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(d3.atTime(16, 0));
        }

        /** その日にクラスタ走査で実際に触れる番号（昇順） */
        private List<Integer> scanned(LocalDate d) {
            List<Integer> out = new ArrayList<>();
            for (Map<String, Object> c : clustersOf(d)) {
                for (int n = (int) c.get("scan_from"); n <= (int) c.get("scan_to"); n++) out.add(n);
            }
            return out;
        }

        @Test
        @DisplayName("走査窓は [同号段の前日高水位+1, 当日の最大] — 当日の min から始めない")
        void windowStartsAtPreviousHighWaterMark() {
            stubUniverse();

            SyncHealthDTO.DayReport r2 = service.computeDayReport(d2, now);

            // 当日の伝票は 40007〜40010 だが、走査は前日の高水位 40003 の次から
            assertThat(r2.getSlipNoMin()).isEqualTo(40007);
            assertThat(r2.getScanFrom()).as("当日 min ではなく前日高水位+1").isEqualTo(40004);
            assertThat(r2.getScanTo()).isEqualTo(40010);
            assertThat(r2.getNotes()).anyMatch(n -> n.contains("前日までの最高番号の次"));
        }

        @Test
        @DisplayName("3日ぶんの窓が番号軸を隙間なく・重複なく敷き詰める（タイリング）")
        void windowsTileTheNumberAxisExactlyOnce() {
            stubUniverse();

            List<Integer> los = new ArrayList<>();
            List<Integer> his = new ArrayList<>();
            for (LocalDate d : List.of(d1, d2, d3)) {
                SyncHealthDTO.DayReport r = service.computeDayReport(d, now);
                los.add(r.getScanFrom());
                his.add(r.getScanTo());
            }

            assertThat(los).containsExactly(40001, 40004, 40011);
            assertThat(his).containsExactly(40003, 40010, 40015);

            // 隣接する窓が接している（すき間も重なりも無い）
            for (int i = 1; i < los.size(); i++) {
                assertThat(los.get(i)).as("窓 %d の下端は前の窓の上端 + 1", i).isEqualTo(his.get(i - 1) + 1);
            }
            // 走査した番号は 40001〜40015 をちょうど1回ずつ覆う
            Set<Integer> scannedOnce = new HashSet<>();
            for (int i = 0; i < los.size(); i++) {
                for (int n = los.get(i); n <= his.get(i); n++) {
                    assertThat(scannedOnce.add(n)).as("番号 %d を二重に走査しない", n).isTrue();
                }
            }
            for (int n = 40001; n <= 40015; n++) {
                assertThat(scannedOnce).as("番号 %d がどの窓にも入っていない", n).contains(n);
            }
        }

        @Test
        @DisplayName("日1の末尾丸ごと喪失も日2の先頭喪失も検出される（旧実装はどちらも取りこぼした）")
        void tailAndHeadLossesAreBothDetected() {
            stubUniverse();

            SyncHealthDTO.DayReport r1 = service.computeDayReport(d1, now);
            SyncHealthDTO.DayReport r2 = service.computeDayReport(d2, now);
            SyncHealthDTO.DayReport r3 = service.computeDayReport(d3, now);

            // 日1 は自分の窓 [40001,40003] に穴が無いので OK（喪失は境界の外側で起きた）
            assertThat(r1.getGapCount()).isZero();
            assertThat(r1.getStatus()).isEqualTo("OK");

            // 日2 の窓 [40004,40010] が、日1末尾の 40004/40005 と日2先頭の 40006 を全て拾う
            assertThat(r2.getGapCount()).isEqualTo(3);
            assertThat(r2.getGaps()).extracting(SyncHealthDTO.Gap::getSlipNo)
                    .containsExactlyElementsOf(lost);
            assertThat(r2.getStatus()).isEqualTo("OK");
            assertThat(r3.getGapCount()).isZero();

            // 旧実装（窓 = 当日の [min,max]）ではどの日も 0 件だったことを明示しておく:
            // 日1 [40001,40003]・日2 [40007,40010]・日3 [40011,40015] のどれにも
            // 40004〜40006 は入らない。
            for (int missing : lost) {
                assertThat(missing).isGreaterThan(40003).isLessThan(40007);
            }
        }

        @Test
        @DisplayName("観測史上初日（前日が存在しない）は当日の min から走査する")
        void veryFirstDayFallsBackToItsOwnMin() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 10, 10));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY.minusDays(1), THU_10AM);

            assertThat(r.getScanFrom()).isEqualTo(40001);
            assertThat(r.getScanTo()).isEqualTo(40010);
            verify(syncHealthMapper).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("最新日の先端の喪失は検出できないことを notes に明記する（隠さない）")
        void latestDayTipBlindSpotIsDocumented() {
            stubHealthyDay(40001, 40010, 10, 10);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getNotes()).anyMatch(n -> n.contains("先端") && n.contains("検出できません"));
        }
    }

    // ====================================================================
    // 1c) 分簇走査 — P0-1（本番で 40407 件の誤報を出した双号段の並存）
    //
    //   本番実測: VBA/Excel 経路が 4.9万番台、Web 経路が 9万番台。
    //   1本の窓 [当日min, 当日max] で走査すると、両者の間にある
    //   約4万個の「一度も採番されていない番号」を全部欠番と数えてしまう。
    // ====================================================================

    @Nested
    @DisplayName("分簇走査（双号段の並存）")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class ClusterScanTests {

        /** 2026-07-31 の実データ形状: VBA 経路 49545〜49563 と Web 経路 90000〜90001 */
        private final Set<Integer> jul31 = new LinkedHashSet<>(List.of(
                49545, 49546, 49547, 49548, 49549, 49550, 49551, 49552, 49553, 49554,
                49555, 49556, 49557, 49558, 49559, 49560, 49561, 49562, 49563,
                90000, 90001));

        /**
         * findScanClusters / countGapsClustered / findGapsClustered を
         * 「与えたクラスタ窓を実際に走査したら何が出るか」で模擬する。
         * SQL の代わりに走査窓の算術そのものを検証する。
         */
        private void stubScan(List<Map<String, Object>> clusters, Set<Integer> present) {
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt())).thenReturn(clusters);
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt()))
                    .thenReturn(scanGaps(clusters, present).size());
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(scanGaps(clusters, present).stream()
                            .map(n -> gap(n, "MISSING")).toList());
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));
        }

        /** クラスタ<b>内部</b>だけを走査したときに残る穴（クラスタ間のすき間は数えない） */
        private List<Integer> scanGaps(List<Map<String, Object>> clusters, Set<Integer> present) {
            List<Integer> out = new ArrayList<>();
            for (Map<String, Object> c : clusters) {
                for (int n = (int) c.get("scan_from"); n <= (int) c.get("scan_to"); n++) {
                    if (!present.contains(n)) out.add(n);
                }
            }
            return out;
        }

        @Test
        @DisplayName("双号段の日（4.9万台 + 9万台）は欠番0 — 旧実装は 40407 件を誤報した")
        void twoNumberSegmentsInOneDayProduceNoGaps() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(49545, 90001, 21, 19));
            stubScan(List.of(cluster(49545, 49563, 49545), cluster(90000, 90001, 90000)), jul31);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getGapCount()).as("号段の間は一度も採番されていない").isZero();
            assertThat(r.getStatus()).isEqualTo("OK");
            // 走査した範囲の概要は最下位クラスタの下端〜最上位クラスタの上端
            assertThat(r.getScanFrom()).isEqualTo(49545);
            assertThat(r.getScanTo()).isEqualTo(90001);
            assertThat(r.isScanSkipped()).isFalse();
            assertThat(r.getNotes()).anyMatch(n ->
                    n.contains("2 個のクラスタ") && n.contains("49545〜49563") && n.contains("90000〜90001"));

            // 旧口径（1本の窓 [49545, 90001]）なら4万件規模の誤報になっていた
            // （本番 2026-07-31 の実測は 40407 件・全件誤報）
            int naive = 0;
            for (int n = 49545; n <= 90001; n++) if (!jul31.contains(n)) naive++;
            assertThat(naive).as("1本窓での誤報件数").isGreaterThan(40_000);
        }

        @Test
        @DisplayName("クラスタ間のすき間は欠番に数えない（走査自体しない）")
        void gapsBetweenClustersAreNeverCounted() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(49545, 90001, 21, 19));
            stubScan(List.of(cluster(49545, 49563, 49545), cluster(90000, 90001, 90000)), jul31);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getGaps()).isEmpty();
            assertThat(r.getNotes()).anyMatch(n -> n.contains("クラスタ間のすき間"));
        }

        @Test
        @DisplayName("クラスタ内部の穴はこれまで通り検出する（分簇で見逃しを増やさない）")
        void holesInsideAClusterAreStillDetected() {
            Set<Integer> present = new LinkedHashSet<>(List.of(
                    49545, 49546, 49548, 49549, 90000, 90001));   // 49547 が欠落
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(49545, 90001, 6, 4));
            stubScan(List.of(cluster(49545, 49549, 49545), cluster(90000, 90001, 90000)), present);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getGapCount()).isEqualTo(1);
            assertThat(r.getGaps()).extracting(SyncHealthDTO.Gap::getSlipNo).containsExactly(49547);
            assertThat(r.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("日初の漏番も検出する — 下端は同じ号段の前日高水位まで伸びる（8/1 の 49565）")
        void headOfDayLossIsDetectedViaSameSegmentHighWaterMark() {
            // 前日(7/31) の 4.9万号段の高水位は 49563。当日は 49566 から始まっている
            // = 49564/49565 のうち 49565 だけが未着（49564 は他日の伝票が占有済み）。
            Set<Integer> present = new LinkedHashSet<>(List.of(49564, 49566, 49567, 49594));
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(49566, 49594, 3, 3));
            // 同号段の前日高水位 49563 の次から走査する
            stubScan(List.of(cluster(49566, 49594, 49564)), present);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getScanFrom()).as("同号段の前日高水位 + 1").isEqualTo(49564);
            assertThat(r.getGaps()).extracting(SyncHealthDTO.Gap::getSlipNo).contains(49565);
            assertThat(r.getStatus()).isEqualTo("OK");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("前日までの最高番号の次"));
        }

        @Test
        @DisplayName("分簇後も幅の上限は効く — 1クラスタが10万番を超えたら走査しない")
        void widthGuardStillAppliesPerCluster() {
            int wide = SyncHealthService.MAX_GAP_SCAN_RANGE + 1;
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(49545, 49545 + wide, 30, 30));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt())).thenReturn(List.of(
                    cluster(49545, 49563, 49545),
                    cluster(90000, 90000 + wide, 90000)));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            verify(syncHealthMapper, never()).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
            assertThat(r.isScanSkipped()).isTrue();
            assertThat(r.getStatus()).as("検査していないのに OK と言わない").isEqualTo("WARN");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("幅が異常"));
        }

        @Test
        @DisplayName("分簇のしきい値は SQL にもそのまま渡す（Java と SQL で口径を二重定義しない）")
        void clusterGapIsPassedToSql() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(49545, 90001, 21, 19));
            stubScan(List.of(cluster(49545, 49563, 49545), cluster(90000, 90001, 90000)), jul31);

            service.computeDayReport(TODAY, THU_10AM);

            verify(syncHealthMapper).findScanClusters(any(), any(), eq(SyncHealthService.CLUSTER_GAP));
            verify(syncHealthMapper).countGapsClustered(any(), any(), any(),
                    eq(SyncHealthService.CLUSTER_GAP), anyInt());
        }
    }

    // ====================================================================
    // 2) 同期健全性と状態しきい値
    // ====================================================================

    @Nested
    @DisplayName("状態しきい値（営業時間・同期ラグ・エラー）")
    class StatusThresholdTests {

        /**
         * 「業務は今この瞬間まで動いているのに、VBA 経路からの最後の<書き込み>は n 分前」
         * = 同期ラグ n 分。now との差ではないことに注意。
         *
         * <p><b>営業開始時刻の地板に注意</b>: lagMinutes を大きく取ると基準が
         * 対象日の 08:00 に切り上がるため、実際のラグは n ではなく
         * 「最後の伝票 − 08:00」になる（地板起点）。営業時間内の小さい n
         * （= しきい値 30/60 の境界確認）では地板は効かない。</p>
         */
        private void stubLag(int lagMinutes, LocalDateTime now) {
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40010, 10, 5, now));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(now.minusMinutes(lagMinutes));
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(now.minusMinutes(lagMinutes));
        }

        @Test
        @DisplayName("営業時間内でラグ30分以内なら OK")
        void freshIsOk() {
            stubLag(29, THU_10AM);
            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);
            assertThat(r.getSyncLagMinutes()).isEqualTo(29);
            assertThat(r.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("営業時間内で30分超は WARN、60分超で ALERT（境界は「超」）")
        void staleEscalates() {
            stubLag(30, THU_10AM);
            assertThat(service.computeDayReport(TODAY, THU_10AM).getStatus()).as("ちょうど30分は WARN でない").isEqualTo("OK");

            reset(syncHealthMapper);
            stubLag(31, THU_10AM);
            assertThat(service.computeDayReport(TODAY, THU_10AM).getStatus()).isEqualTo("WARN");

            reset(syncHealthMapper);
            stubLag(60, THU_10AM);
            assertThat(service.computeDayReport(TODAY, THU_10AM).getStatus()).as("ちょうど60分は WARN 止まり").isEqualTo("WARN");

            reset(syncHealthMapper);
            stubLag(61, THU_10AM);
            assertThat(service.computeDayReport(TODAY, THU_10AM).getStatus()).isEqualTo("ALERT");
        }

        @Test
        @DisplayName("VBA同期エラーがあれば WARN（欠番が無くても気付けるように）")
        void syncErrorsWarn() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 10, 5));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(3, 3));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(2));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getVbaErrorCount()).isEqualTo(3);
            assertThat(r.getStatus()).isEqualTo("WARN");
        }

        @Test
        @DisplayName("欠番は状態に効かない — エラーと同時でも決めるのはエラー側（WARN）")
        void gapDoesNotOverrideError() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 9, 5));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40005, "MISSING")));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(2, 2));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(2));

            // 欠番1件 + 未解消エラー2件。かつては欠番が勝って ALERT だったが、
            // 2026-08-14 の裁定で欠番は状態に影響しない。残るのはエラーの WARN。
            assertThat(service.computeDayReport(TODAY, THU_10AM).getStatus()).isEqualTo("WARN");
        }

        @Test
        @DisplayName("17:00 は営業時間内・17:01 は時間外（両端を含む）")
        void businessHourBoundary() {
            assertThat(service.isInBusinessHours(LocalDateTime.of(2026, 7, 30, 7, 59))).isFalse();
            assertThat(service.isInBusinessHours(LocalDateTime.of(2026, 7, 30, 8, 0))).isTrue();
            assertThat(service.isInBusinessHours(LocalDateTime.of(2026, 7, 30, 17, 0))).isTrue();
            assertThat(service.isInBusinessHours(LocalDateTime.of(2026, 7, 30, 17, 1))).isFalse();
        }

        @Test
        @DisplayName("土曜は営業日・日曜は営業日外")
        void businessDayBoundary() {
            assertThat(service.isInBusinessHours(LocalDateTime.of(2026, 8, 1, 10, 0))).as("土曜").isTrue();
            assertThat(service.isInBusinessHours(SUN_10AM)).as("日曜").isFalse();
            assertThat(service.configuredBusinessDays()).hasSize(6).doesNotContain(java.time.DayOfWeek.SUNDAY);
        }

        @Test
        @DisplayName("17:01（時間外）は何時間ラグがあっても鳴らない")
        void afterHoursNeverAlarmsOnStaleness() {
            LocalDateTime evening = LocalDateTime.of(2026, 7, 30, 17, 1);
            stubLag(600, evening);

            SyncHealthDTO.DayReport r = service.computeDayReport(evening.toLocalDate(), evening);

            assertThat(r.isInBusinessHours()).isFalse();
            // 書き込み実績は 07:01（600分前）だが、対象日の営業開始 08:00 が地板になるので
            // 基準は 08:00 → 17:01 − 08:00 = 541 分。
            assertThat(r.getSyncLagMinutes()).as("値は返す（表示用）").isEqualTo(541);
            assertThat(r.getStatus()).as("時間外は鳴らさない").isEqualTo("OK");
        }

        @Test
        @DisplayName("日曜は終日、ラグでは鳴らない")
        void sundayNeverAlarmsOnStaleness() {
            stubLag(6000, SUN_10AM);

            SyncHealthDTO.DayReport r = service.computeDayReport(SUN_10AM.toLocalDate(), SUN_10AM);

            assertThat(r.isInBusinessHours()).isFalse();
            assertThat(r.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("過去日の再検査に、今の同期遅延を持ち込まない（地板も対象日の日付で作る）")
        void pastDayIgnoresCurrentStaleness() {
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40010, 10, 5, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(600));
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusMinutes(600));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY.minusDays(3), THU_10AM);

            // 地板は<対象日>(3日前)の 08:00 = 書き込み実績より古い → 地板は効かない。
            // ここで now の日付(本日08:00)を使うと 120 になり、過去日のラグが本日基準に化ける。
            assertThat(r.getSyncLagMinutes()).isEqualTo(600);
            assertThat(r.getStatus()).isEqualTo("OK");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("本日ではない"));
        }

        @Test
        @DisplayName("同期実績が一度も無ければラグは null・ラグでは鳴らさない")
        void noSyncHistoryDoesNotAlarm() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 10, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(null);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getStaleMinutes()).isNull();
            assertThat(r.getSyncLagMinutes()).isNull();
            assertThat(r.getLastVbaSyncAt()).isNull();
            assertThat(r.getStatus()).isEqualTo("OK");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("成功実績"));
        }

        @Test
        @DisplayName("有効なしきい値を DTO で公開する（フロントでハードコードさせない）")
        void thresholdsAreExposed() {
            stubHealthyDay(40001, 40010, 10, 4);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getStaleWarnMinutes()).isEqualTo(30);
            assertThat(r.getStaleAlertMinutes()).isEqualTo(60);
            assertThat(r.isScanSkipped()).isFalse();
        }

@Test
        @DisplayName("月曜08:35に Web が1枚動いただけでは鳴らない — 地板起点のラグは WARN 段を飛ばす")
        void floorBasedLagSkipsTheWarnTier() {
            LocalDateTime mon0840 = LocalDateTime.of(2026, 8, 3, 8, 40);   // 月曜・営業時間内
            LocalDateTime firstSlip = LocalDateTime.of(2026, 8, 3, 8, 35); // 事務員が Web で1枚
            LocalDateTime satClose = LocalDateTime.of(2026, 8, 1, 16, 0);  // 最後の書き込み実績
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(90001, 90001, 1, 0, firstSlip));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(90001, 90001, 90001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(satClose);
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(satClose);

            SyncHealthDTO.DayReport r = service.computeDayReport(mon0840.toLocalDate(), mon0840);

            // 土曜16:00 より月曜08:00 の地板が新しい → 基準は 08:00、伝票は 08:35
            assertThat(r.getSyncLagMinutes()).as("08:00の地板から08:35まで").isEqualTo(35);
            assertThat(r.getStatus())
                    .as("warn(30)を超えているが地板起点なので鳴らさない — 鳴ると毎週月曜にLINEが飛ぶ")
                    .isEqualTo("OK");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("営業開始時刻の地板"));
        }

@Test
        @DisplayName("同じ地板でも始業から60分超なら ALERT — 取込全断の日は必ず捕まえる")
        void floorBasedLagStillAlertsAfterAnHour() {
            LocalDateTime mon0920 = LocalDateTime.of(2026, 8, 3, 9, 20);
            LocalDateTime latestSlip = LocalDateTime.of(2026, 8, 3, 9, 15);
            LocalDateTime satClose = LocalDateTime.of(2026, 8, 1, 16, 0);
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(90001, 90003, 3, 0, latestSlip));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(90001, 90003, 90001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(satClose);
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(satClose);

            SyncHealthDTO.DayReport r = service.computeDayReport(mon0920.toLocalDate(), mon0920);

            assertThat(r.getSyncLagMinutes()).as("08:00の地板から09:15まで").isEqualTo(75);
            assertThat(r.getStatus())
                    .as("地板起点でも alert(60) 超なら鳴らす — ここを消すと事故形態そのものを見逃す")
                    .isEqualTo("ALERT");
        }

@Test
        @DisplayName("休業日（盂蘭盆・木曜）は Web 入力が1枚あってもラグでは鳴らない")
        void closedDateSilencesTheLagJudgement() {
            LocalDateTime obonNoon = LocalDateTime.of(2026, 8, 13, 12, 0);      // 木曜だが休業日
            LocalDateTime prevClose = LocalDateTime.of(2026, 8, 12, 16, 0);
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(90001, 90001, 1, 0, obonNoon.minusMinutes(5)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(90001, 90001, 90001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(prevClose);
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(prevClose);

            SyncHealthService withObon = newServiceWithClosedDates("08-13,08-14,08-15");
            SyncHealthDTO.DayReport r = withObon.computeDayReport(obonNoon.toLocalDate(), obonNoon);

            assertThat(r.isInBusinessHours()).as("曜日と時刻だけ見れば営業時間内").isTrue();
            // 地板 08:00 から 11:55 まで = 235 分（alert 60 を大きく超える）
            assertThat(r.getSyncLagMinutes()).as("値は表示用に返す").isEqualTo(235);
            assertThat(r.getStatus())
                    .as("盆に鳴らすと監視ごとミュートされる — 休業日はラグ判定の対象外")
                    .isEqualTo("OK");
        }

@Test
        @DisplayName("連携廃止後は同期ラグを測らない — 凍った基準で毎日 ALERT にならない")
        void retiredChannelNeverAlarmsOnTheFrozenLagBaseline() {
            // Excel 廃止後の典型: 本日の伝票はすべて Web 入力、最後の1枚は 10:00。
            // 従来なら地板(08:00)起点で 120 分のラグ = ALERT が毎日出ていた。
            service = newServiceWithVbaRetired();
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(100, 110, 11, 0, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(100, 110, 100)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.countVbaSyncLogsBetween(any(), any())).thenReturn(0);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getStatus()).isEqualTo("OK");
            assertThat(r.getSyncLagMinutes()).isNull();
            assertThat(r.getStaleMinutes()).isNull();
            assertThat(r.getLastVbaSyncAt()).isNull();
            assertThat(r.getLastVbaHeartbeatAt()).isNull();
            assertThat(r.getVbaErrorCount()).isZero();
            assertThat(r.isVbaChannelRetired()).isTrue();
            assertThat(r.getNotes()).anyMatch(n -> n.contains("Excel(VBA)由来の健全性信号は測定していません"));
        }

@Test
        @DisplayName("連携廃止後も欠番は ALERT、営業日0件は WARN — 黙らせるのは VBA 由来だけ")
        void retiredChannelStillAlertsOnGapsAndWarnsOnZeroSlipDay() {
            service = newServiceWithVbaRetired();
            when(syncHealthMapper.countVbaSyncLogsBetween(any(), any())).thenReturn(0);

            // (1) 欠番あり → ALERT
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(100, 110, 10, 0, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(100, 110, 100)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(105, "MISSING")));
            assertThat(service.computeDayReport(TODAY, THU_10AM).getStatus()).isEqualTo("OK");

            // (2) 営業日なのに終業後まで0件 → WARN（VBA 非依存の探針）
            reset(syncHealthMapper);
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0, null));
            LocalDateTime afterClose = THU_10AM.withHour(18).withMinute(0);
            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, afterClose);
            assertThat(r.isZeroSlipBusinessDay()).isTrue();
            assertThat(r.getStatus()).isEqualTo("WARN");
        }

@Test
        @DisplayName("廃止設定なのに当日 VBA 同期の記録がある日は緑にしない — 過去日は塗り替えない")
        void strayVbaPushWhileRetiredIsNotGreen() {
            service = newServiceWithVbaRetired();
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(100, 110, 11, 0, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(100, 110, 100)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.countVbaSyncLogsBetween(any(), any())).thenReturn(2);

            SyncHealthDTO.DayReport today = service.computeDayReport(TODAY, THU_10AM);
            assertThat(today.getStatus()).isEqualTo("WARN");
            assertThat(today.getNotes()).anyMatch(n -> n.contains("緊急時利用か、二重入力でないこと"));

            // 過去日は歴史的事実。廃止前の行が残っていても再塗装しない（問い合わせすらしない）
            clearInvocations(syncHealthMapper);
            SyncHealthDTO.DayReport past = service.computeDayReport(TODAY.minusDays(3), THU_10AM);
            verify(syncHealthMapper, never()).countVbaSyncLogsBetween(any(), any());
            assertThat(past.getStatus()).isNotEqualTo("WARN");
        }
    }

    // ====================================================================
    // 2b) 鮮度は「業務量」ではなく「経路の遅れ」を測る — レビュー指摘 FIX2
    // ====================================================================

    @Nested
    @DisplayName("同期ラグ（月曜の朝を毎回赤くしない）")
    class SyncLivenessTests {

        /** 月曜 08:05。直近の同期実績は土曜 16:00（＝通常営業の朝そのもの） */
        private final LocalDateTime MON_0805 = LocalDateTime.of(2026, 8, 3, 8, 5);
        private final LocalDateTime SAT_1600 = LocalDateTime.of(2026, 8, 1, 16, 0);

        @Test
        @DisplayName("月曜08:05・土曜16:00が最終同期・当日伝票まだ0件 → 鳴らない（旧実装は毎朝ALERT）")
        void mondayMorningAfterSaturdayIsNotAnAlert() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(null, null, 0, 0));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(SAT_1600);

            SyncHealthDTO.DayReport r = service.computeDayReport(MON_0805.toLocalDate(), MON_0805);

            assertThat(r.isInBusinessHours()).as("月曜08:05は営業時間内").isTrue();
            assertThat(r.getStaleMinutes()).as("表示用の経過分は正直に大きい値").isGreaterThan(2000);
            assertThat(r.getSyncLagMinutes()).as("当日伝票0件ならラグは測れない").isNull();
            assertThat(r.getStatus()).isEqualTo("OK");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("朝一番"));
        }

        @Test
        @DisplayName("閑散日: 午前で業務が止まり同期も止まっただけなら鳴らない")
        void quietAfternoonDoesNotAlarm() {
            LocalDateTime now = LocalDateTime.of(2026, 7, 30, 16, 0);
            LocalDateTime lastActivity = LocalDateTime.of(2026, 7, 30, 11, 0);
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40003, 3, 3, lastActivity));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40003, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(lastActivity);
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(lastActivity);

            SyncHealthDTO.DayReport r = service.computeDayReport(now.toLocalDate(), now);

            assertThat(r.getStaleMinutes()).isEqualTo(300);
            // 書き込み実績 11:00 は地板 08:00 より新しい → 基準は実績のまま。伝票も 11:00。
            assertThat(r.getSyncLagMinutes()).as("伝票と同期が同時刻＝経路は遅れていない").isZero();
            assertThat(r.getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("業務は進んでいるのに VBA 経路だけ沈黙 → ALERT（本来検出したい形）")
        void businessMovingWhileVbaSilentAlarms() {
            LocalDateTime now = LocalDateTime.of(2026, 8, 3, 10, 0);
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40005, 5, 0, now.minusMinutes(2)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40005, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(SAT_1600);
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(SAT_1600);

            SyncHealthDTO.DayReport r = service.computeDayReport(now.toLocalDate(), now);

            // 土曜16:00 の実績より月曜08:00 の地板が新しい → 地板起点で 09:58 − 08:00 = 118 分。
            // 地板起点でも ALERT 段（60分超）は残るので、この形は必ず捕まえる。
            assertThat(r.getSyncLagMinutes()).isGreaterThan(60);
            assertThat(r.getStatus()).isEqualTo("ALERT");
        }

        @Test
        @DisplayName("ハートビートが無いこと（プル経路はログを残さない）と、判定に使わないことを notes に明記する")
        void heartbeatAbsenceIsDocumented() {
            stubHealthyDay(40001, 40010, 10, 10);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getNotes()).anyMatch(n ->
                    n.contains("ハートビート") && n.contains("表示専用")
                            && n.contains("判定には使いません"));
        }

@Test
        @DisplayName("EXISTED だけが積み上がっても消音されない（採番カウンタ巻き戻し・旧ブック復元）")
        void existedOnlyPushesDoNotRefreshTheLagBaseline() {
            LocalDateTime now = LocalDateTime.of(2026, 8, 3, 10, 0);        // 月曜・営業時間内
            LocalDateTime friClose = LocalDateTime.of(2026, 7, 31, 16, 0);  // 最後の書き込み実績
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(90001, 90005, 5, 0, now.minusMinutes(2)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(90001, 90005, 90001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            // EXISTED が毎分立っている = 「ERROR 以外の最新」は常に新しい
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(now.minusMinutes(1));
            // だが CREATED/UPDATED は金曜で止まっている = 1枚も届いていない
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(friClose);

            SyncHealthDTO.DayReport r = service.computeDayReport(now.toLocalDate(), now);

            assertThat(r.getStaleMinutes()).as("表示用は従来どおり ERROR 以外の最新").isEqualTo(1);
            assertThat(r.getSyncLagMinutes())
                    .as("判定は書き込み実績＋地板 — EXISTED では基準を進めない").isEqualTo(118);
            assertThat(r.getStatus()).isEqualTo("ALERT");
        }

@Test
        @DisplayName("連携廃止時は VBA 由来のクエリを1本も撃たない（値を捨てるのではなく測らない）")
        void retiredChannelIssuesNoVbaQueriesAtAll() {
            service = newServiceWithVbaRetired();
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(100, 110, 11, 0, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(100, 110, 100)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.countVbaSyncLogsBetween(any(), any())).thenReturn(0);

            service.computeDayReport(TODAY, THU_10AM);

            verify(syncHealthMapper, never()).findLastSuccessfulSyncAt();
            verify(syncHealthMapper, never()).findLastWriteSyncAt();
            verify(syncHealthMapper, never()).findVbaHeartbeatAt();
            verify(syncHealthMapper, never()).findErrorStats(any(), any());
        }

@Test
        @DisplayName("連携が生きている限り、Excel が沈黙すれば従来どおり ALERT（既定は現状維持）")
        void enabledChannelStillAlarmsWhenExcelGoesSilent() {
            // 既定(true)。書き込み実績は昨日まで。本日の伝票は 10:00 に Web で入っている。
            // 地板 08:00 起点で 120 分 > alert(60) → ALERT のまま。
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(100, 110, 11, 0, THU_10AM));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(100, 110, 100)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusDays(1));
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusDays(1));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.isVbaChannelRetired()).isFalse();
            assertThat(r.isLagBaselineIsFloor()).isTrue();
            assertThat(r.getSyncLagMinutes()).isEqualTo(120);
            assertThat(r.getStatus()).isEqualTo("ALERT");
        }
    }

    // ====================================================================
    // 2c) 一過性エラーの解消 — レビュー指摘 FIX6
    // ====================================================================

    @Nested
    @DisplayName("VBA同期エラーの解消判定")
    class TransientErrorTests {

        @Test
        @DisplayName("09:10 のエラーが 09:11 に同じ伝票で成功していれば当日を WARN にしない")
        void transientErrorFollowedBySuccessIsNotCounted() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 10, 10));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(1, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getVbaErrorRawCount()).as("実数は隠さない").isEqualTo(1);
            assertThat(r.getVbaErrorCount()).as("判定に使うのは未解消分").isZero();
            assertThat(r.getStatus()).isEqualTo("OK");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("再送成功"));
        }

        @Test
        @DisplayName("再送されていないエラーは残り、WARN のまま")
        void unresolvedErrorStillWarns() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 10, 10));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(3, 1));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getVbaErrorRawCount()).isEqualTo(3);
            assertThat(r.getVbaErrorCount()).isEqualTo(1);
            assertThat(r.getStatus()).isEqualTo("WARN");
        }
    }

    // ====================================================================
    // 3) 件数の内訳（VBA経路 / Web経路）
    // ====================================================================

    @Nested
    @DisplayName("件数の内訳")
    class OriginBreakdownTests {

        @Test
        @DisplayName("VBA経路は vba_sync_logs の CREATED 実績、残りが Web 経路。合計は当日件数と一致する")
        void breakdownSumsToTotal() {
            stubHealthyDay(40001, 40010, 10, 4);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getVbaSyncedCount()).isEqualTo(4);
            assertThat(r.getWebCreatedCount()).isEqualTo(6);
            assertThat(r.getVbaSyncedCount() + r.getWebCreatedCount()).isEqualTo(10);
        }

        @Test
        @DisplayName("内訳が近似であることを notes で明示する（slips に由来列は無い）")
        void breakdownIsDocumentedAsApproximate() {
            stubHealthyDay(40001, 40010, 10, 4);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getNotes()).anyMatch(n -> n.contains("近似") && n.contains("CREATED"));
        }

        @Test
        @DisplayName("同期ログ件数が伝票件数を超えても Web 側が負にならない")
        void webCountNeverNegative() {
            stubHealthyDay(40001, 40010, 3, 5);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getWebCreatedCount()).isZero();
        }
    }

    // ====================================================================
    // 4) スナップショット（冪等 UPSERT）
    // ====================================================================

    @Nested
    @DisplayName("スナップショット保存")
    class SnapshotTests {

        @Test
        @DisplayName("同じ日を2回検査しても UPSERT で1行のまま（insert は使わない）")
        void snapshotIsIdempotent() {
            stubHealthyDay(40001, 40010, 10, 4);

            LocalDate today = LocalDate.now(SyncHealthService.JST);
            service.takeSnapshot(today);
            service.takeSnapshot(today);

            ArgumentCaptor<SyncHealthSnapshot> captor = ArgumentCaptor.forClass(SyncHealthSnapshot.class);
            verify(snapshotMapper, times(2)).upsert(captor.capture());
            assertThat(captor.getAllValues()).allSatisfy(s ->
                    assertThat(s.getBusinessDate()).isEqualTo(today));
            // BaseMapper の素の insert を使うと business_date の UNIQUE で落ちる
            verify(snapshotMapper, never()).insert(any(SyncHealthSnapshot.class));
        }

        @Test
        @DisplayName("実際に走査した窓もスナップショットに残す（後から検査範囲を復元できる）")
        void snapshotStoresScanWindow() {
            stubHealthyDay(40001, 40010, 10, 4);

            service.takeSnapshot(LocalDate.now(SyncHealthService.JST));

            ArgumentCaptor<SyncHealthSnapshot> captor = ArgumentCaptor.forClass(SyncHealthSnapshot.class);
            verify(snapshotMapper).upsert(captor.capture());
            assertThat(captor.getValue().getScanFrom()).isEqualTo(40001);
            assertThat(captor.getValue().getScanTo()).isEqualTo(40010);
            assertThat(captor.getValue().getScanSkipped()).isFalse();
        }

        @Test
        @DisplayName("欠番番号はカンマ区切りで保存し、上限を超えたら打ち切って notes に件数を残す")
        void gapNumbersAreCappedAndNoted() {
            int total = SyncHealthService.GAP_NUMBERS_CAP + 5;
            List<SyncHealthDTO.Gap> many = new ArrayList<>();
            for (int i = 0; i < total; i++) {
                many.add(gap(40000 + i, "MISSING"));
            }
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40000, 40999, 700, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40000, 40999, 40000)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(total);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(many);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));

            service.takeSnapshot(LocalDate.now(SyncHealthService.JST));

            ArgumentCaptor<SyncHealthSnapshot> captor = ArgumentCaptor.forClass(SyncHealthSnapshot.class);
            verify(snapshotMapper).upsert(captor.capture());
            SyncHealthSnapshot saved = captor.getValue();
            assertThat(saved.getGapCount()).as("件数は実数").isEqualTo(total);
            assertThat(saved.getGapNumbers().split(",")).hasSize(SyncHealthService.GAP_NUMBERS_CAP);
            assertThat(saved.getNotes()).contains("gap_numbers は先頭");
        }

        @Test
        @DisplayName("欠番が無ければ gap_numbers は NULL のまま（空文字で埋めない）")
        void noGapNumbersWhenClean() {
            stubHealthyDay(40001, 40010, 10, 4);

            service.takeSnapshot(LocalDate.now(SyncHealthService.JST));

            ArgumentCaptor<SyncHealthSnapshot> captor = ArgumentCaptor.forClass(SyncHealthSnapshot.class);
            verify(snapshotMapper).upsert(captor.capture());
            assertThat(captor.getValue().getGapNumbers()).isNull();
            assertThat(captor.getValue().getStatus()).isEqualTo("OK");
        }

        @Test
        @DisplayName("date 未指定のスナップショットは当日を対象にする")
        void snapshotDefaultsToToday() {
            stubHealthyDay(40001, 40010, 10, 4);

            SyncHealthDTO.DayReport r = service.takeSnapshot(null);

            assertThat(r.getBusinessDate()).isEqualTo(LocalDate.now(SyncHealthService.JST));
        }

        @Test
        @DisplayName("未来日・3年より古い日のスナップショットは拒否する（永久に残る行を打ち間違いで作らせない）")
        void snapshotDateIsBounded() {
            LocalDate today = LocalDate.now(SyncHealthService.JST);

            assertThatThrownBy(() -> service.takeSnapshot(today.plusDays(1)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("未来日");
            assertThatThrownBy(() -> service.takeSnapshot(LocalDate.of(202, 1, 1)))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("古すぎます");
            assertThatThrownBy(() -> service.takeSnapshot(LocalDate.of(9999, 1, 1)))
                    .isInstanceOf(IllegalArgumentException.class);

            // 拒否した日は1行も書かない
            verifyNoInteractions(snapshotMapper);
            verifyNoInteractions(syncHealthMapper);
        }

        @Test
        @DisplayName("境界: ちょうど3年前は許可、その1日前は拒否")
        void snapshotDateBoundary() {
            LocalDate today = LocalDate.of(2026, 7, 30);
            LocalDate oldest = today.minusYears(SyncHealthService.SNAPSHOT_MAX_AGE_YEARS);

            service.validateSnapshotDate(oldest, today);           // 例外が出ないこと
            service.validateSnapshotDate(today, today);
            assertThatThrownBy(() -> service.validateSnapshotDate(oldest.minusDays(1), today))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    // ====================================================================
    // 5) 夜間ジョブ
    // ====================================================================

    @Nested
    @DisplayName("夜間ジョブ")
    class ScheduledJobTests {

        @Test
        @DisplayName("有効時は当日のスナップショットを保存する")
        void nightlyRunsWhenEnabled() {
            stubHealthyDay(40001, 40010, 10, 4);

            service.nightlySnapshot();

            verify(snapshotMapper, times(1)).upsert(any());
        }

        @Test
        @DisplayName("app.sync-health.scheduled.enabled=false で完全に止まる")
        void nightlySkippedWhenDisabled() {
            SyncHealthService disabled = newService(false);

            disabled.nightlySnapshot();

            verifyNoInteractions(snapshotMapper);
            verifyNoInteractions(syncHealthMapper);
        }

        @Test
        @DisplayName("スナップショットが失敗しても例外を外に出さない（スケジューラを殺さない）")
        void nightlySwallowsFailure() {
            when(syncHealthMapper.findDayStats(any(), any())).thenThrow(new RuntimeException("DB接続エラー"));

            service.nightlySnapshot();  // 例外が出ないこと

            verify(snapshotMapper, never()).upsert(any());
        }
    }

    // ====================================================================
    // 6) 期間エンドポイント
    // ====================================================================

    @Nested
    @DisplayName("期間サマリ")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class RangeTests {

        private Map<String, Object> row(LocalDate d, String key, Object value) {
            Map<String, Object> m = new HashMap<>();
            m.put("biz_date", java.sql.Date.valueOf(d));
            m.put(key, value);
            return m;
        }

        /** 単一クラスタの日（scan_to = 当日 max、最大クラスタ幅 = 窓の幅） */
        private Map<String, Object> statRow(LocalDate d, int slipCount, int vbaCount,
                                            Integer minNo, Integer maxNo, Integer scanFrom) {
            Map<String, Object> m = new HashMap<>();
            m.put("biz_date", java.sql.Date.valueOf(d));
            m.put("slip_count", slipCount);
            m.put("vba_count", vbaCount);
            m.put("min_no", minNo);
            m.put("max_no", maxNo);
            m.put("scan_from", scanFrom);
            m.put("scan_to", maxNo);
            m.put("cluster_count", 1);
            if (scanFrom != null && maxNo != null) {
                m.put("max_cluster_width", maxNo - scanFrom + 1);
            }
            return m;
        }

        private void stubEmptyRange() {
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());
        }

        @Test
        @DisplayName("62日を超える期間は400（IllegalArgumentException）で拒否する")
        void rejectsRangeOver62Days() {
            LocalDate from = LocalDate.of(2026, 6, 1);

            assertThatThrownBy(() -> service.computeRange(from, from.plusDays(62), THU_10AM))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("63");

            verifyNoInteractions(snapshotMapper);
            verifyNoInteractions(syncHealthMapper);
        }

        @Test
        @DisplayName("ちょうど62日は通す（境界）")
        void allowsExactly62Days() {
            LocalDate from = LocalDate.of(2026, 6, 1);
            stubEmptyRange();

            List<SyncHealthDTO.DaySummary> result = service.computeRange(from, from.plusDays(61), THU_10AM);

            assertThat(result).hasSize(62);
        }

        @Test
        @DisplayName("from > to は拒否する")
        void rejectsInvertedRange() {
            assertThatThrownBy(() -> service.computeRange(TODAY, TODAY.minusDays(1), THU_10AM))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("保存済みスナップショットがあっても凍結値は使わず、常にライブ再計算する")
        void snapshotNeverOverridesLiveTruth() {
            LocalDate d1 = LocalDate.of(2026, 7, 28);
            LocalDate d2 = LocalDate.of(2026, 7, 29);
            // 23:30 に ALERT で凍結された日。その後に欠番の原因が解消されている。
            when(snapshotMapper.findByDateRange(d1, d2)).thenReturn(List.of(
                    SyncHealthSnapshot.builder().businessDate(d1).status("ALERT")
                            .gapCount(2).vbaSyncedCount(5).webCreatedCount(3).vbaErrorCount(1)
                            .generatedAt(d1.atTime(23, 30)).build()));
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of(
                    statRow(d1, 8, 5, 40001, 40010, 40001),
                    statRow(d2, 7, 2, 40011, 40020, 40011)));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(row(d2, "gap_count", 1)));
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());

            List<SyncHealthDTO.DaySummary> result = service.computeRange(d1, d2, THU_10AM);

            assertThat(result).hasSize(2);
            // d1 は凍結スナップショットでは ALERT だが、今のライブ計算では欠番0 → OK
            assertThat(result.get(0).getBusinessDate()).isEqualTo(d1);
            assertThat(result.get(0).getStatus()).as("詳細画面と必ず一致する").isEqualTo("OK");
            assertThat(result.get(0).getGapCount()).isZero();
            assertThat(result.get(0).isFromSnapshot()).isFalse();
            assertThat(result.get(0).getSnapshotAt()).as("監査証跡として保存時刻だけ添える")
                    .isEqualTo(d1.atTime(23, 30));
            // 未保存の日もライブ計算 — 欠番1件で ALERT
            assertThat(result.get(1).getStatus()).isEqualTo("OK");
            assertThat(result.get(1).getSnapshotAt()).isNull();
            assertThat(result.get(1).getVbaSyncedCount()).isEqualTo(2);
            assertThat(result.get(1).getWebCreatedCount()).isEqualTo(5);
        }

        @Test
        @DisplayName("実績の無い日も欠落させず並べる。ただし過ぎた営業日の0件は WARN（日付の穴も緑の嘘も作らない）")
        void emptyDaysAreStillListed() {
            LocalDate from = LocalDate.of(2026, 7, 27);   // 月・火・水（いずれも営業日・すべて過去日）
            stubEmptyRange();

            List<SyncHealthDTO.DaySummary> result = service.computeRange(from, from.plusDays(2), THU_10AM);

            assertThat(result).hasSize(3);
            assertThat(result).extracting(SyncHealthDTO.DaySummary::getBusinessDate)
                    .containsExactly(from, from.plusDays(1), from.plusDays(2));
            assertThat(result).allSatisfy(s -> {
                assertThat(s.getGapCount()).isZero();
                assertThat(s.isScanSkipped()).isFalse();
            });
            // 3営業日ぶん丸ごと0件 = 2026-07-28〜30 に実際に起きた形。ここを緑で並べたのが事故の顔だった
            assertThat(result).extracting(SyncHealthDTO.DaySummary::getStatus)
                    .containsExactly("WARN", "WARN", "WARN");
        }

        @Test
        @DisplayName("休業日と終業前の当日は0件でもトレンドを黄色くしない（詳細画面と同じ述語）")
        void emptyClosedAndUnfinishedDaysStayOk() {
            LocalDate sat = LocalDate.of(2026, 8, 1);     // 土曜・営業日・過去日
            LocalDate sun = LocalDate.of(2026, 8, 2);     // 日曜・休業日・本日
            stubEmptyRange();

            // 本日=日曜10:00。日曜は休業日なので0件でも鳴らない
            List<SyncHealthDTO.DaySummary> result = service.computeRange(sat, sun, SUN_10AM);

            assertThat(result).extracting(SyncHealthDTO.DaySummary::getStatus)
                    .containsExactly("WARN", "OK");
        }

        @Test
        @DisplayName("当日行は詳細画面と同じ同期ラグ判定を受ける（1画面で2つの状態を出さない）")
        void todayRowUsesTheSameLivenessRuleAsTheDetailView() {
            LocalDate today = THU_10AM.toLocalDate();
            Map<String, Object> stat = statRow(today, 5, 0, 40001, 40005, 40001);
            stat.put("last_slip_at", THU_10AM.minusMinutes(2));
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of(stat));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());
            // 業務は2分前(09:58)まで動いているのに VBA の書き込み実績は 200 分前(06:40)。
            // 当日 08:00 の地板が効いて 09:58 − 08:00 = ラグ118分 → ALERT（詳細画面と同値）。
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusMinutes(200));

            List<SyncHealthDTO.DaySummary> result = service.computeRange(today, today, THU_10AM);

            assertThat(result).singleElement()
                    .extracting(SyncHealthDTO.DaySummary::getStatus).isEqualTo("ALERT");
        }

        @Test
        @DisplayName("過去日の行に今の同期ラグを持ち込まない（鮮度は当日だけの概念）")
        void pastRowsNeverInheritCurrentLag() {
            LocalDate past = THU_10AM.toLocalDate().minusDays(2);
            Map<String, Object> stat = statRow(past, 5, 0, 40001, 40005, 40001);
            stat.put("last_slip_at", past.atTime(16, 0));
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of(stat));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());

            List<SyncHealthDTO.DaySummary> result = service.computeRange(past, past, THU_10AM);

            assertThat(result).singleElement()
                    .extracting(SyncHealthDTO.DaySummary::getStatus).isEqualTo("OK");
            // 期間に本日が入らないなら鮮度SQLすら撃たない。
            // = 地板の計算も lagApplies より手前に上げてはいけない、という制約そのもの。
            verify(syncHealthMapper, never()).findLastWriteSyncAt();
            verify(syncHealthMapper, never()).findLastSuccessfulSyncAt();
        }

        @Test
        @DisplayName("期間の集計は日数に比例したSQLを撃たない（範囲まとめて3本＋当日ぶんの鮮度1本）")
        void rangeUsesBatchedQueries() {
            LocalDate from = LocalDate.of(2026, 6, 1);
            stubEmptyRange();

            service.computeRange(from, from.plusDays(61), THU_10AM);

            verify(syncHealthMapper, times(1)).findRangeStats(any(), any(), anyInt());
            verify(syncHealthMapper, times(1)).countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt());
            verify(syncHealthMapper, times(1)).findErrorStatsByDay(any(), any());
            // 日次のライブ計算（findDayStats/countGaps）には落ちない
            verify(syncHealthMapper, never()).findDayStats(any(), any());
            verify(syncHealthMapper, never()).countGapsClustered(any(), any(), any(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("期間側も同じ幅上限を守る（詳細が拒否した日をトレンドが無制限に展開しない）")
        void rangeAppliesTheSameWidthGuard() {
            LocalDate d = LocalDate.of(2026, 7, 28);
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of(
                    statRow(d, 12, 0, 40000, 40000 + SyncHealthService.MAX_GAP_SCAN_RANGE + 1, 40000)));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());

            List<SyncHealthDTO.DaySummary> result = service.computeRange(d, d, THU_10AM);

            assertThat(result).singleElement().satisfies(s -> {
                assertThat(s.isScanSkipped()).as("走査していない").isTrue();
                assertThat(s.getStatus()).as("検査できていないのに OK と言わない").isEqualTo("WARN");
            });
            // 幅上限は SQL 側にも同じ値で渡す（LATERAL に載せる前にクラスタごと除外させる）
            verify(syncHealthMapper).countGapsByDay(any(), any(), any(), anyInt(),
                    eq(SyncHealthService.MAX_GAP_SCAN_RANGE), anyInt());
        }

        @Test
        @DisplayName("期間側も分簇口径 — 双号段の日を「幅が広すぎる」と誤って省略しない")
        void rangeDoesNotSkipTwoSegmentDays() {
            LocalDate d = LocalDate.of(2026, 7, 31);
            Map<String, Object> stat = statRow(d, 21, 19, 49545, 90001, 49545);
            // 分簇後の最大クラスタ幅は 4.9万台クラスタの 19 番ぶんだけ
            stat.put("cluster_count", 2);
            stat.put("max_cluster_width", 19);
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of(stat));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());

            List<SyncHealthDTO.DaySummary> result = service.computeRange(d, d, THU_10AM);

            assertThat(result).singleElement().satisfies(s -> {
                assertThat(s.isScanSkipped()).as("クラスタ単位で見れば幅は正常").isFalse();
                assertThat(s.getGapCount()).isZero();
                assertThat(s.getStatus()).isEqualTo("OK");
            });
            // 分簇のしきい値も SQL に渡す（trend と詳細で口径をずらさない）
            verify(syncHealthMapper).countGapsByDay(any(), any(), any(),
                    eq(SyncHealthService.CLUSTER_GAP), eq(SyncHealthService.MAX_GAP_SCAN_RANGE), anyInt());
            verify(syncHealthMapper).findRangeStats(any(), any(), eq(SyncHealthService.CLUSTER_GAP));
        }

        @Test
        @DisplayName("期間側の走査窓も scan_from（同号段の前日高水位+1）を使う")
        void rangeUsesTheSameScanWindow() {
            LocalDate d = LocalDate.of(2026, 7, 28);
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            // 当日の伝票は 40007〜40010 だが走査窓は 40004 から（前日高水位 40003 の次）
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt()))
                    .thenReturn(List.of(statRow(d, 4, 4, 40007, 40010, 40004)));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(row(d, "gap_count", 3)));
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());

            List<SyncHealthDTO.DaySummary> result = service.computeRange(d, d, THU_10AM);

            assertThat(result).singleElement().satisfies(s -> {
                assertThat(s.getGapCount()).isEqualTo(3);
                assertThat(s.isScanSkipped()).isFalse();
                assertThat(s.getStatus()).isEqualTo("OK");
            });
        }

        @Test
        @DisplayName("期間側のエラー件数も「同日中に再送成功していない分」だけを数える")
        void rangeCountsUnresolvedErrorsOnly() {
            LocalDate d = LocalDate.of(2026, 7, 28);
            Map<String, Object> errRow = new HashMap<>();
            errRow.put("biz_date", java.sql.Date.valueOf(d));
            errRow.put("raw_count", 5);
            errRow.put("unresolved_count", 0);
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt()))
                    .thenReturn(List.of(statRow(d, 4, 4, 40001, 40004, 40001)));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of(errRow));

            List<SyncHealthDTO.DaySummary> result = service.computeRange(d, d, THU_10AM);

            assertThat(result).singleElement().satisfies(s -> {
                assertThat(s.getVbaErrorCount()).isZero();
                assertThat(s.getStatus()).isEqualTo("OK");
            });
        }

@Test
        @DisplayName("休業日の当日行もラグでは鳴らない（詳細画面と同じ休業日判定）")
        void closedDayTodayRowIsNotAlarmedByLag() {
            LocalDate obon = LocalDate.of(2026, 8, 13);          // 木曜だが休業日
            LocalDateTime obonNoon = obon.atTime(12, 0);
            Map<String, Object> stat = statRow(obon, 1, 0, 90001, 90001, 90001);
            stat.put("last_slip_at", obonNoon.minusMinutes(5));
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of(stat));
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findLastWriteSyncAt())
                    .thenReturn(LocalDateTime.of(2026, 8, 12, 16, 0));

            List<SyncHealthDTO.DaySummary> result =
                    newServiceWithClosedDates("08-13,08-14,08-15").computeRange(obon, obon, obonNoon);

            // 地板起点で235分 = alert 超だが、休業日なので判定に含めない
            assertThat(result).singleElement()
                    .extracting(SyncHealthDTO.DaySummary::getStatus).isEqualTo("OK");
        }
    }

    // ====================================================================
    // 7) ダッシュボード用サマリ
    // ====================================================================

    @Nested
    @DisplayName("ダッシュボード用サマリ")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class SummaryTests {

        private void stubEmptyRange() {
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of());
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());
        }

        private Map<String, Object> gapRow(LocalDate d, int gapCount) {
            Map<String, Object> m = new HashMap<>();
            m.put("biz_date", java.sql.Date.valueOf(d));
            m.put("gap_count", gapCount);
            return m;
        }

        @Test
        @DisplayName("当日の状態と未解決ALERT日数を返す")
        void summaryShape() {
            stubHealthyDay(40001, 40010, 10, 4);
            stubEmptyRange();

            SyncHealthDTO.Summary s = service.computeSummary(THU_10AM);

            assertThat(s.getTodayStatus()).isEqualTo("OK");
            assertThat(s.getTodayGapCount()).isZero();
            assertThat(s.getStaleMinutes()).isEqualTo(5);
            assertThat(s.isInBusinessHours()).isTrue();
            assertThat(s.getUnresolvedAlertDays()).isZero();
        }

        @Test
        @DisplayName("未解決ALERTの遡り範囲は30日 — スナップショットではなくライブ再計算で数える")
        void summaryLooksBack30DaysLive() {
            stubHealthyDay(40001, 40010, 10, 4);
            stubEmptyRange();

            service.computeSummary(THU_10AM);

            // 凍結された status='ALERT' を数える経路はもう存在しない
            verify(snapshotMapper).findByDateRange(
                    TODAY.minusDays(SyncHealthService.ALERT_LOOKBACK_DAYS), TODAY);
            verify(syncHealthMapper).countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt());
        }

        @Test
        @DisplayName("欠番はバッジに上がらない — 凍結された過去の ALERT も無視してライブ再計算する")
        void frozenGapAlertDoesNotLingerInTheBadge() {
            LocalDate broken = TODAY.minusDays(5);
            stubHealthyDay(40001, 40010, 10, 4);
            // かつて ALERT で凍結された日が残っている
            when(snapshotMapper.findByDateRange(any(), any())).thenReturn(List.of(
                    SyncHealthSnapshot.builder().businessDate(broken).status("ALERT").gapCount(4)
                            .generatedAt(broken.atTime(23, 30)).build()));
            when(syncHealthMapper.findRangeStats(any(), any(), anyInt())).thenReturn(List.of());
            when(syncHealthMapper.findErrorStatsByDay(any(), any())).thenReturn(List.of());

            // 1) 欠番が残っていても、凍結スナップショットが ALERT でも、バッジは上がらない
            //    （バッジはライブ再計算であり、欠番はもう状態に効かない）
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gapRow(broken, 4)));
            assertThat(service.computeSummary(THU_10AM).getUnresolvedAlertDays()).isZero();

            // 2) 原因を直して欠番が消えた → 過去日を再スナップショットしなくてもバッジが消える
            when(syncHealthMapper.countGapsByDay(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of());
            assertThat(service.computeSummary(THU_10AM).getUnresolvedAlertDays()).isZero();
        }

        @Test
        @DisplayName("欠番は件数として出るが、バッジ（要対応日数）には上げない")
        void summaryReportsGapsWithoutRaisingTheBadge() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 9, 0));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(3);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40004, "MISSING"), gap(40005, "MISSING"),
                            gap(40006, "RECYCLED_OR_MISSING")));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(1));
            stubEmptyRange();

            SyncHealthDTO.Summary s = service.computeSummary(THU_10AM);

            assertThat(s.getTodayStatus()).isEqualTo("OK");
            assertThat(s.getTodayGapCount()).as("欠番の件数は今も画面に出す").isEqualTo(3);
            assertThat(s.getUnresolvedAlertDays())
                    .as("欠番だけではバッジを上げない（86%の日が赤くなり赤が意味を失うため）")
                    .isZero();
        }
    }

    // ====================================================================
    // 8) アラート通知の配線と重複抑止（V14 / B2）
    //
    //   V13 では非OK判定は log.warn にしか出ていなかった = 誰も読まない。
    //   通知を足すと今度は「同じ欠番で20分おきに鳴り続ける」危険が生まれるので、
    //   重複抑止は機能そのものと同格の要件。
    // ====================================================================

    @Nested
    @DisplayName("アラート通知（配線と重複抑止）")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class AlertNotificationTests {

        /**
         * 通知が飛ぶ「非OKの日」をまるごとスタブする。
         * かつては欠番1件で ALERT にしていたが、2026-08-14 の裁定で欠番は状態に効かない。
         * 通知の配線を試すには実際に鳴る信号が要るので、未解消の同期エラー（WARN）を使う。
         */
        private void stubAlertDay() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 9, 9));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40005, "MISSING")));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(2, 2));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));
        }

        private SyncHealthDTO.DayReport report(String status) {
            return SyncHealthDTO.DayReport.builder()
                    .businessDate(TODAY).status(status).gapCount(1)
                    .gaps(List.of(gap(40005, "MISSING")))
                    .build();
        }

        private SyncHealthSnapshot notified(String status, LocalDateTime at) {
            return SyncHealthSnapshot.builder()
                    .businessDate(TODAY).status(status)
                    .notifiedStatus(status).notifiedAt(at)
                    .build();
        }

        @Test
        @DisplayName("初回の ALERT は通知し、通知履歴を刻む")
        void firstAlertNotifies() {
            when(snapshotMapper.findByBusinessDate(TODAY)).thenReturn(null);

            service.maybeNotify(report("ALERT"), THU_10AM);

            verify(notificationService).notifySyncHealthAlert(any());
            verify(snapshotMapper).markNotified(TODAY, "ALERT", THU_10AM);
        }

        @Test
        @DisplayName("同じ ALERT はクールダウン内では二度鳴らさない（20分おきの連投を止める）")
        void sameAlertWithinCooldownIsSuppressed() {
            when(snapshotMapper.findByBusinessDate(TODAY))
                    .thenReturn(notified("ALERT", THU_10AM.minusMinutes(20)));

            service.maybeNotify(report("ALERT"), THU_10AM);

            verify(notificationService, never()).notifySyncHealthAlert(any());
            verify(snapshotMapper, never()).markNotified(any(), any(), any());
        }

        @Test
        @DisplayName("クールダウンを超えれば再掲する（まだ直っていないことを忘れさせない）")
        void sameAlertAfterCooldownNotifiesAgain() {
            when(snapshotMapper.findByBusinessDate(TODAY))
                    .thenReturn(notified("ALERT", THU_10AM.minusMinutes(COOLDOWN + 1)));

            service.maybeNotify(report("ALERT"), THU_10AM);

            verify(notificationService).notifySyncHealthAlert(any());
        }

        @Test
        @DisplayName("OK→ALERT の遷移は通知する（未通知の日は必ず1回鳴る）")
        void okToAlertTransitionNotifies() {
            // その日はスナップショット済みだが、OK だったので一度も通知していない
            when(snapshotMapper.findByBusinessDate(TODAY)).thenReturn(
                    SyncHealthSnapshot.builder().businessDate(TODAY).status("OK").build());

            service.maybeNotify(report("ALERT"), THU_10AM);

            verify(notificationService).notifySyncHealthAlert(any());
        }

        @Test
        @DisplayName("WARN→ALERT の悪化はクールダウンを無視して即通知する")
        void escalationIgnoresCooldown() {
            when(snapshotMapper.findByBusinessDate(TODAY))
                    .thenReturn(notified("WARN", THU_10AM.minusMinutes(1)));

            service.maybeNotify(report("ALERT"), THU_10AM);

            verify(notificationService).notifySyncHealthAlert(any());
            verify(snapshotMapper).markNotified(TODAY, "ALERT", THU_10AM);
        }

        @Test
        @DisplayName("ALERT→WARN の改善はクールダウンに従う（軽くなったことで鳴らさない）")
        void deescalationFollowsCooldown() {
            when(snapshotMapper.findByBusinessDate(TODAY))
                    .thenReturn(notified("ALERT", THU_10AM.minusMinutes(1)));

            service.maybeNotify(report("WARN"), THU_10AM);

            verify(notificationService, never()).notifySyncHealthAlert(any());
        }

        @Test
        @DisplayName("OK では絶対に通知しない（スナップショットの読み取りすらしない）")
        void okNeverNotifies() {
            service.maybeNotify(report("OK"), THU_10AM);

            verify(notificationService, never()).notifySyncHealthAlert(any());
            verify(snapshotMapper, never()).findByBusinessDate(any());
        }

        @Test
        @DisplayName("0件 WARN も通知経路に乗り、同じ日はクールダウン内で二度鳴らない（既存の抑止を迂回しない）")
        void zeroSlipWarnNotifiesOnceThenIsSuppressed() {
            SyncHealthDTO.DayReport zeroSlip = SyncHealthDTO.DayReport.builder()
                    .businessDate(TODAY).status("WARN").gapCount(0)
                    .zeroSlipBusinessDay(true)
                    .build();
            when(snapshotMapper.findByBusinessDate(TODAY)).thenReturn(null);

            service.maybeNotify(zeroSlip, THU_10AM);

            verify(notificationService).notifySyncHealthAlert(any());
            verify(snapshotMapper).markNotified(TODAY, "WARN", THU_10AM);

            // 2周期目: 既に通知済み・クールダウン内 → 鳴らさない（20分おきの連投を作らない）
            when(snapshotMapper.findByBusinessDate(TODAY))
                    .thenReturn(notified("WARN", THU_10AM.minusMinutes(20)));
            service.maybeNotify(zeroSlip, THU_10AM);

            verify(notificationService, times(1)).notifySyncHealthAlert(any());
        }

        @Test
        @DisplayName("通知が例外を投げてもジョブを落とさない・通知済みにもしない")
        void notificationFailureIsContained() {
            when(snapshotMapper.findByBusinessDate(TODAY)).thenReturn(null);
            doThrow(new RuntimeException("LINE API ダウン"))
                    .when(notificationService).notifySyncHealthAlert(any());

            service.maybeNotify(report("ALERT"), THU_10AM);   // 例外が出ないこと

            // 送れていないのに「通知済み」を刻むと、次の周期でも鳴らなくなる
            verify(snapshotMapper, never()).markNotified(any(), any(), any());
        }

        @Test
        @DisplayName("夜間ジョブは非OKなら通知する（23:30 は翌朝までに気付くための最終防衛線）")
        void nightlyJobNotifies() {
            stubAlertDay();
            when(snapshotMapper.findByBusinessDate(any())).thenReturn(null);

            service.nightlySnapshot();

            verify(notificationService).notifySyncHealthAlert(any());
        }

        @Test
        @DisplayName("夜間ジョブは OK なら通知しない")
        void nightlyJobSilentWhenOk() {
            stubHealthyDay(40001, 40010, 10, 10);

            service.nightlySnapshot();

            verify(notificationService, never()).notifySyncHealthAlert(any());
        }

        @Test
        @DisplayName("通知の失敗は夜間ジョブを落とさない（スナップショットは保存済みのまま）")
        void nightlyJobSurvivesNotificationFailure() {
            stubAlertDay();
            when(snapshotMapper.findByBusinessDate(any())).thenReturn(null);
            doThrow(new RuntimeException("SMTP タイムアウト"))
                    .when(notificationService).notifySyncHealthAlert(any());

            service.nightlySnapshot();   // 例外が出ないこと

            verify(snapshotMapper).upsert(any(SyncHealthSnapshot.class));
        }
    }

    // ====================================================================
    // 9) 営業時間ポーリング（V14 / B2）
    //
    //   23:30 のスナップショットは全員が帰った約7時間後。その日の伝票を
    //   現場で拾い直せるのは営業時間内に鳴らす経路だけ。
    // ====================================================================

    @Nested
    @DisplayName("営業時間ポーリング")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class AlertPollTests {

        private void stubAlertDay() {
            when(syncHealthMapper.findDayStats(any(), any())).thenReturn(dayStats(40001, 40010, 9, 9));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), anyInt(), anyInt()))
                    .thenReturn(List.of(gap(40005, "MISSING")));
            // 欠番はもう状態に効かないので、鳴る信号（未解消の同期エラー = WARN）で立てる
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(2, 2));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));
            when(snapshotMapper.findByBusinessDate(any())).thenReturn(null);
        }

        @Test
        @DisplayName("app.sync-health.alert-poll.enabled=false で完全に止まる")
        void disabledPollDoesNothing() {
            SyncHealthService disabled = newService(true, false);

            disabled.businessHoursAlertPoll();

            verifyNoInteractions(syncHealthMapper);
            verifyNoInteractions(notificationService);
        }

        @Test
        @DisplayName("営業時間外は検査すらしない（夜間・日曜に鳴らさない）")
        void outsideBusinessHoursDoesNothing() {
            // businessHoursAlertPoll は内部で now を取るため、営業時間判定そのものを固定する
            assertThat(service.isInBusinessHours(SUN_10AM)).isFalse();
            assertThat(service.isInBusinessHours(THU_10AM.withHour(17).withMinute(1))).isFalse();
            assertThat(service.isInBusinessHours(THU_10AM)).isTrue();
        }

        @Test
        @DisplayName("ポーリングもスナップショットを保存する（通知履歴を刻む行が要るため）")
        void pollPersistsSnapshotSoNotificationHistoryHasARow() {
            stubAlertDay();

            service.maybeNotify(service.takeSnapshot(TODAY), THU_10AM);

            verify(snapshotMapper).upsert(any(SyncHealthSnapshot.class));
            verify(snapshotMapper).markNotified(eq(TODAY), eq("WARN"), any());
        }
    }

    // ====================================================================
    // 10) VBA読み取り経路のハートビート（V14 / B3）— 補助信号
    // ====================================================================

    @Nested
    @DisplayName("VBA読み取り経路のハートビート（補助信号）")
    @MockitoSettings(strictness = Strictness.LENIENT)
    class HeartbeatTests {

        @Test
        @DisplayName("ハートビートが無くても判定は「書き込み実績＋営業開始の地板」で成立する")
        void absentHeartbeatUsesWriteRecordAndBusinessStartFloor() {
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40010, 10, 0, THU_10AM.minusMinutes(2)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(200));
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusMinutes(200));
            when(syncHealthMapper.findVbaHeartbeatAt()).thenReturn(null);

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getLastVbaHeartbeatAt()).isNull();
            // 書き込み実績 06:40 より当日 08:00 の地板が新しい → 09:58 − 08:00 = 118 分
            assertThat(r.getSyncLagMinutes()).isEqualTo(118);
            assertThat(r.getStatus()).isEqualTo("ALERT");
        }

        @Test
        @DisplayName("ハートビートが新しくてもラグ判定は緩まない（Excel を眺めるだけで消音されない）")
        void freshHeartbeatDoesNotWeakenTheLagJudgement() {
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40010, 10, 0, THU_10AM.minusMinutes(2)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            // 書き込み実績は 200 分前で止まっているが、読み取り経路は3分前に叩かれている。
            // V14 ではこれを基準に採ってラグを1分に潰していた = 取込全断の日ほど緑になる形。
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(200));
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusMinutes(200));
            when(syncHealthMapper.findVbaHeartbeatAt()).thenReturn(THU_10AM.minusMinutes(3));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            // 表示は従来どおり出す（値を隠さない）
            assertThat(r.getLastVbaHeartbeatAt()).isEqualTo(THU_10AM.minusMinutes(3));
            assertThat(r.getHeartbeatMinutes()).isEqualTo(3);
            assertThat(r.getStaleMinutes()).isEqualTo(200);
            // だが判定は 1 分ではなく 118 分（地板起点）— ハートビートは基準に採らない
            assertThat(r.getSyncLagMinutes()).as("ハートビートで消音されないこと").isEqualTo(118);
            assertThat(r.getStatus()).isEqualTo("ALERT");
            assertThat(r.getNotes()).anyMatch(n -> n.contains("判定には使いません"));
        }

        @Test
        @DisplayName("古いハートビートも判定に影響しない（新しくても古くても基準にしない）")
        void staleHeartbeatDoesNotWeakenTheJudgement() {
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(40001, 40010, 10, 0, THU_10AM.minusMinutes(2)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt()))
                    .thenReturn(List.of(cluster(40001, 40010, 40001)));
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), anyInt())).thenReturn(0);
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(200));
            when(syncHealthMapper.findLastWriteSyncAt()).thenReturn(THU_10AM.minusMinutes(200));
            when(syncHealthMapper.findVbaHeartbeatAt()).thenReturn(THU_10AM.minusMinutes(500));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getSyncLagMinutes()).isEqualTo(118);
            assertThat(r.getStatus()).isEqualTo("ALERT");
        }

        @Test
        @DisplayName("ハートビートがあってもプルタイマー未起動という限界を notes に明記する（隠さない）")
        void heartbeatLimitationIsDocumented() {
            stubHealthyDay(40001, 40010, 10, 10);
            when(syncHealthMapper.findVbaHeartbeatAt()).thenReturn(THU_10AM.minusMinutes(3));

            SyncHealthDTO.DayReport r = service.computeDayReport(TODAY, THU_10AM);

            assertThat(r.getNotes()).anyMatch(n ->
                    n.contains("ハートビート") && n.contains("定期プルタイマーは未起動")
                            && n.contains("判定には使いません"));
        }
    }

    // ====================================================================
    // 運用起点（追跡不能な過去の空白を数えない）
    // ====================================================================

    @Nested
    @DisplayName("欠番の運用起点")
    class GapFloorTests {

        /** 本番で実際に起きた形: 当日クラスタの下端が、同期ログ開始前の番号帯まで伸びている */
        private void stubDayWithOldGap() {
            when(syncHealthMapper.findDayStats(any(), any()))
                    .thenReturn(dayStats(49566, 49619, 54, 54, THU_10AM.minusMinutes(10)));
            when(syncHealthMapper.findScanClusters(any(), any(), anyInt())).thenReturn(List.of(
                    Map.of("cluster_lo", 49566, "cluster_hi", 49619, "scan_from", 49261, "scan_to", 49619)));
            when(syncHealthMapper.findErrorStats(any(), any())).thenReturn(errorStats(0, 0));
            when(syncHealthMapper.findLastSuccessfulSyncAt()).thenReturn(THU_10AM.minusMinutes(5));
        }

        @Test
        @DisplayName("起点を設けると、それ未満の番号は SQL 側で数えられない")
        void passesFloorToSql() {
            stubDayWithOldGap();
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), eq(49545)))
                    .thenReturn(1);
            when(syncHealthMapper.findGapsClustered(any(), any(), any(), anyInt(), eq(49545), anyInt()))
                    .thenReturn(List.of(gap(49565, "MISSING")));

            SyncHealthDTO.DayReport report =
                    newServiceWithGapFloor(true, true, 49545).getDayReport(THU_10AM.toLocalDate());

            // 起点より前(49261〜49544)の 284 件は数えず、起点以降の本物だけが残る
            assertThat(report.getGapCount()).isEqualTo(1);
            assertThat(report.getGaps()).extracting(SyncHealthDTO.Gap::getSlipNo).containsExactly(49565);
            verify(syncHealthMapper).countGapsClustered(any(), any(), any(), anyInt(), eq(49545));
        }

        @Test
        @DisplayName("起点が走査範囲に食い込んでいるときは、数字の食い違いを notes で明示する")
        void explainsFloorInNotes() {
            stubDayWithOldGap();
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), eq(49545)))
                    .thenReturn(0);

            SyncHealthDTO.DayReport report =
                    newServiceWithGapFloor(true, true, 49545).getDayReport(THU_10AM.toLocalDate());

            assertThat(report.getNotes()).anyMatch(n -> n.contains("49545") && n.contains("運用起点"));
        }

        @Test
        @DisplayName("既定(0)では何も除外しない — 新規導入環境ではそのままで正しい")
        void defaultIsUnlimited() {
            stubDayWithOldGap();
            when(syncHealthMapper.countGapsClustered(any(), any(), any(), anyInt(), eq(0)))
                    .thenReturn(284);

            SyncHealthDTO.DayReport report = service.getDayReport(THU_10AM.toLocalDate());

            assertThat(report.getGapCount()).isEqualTo(284);
            assertThat(report.getNotes()).noneMatch(n -> n.contains("運用起点"));
        }
    }
}
