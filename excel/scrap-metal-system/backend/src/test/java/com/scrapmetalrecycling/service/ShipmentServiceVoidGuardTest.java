package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Invoice;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.InvoiceMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * 売り側の作廃の門番（{@code ShipmentService.assertSlipVoidableForReceivable}）。
 *
 * <p><b>なぜ要るか</b>: 従来は SALE 伝票の作廃を止めず、
 * {@code removeDerivedShipmentBySlipId} の2ガードが派生出荷を<b>保持</b>していた。
 * 保持自体は正しいが、{@code flagForManualHandling} が {@code notes} を1行足すだけで
 * <b>{@code status} を変えない</b>ため、{@code shipments.status} は
 * awaiting_payment / partial_paid のまま残る。
 * そして {@code ShipmentMapper} は<b>1本も {@code slips} を JOIN していない</b>ので、
 * 売掛金の母数・毎朝9時の自動催収・税理士の売上CSV にそのまま生き残っていた。</p>
 *
 * <p>大王の裁定（2026-08-09）は<b>仕入側と同じく 409 で止める</b>。
 * 実運用が「新しい請求書を出して古い請求書は作廃する」なので、
 * 古い請求書はどのみち取り消す＝順序を強制しても手間は増えない。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("ShipmentService 売り側の作廃ガード")
class ShipmentServiceVoidGuardTest {

    @Mock private ShipmentMapper shipmentMapper;
    @Mock private PaymentAllocationMapper paymentAllocationMapper;
    @Mock private InvoiceMapper invoiceMapper;

    @InjectMocks private ShipmentService shipmentService;

    private Slip saleSlip;

    @BeforeEach
    void setUp() {
        saleSlip = new Slip();
        saleSlip.setId(1L);
        saleSlip.setSlipNo(90001);
        saleSlip.setSlipType("SALE");
    }

    private void derived(Shipment s) {
        when(shipmentMapper.selectOne(any())).thenReturn(s);
    }

    private Shipment shipment(String no, String status) {
        Shipment s = new Shipment();
        s.setId(7L);
        s.setShipmentNo(no);
        s.setStatus(status);
        s.setCustomerName("富山繫");
        return s;
    }

    @Nested
    @DisplayName("止める場合")
    class Blocks {

        // ⚠️ 本命その1。請求書に載っている売りを作廃すると、請求書明細が
        //    取引の実体を失う。大王の運用は「古い請求書を作廃して出し直す」なので、
        //    機械が順序を強制しても手間は増えない
        @Test
        @DisplayName("請求書に載っている出荷があれば作廃できない")
        void blocksWhenInvoiced() {
            Shipment s = shipment("S-20260809-001", "awaiting_payment");
            s.setInvoiceId(55L);
            derived(s);
            Invoice inv = new Invoice();
            inv.setId(55L);
            inv.setInvoiceNo("INV-202608-003");
            when(invoiceMapper.selectById(55L)).thenReturn(inv);

            assertThatThrownBy(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("90001")
                    .hasMessageContaining("富山繫")
                    // 次にやることが書いてあること — 止めるだけの文言は現場を詰まらせる
                    .hasMessageContaining("INV-202608-003")
                    .hasMessageContaining("請求書")
                    .hasMessageContaining("取り消して");
        }

        // ⚠️ 本命その2。入金が消込済みの売りを作廃すると、受け取った現金の
        //    行き先が帳簿から消える
        @Test
        @DisplayName("入金が消込済みなら作廃できない")
        void blocksWhenPaid() {
            derived(shipment("S-20260809-002", "partial_paid"));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(new BigDecimal("50000"));

            assertThatThrownBy(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("90001")
                    .hasMessageContaining("50000")
                    .hasMessageContaining("S-20260809-002")
                    .hasMessageContaining("入金")
                    .hasMessageContaining("取り消して");
        }

        // 請求書番号が引けなくても「止める」ことは変えない。
        // 文言が弱くなるだけで、通してしまうほうが害が大きい
        @Test
        @DisplayName("請求書番号が引けなくても止める（出荷番号で代替する）")
        void blocksEvenIfInvoiceNoUnavailable() {
            Shipment s = shipment("S-20260809-003", "awaiting_payment");
            s.setInvoiceId(999L);
            derived(s);
            when(invoiceMapper.selectById(999L)).thenReturn(null);

            assertThatThrownBy(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("S-20260809-003");
        }

        // ⚠️⚠️ **門の抜け道。** SlipService の update には「SALE → PURCHASE の訂正」経路があり、
        //      そこでも派生出荷は消込済み・請求書紐付きなら保持される。
        //      もしこの門が slipType == "SALE" で判定していると、
        //      「先に PURCHASE へ訂正 → それから作廃」で**門を素通りできる**。
        //      判定材料は slipType ではなく「生きた派生出荷が在るか」でなければならない。
        @Test
        @DisplayName("SALE→PURCHASE へ訂正済みでも、出荷が残っていれば止める（門の抜け道を塞ぐ）")
        void blocksExSaleSlipCorrectedToPurchase() {
            Slip corrected = new Slip();
            corrected.setId(1L);
            corrected.setSlipNo(90002);
            corrected.setSlipType("PURCHASE"); // ← 訂正済み。だが出荷は残っている
            Shipment s = shipment("S-20260809-010", "awaiting_payment");
            s.setInvoiceId(80L);
            derived(s);
            when(invoiceMapper.selectById(80L)).thenReturn(null);

            assertThatThrownBy(() -> shipmentService.assertSlipVoidableForReceivable(corrected))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("S-20260809-010");
        }

        @Test
        @DisplayName("請求書と入金の両方があるときは請求書を先に案内する（取消の順序がそうなるため）")
        void invoiceMessageWins() {
            Shipment s = shipment("S-20260809-004", "partial_paid");
            s.setInvoiceId(56L);
            derived(s);
            Invoice inv = new Invoice();
            inv.setInvoiceNo("INV-202608-009");
            when(invoiceMapper.selectById(56L)).thenReturn(inv);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(new BigDecimal("10000"));

            assertThatThrownBy(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .hasMessageContaining("請求書");
        }
    }

    @Nested
    @DisplayName("通す場合 — 広く止めると正当な作廃まで詰まる")
    class Passes {

        @Test
        @DisplayName("請求書も入金も無い売りは今までどおり作廃できる")
        void passesWhenClean() {
            derived(shipment("S-20260809-005", "awaiting_payment"));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(BigDecimal.ZERO);

            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .doesNotThrowAnyException();
        }

        @Test
        @DisplayName("消込額が null（1件も無い）でも通す")
        void passesWhenAllocationNull() {
            derived(shipment("S-20260809-006", "awaiting_payment"));
            when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(null);

            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .doesNotThrowAnyException();
        }

        @Test
        @DisplayName("派生出荷が無ければ通す")
        void passesWhenNoShipment() {
            derived(null);

            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .doesNotThrowAnyException();
        }

        // 出荷側が既に作廃済みなら、伝票を作廃しても矛盾は生まれない
        @Test
        @DisplayName("出荷が既に作廃済みなら通す")
        void passesWhenShipmentAlreadyVoided() {
            Shipment s = shipment("S-20260809-007", "voided");
            s.setInvoiceId(60L);
            derived(s);

            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip))
                    .doesNotThrowAnyException();
        }

        // ⚠️ ここを間違えると仕入伝票が全部作廃できなくなる。
        //    本物の仕入伝票は派生出荷を持たないので findDerivedBySlipId が null を返し、
        //    それで通る。買掛側は assertSlipVoidableForPayable が見る担当
        @Test
        @DisplayName("仕入(PURCHASE)伝票は派生出荷が無いので通る")
        void ignoresPurchaseSlips() {
            Slip purchase = new Slip();
            purchase.setId(2L);
            purchase.setSlipNo(49001);
            purchase.setSlipType("PURCHASE");
            derived(null);

            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(purchase))
                    .doesNotThrowAnyException();
        }

        @Test
        @DisplayName("slipType が null でも落ちない（VBA 経路の古い行）")
        void ignoresNullSlipType() {
            Slip unknown = new Slip();
            unknown.setId(3L);
            unknown.setSlipNo(49002);

            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(unknown))
                    .doesNotThrowAnyException();
        }

        @Test
        @DisplayName("null / id なしでも落ちない")
        void ignoresNullSlip() {
            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(null))
                    .doesNotThrowAnyException();
            assertThatCode(() -> shipmentService.assertSlipVoidableForReceivable(new Slip()))
                    .doesNotThrowAnyException();
        }
    }

    @Nested
    @DisplayName("文言の質 — 止めるだけでは現場が詰まる")
    class MessageQuality {

        // 仕入側の文言と同じ作法: 「なぜ止まったか」+「次に何をするか」+「誰の権限が要るか」
        @Test
        @DisplayName("止める文言は必ず次の操作と必要な権限を含む")
        void messageTellsWhatToDoNext() {
            Shipment s = shipment("S-20260809-008", "awaiting_payment");
            s.setInvoiceId(70L);
            derived(s);
            when(invoiceMapper.selectById(70L)).thenReturn(null);

            String invoiceMsg = catchMessage(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip));

            Shipment s2 = shipment("S-20260809-009", "partial_paid");
            derived(s2);
            when(paymentAllocationMapper.sumAllocatedByShipmentId(7L)).thenReturn(new BigDecimal("1"));
            String paidMsg = catchMessage(() -> shipmentService.assertSlipVoidableForReceivable(saleSlip));

            for (String m : List.of(invoiceMsg, paidMsg)) {
                assertThat(m).contains("作廃できません");
                assertThat(m).contains("先に");
                assertThat(m).contains("管理者権限");
            }
        }

        private String catchMessage(Runnable r) {
            try {
                r.run();
                throw new AssertionError("例外が飛ばなかった");
            } catch (IllegalStateException e) {
                return e.getMessage();
            }
        }
    }
}
