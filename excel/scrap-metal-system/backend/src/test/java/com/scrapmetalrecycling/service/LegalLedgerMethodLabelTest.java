package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 台帳の古物栏「確認の方法」の紙・CSV・Excel の文言（{@code antiqueMethodLabel} は PDF と CSV/Excel が共有する唯一の写像）。
 * 司機直接署名（Q-21）の REUSED_FRONT_SIGNATURE_ONLY は「申告署名」と名乗らず、独立の短い語で出る（A 審 c2 P3）。
 */
@DisplayName("台帳『確認の方法』の文言（PDF・CSV・Excel 共通）")
class LegalLedgerMethodLabelTest {
    @Test
    @DisplayName("🔴 直接署名は『旧写署名』で、『申告署名』『証明書提示』とは別の語")
    void reusedFrontSignatureOnlyHasItsOwnLabel() {
        String label = LegalLedgerPdfService.antiqueMethodLabel("REUSED_FRONT_SIGNATURE_ONLY");
        assertThat(label).isEqualTo("旧写署名");
        assertThat(label).isNotEqualTo(LegalLedgerPdfService.antiqueMethodLabel("DECLARATION_AND_SIGNATURE"));
        assertThat(label).isNotEqualTo(LegalLedgerPdfService.antiqueMethodLabel("ID_PRESENTED"));
        assertThat(label).isNotEqualTo("記録なし");
    }

    @Test
    @DisplayName("既存の値の文言は変わらない")
    void existingLabelsUnchanged() {
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("ID_PRESENTED")).isEqualTo("証明書提示");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("DECLARATION_AND_SIGNATURE")).isEqualTo("申告署名");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("PC_VISIT_VERIFIED")).isEqualTo("PC当日確認");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel(null)).isEqualTo("記録なし");
    }

    @Test
    @DisplayName("本人確認書の文言も、申告・本日提示と名乗らない")
    void honninKakuninLineIsHonest() {
        assertThat(HonninKakuninPdfService.methodLine("REUSED_FRONT_SIGNATURE_ONLY"))
                .contains("旧写し再利用・署名のみ").contains("本日提示なし").contains("申告なし");
    }

    @Test
    @DisplayName("🔴 本人確認書: 台帳に在る方法を『記録なし』と刷らない（2026-12-01・法人快速が赤い『記録なし』になっていた）")
    void honninKakuninCoversEveryLedgerMethod() {
        assertThat(HonninKakuninPdfService.methodLine("PC_VISIT_VERIFIED"))
                .isNotEqualTo("記録なし").contains("PC").contains("当日確認");
        assertThat(HonninKakuninPdfService.methodLine("SIGNATURE_ONLY"))
                .isNotEqualTo("記録なし").contains("署名のみ");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("SIGNATURE_ONLY")).isNotEqualTo("記録なし");
        assertThat(HonninKakuninPdfService.methodLine(null)).isEqualTo("記録なし");
    }
}
