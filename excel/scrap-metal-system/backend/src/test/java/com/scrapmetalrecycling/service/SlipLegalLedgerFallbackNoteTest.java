package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 大王 2026-10-12 A（生産 101147）: 登録の氏名住所で保存した伝票は、本人確認記録の確認理由に一言を残す */
class SlipLegalLedgerFallbackNoteTest {
    private static final String NOTE = "本人資料の出所に変化あり・登録の氏名住所で保存";

    @Test
    void addsTheNoteOnlyForTheRegisteredFallback() {
        assertThat(SlipLegalLedgerService.withFallbackNote(null, "{\"generatedBy\":\"SOURCE_CHANGED_REGISTERED\"}", false)).isEqualTo(NOTE);
        assertThat(SlipLegalLedgerService.withFallbackNote("目視で照合", "{\"generatedBy\":\"SOURCE_CHANGED_REGISTERED\"}", false)).isEqualTo(NOTE + "／目視で照合");
        // 目視照合の文が長くても一言は残る（200 字で切る前に先頭にある）
        assertThat(SlipLegalLedgerService.withFallbackNote("長".repeat(300), "{\"generatedBy\":\"SOURCE_CHANGED_REGISTERED\"}", false)).startsWith(NOTE);
        assertThat(SlipLegalLedgerService.withFallbackNote("目視で照合", "{\"generatedBy\":\"UNCHANGED_DEFAULT\"}", false)).isEqualTo("目視で照合");
        assertThat(SlipLegalLedgerService.withFallbackNote(null, null, false)).isNull();
    }

    /** 総司令 10-14 b: 止めずに保存した伝票（SAVE_FALLBACK）は「客の確認ではない」と別の一言を先頭に残す */
    @Test
    void marksTheSaveFallbackAsNotConfirmedByTheCustomer() {
        String fallback = CounterTransactionProfileService.SAVE_FALLBACK_LEDGER_NOTE;
        assertThat(fallback).contains("客の確認ではない").isNotEqualTo(NOTE);
        assertThat(SlipLegalLedgerService.withFallbackNote(null, "{\"generatedBy\":\"SAVE_FALLBACK\"}", false)).isEqualTo(fallback);
        assertThat(SlipLegalLedgerService.withFallbackNote("目視で照合", "{\"generatedBy\":\"SAVE_FALLBACK\"}", false)).isEqualTo(fallback + "／目視で照合");
        assertThat(fallback.length()).isLessThan(60);
    }

    /** 強制印刷（大王 2026-10-14・紙には何も足さない）: 台帳は「未確認・要補完」 */
    @Test
    void marksTheForcedPrintAsUnconfirmedAndToBeCompleted() {
        String forced = CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE;
        assertThat(forced).startsWith("未確認・要補完");
        assertThat(SlipLegalLedgerService.withFallbackNote(null, "{\"generatedBy\":\"FORCED_PRINT\",\"forcedBy\":\"合成担当\"}", false)).isEqualTo(forced);
        assertThat(SlipLegalLedgerService.withFallbackNote("目視で照合", "{\"generatedBy\":\"FORCED_PRINT\"}", false)).isEqualTo(forced + "／目視で照合");
        assertThat(CounterTransactionProfileService.isForcedPrint("{\"generatedBy\":\"SAVE_FALLBACK\"}")).isFalse();
        assertThat(CounterTransactionProfileService.isForcedPrint((String) null)).isFalse();
    }

    /** 署名を済ませた受付の伝票を強制印刷した便（裁定 195）: 要補完のまま、「署名なし」と事実に反することを書かない */
    @Test
    void aSignedForcedPrintDoesNotClaimThereIsNoSignature() {
        String signed = SlipLegalLedgerService.withFallbackNote(null, "{\"generatedBy\":\"FORCED_PRINT\"}", true);
        assertThat(signed).isEqualTo(CounterTransactionProfileService.FORCED_PRINT_SIGNED_LEDGER_NOTE).startsWith("未確認・要補完").doesNotContain("署名なし");
        // 署名が在っても強制印刷でなければ一言は付かない
        assertThat(SlipLegalLedgerService.withFallbackNote("目視で照合", "{\"generatedBy\":\"UNCHANGED_DEFAULT\"}", true)).isEqualTo("目視で照合");
    }
}
