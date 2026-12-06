package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 出納帳に入ってしまった 1 枚を「売り」として扱い直す（{@code reclassifyLedgeredSlipAsSale}）。
 *
 * <p>人がやるべき 3 手 —— ①出納帳から外す ②区分を売りへ ③売鉄記録へ計上 —— を
 * 1 トランザクションに閉じたもの。前端から 3 回叩く形にすると、途中で失敗したときに
 * 「出納帳からは消えたが売掛金にも売鉄記録にも居ない」伝票が残る。</p>
 *
 * <p><b>このテストの中心は「版数を②へ渡さないこと」。</b>
 * ①の {@code revertSlipToPrintedClearingLedgerConfirmedAt} は DB の version を
 * {@code LambdaUpdateWrapper} で +1 するが、呼び出し側の Slip には反映しない。
 * 入口で受け取った版数をそのまま②へ渡すと<b>毎回必ず 409</b> になる。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 出納帳から売りへの訂正")
class SlipServiceReclassifyAsSaleTest {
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
    @Mock private com.scrapmetalrecycling.mapper.PrintTaskMapper printTaskMapper;
    @Mock private ShipmentService shipmentService;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    private static final Long ID = 7L;

    /** 本番の残骸そのままの形: 現金・記入済み・仕入 */
    private Slip ledgered(int version, String slipType) {
        return Slip.builder()
                .id(ID).slipNo(39979).version(version)
                .status("LEDGER_CONFIRMED")
                .slipType(slipType)
                .paymentMethod("CASH")
                .customerId(1L).customerName("富山繫")
                .transactionDate(LocalDateTime.of(2026, 8, 13, 10, 0))
                .totalAmount(new BigDecimal("282920"))
                .taxAmount(new BigDecimal("25720"))
                .build();
    }

    @BeforeEach
    void stubWrites() {
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
        lenient().when(slipMapper.update(any(), any())).thenReturn(1);
        lenient().when(slipItemMapper.selectList(any())).thenReturn(List.of());
        // 既定は「売掛金の出荷が出来ている」— 派生データの実在検査を通す。
        // ⚠️ 検査は findDerivedBySlipId ではなく existsDerivedBySlipIdFresh を通る
        //    （一次キャッシュを通さず同じ接続で読み直す。実 DB で踏んだ罠）
        lenient().when(shipmentService.existsDerivedBySlipIdFresh(ID)).thenReturn(true);
    }

    /** ①の後の姿: status は PRINTED へ戻り、version は +1 されている */
    private Slip afterCancel(String slipType) {
        Slip s = ledgered(2, slipType);
        s.setStatus("PRINTED");
        s.setLedgerConfirmedAt(null);
        return s;
    }

    /**
     * ①{@code cancelLedgerBySlipId} が走った後の世界を作る。
     *
     * <p>入口が読む 1 回目は取消前（LEDGER_CONFIRMED・version 1）、②③が読み直す
     * 2 回目以降は取消後（PRINTED・version 2）—— 本番と同じ状況。
     * <b>順序が入れ替わると②が「記入済みの伝票は区分を訂正できません」で落ちる</b>ので、
     * この fixture 自体が 3 手の順序を固定している。</p>
     */
    private void slipReadsAfterLedgerCancel(String slipType) {
        when(cashManagementService.isSlipConfirmed(ID)).thenReturn(true);
        when(slipMapper.selectById(ID))
                .thenReturn(ledgered(1, slipType))    // 入口の版数照合（取消前）
                .thenReturn(afterCancel(slipType))    // correctSlipType が読み直す
                .thenReturn(afterCancel("SALE"))      // confirmSaleRecord
                .thenReturn(afterCancel("SALE"));     // 戻り値用
    }

    @Test
    @DisplayName("版数は②へ渡さない — 渡すと記帳取消の +1 で毎回 409 になる")
    void doesNotForwardStaleVersionToCorrectSlipType() {
        slipReadsAfterLedgerCancel("PURCHASE");

        // 画面が持っているのは取消前の版数（1）。これをそのまま②へ渡すと
        // correctSlipType は DB の 2 と突き合わせて必ず 409 を投げる。
        Map<String, Object> result = slipService.reclassifyLedgeredSlipAsSale(ID, 1, "makoto");

        assertThat(result.get("slipNo")).isEqualTo(39979);
        verify(cashManagementService).cancelLedgerBySlipId(ID);
        verify(slipAuditService).logAction(any(Slip.class), eq("CORRECT_SLIP_TYPE"), any(), eq("makoto"));
        verify(slipAuditService).logAction(any(Slip.class), eq("SALE_CONFIRM"), any(), any());
    }

    @Test
    @DisplayName("3手の順序: 出納帳から外す → 区分を売りへ → 売鉄記録へ計上")
    void runsAllThreeStepsInOrder() {
        slipReadsAfterLedgerCancel("PURCHASE");

        Map<String, Object> result = slipService.reclassifyLedgeredSlipAsSale(ID, null, "makoto");

        InOrderVerification();
        assertThat(result).containsKey("payableWarning");
        // ③が無いと ShipmentMapper.NOT_FROM_DRAFT_SLIP が sale_confirmed_at IS NULL で
        // 弾くので、区分だけ直しても売掛金には永久に現れない
        assertThat(result.get("saleRecord")).isEqualTo("CREATED");
    }

    private void InOrderVerification() {
        var inOrder = inOrder(cashManagementService, slipAuditService);
        inOrder.verify(cashManagementService).cancelLedgerBySlipId(ID);
        inOrder.verify(slipAuditService).logAction(any(Slip.class), eq("CORRECT_SLIP_TYPE"), any(), any());
        inOrder.verify(slipAuditService).logAction(any(Slip.class), eq("SALE_CONFIRM"), any(), any());
    }

    @Test
    @DisplayName("既に売りの残骸（VBA 反転）でもそのまま通る — 出納帳の行だけ外れる")
    void idempotentForAlreadySaleResidue() {
        when(cashManagementService.isSlipConfirmed(ID)).thenReturn(true);
        Slip alreadyConfirmed = afterCancel("SALE");
        alreadyConfirmed.setSaleConfirmedAt(LocalDateTime.of(2026, 8, 19, 0, 37));
        when(slipMapper.selectById(ID))
                .thenReturn(ledgered(1, "SALE"))
                .thenReturn(afterCancel("SALE"))
                .thenReturn(alreadyConfirmed)
                .thenReturn(alreadyConfirmed);

        Map<String, Object> result = slipService.reclassifyLedgeredSlipAsSale(ID, null, "makoto");

        verify(cashManagementService).cancelLedgerBySlipId(ID);
        // ②は「既にその区分」で何も書かず、③は V48 が回填済みなので ALREADY_CONFIRMED
        verify(slipAuditService, never()).logAction(any(Slip.class), eq("CORRECT_SLIP_TYPE"), any(), any());
        assertThat(result.get("saleRecord")).isEqualTo("ALREADY_CONFIRMED");
        // ②' 残骸は出荷も売掛金も持っていない。ここを飛ばすと出納帳から外した瞬間に
        // どの帳簿にも居ない伝票になる（correctSlipType が早期 return するので中では走らない）
        verify(inventoryService).refreshOutboundFromSaleSlip(any(Slip.class));
        verify(shipmentService).refreshDerivedShipmentFromSlip(any(Slip.class));
    }

    @Test
    @DisplayName("出納帳に無い伝票は断る — 取引履歴の区分訂正へ誘導する")
    void refusesSlipWithoutLedgerEntry() {
        when(slipMapper.selectById(ID)).thenReturn(ledgered(1, "PURCHASE"));
        when(cashManagementService.isSlipConfirmed(ID)).thenReturn(false);

        assertThatThrownBy(() -> slipService.reclassifyLedgeredSlipAsSale(ID, null, "makoto"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("出納帳に記録されていません");

        verify(cashManagementService, never()).cancelLedgerBySlipId(any());
    }

    @Test
    @DisplayName("版数が食い違えば 1 行も書かずに 409")
    void conflictBeforeAnyWrite() {
        when(slipMapper.selectById(ID)).thenReturn(ledgered(3, "PURCHASE"));

        assertThatThrownBy(() -> slipService.reclassifyLedgeredSlipAsSale(ID, 1, "makoto"))
                .isInstanceOf(SlipConflictException.class);

        verify(cashManagementService, never()).cancelLedgerBySlipId(any());
        verify(cashManagementService, never()).isSlipConfirmed(any());
    }

    @Test
    @DisplayName("買掛金の警告は握り潰さず返す（支払済みの債務は取り消されない）")
    void propagatesPayableWarning() {
        slipReadsAfterLedgerCancel("PURCHASE");
        when(cashManagementService.cancelLedgerBySlipId(ID))
                .thenReturn("支払済みの買掛金があるため取り消していません");

        Map<String, Object> result = slipService.reclassifyLedgeredSlipAsSale(ID, null, "makoto");

        assertThat(result.get("payableWarning")).isEqualTo("支払済みの買掛金があるため取り消していません");
    }

    /**
     * 🔴 派生データが出来ていないのに成功を返さない。
     *
     * <p>{@code reconcileDerivedForSlipType} は 4 つの catch すべてを log.warn で握り潰す。
     * 画面の更新経路ではそれが正しい（出荷が作れなくても伝票の保存は通したい）が、
     * この修復経路で握り潰したまま先へ進むと、<b>出納帳の行は消えたのに売掛金には居ない</b>
     * ——「どの帳簿にも居ない伝票」が不可逆に出来上がり、しかも呼び出し側には成功が返る。</p>
     *
     * <p>判定は「例外が飛ばなかったこと」ではなく<b>行が実在すること</b>で行う。
     * 投げれば外側の {@code @Transactional} が出納帳の削除ごと巻き戻す。</p>
     */
    @Test
    @DisplayName("売掛金の出荷が出来ていなければ訂正ごと巻き戻す（成功を返さない）")
    void refusesWhenDerivedShipmentWasNotCreated() {
        slipReadsAfterLedgerCancel("PURCHASE");
        // reconcileDerivedForSlipType が中で失敗を握り潰した世界（行が出来ていない）
        when(shipmentService.existsDerivedBySlipIdFresh(ID)).thenReturn(false);

        assertThatThrownBy(() -> slipService.reclassifyLedgeredSlipAsSale(ID, null, "makoto"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("売掛金の出荷を作成できなかった");

        // ③ まで進ませない — 進むと「売上に計上済みなのに出荷が無い」が確定してしまう
        verify(slipAuditService, never()).logAction(any(Slip.class), eq("SALE_CONFIRM"), any(), any());
    }
}
