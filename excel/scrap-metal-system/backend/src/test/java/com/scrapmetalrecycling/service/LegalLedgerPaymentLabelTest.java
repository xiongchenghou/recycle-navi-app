package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法定台帳（PDF・CSV・Excel）と本人確認書の「支払方法」欄。金属盗対策法の取引記録は支払方法を書くので、
 * 英語の符号を刷らない（2026-09-19 に CASH/TRANSFER が生のまま刷られていた・09-27 A 査読 #394 で PAY_LATER も同じ形）。
 */
@DisplayName("法定台帳の支払方法は日本語で刷る（後日払いを含む）")
class LegalLedgerPaymentLabelTest {

    @Test
    @DisplayName("後日払いは「後日払い（現金）」—— 生の PAY_LATER を刷らない")
    void payLater() {
        assertThat(LegalLedgerPdfService.paymentLabel("PAY_LATER")).isEqualTo("後日払い（現金）");
    }

    @Test
    @DisplayName("伝票が受け付ける支払方法はすべて日本語になる（足した日に台帳の呼び名を忘れない）")
    void everyAcceptedMethodHasAJapaneseLabel() {
        assertThat(SlipService.VALID_PAYMENT_METHODS).as("母数").hasSizeGreaterThanOrEqualTo(4);
        for (String m : SlipService.VALID_PAYMENT_METHODS) {
            String label = LegalLedgerPdfService.paymentLabel(m);
            assertThat(label).as(m).isNotEqualTo(m).doesNotMatch(".*[A-Z_]{2,}.*");
        }
    }

    @Test
    @DisplayName("これまでの 3 つと空は変わらない")
    void existing() {
        assertThat(LegalLedgerPdfService.paymentLabel("CASH")).isEqualTo("現金");
        assertThat(LegalLedgerPdfService.paymentLabel("MONTHLY")).isEqualTo("月結");
        assertThat(LegalLedgerPdfService.paymentLabel("TRANSFER")).isEqualTo("振込");
        assertThat(LegalLedgerPdfService.paymentLabel(null)).isEmpty();
    }
}
