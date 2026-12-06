package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SyncHealthDTO;
import com.scrapmetalrecycling.dto.VbaSyncResultDTO;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.entity.VbaSyncLog;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.SyncHealthMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * push 時点の欠番検出テスト（F5 hazard hardening / B1）。
 *
 * <h2>塞いでいる穴</h2>
 * <p>{@code SyncToWeb.bas} の {@code SyncSlipToWeb()} は伝票番号が空/非数値、
 * 重量&le;0、金額&le;0、明細0行、および HTTP 失敗のいずれでも {@code DLog} を書いて
 * {@code Exit Sub} する。{@code DLog} は {@code DEBUG_ON}（既定 False）でしか出ないため、
 * <b>1枚が黙って落ちても現場には何の合図も出ない</b>。
 * F5 の日次走査は「最新日の先端」で落ちた伝票を検出できない（窓の上端がその分縮むため）が、
 * <b>次の伝票が届いた瞬間</b>は先端が伸びる瞬間そのものなので、そこで判る。</p>
 *
 * <h2>ここで固定する一番大事なこと — 誤検出しないこと</h2>
 * <p>素朴な「slipNo &gt; max+1 なら欠番」は使えない。{@code PushMissingSlips} が
 * 欠けている伝票を 50件ずつ<b>順不同で</b>再送するため、正当なバックフィルのたびに鳴る。
 * 実装は「同じ号段の中だけを見る」+「先端を伸ばした push だけを見る」
 * +「候補を F5 の欠番SQLに通す」の3段構え。
 * 作廃(VOID)が占有する番号・飛行中の予約（Webの「+」、F3一括精算の連番予約）は
 * 口径を再実装せず {@code SyncHealthMapper.countGaps}/{@code findGaps} 側に判定させる。</p>
 *
 * <h2>号段を跨いだ抑止が効かないこと（本ファイルの2つ目の役目）</h2>
 * <p>本番は VBA/Excel 経路（4.9万番台）と Web 経路（9万番台）が並存する。
 * 隣接高水位を<b>全表</b>から取ると {@code max_above} が常に9万番台のものになり、
 * 4.9万番台の push が毎回「バックフィル」と誤判定されて、この検出が
 * <b>永久に無効化される</b>（2026-07-28〜30 の事故で 284枚が素通りした形）。
 * よって窓は {@code SyncHealthService.CLUSTER_GAP} 幅に閉じる。
 * 逆に、新しい号段の1枚目（90000）では欠番判定そのものを行わない —
 * さもないと着地の瞬間に4万個の欠番を報告する。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService push時点の欠番検出（F5/B1）")
class SlipServicePushGapDetectionTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock private SlipMapper slipMapper;
    @Mock private SlipItemMapper slipItemMapper;
    @Mock private ProductMapper productMapper;
    @Mock private NotificationService notificationService;
    @Mock private CustomerMapper customerMapper;
    @Mock private CashLedgerEntryMapper cashLedgerEntryMapper;
    @Mock private SlipAuditService slipAuditService;
    @Mock private CashManagementService cashManagementService;
    @Mock private InventoryService inventoryService;
    @Mock private VbaSyncLogMapper vbaSyncLogMapper;
    @Mock private SlipNoReservationMapper slipNoReservationMapper;
    @Mock private SyncHealthMapper syncHealthMapper;

    @InjectMocks private SlipService slipService;

    @BeforeEach
    void setUp() {
        // gapFloorSlipNo は @Value のフィールド注入なので @InjectMocks では埋まらない
        // （Mockito は int のコンストラクタ引数を 0 で埋めるが、この項目はそもそも
        // コンストラクタに無い）。既定＝運用起点なし を明示しておく。
        // ReflectionTestUtils は spring-boot-starter-test 経由の spring-test。
        // 本リポジトリで初めて使う書き方なので、意図をここに書き残す。
        ReflectionTestUtils.setField(slipService, "gapFloorSlipNo", 0);
        when(slipMapper.selectOne(any())).thenReturn(null);              // 幂等チェック: 新規
        when(productMapper.selectOne(any())).thenReturn(
                Product.builder().id(10L).name("鉄スクラップ").build());
        when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(100L);
            return 1;
        });
    }

    /** {@code findClusterNeighborMaxSlipNos} の戻り */
    private Map<String, Object> neighbors(Integer below, Integer above) {
        Map<String, Object> m = new HashMap<>();
        m.put("max_below", below);
        m.put("max_above", above);
        return m;
    }

    /**
     * 同号段の隣接高水位をスタブする。第2引数の {@code CLUSTER_GAP} を敢えて
     * 明示一致で縛っているのは、実装が別の幅（独自定数）を使い始めたら
     * スタブが外れて全テストが落ちるようにするため — 口径の二重定義を検知する。
     */
    private void stubNeighbors(int slipNo, Integer below, Integer above) {
        when(syncHealthMapper.findClusterNeighborMaxSlipNos(slipNo, SyncHealthService.CLUSTER_GAP))
                .thenReturn(neighbors(below, above));
    }

    private CreateSlipRequest request(int slipNo) {
        return CreateSlipRequest.builder()
                .slipNo(slipNo)
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("テスト操作員")
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustDeduction(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .netWeight(new BigDecimal("100"))
                        .amount(new BigDecimal("2500"))
                        .build()))
                .build();
    }

    private VbaSyncLog capturedLog() {
        ArgumentCaptor<VbaSyncLog> captor = ArgumentCaptor.forClass(VbaSyncLog.class);
        verify(vbaSyncLogMapper).insert(captor.capture());
        return captor.getValue();
    }

    private SyncHealthDTO.Gap gap(int slipNo, String kind) {
        return SyncHealthDTO.Gap.builder().slipNo(slipNo).kind(kind).build();
    }

    // ================================================================
    // 検出できること
    // ================================================================

    @Nested
    @DisplayName("飛ばされた番号の検出")
    class Detection {

        @Test
        @DisplayName("1番飛ばして届いた伝票は欠番1件として検出する（最新日の先端の盲点を塞ぐ）")
        void singleSkippedNumberIsDetected() {
            // 40010 の次に届くべきは 40011 だが 40012 が来た → 40011 が黙って落ちた
            stubNeighbors(40012, 40010, null);
            when(syncHealthMapper.countGaps(eq(40011), eq(40011), any())).thenReturn(1);
            when(syncHealthMapper.findGaps(eq(40011), eq(40011), any(), anyInt()))
                    .thenReturn(List.of(gap(40011, "MISSING")));

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(40012);

            assertThat(detection).isNotNull();
            assertThat(detection.count()).isEqualTo(1);
            assertThat(detection.numbers()).isEqualTo("40011");
        }

        @Test
        @DisplayName("検出結果は同期ログ行に刻まれる（後から「いつ何番が落ちたか」を辿れる）")
        void detectionIsRecordedOnTheSyncLogRow() {
            stubNeighbors(40012, 40010, null);
            when(syncHealthMapper.countGaps(eq(40011), eq(40011), any())).thenReturn(1);
            when(syncHealthMapper.findGaps(eq(40011), eq(40011), any(), anyInt()))
                    .thenReturn(List.of(gap(40011, "MISSING")));

            VbaSyncResultDTO result = slipService.syncFromVba(request(40012));

            assertThat(result.getStatus()).isEqualTo("CREATED");
            VbaSyncLog logRow = capturedLog();
            assertThat(logRow.getGapDetectedCount()).isEqualTo(1);
            assertThat(logRow.getGapDetectedNumbers()).isEqualTo("40011");
        }

        @Test
        @DisplayName("連番どおりなら0件（評価はした = NULL ではない）")
        void consecutivePushRecordsZeroNotNull() {
            stubNeighbors(40011, 40010, null);

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(40011);

            assertThat(detection).isNotNull();
            assertThat(detection.count()).isZero();
            assertThat(detection.numbers()).isNull();
            // 飛ばしていないので欠番SQLすら撃たない
            verify(syncHealthMapper, never()).countGaps(anyInt(), anyInt(), any());
        }

        @Test
        @DisplayName("複数飛ばした場合は件数と番号を両方残す")
        void multipleSkippedNumbers() {
            stubNeighbors(40015, 40010, null);
            when(syncHealthMapper.countGaps(eq(40011), eq(40014), any())).thenReturn(4);
            when(syncHealthMapper.findGaps(eq(40011), eq(40014), any(), anyInt()))
                    .thenReturn(List.of(gap(40011, "MISSING"), gap(40012, "MISSING"),
                            gap(40013, "MISSING"), gap(40014, "MISSING")));

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(40015);

            assertThat(detection.count()).isEqualTo(4);
            assertThat(detection.numbers()).isEqualTo("40011,40012,40013,40014");
        }

@Test
        @DisplayName("9万番台の Web 伝票が既に居ても 4.9万番台の欠番は検出する（事故 2026-07-28〜30 の再発防止）")
        void otherNumberSegmentDoesNotSuppressDetection() {
            // 本番の実態: VBA/Excel は 4.9万番台、Web は 9万番台。全表の MAX(slip_no) は
            // 永久に 9万番台のものなので、旧実装（全表 max_above）では 4.9万番台の push が
            // 毎回「後追いの穴埋め」と判定され、この検出は一度も評価に入らなかった。
            // 号段幅に閉じた窓では 9万番台は max_above に入らない。
            // 49261〜49544 の 284番 = 実際に失われた3営業日ぶん。
            stubNeighbors(49545, 49260, null);
            when(syncHealthMapper.countGaps(eq(49261), eq(49544), any())).thenReturn(284);
            when(syncHealthMapper.findGaps(eq(49261), eq(49544), any(), anyInt()))
                    .thenReturn(List.of(gap(49261, "MISSING"), gap(49262, "MISSING")));

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(49545);

            assertThat(detection).as("評価に入ること（NULL は「見ていない」の意味）").isNotNull();
            assertThat(detection.count()).isEqualTo(284);
            assertThat(detection.numbers()).isEqualTo("49261,49262");
            // 号段幅を渡して問い合わせる = 全表最大を見ない
            verify(syncHealthMapper).findClusterNeighborMaxSlipNos(49545, SyncHealthService.CLUSTER_GAP);
        }
    }

    // ================================================================
    // 誤検出しないこと（ここが本質）
    // ================================================================

    @Nested
    @DisplayName("誤検出しない（正当な運用で鳴らさない）")
    class NoFalseAlarms {

        @Test
        @DisplayName("穴埋めバッチが順不同で届いても鳴らない — 先端より下に着地した push は評価しない")
        void outOfOrderBackfillNeverAlarms() {
            // Web は 40100 まで持っている。Excel は 40101〜40150 を失っていて
            // PushMissingSlips が順不同で投げてくる。最初に届いたのが 40150 でも、
            // それより大きい番号が既に無いだけで「間の 49 件が欠番」と鳴ってはいけない。
            // → ここでは「既に 40150 より大きい伝票がある」典型（40120 が先に届いた後の 40105）を見る
            stubNeighbors(40105, 40100, 40120);

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(40105);

            assertThat(detection).as("評価していない（0件ではなく NULL）").isNull();
            verify(syncHealthMapper, never()).countGaps(anyInt(), anyInt(), any());
        }

        @Test
        @DisplayName("一括同期エンドポイント経由では検出そのものを行わない（バッチは定義上バックフィル）")
        void batchSyncPathSkipsDetectionEntirely() {
            stubNeighbors(40015, 40010, null);

            VbaSyncResultDTO result = slipService.syncFromVba(request(40015), false);

            assertThat(result.getStatus()).isEqualTo("CREATED");
            // 隣接番号すら引かない
            verify(syncHealthMapper, never()).findClusterNeighborMaxSlipNos(anyInt(), anyInt());
            assertThat(capturedLog().getGapDetectedCount())
                    .as("評価していないので NULL のまま").isNull();
        }

        @Test
        @DisplayName("作廃(VOID)伝票が占有している番号は欠番に数えない（口径は F5 のSQLに任せる）")
        void voidOccupiedNumberIsNotCounted() {
            // 40011 は作廃済みの伝票が居座っている = slips に行があるので countGaps は 0 を返す
            stubNeighbors(40012, 40010, null);
            when(syncHealthMapper.countGaps(eq(40011), eq(40011), any())).thenReturn(0);

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(40012);

            assertThat(detection.count()).isZero();
            // 0件なら明細も引かない（無駄なSQLを撃たない）
            verify(syncHealthMapper, never()).findGaps(anyInt(), anyInt(), any(), anyInt());
        }

        @Test
        @DisplayName("飛行中の予約（Webの「+」ボタン）が付いた番号は欠番に数えない")
        void liveReservationIsNotCounted() {
            stubNeighbors(40012, 40010, null);
            when(syncHealthMapper.countGaps(eq(40011), eq(40011), any())).thenReturn(0);

            assertThat(slipService.detectPushTimeGaps(40012).count()).isZero();
        }

        @Test
        @DisplayName("F3 一括精算の連番予約ブロックを跨いでも鳴らない（同じ予約表に載るため）")
        void consecutiveReservationBlockIsNotCounted() {
            // generateConsecutiveSlipNos(5) が 40011〜40015 を予約済み。
            // その間に VBA が 40016 を push しても、予約は飛行中なので欠番ではない。
            stubNeighbors(40016, 40010, null);
            when(syncHealthMapper.countGaps(eq(40011), eq(40015), any())).thenReturn(0);

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(40016);

            assertThat(detection.count()).isZero();
            // 予約カットオフは SlipService.RESERVATION_EXPIRY_HOURS と同一（F5と同じ境界）
            verify(syncHealthMapper).countGaps(eq(40011), eq(40015), any());
        }

        @Test
        @DisplayName("観測史上初の伝票は評価しない（比較対象が無い）")
        void veryFirstSlipIsNotEvaluated() {
            stubNeighbors(38850, null, null);

            assertThat(slipService.detectPushTimeGaps(38850)).isNull();
        }

        @Test
        @DisplayName("番号の桁を打ち間違えたような異常幅では走査しない（generate_series を爆発させない）")
        void absurdWidthIsRefused() {
            stubNeighbors(999999, 40010, null);

            assertThat(slipService.detectPushTimeGaps(999999)).isNull();
            verify(syncHealthMapper, never()).countGaps(anyInt(), anyInt(), any());
        }

@Test
        @DisplayName("新しい号段の1枚目は評価しない（90000 の着地で4万件の欠番を報告しない）")
        void firstSlipOfANewNumberSegmentIsNotEvaluated() {
            // 4.9万番台しか無いところへ Web 号段の 90000 が初めて着地する。
            // 号段幅（±CLUSTER_GAP）の窓には先行番号が1枚も無いので max_below は NULL。
            // ここで前の号段（49633）と比べると 4万個の欠番を報告することになる。
            stubNeighbors(90000, null, null);

            assertThat(slipService.detectPushTimeGaps(90000))
                    .as("評価していない（0件ではなく NULL）").isNull();
            verify(syncHealthMapper, never()).countGaps(anyInt(), anyInt(), any());
        }

@Test
        @DisplayName("運用起点(gap-floor-slip-no)より前の番号は push 時点でも数えない（日次検査と同じ起点）")
        void numbersBelowTheOperationalFloorAreNotCounted() {
            // gapFloorSlipNo は @Value のフィールド注入で、@InjectMocks では埋まらない
            // （コンストラクタ引数ではないため Mockito の 0 埋めの対象ですらない）。
            // ReflectionTestUtils で直接差し込む — 本リポジトリ初出の書き方。
            ReflectionTestUtils.setField(slipService, "gapFloorSlipNo", 49500);
            // 49450〜49499 は運用起点より前。走査下端は 49500 に押し上がる。
            stubNeighbors(49510, 49449, null);
            when(syncHealthMapper.countGaps(eq(49500), eq(49509), any())).thenReturn(0);

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(49510);

            assertThat(detection).isNotNull();
            assertThat(detection.count()).isZero();
            verify(syncHealthMapper).countGaps(eq(49500), eq(49509), any());
            verify(syncHealthMapper, never()).countGaps(eq(49450), anyInt(), any());
        }

@Test
        @DisplayName("飛ばした番号がすべて運用起点より前なら欠番SQLすら撃たない")
        void everythingBelowTheFloorSkipsTheGapQuery() {
            ReflectionTestUtils.setField(slipService, "gapFloorSlipNo", 49500);
            // 49471〜49479 はすべて起点より前。押し上げ後は from(49500) > to(49479)。
            stubNeighbors(49480, 49470, null);

            SlipService.PushGapDetection detection = slipService.detectPushTimeGaps(49480);

            assertThat(detection).as("評価はした（NULL ではない）").isNotNull();
            assertThat(detection.count()).isZero();
            verify(syncHealthMapper, never()).countGaps(anyInt(), anyInt(), any());
        }
    }

    // ================================================================
    // 監視が本業を止めない
    // ================================================================

    @Nested
    @DisplayName("検出の失敗は同期を止めない")
    class FailureIsolation {

        @Test
        @DisplayName("欠番検査SQLが落ちても伝票は CREATED のまま保存される")
        void detectionFailureDoesNotBreakTheSync() {
            when(syncHealthMapper.findClusterNeighborMaxSlipNos(anyInt(), anyInt()))
                    .thenThrow(new RuntimeException("DB接続エラー"));

            VbaSyncResultDTO result = slipService.syncFromVba(request(40012));

            assertThat(result.getStatus()).isEqualTo("CREATED");
            verify(slipMapper).insert(any(Slip.class));
            assertThat(capturedLog().getGapDetectedCount()).isNull();
        }

        @Test
        @DisplayName("同期が ERROR のときは欠番検出を行わない（載っていない伝票を起点にしない）")
        void erroredSyncIsNotEvaluated() {
            VbaSyncResultDTO result = slipService.syncFromVba(
                    CreateSlipRequest.builder().customerName("x").operatorName("y").build());

            assertThat(result.getStatus()).isEqualTo("ERROR");
            verify(syncHealthMapper, never()).findClusterNeighborMaxSlipNos(anyInt(), anyInt());
            assertThat(capturedLog().getGapDetectedCount()).isNull();
        }

        @Test
        @DisplayName("既存伝票の再送(EXISTED)でも検出は行わない")
        void existingSlipIsNotEvaluated() {
            when(slipMapper.selectOne(any())).thenReturn(
                    Slip.builder().id(1L).slipNo(40012).build());

            VbaSyncResultDTO result = slipService.syncFromVba(request(40012));

            assertThat(result.getStatus()).isEqualTo("EXISTED");
            verify(syncHealthMapper, never()).findClusterNeighborMaxSlipNos(anyInt(), anyInt());
        }
    }
}
