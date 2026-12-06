package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.VbaSyncResultDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.SlipNoReservationMapper;
import com.scrapmetalrecycling.mapper.VbaSyncLogMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * VBA同期値のサーバー側複算検証テスト
 *
 * buildItemFromVba() は Excel の事前計算値をそのまま保存するが、
 * サーバー側で同一ルール（ダスト引 → 正味重量 → floor(正味重量 × 単価)）により
 * 再計算して照合する:
 *   - 正味重量が負 → 当該伝票を ERROR として拒否
 *   - |Excel金額 − 再計算金額| > 1円 → 当該伝票を ERROR として拒否
 *   - ±1円以内の丸め揺れは許容
 * 拒否は VbaSyncResultDTO の status=ERROR として報告され、バッチ全体は停止しない。
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService VBA値複算検証テスト")
class SlipServiceVbaValidationTest {
    @Mock private com.scrapmetalrecycling.mapper.CashClosingRepository cashClosingRepository;

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private SlipItemMapper slipItemMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private NotificationService notificationService;

    @Mock
    private CustomerMapper customerMapper;

    @Mock
    private CashLedgerEntryMapper cashLedgerEntryMapper;

    @Mock
    private SlipAuditService slipAuditService;

    @Mock
    private CashManagementService cashManagementService;

    @Mock
    private InventoryService inventoryService;

    @Mock
    private VbaSyncLogMapper vbaSyncLogMapper;

    @Mock
    private VbaWriteAuditService vbaWriteAuditService;

    @Mock
    private SlipNoReservationMapper slipNoReservationMapper;

    /** 区分反転時の派生データ整合（reconcileDerivedForSlipType）が本当に走ったかを見るため */
    @Mock
    private ShipmentService shipmentService;

    @Mock private ReceivableEditGuard receivableEditGuard;
    @InjectMocks
    private SlipService slipService;

    @BeforeEach
    void setUp() {
        org.springframework.test.util.ReflectionTestUtils.setField(
                slipService, "vbaWriteAuditService", vbaWriteAuditService);
        lenient().when(slipMapper.selectOne(any())).thenReturn(null); // 幂等チェック: 新規
        lenient().when(productMapper.selectOne(any())).thenReturn(
                Product.builder().id(10L).name("鉄スクラップ").build());
        lenient().when(slipMapper.insert(any(Slip.class))).thenAnswer(inv -> {
            Slip s = inv.getArgument(0);
            s.setId(5L);
            return 1;
        });
        lenient().when(slipItemMapper.insert(any(SlipItem.class))).thenAnswer(inv -> {
            SlipItem i = inv.getArgument(0);
            i.setId(100L);
            return 1;
        });
    }

    /**
     * VBA事前計算値付きの同期リクエストを構築する。
     * 基準値: 総重量100kg, 皮重0, ダスト引5kg, 重量引0, 単価25円
     *   → 正味重量 95kg, 金額 = floor(95 × 25) = 2375円
     */
    private CreateSlipRequest vbaRequest(BigDecimal netWeight, BigDecimal amount) {
        return CreateSlipRequest.builder()
                .slipNo(40500)
                .customerId(1L)
                .customerName("テスト顧客")
                .plateNo("1234")
                .operatorName("テスト操作員")
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName("鉄スクラップ")
                        .grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO)
                        .dustDeduction(new BigDecimal("5"))
                        .weightDeduction(BigDecimal.ZERO)
                        .unitPrice(new BigDecimal("25"))
                        .netWeight(netWeight)
                        .amount(amount)
                        .build()))
                .build();
    }

    @Nested
    @DisplayName("複算一致 — 正常系")
    class MatchingTests {

        @Test
        @DisplayName("Excel値がサーバー再計算値と一致する場合は CREATED で保存される")
        void testMatchingValuesPass() {
            VbaSyncResultDTO result = slipService.syncFromVba(
                    vbaRequest(new BigDecimal("95"), new BigDecimal("2375")));

            assertThat(result.getStatus()).isEqualTo("CREATED");
            assertThat(result.getSlip()).isNotNull();
            assertThat(result.getSlip().getTotalAmount()).isEqualByComparingTo("2375");
            verify(slipMapper, times(1)).insert(any(Slip.class));
            verify(vbaWriteAuditService).record(eq("SLIP_SYNC"), eq("excel-vba"),
                    eq(40500), eq("CREATED"), any());
        }

        @Test
        @DisplayName("±1円以内の丸め揺れは許容される（VBA丸め差）")
        void testOneYenDriftTolerated() {
            VbaSyncResultDTO result = slipService.syncFromVba(
                    vbaRequest(new BigDecimal("95"), new BigDecimal("2376")));

            assertThat(result.getStatus()).isEqualTo("CREATED");
            verify(slipMapper, times(1)).insert(any(Slip.class));
        }
    }

    @Nested
    @DisplayName("複算不一致 — 拒否系")
    class RejectionTests {

        @Test
        @DisplayName("金額が2円以上ズレている場合は ERROR で拒否（伝票は保存されない）")
        void testDriftedAmountRejected() {
            VbaSyncResultDTO result = slipService.syncFromVba(
                    vbaRequest(new BigDecimal("95"), new BigDecimal("2377")));

            assertThat(result.getStatus()).isEqualTo("ERROR");
            assertThat(result.getMessage()).contains("一致しません");
            verify(slipMapper, never()).insert(any(Slip.class));
            verify(slipItemMapper, never()).insert(any(SlipItem.class));
        }

        @Test
        @DisplayName("正味重量が負の場合は ERROR で拒否")
        void testNegativeNetWeightRejected() {
            VbaSyncResultDTO result = slipService.syncFromVba(
                    vbaRequest(new BigDecimal("-5"), new BigDecimal("2375")));

            assertThat(result.getStatus()).isEqualTo("ERROR");
            assertThat(result.getMessage()).contains("正味重量が負");
            verify(slipMapper, never()).insert(any(Slip.class));
        }

        @Test
        @DisplayName("拒否時も VBA同期ログには ERROR として記録される（バッチは停止しない）")
        void testRejectionLoggedAsError() {
            slipService.syncFromVba(vbaRequest(new BigDecimal("95"), new BigDecimal("9999")));

            verify(vbaSyncLogMapper, times(1)).insert(
                    org.mockito.ArgumentMatchers.<com.scrapmetalrecycling.entity.VbaSyncLog>argThat(log ->
                            "ERROR".equals(log.getStatus()) && Integer.valueOf(40500).equals(log.getSlipNo())));
        }
    }

    /**
     * 記帳済み伝票を Excel が再送してきたときの守り。
     *
     * 本番(2026-08-04 調査)では 2026-02 に「出納帳エントリがあるのに status=PRINTED」が 842件、
     * 「伝票金額 ≠ 出納帳金額」が 100件(乖離 ¥8,702,123)残っていた。二重記帳は 0件で踏みとどまって
     * いたが、状態が PRINTED へ降格すると プリフライト検査6 が未記帳として数え、人が「記帳」を
     * 押した瞬間に同じ伝票へ 2本目の出納帳エントリが入る。現金が二重に引かれ、しかも静かで
     * 取り消せない。画面経路(update)は例外で編集を拒否できるが、VBA は人が反応できないので
     * 止めると日々の同期が丸ごと死ぬ。よって「降格させない」ことだけを守る。
     */
    @Nested
    @DisplayName("記帳済み伝票の再送 — 二重記帳を作らない")
    class LedgerConfirmedResendTests {

        private static final String TRX = "2026-07-01 10:00:00";

        @BeforeEach
        void stubUpdatePath() {
            // updateSlipGuarded は updateById の戻り値 0 を楽観ロック衝突とみなして例外を投げる。
            // モック既定の 0 のままだと、修正の当否と無関係に同期が ERROR で落ちる
            lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
            lenient().when(slipItemMapper.delete(any())).thenReturn(1);
        }

        private Slip ledgerConfirmedSlip() {
            return Slip.builder()
                    .id(5L).slipNo(40500).version(1)
                    .status("LEDGER_CONFIRMED")
                    .slipType("PURCHASE")
                    .customerName("テスト顧客")
                    .transactionDate(LocalDateTime.of(2026, 7, 1, 10, 0))
                    .totalAmount(new BigDecimal("2375"))
                    .build();
        }

        /**
         * 自己整合した再送リクエスト。VBA 値はサーバー側で
         * 正味 = 総重量 − 皮重 − ダスト引 、金額 = floor(正味 × 単価) と複算されるので、
         * ここを崩すと修正の当否ではなく複算検証で ERROR になる。
         * 取引日も明示する（無指定だと現在時刻に解決され、日付が必ず変わってしまう）。
         */
        private CreateSlipRequest resend(String dust, String netWeight, String amount) {
            return CreateSlipRequest.builder()
                    .slipNo(40500)
                    .customerId(1L)
                    .customerName("テスト顧客")
                    .plateNo("1234")
                    .operatorName("テスト操作員")
                    .transactionDateTime(TRX)
                    .updateIfExists(true)
                    .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                            .productName("鉄スクラップ")
                            .grossWeight(new BigDecimal("100"))
                            .emptyWeight(BigDecimal.ZERO)
                            .dustDeduction(new BigDecimal(dust))
                            .weightDeduction(BigDecimal.ZERO)
                            .unitPrice(new BigDecimal("25"))
                            .netWeight(new BigDecimal(netWeight))
                            .amount(new BigDecimal(amount))
                            .build()))
                    .build();
        }

        @Test
        @DisplayName("記帳済みのまま維持する（PRINTED へ降格させない）")
        void keepsLedgerConfirmedOnResend() {
            Slip existing = ledgerConfirmedSlip();
            when(slipMapper.selectOne(any())).thenReturn(existing);

            VbaSyncResultDTO result = slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(result.getStatus()).isEqualTo("UPDATED");
            assertThat(existing.getStatus())
                    .as("PRINTED へ降格すると検査6が未記帳として数え、記帳し直しで出納帳が2本になる")
                    .isEqualTo("LEDGER_CONFIRMED");
        }

        @Test
        @DisplayName("金額が変わったら監査ログに残す（伝票と出納帳の食い違いを人が追える）")
        void logsDivergenceWhenAmountChanged() {
            Slip existing = ledgerConfirmedSlip();
            when(slipMapper.selectOne(any())).thenReturn(existing);

            // Excel が ダスト引 5→8 に直して再送 → 正味 92 / 金額 2300（元は 2375）
            slipService.syncFromVba(resend("8", "92", "2300"));

            assertThat(existing.getStatus()).isEqualTo("LEDGER_CONFIRMED");
            verify(slipAuditService).logAction(any(Slip.class), eq("VBA_UPDATE_AFTER_LEDGER"),
                    any(), any());
        }

        @Test
        @DisplayName("金額も日付も変わらなければ監査ログを増やさない（毎回の再送で埋もれさせない）")
        void noAuditWhenNothingChanged() {
            Slip existing = ledgerConfirmedSlip();
            when(slipMapper.selectOne(any())).thenReturn(existing);

            slipService.syncFromVba(resend("5", "95", "2375"));

            verify(slipAuditService, never()).logAction(any(Slip.class),
                    eq("VBA_UPDATE_AFTER_LEDGER"), any(), any());
        }

        @Test
        @DisplayName("未記帳の伝票は従来どおり PRINTED になる（挙動を変えない）")
        void unconfirmedSlipStillBecomesPrinted() {
            Slip existing = ledgerConfirmedSlip();
            existing.setStatus("SAVED");
            when(slipMapper.selectOne(any())).thenReturn(existing);

            slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(existing.getStatus()).isEqualTo("PRINTED");
        }

        /**
         * 作廃伝票の蘇生。記帳済み(LEDGER_CONFIRMED)を例外で止めない設計とは事情が違う —
         * あちらは「日々の同期を殺さない」ための譲歩だが、<b>作廃は人が意思を持って消したもの</b>で、
         * 同期が黙って戻してよいものではない。
         *
         * <p><b>これが一番効く理由</b>: 蘇生後の伝票は正真正銘の PRINTED なので、
         * 紙(`assertPrintable`)・通知(`isVoided`)・記帳(`VOID_NOT_ALLOWED`)のガードが
         * <b>全部素通りする</b>。この1穴で作廃の防護が全部開く。</p>
         *
         * <p>到達経路は `POST /slips/vba-sync` / `/slips/vba-sync-batch` ＝ `VBA_PATHS` で
         * <b>JWT 不要・`X-Vba-Key` のみ</b>。出荷済みの Excel は `updateIfExists` を送っていないが、
         * 端点はこのフィールドを解釈して実行するのでデッドコードではない。</p>
         */
        @Test
        @DisplayName("作廃伝票は蘇生させない — ERROR にして状態も中身も触らない")
        void voidedSlipIsNotResurrected() {
            Slip existing = ledgerConfirmedSlip();
            existing.setStatus("VOID");

            when(slipMapper.selectOne(any())).thenReturn(existing);

            VbaSyncResultDTO result = slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(result.getStatus()).isEqualTo("ERROR");
            assertThat(result.getMessage()).contains("作廃済み").contains("40500");
            assertThat(existing.getStatus())
                    .as("PRINTED に戻ると、今回閉じた紙・通知・記帳のガードが全部素通りになる")
                    .isEqualTo("VOID");
            // 状態だけでなく中身も触らせない（金額を書き換えてから弾く、では手遅れ）
            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        /** 相手が売り先として登録されている顧客（V19 の 8 社に相当） */
        private void customerIsSalesPartner() {
            lenient().when(customerMapper.selectById(1L)).thenReturn(
                    Customer.builder().id(1L).name("テスト顧客").isSalesPartner(true).build());
        }

        /**
         * 🔴 <b>本番で「売りが出納帳に並んでいた」原因そのもの。</b>
         *
         * <p>出納帳の売りガードは記帳する瞬間にしか働かないのに、ガードが見ている
         * {@code slips.slip_type} をこの経路が後から書き換えていた。V19（2026-08-02）で
         * 富山繫・北村金属などに売り先フラグを立てたあと、既に記帳済みの伝票が Excel の
         * 再 push で SALE へ反転し、{@code cash_ledger_entries} の行だけが残った。</p>
         *
         * <p>反転させて出納帳を自動で外す、にはしない —— 反転の根拠は Excel の申告ではなく
         * フラグからの<b>推定</b>で新しい情報が無いうえ、自動取消は支払済みの買掛金まで
         * 巻き込む。人が出納帳の「要確認」から直す。</p>
         */
        @Test
        @DisplayName("記帳済みを売りへ反転させない — 出納帳の行だけが残る穴を塞ぐ")
        void ledgerConfirmedSlipIsNotFlippedToSale() {
            Slip existing = ledgerConfirmedSlip();
            when(slipMapper.selectOne(any())).thenReturn(existing);
            customerIsSalesPartner();

            VbaSyncResultDTO result = slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(result.getStatus()).isEqualTo("UPDATED");
            assertThat(existing.getSlipType())
                    .as("売りへ反転すると出納帳の行が残ったまま伝票だけ売りになる（本番で起きた形）")
                    .isEqualTo("PURCHASE");
            assertThat(existing.getStatus()).isEqualTo("LEDGER_CONFIRMED");
            verify(slipAuditService).logAction(any(Slip.class), eq("VBA_SALE_FLIP_BLOCKED"),
                    any(), any());
        }

        /**
         * 変異ガード。上の修正を「とにかく反転させない」で書くと、売り先フラグが
         * <b>未記入の伝票にも効かなくなり</b>、V19 が救った 5.5 億円がまた仕入に落ちる。
         * 凍結するのは記入済みのときだけ。
         */
        @Test
        @DisplayName("未記入なら従来どおり売りへ反転し、出荷・売掛金も付け直す")
        void unconfirmedSlipStillFlipsToSaleAndReconciles() {
            Slip existing = ledgerConfirmedSlip();
            existing.setStatus("PRINTED");
            when(slipMapper.selectOne(any())).thenReturn(existing);
            customerIsSalesPartner();

            // ⚠️ 呼ばれた<b>瞬間</b>の明細数を控える。ArgumentCaptor では検出できない ——
            //    捕らえるのは同じ Slip の参照なので、断言する頃には後から setItems された
            //    最終形になっており、順序を入れ替えても緑のままになる（変異テストで実証済み）。
            final int[] itemsSeenByShipment = { -1 };
            doAnswer(inv -> {
                Slip s = inv.getArgument(0);
                itemsSeenByShipment[0] = s.getItems() == null ? 0 : s.getItems().size();
                return null;
            }).when(shipmentService).refreshDerivedShipmentFromSlip(any(Slip.class));

            slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(existing.getSlipType()).isEqualTo("SALE");
            verify(slipAuditService, never()).logAction(any(Slip.class),
                    eq("VBA_SALE_FLIP_BLOCKED"), any(), any());
            // これが無いと「売鉄記録にも売掛金にも現れない売り伝票」ができる
            verify(inventoryService).refreshOutboundFromSaleSlip(any(Slip.class));
            verify(shipmentService).refreshDerivedShipmentFromSlip(any(Slip.class));

            // ⚠️ 出荷・在庫は明細から作られる。明細の書き換えより<b>前</b>に整合を呼ぶと
            //    「1つ前の再送の明細」で売掛金が立つ（金額も品目も古いまま）。
            assertThat(itemsSeenByShipment[0])
                    .as("整合が明細の書き換えより前に走ると、この時点では明細が空のまま出荷が立つ")
                    .isEqualTo(1);
        }

        /** 既に売りの伝票は「反転」ではないので、毎回の再送で警告を積み上げない */
        @Test
        @DisplayName("既に売りなら反転ではない — 警告も監査も出さない")
        void alreadySaleIsNotAFlip() {
            Slip existing = ledgerConfirmedSlip();
            existing.setSlipType("SALE");
            when(slipMapper.selectOne(any())).thenReturn(existing);
            customerIsSalesPartner();

            slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(existing.getSlipType()).isEqualTo("SALE");
            verify(slipAuditService, never()).logAction(any(Slip.class),
                    eq("VBA_SALE_FLIP_BLOCKED"), any(), any());
        }

        @Test
        @DisplayName("作廃で ERROR になってもバッチは止まらず、痕跡が vba_sync_logs に残る")
        void voidRejectionIsLoggedAndDoesNotThrow() {
            Slip existing = ledgerConfirmedSlip();
            existing.setStatus("VOID");
            when(slipMapper.selectOne(any())).thenReturn(existing);

            // 例外が外へ漏れると vba-sync-batch が丸ごと落ちる（7行上限違反と同じ扱いにする）
            VbaSyncResultDTO result = slipService.syncFromVba(resend("5", "95", "2375"));

            assertThat(result).isNotNull();
            verify(vbaSyncLogMapper, times(1)).insert(
                    org.mockito.ArgumentMatchers.<com.scrapmetalrecycling.entity.VbaSyncLog>argThat(entry ->
                            "ERROR".equals(entry.getStatus())
                                    && Integer.valueOf(40500).equals(entry.getSlipNo())));
        }
    }
}
