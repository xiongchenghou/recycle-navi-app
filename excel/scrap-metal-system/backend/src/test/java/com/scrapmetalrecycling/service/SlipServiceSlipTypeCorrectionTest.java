package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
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
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * 売買区分の訂正（{@code SlipService.correctSlipType}）。
 *
 * <p>Excel(VBA) は買いと売りを区別できず、同期された伝票は顧客マスタの売り先フラグからの
 * 推定でしか区分が入らない。推定を外した伝票を後から人が直すための経路のテスト。</p>
 *
 * <p><b>このテストの中心は「金額が税の口径に従って計算し直されること」。</b>
 * 仕入は内税・売鉄は外税なので、区分を訂正したら合計・消費税・税率もその口径で
 * 立て直さなければ、売った額が消費税ぶん過少なまま帳簿に残る
 * （大王の裁定 2026-09-02 — それ以前の「金額は据え置く」= 裁定A を撤回）。</p>
 *
 * <p>計算そのものは通常の更新経路と同じ {@code applyUpdatedTotals} を通す。
 * ここに別口径を書くと、同じ伝票が経路によって違う額になる。</p>
 *
 * <p><b>再計算の元は明細金額の和</b>であって、保存済みの {@code totalAmount} ではない。
 * 仕入の {@code totalAmount} は 5 円へ向下取整された後の値なので、それを税抜額として
 * 使うと取整の誤差が税額へ持ち越される。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("SlipService 売買区分の訂正")
class SlipServiceSlipTypeCorrectionTest {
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

    /** 実測値そのまま: 取引履歴に出ていた リバー（株） の伝票（税込 ¥286,440 / 内税 ¥26,040）。 */
    private static final BigDecimal TOTAL = new BigDecimal("286440");
    private static final BigDecimal TAX = new BigDecimal("26040");

    @BeforeEach
    void setUp() {
        lenient().when(slipMapper.updateById(any(Slip.class))).thenReturn(1);
        lenient().when(slipItemMapper.selectList(any())).thenReturn(List.of(
                SlipItem.builder().id(1L).slipId(7L).lineNo(1)
                        .productName("鉄スクラップ")
                        .netWeight(new BigDecimal("5728.8"))
                        .unitPrice(new BigDecimal("50"))
                        .amount(TOTAL)
                        .build()));
    }

    /**
     * VBA 同期で着地したままの伝票。status=PRINTED、tax_rate は V25 前なので NULL、
     * paymentMethod は VBA 既定の CASH。
     */
    private Slip vbaPurchaseSlip() {
        return Slip.builder()
                .id(7L).slipNo(50456).version(3)
                .transactionDate(LocalDateTime.of(2026, 8, 12, 15, 12))
                .customerId(88L).customerName("リバー（株）")
                .slipType("PURCHASE")
                .status("PRINTED")
                .printedAt(LocalDateTime.of(2026, 8, 12, 15, 12))
                .paymentMethod("CASH")
                .totalAmount(TOTAL).taxAmount(TAX).taxRate(null)
                .build();
    }

    /** 上の伝票を売鉄として立て直した姿（税抜 286,440 + 外税 28,644）。 */
    private static final BigDecimal SALE_TOTAL = new BigDecimal("315084");
    private static final BigDecimal SALE_TAX = new BigDecimal("28644");

    /**
     * 売鉄として整合の取れた伝票。明細和 286,440 を税抜として外税を乗せた状態。
     * 仕入フィクスチャの区分だけ差し替えると「合計が税抜のままの売り伝票」という
     * 実在しない形になり、逆向き訂正の期待値が偶然一致してテストが無効になる。
     */
    private Slip saleSlip() {
        Slip sale = vbaPurchaseSlip();
        sale.setSlipType("SALE");
        sale.setTotalAmount(SALE_TOTAL);
        sale.setTaxAmount(SALE_TAX);
        sale.setTaxRate(new BigDecimal("10.00"));
        return sale;
    }

    private Slip captureSaved() {
        ArgumentCaptor<Slip> captor = ArgumentCaptor.forClass(Slip.class);
        verify(slipMapper).updateById(captor.capture());
        return captor.getValue();
    }

    @Nested
    @DisplayName("税の口径に従って金額を立て直す（大王の裁定 2026-09-02・裁定A を撤回）")
    class AmountRecalculated {

        @Test
        @DisplayName("仕入→売鉄: 明細和を税抜と見なして外税を立てる（286,440 → 315,084）")
        void purchaseToSaleRebuildsAsExternalTax() {
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            SlipDTO dto = slipService.correctSlipType(7L, "SALE", 3, "大王");

            Slip saved = captureSaved();
            // 明細和 286,440 が税抜。外税 10% = 28,644 を上に乗せる。
            assertThat(saved.getTotalAmount()).isEqualByComparingTo(SALE_TOTAL);
            assertThat(saved.getTaxAmount()).isEqualByComparingTo(SALE_TAX);
            // 旧伝票の tax_rate NULL は「内税で確定済み」の印。売りへ訂正した以上
            // その印は引き継がず、外税の税率を焼き直す。
            assertThat(saved.getTaxRate()).isEqualByComparingTo(new BigDecimal("10.00"));
            assertThat(dto.getTotalAmount()).isEqualByComparingTo(SALE_TOTAL);
        }

        @Test
        @DisplayName("売鉄→仕入: 明細和がそのまま税込になり内税を逆算する（315,084 → 286,440）")
        void saleToPurchaseRebuildsAsInternalTax() {
            when(slipMapper.selectById(7L)).thenReturn(saleSlip());

            slipService.correctSlipType(7L, "PURCHASE", 3, "大王");

            Slip saved = captureSaved();
            assertThat(saved.getTotalAmount()).isEqualByComparingTo(TOTAL);
            assertThat(saved.getTaxAmount()).isEqualByComparingTo(TAX);
            assertThat(saved.getTaxRate()).isEqualByComparingTo(new BigDecimal("10.00"));
        }

        @Test
        @DisplayName("再計算の元は明細和であって、保存済みの合計ではない")
        void recalculatesFromItemsNotStoredTotal() {
            // 保存済み合計 286,440 に対して明細和は 286,000（Excel 由来のずれを想定）。
            // 明細を正とするので、売鉄の税抜額は 286,000 側でなければならない。
            when(slipItemMapper.selectList(any())).thenReturn(List.of(
                    SlipItem.builder().id(1L).slipId(7L).lineNo(1)
                            .productName("鉄スクラップ")
                            .netWeight(new BigDecimal("5720.0"))
                            .unitPrice(new BigDecimal("50"))
                            .amount(new BigDecimal("286000"))
                            .build()));
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            slipService.correctSlipType(7L, "SALE", 3, "大王");

            Slip saved = captureSaved();
            assertThat(saved.getTotalAmount()).isEqualByComparingTo(new BigDecimal("314600"));
            assertThat(saved.getTaxAmount()).isEqualByComparingTo(new BigDecimal("28600"));
        }

        @Test
        @DisplayName("売鉄→仕入では買いの 5 円向下取整が効く（286,443 → 286,440）")
        void saleToPurchaseAppliesFiveYenRounding() {
            when(slipItemMapper.selectList(any())).thenReturn(List.of(
                    SlipItem.builder().id(1L).slipId(7L).lineNo(1)
                            .productName("鉄スクラップ")
                            .netWeight(new BigDecimal("5728.86"))
                            .unitPrice(new BigDecimal("50"))
                            .amount(new BigDecimal("286443"))
                            .build()));
            when(slipMapper.selectById(7L)).thenReturn(saleSlip());

            slipService.correctSlipType(7L, "PURCHASE", 3, "大王");

            Slip saved = captureSaved();
            // 5 円へ落としてから内税を逆算する（順序が逆だと税額が 1 円ずれる）
            assertThat(saved.getTotalAmount()).isEqualByComparingTo(new BigDecimal("286440"));
            assertThat(saved.getTaxAmount()).isEqualByComparingTo(TAX);
        }
    }

    @Nested
    @DisplayName("裁定D: 紙が出ている事実を消さない")
    class PrintedPreserved {

        @Test
        @DisplayName("status=PRINTED と printedAt はそのまま残る")
        void statusAndPrintedAtUntouched() {
            Slip original = vbaPurchaseSlip();
            LocalDateTime printedAt = original.getPrintedAt();
            when(slipMapper.selectById(7L)).thenReturn(original);

            slipService.correctSlipType(7L, "SALE", 3, "大王");

            Slip saved = captureSaved();
            // 印刷取消を通すと SAVED に落ちて全報表(status NOT IN ('VOID','SAVED'))から消える。
            // 訂正経路はそれをやらない。
            assertThat(saved.getStatus()).isEqualTo("PRINTED");
            assertThat(saved.getPrintedAt()).isEqualTo(printedAt);
        }

        @Test
        @DisplayName("支払方法も書き換えない")
        void paymentMethodUntouched() {
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            slipService.correctSlipType(7L, "SALE", 3, "大王");

            assertThat(captureSaved().getPaymentMethod()).isEqualTo("CASH");
        }
    }

    @Nested
    @DisplayName("受け付けない伝票")
    class Guards {

        @Test
        @DisplayName("記帳済みは拒否 — 買掛金と在庫INBOUNDが立っている世界には触らない（裁定E）")
        void ledgerConfirmedRejected() {
            Slip s = vbaPurchaseSlip();
            s.setStatus("LEDGER_CONFIRMED");
            when(slipMapper.selectById(7L)).thenReturn(s);

            assertThatThrownBy(() -> slipService.correctSlipType(7L, "SALE", 3, "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("出納帳の記録を取り消して");

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("作廃済みは拒否")
        void voidRejected() {
            Slip s = vbaPurchaseSlip();
            s.setStatus("VOID");
            when(slipMapper.selectById(7L)).thenReturn(s);

            assertThatThrownBy(() -> slipService.correctSlipType(7L, "SALE", 3, "大王"))
                    .isInstanceOf(IllegalStateException.class);

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("月結・振込の伝票を売鉄へは訂正させない（後払いの約束を黙って消さない）")
        void monthlyPaymentRejectedForSale() {
            Slip s = vbaPurchaseSlip();
            s.setPaymentMethod("MONTHLY");
            when(slipMapper.selectById(7L)).thenReturn(s);

            assertThatThrownBy(() -> slipService.correctSlipType(7L, "SALE", 3, "大王"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("月結");

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("支払済みの買掛金が残っている伝票は拒否")
        void paidPayableRejected() {
            // 記帳を取り消した伝票は PRINTED に戻るが、支払済みの買掛金は温存される
            // （cancelPayableForSlip は未払いのみ CANCELLED）。つまり「記帳済みを除く」
            // だけでは買掛金の無い伝票を保証できない — 作廃と同じ守衛が要る。
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());
            doThrow(new IllegalStateException("支払済みの買掛金があります"))
                    .when(cashManagementService).assertSlipVoidableForPayable(any(Slip.class));

            assertThatThrownBy(() -> slipService.correctSlipType(7L, "SALE", 3, "大王"))
                    .isInstanceOf(IllegalStateException.class);

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("請求書発行済み・入金消込済みの派生出荷を持つ伝票は拒否")
        void settledReceivableRejected() {
            Slip sale = vbaPurchaseSlip();
            sale.setSlipType("SALE");
            when(slipMapper.selectById(7L)).thenReturn(sale);
            doThrow(new IllegalStateException("消込済みの売掛金があります"))
                    .when(shipmentService).assertSlipVoidableForReceivable(any(Slip.class));

            assertThatThrownBy(() -> slipService.correctSlipType(7L, "PURCHASE", 3, "大王"))
                    .isInstanceOf(IllegalStateException.class);

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("版数が食い違えば 1 行も書かずに 409")
        void versionConflict() {
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            assertThatThrownBy(() -> slipService.correctSlipType(7L, "SALE", 99, "大王"))
                    .isInstanceOf(SlipConflictException.class);

            verify(slipMapper, never()).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("不正な区分値は 400（小文字 sale も含む）")
        void invalidTypeRejected() {
            assertThatThrownBy(() -> slipService.correctSlipType(7L, "SELL", 3, "大王"))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> slipService.correctSlipType(7L, null, 3, "大王"))
                    .isInstanceOf(IllegalArgumentException.class);
        }

        @Test
        @DisplayName("同じ区分への訂正は何も書かない（版数も監査ログも動かさない）")
        void sameTypeIsNoop() {
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            slipService.correctSlipType(7L, "PURCHASE", 3, "大王");

            verify(slipMapper, never()).updateById(any(Slip.class));
            verify(slipAuditService, never()).logAction(any(), any(), any(), any());
        }
    }

    @Nested
    @DisplayName("派生データと統計の連動")
    class Derived {

        @Test
        @DisplayName("仕入→売鉄: 出荷・売掛金を立て、顧客の累計は戻して足し直す（売買とも数える）")
        void toSaleCreatesShipmentAndKeepsCustomerStats() {
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            slipService.correctSlipType(7L, "SALE", 3, "大王");

            verify(inventoryService).refreshOutboundFromSaleSlip(any(Slip.class));
            verify(shipmentService).refreshDerivedShipmentFromSlip(any(Slip.class));
            // 裁定 226: 売買とも数えるので、区分を直しても回数は変わらない（戻して足す＝差し引き 0）
            verify(customerMapper).revertTransactionStats(eq(88L), eq(TOTAL));
            verify(customerMapper).updateTransactionStats(eq(88L), any(), any());
        }

        @Test
        @DisplayName("売鉄→仕入: 出荷・売掛金を撤去し、顧客の累計は戻して足し直す（売買とも数える）")
        void toPurchaseRemovesShipmentAndKeepsCustomerStats() {
            Slip sale = vbaPurchaseSlip();
            sale.setSlipType("SALE");
            when(slipMapper.selectById(7L)).thenReturn(sale);

            slipService.correctSlipType(7L, "PURCHASE", 3, "大王");

            verify(inventoryService).removeOutboundBySlipId(7L);
            verify(shipmentService).removeDerivedShipmentBySlipId(7L);
            // 裁定 226: 売買とも数えるので、区分を直しても回数は変わらない（戻して足す＝差し引き 0）
            verify(customerMapper).revertTransactionStats(eq(88L), eq(TOTAL));
            verify(customerMapper).updateTransactionStats(eq(88L), any(), eq(TOTAL));
        }
    }

    @Nested
    @DisplayName("監査")
    class Audit {

        @Test
        @DisplayName("誰がいつ反転させたかと、反転前の区分・金額が残る")
        void auditKeepsOldSlipTypeAndAmount() {
            when(slipMapper.selectById(7L)).thenReturn(vbaPurchaseSlip());

            slipService.correctSlipType(7L, "SALE", 3, "大王");

            ArgumentCaptor<Slip> oldData = ArgumentCaptor.forClass(Slip.class);
            verify(slipAuditService).logAction(any(Slip.class), eq("CORRECT_SLIP_TYPE"),
                    oldData.capture(), eq("大王"));
            assertThat(oldData.getValue().getSlipType()).isEqualTo("PURCHASE");
            assertThat(oldData.getValue().getTotalAmount()).isEqualByComparingTo(TOTAL);
            assertThat(oldData.getValue().getStatus()).isEqualTo("PRINTED");
        }
    }

    @Nested
    @DisplayName("一括訂正")
    class Batch {

        @Test
        @DisplayName("1 枚失敗しても残りは通り、失敗の理由が返る（全か無かにしない）")
        void partialFailureIsReported() {
            Slip ok = vbaPurchaseSlip();
            Slip confirmed = vbaPurchaseSlip();
            confirmed.setId(8L);
            confirmed.setStatus("LEDGER_CONFIRMED");
            when(slipMapper.selectById(7L)).thenReturn(ok);
            when(slipMapper.selectById(8L)).thenReturn(confirmed);

            List<SlipService.SlipTypeCorrectionResult> results =
                    slipService.correctSlipTypeBatch(List.of(7L, 8L), "SALE", "大王");

            assertThat(results).hasSize(2);
            assertThat(results.get(0).ok()).isTrue();
            assertThat(results.get(1).ok()).isFalse();
            assertThat(results.get(1).message()).contains("出納帳の記録を取り消して");
            // 成功した 1 枚はちゃんと書かれている
            verify(slipMapper, times(1)).updateById(any(Slip.class));
        }

        @Test
        @DisplayName("空リストは何もしない")
        void emptyIsNoop() {
            assertThat(slipService.correctSlipTypeBatch(List.of(), "SALE", "大王")).isEmpty();
            verifyNoInteractions(slipMapper);
        }
    }
}
