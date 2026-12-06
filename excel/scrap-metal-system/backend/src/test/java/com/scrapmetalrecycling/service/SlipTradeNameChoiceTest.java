package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Slip;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 個人事業主の伝票の名義（屋号／個人）— 大王 2026-10-30 問答卡＋10-31 D 草稿 v2・V192〔仮番〕。
 * customerName は本人の名前のまま（台帳）、紙の宛名だけ屋号。個人名義なら屋号も番号も刷らない。
 */
@DisplayName("伝票の名義: 屋号の写しと番号を刷らない理由")
class SlipTradeNameChoiceTest {

    private static CreateSlipRequest req(String trade, String suppressed) {
        CreateSlipRequest r = new CreateSlipRequest();
        r.setPrintedTradeName(trade);
        r.setInvoiceNumberSuppressed(suppressed);
        return r;
    }

    @Test
    @DisplayName("屋号は前後の空白を落とす・空は無し・個人名義なら屋号を持たない（DB の CHECK と同じ）")
    void tradeNameChoice() {
        assertThat(SlipService.tradeNameChoice("PURCHASE", req("  渡辺製作所 ", null))).isEqualTo("渡辺製作所");
        assertThat(SlipService.tradeNameChoice("PURCHASE", req("   ", null))).isNull();
        assertThat(SlipService.tradeNameChoice("PURCHASE", req(null, null))).isNull();
        assertThat(SlipService.tradeNameChoice("PURCHASE", req("渡辺製作所", "PERSONAL"))).isNull();
        assertThat(SlipService.tradeNameChoice("PURCHASE", req("渡辺製作所", "CUSTOMER_DENIED")))
                .as("番号違いでも屋号は刷る").isEqualTo("渡辺製作所");
    }

    @Test
    @DisplayName("販売伝票は屋号を持たない（送られてきても捨てる・紙の宛名も本人の名前）")
    void saleHasNoTradeName() {
        assertThat(SlipService.tradeNameChoice("SALE", req("渡辺製作所", null))).isNull();
        Slip s = new Slip();
        s.setSlipType("SALE");
        s.setCustomerName("渡辺 太郎");
        s.setPrintedTradeName("渡辺製作所");
        assertThat(SlipService.printedCustomerName(s)).as("古い行に残っていても刷らない").isEqualTo("渡辺 太郎");
    }

    @Test
    @DisplayName("屋号が档案の今の屋号と違う：記録だけ（止めない＝档案を後から直した古い伝票も保存・再印刷できる）")
    void tradeNameDiffersFromMaster() {
        com.scrapmetalrecycling.entity.Customer c = new com.scrapmetalrecycling.entity.Customer();
        c.setTradeName(" 渡辺製作所 ");
        assertThat(SlipService.tradeNameDiffersFromMaster("渡辺製作所", c)).isFalse();
        assertThat(SlipService.tradeNameDiffersFromMaster("渡辺商店", c)).isTrue();
        assertThat(SlipService.tradeNameDiffersFromMaster(null, c)).as("屋号なしは見ない").isFalse();
        assertThat(SlipService.tradeNameDiffersFromMaster("渡辺製作所", null)).as("顧客未決は見ない").isFalse();
        c.setTradeName(null);
        assertThat(SlipService.tradeNameDiffersFromMaster("渡辺製作所", c)).isTrue();
    }

    @Test
    @DisplayName("刷らない理由は空白なら無し")
    void suppressionChoice() {
        assertThat(SlipService.suppressionChoice(req(null, " "))).isNull();
        assertThat(SlipService.suppressionChoice(req(null, "PERSONAL"))).isEqualTo("PERSONAL");
    }

    @Test
    @DisplayName("紙の宛名: 屋号があれば屋号・無ければ本人の名前")
    void printedCustomerName() {
        Slip s = new Slip();
        s.setCustomerName("渡辺 太郎");
        assertThat(SlipService.printedCustomerName(s)).isEqualTo("渡辺 太郎");
        s.setPrintedTradeName("渡辺製作所");
        assertThat(SlipService.printedCustomerName(s)).isEqualTo("渡辺製作所");
        s.setPrintedTradeName(" ");
        assertThat(SlipService.printedCustomerName(s)).isEqualTo("渡辺 太郎");
    }

    @Test
    @DisplayName("顧客の屋号: 空白を落とし空は無し・100 字を超えたら断る")
    void customerTradeName() {
        assertThat(CustomerService.tradeNameOrNull(" 渡辺製作所 ")).isEqualTo("渡辺製作所");
        assertThat(CustomerService.tradeNameOrNull("")).isNull();
        assertThat(CustomerService.tradeNameOrNull(null)).isNull();
        assertThatThrownBy(() -> CustomerService.tradeNameOrNull("あ".repeat(101)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("客が iPad で「番号が違います」→ 番号を刷らない（CUSTOMER_DENIED）。PC の個人名義が先")
    void suppressionFor() {
        assertThat(SlipService.suppressionFor(req("山田商店", null), true)).isEqualTo("CUSTOMER_DENIED");
        assertThat(SlipService.suppressionFor(req("山田商店", null), false)).isNull();
        assertThat(SlipService.suppressionFor(req(null, "PERSONAL"), true)).isEqualTo("PERSONAL");
        // 保存し直しで PC が前の CUSTOMER_DENIED を送ってこなくても、受付の答えから決め直す
        assertThat(SlipService.suppressionFor(req("山田商店", ""), true)).isEqualTo("CUSTOMER_DENIED");
    }
}
