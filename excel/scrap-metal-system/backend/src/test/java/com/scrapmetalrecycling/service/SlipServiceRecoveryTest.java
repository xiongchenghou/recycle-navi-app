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

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 欠番の復旧テスト（F5 hazard hardening / B5）。
 *
 * <p>F5 は「Excel にはあるが Web に無い」を検出するところまでしかやらない。
 * 見つけた欠番を実際に埋める手段が無ければ、検出は運用上ただの不安材料になる。
 * {@code POST /slips/recover}（ADMIN限定）がその出口。</p>
 *
 * <h2>ここで固定する一番大事なこと</h2>
 * <ul>
 *   <li><b>元の取引日を守る</b> — {@code createInternal}（create/createWithReservedSlipNo）は
 *       取引日を無条件で「今」にする。それで復旧すると3日前の伝票が今日の売上に混ざり、
 *       日次統計・税務CSV・F5 自身の走査窓を静かに壊す。だから {@code createFromVba} に委譲する。</li>
 *   <li><b>status は PRINTED・顧客通知は送らない</b> — 現場には既に印刷済みの紙がある。
 *       今さら「伝票が作成されました」を送るのは事実に反する。</li>
 *   <li><b>RECYCLED_OR_MISSING は 409 で拒否</b> — 期限切れの Web 予約は採番で<b>再利用される</b>。
 *       先に埋めると後から採番された別の伝票と番号が衝突する。</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("SlipService 欠番の復旧（F5/B5）")
class SlipServiceRecoveryTest {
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

    /** 3営業日前に失われた伝票 */
    private static final int LOST_SLIP_NO = 40011;
    private static final LocalDate LOST_DATE = LocalDate.now().minusDays(3);

    @BeforeEach
    void setUp() {
        when(slipMapper.selectOne(any())).thenReturn(null);   // 番号は空いている
        when(productMapper.selectOne(any())).thenReturn(
                Product.builder().id(10L).name("鉄スクラップ").build());
        when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(77L);
            return 1;
        });
        when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(200L);
            return 1;
        });
    }

    private CreateSlipRequest recoveryRequest() {
        return CreateSlipRequest.builder()
                .slipNo(LOST_SLIP_NO)
                .transactionDate(LOST_DATE.toString())
                .customerId(1L)
                .customerName("金和商店")
                .plateNo("1234")
                .operatorName("管理者")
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

    private void stubQualifiedAs(String kind) {
        when(syncHealthMapper.findGaps(eq(LOST_SLIP_NO), eq(LOST_SLIP_NO), any(), anyInt()))
                .thenReturn(List.of(SyncHealthDTO.Gap.builder()
                        .slipNo(LOST_SLIP_NO).kind(kind).build()));
    }

    private Slip capturedSlip() {
        ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).insert(captor.capture());
        return captor.getValue();
    }

    // ================================================================
    // 正常系
    // ================================================================

    @Nested
    @DisplayName("復旧できる場合")
    class HappyPath {

        @Test
        @DisplayName("元の伝票番号・元の取引日で復旧する（今日の日付にしない）")
        void recoversWithOriginalNumberAndDate() {
            stubQualifiedAs("MISSING");

            VbaSyncResultDTO result = slipService.recoverSlip(recoveryRequest());

            assertThat(result.getStatus()).isEqualTo("CREATED");
            Slip saved = capturedSlip();
            assertThat(saved.getSlipNo()).isEqualTo(LOST_SLIP_NO);
            assertThat(saved.getTransactionDate().toLocalDate())
                    .as("3日前の伝票が今日の売上に混ざらないこと").isEqualTo(LOST_DATE);
        }

        @Test
        @DisplayName("status は PRINTED（現場には既に印刷済みの紙がある）")
        void statusIsPrintedNotSaved() {
            stubQualifiedAs("MISSING");

            slipService.recoverSlip(recoveryRequest());

            Slip saved = capturedSlip();
            assertThat(saved.getStatus()).isEqualTo("PRINTED");
            assertThat(saved.getPrintedAt()).isNotNull();
        }

        @Test
        @DisplayName("顧客通知は送らない（今さら「伝票が作成されました」は事実に反する）")
        void noCustomerNotification() {
            stubQualifiedAs("MISSING");

            slipService.recoverSlip(recoveryRequest());

            verify(notificationService, never()).notifySlipCreated(any());
        }

        @Test
        @DisplayName("Web 復旧は ledger 自動作成要求を必ず無効化する")
        void recoveryForcesNoAutoLedger() {
            stubQualifiedAs("MISSING");
            CreateSlipRequest request = recoveryRequest();
            request.setCreateLedgerEntry(Boolean.TRUE);

            VbaSyncResultDTO result = slipService.recoverSlip(request);

            assertThat(result.getStatus()).isEqualTo("CREATED");
            assertThat(request.getCreateLedgerEntry()).isFalse();
            verify(cashManagementService, never()).confirmSlipToLedgerDetailed(anyLong());
        }

        @Test
        @DisplayName("復旧であることが同期ログの source で区別できる")
        void loggedAsRecovery() {
            stubQualifiedAs("MISSING");

            slipService.recoverSlip(recoveryRequest());

            ArgumentCaptor<VbaSyncLog> captor = ArgumentCaptor.forClass(VbaSyncLog.class);
            verify(vbaSyncLogMapper).insert(captor.capture());
            assertThat(captor.getValue().getSource()).isEqualTo(SlipService.RECOVERY_SOURCE);
            assertThat(captor.getValue().getSlipNo()).isEqualTo(LOST_SLIP_NO);
        }

        @Test
        @DisplayName("復旧は「後ろへの穴埋め」なので push 時点の欠番検出は走らせない")
        void doesNotRunPushTimeGapDetection() {
            stubQualifiedAs("MISSING");

            slipService.recoverSlip(recoveryRequest());

            verify(syncHealthMapper, never()).findClusterNeighborMaxSlipNos(anyInt(), anyInt());
        }
    }

    // ================================================================
    // 拒否する場合
    // ================================================================

    @Nested
    @DisplayName("拒否する場合")
    class Guards {

        @Test
        @DisplayName("その番号が既に使われていれば 409（作廃済みでも番号は占有されている）")
        void occupiedNumberIsRejected() {
            when(slipMapper.selectOne(any()))
                    .thenReturn(Slip.builder().id(9L).slipNo(LOST_SLIP_NO).status("VOID").build());

            assertThatThrownBy(() -> slipService.recoverSlip(recoveryRequest()))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("既に存在します");

            verify(slipMapper, never()).insert(any(Slip.class));
        }

        @Test
        @DisplayName("RECYCLED_OR_MISSING は 409 — その番号は採番で再利用されるため衝突する")
        void recycledOrMissingIsRejectedWithExplanation() {
            stubQualifiedAs("RECYCLED_OR_MISSING");

            assertThatThrownBy(() -> slipService.recoverSlip(recoveryRequest()))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("再利用")
                    .hasMessageContaining("MISSING");

            verify(slipMapper, never()).insert(any(Slip.class));
        }

        @Test
        @DisplayName("まだ有効な予約が飛んでいる番号は 409（これから正規に使われる）")
        void liveReservationIsRejected() {
            // 有効な予約がある番号は F5 の欠番SQLが何も返さない
            when(syncHealthMapper.findGaps(anyInt(), anyInt(), any(), anyInt()))
                    .thenReturn(List.of());

            assertThatThrownBy(() -> slipService.recoverSlip(recoveryRequest()))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("欠番」ではありません");

            verify(slipMapper, never()).insert(any(Slip.class));
        }

        @Test
        @DisplayName("伝票番号が無ければ 400")
        void slipNoIsRequired() {
            CreateSlipRequest req = recoveryRequest();
            req.setSlipNo(null);

            assertThatThrownBy(() -> slipService.recoverSlip(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("slipNo");
        }

        @Test
        @DisplayName("元の取引日が無ければ 400（省略を許すと「今日」で登録され集計が狂う）")
        void originalDateIsRequired() {
            CreateSlipRequest req = recoveryRequest();
            req.setTransactionDate(null);
            req.setTransactionDateTime(null);

            assertThatThrownBy(() -> slipService.recoverSlip(req))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("取引日");

            verify(slipMapper, never()).insert(any(Slip.class));
        }
    }
}
