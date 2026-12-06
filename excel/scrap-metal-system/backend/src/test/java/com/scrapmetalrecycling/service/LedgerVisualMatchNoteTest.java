package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.LedgerLawJudgment;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 目視照合 v3（大王 2026-10-10）: 台帳の「確認の理由（文）」へ書く一言と、控え（CSV・Excel）の確認の方法。
 * 一言はサーバだけが書く印（個人 storedFrontAdoption・司機 driverDirectSign）からだけ作る。
 */
class LedgerVisualMatchNoteTest {

    @Test void aDriverVisualMatchIsNotedWithoutClaimingPresentationToday() {
        String note = SlipLegalLedgerService.visualMatchNote("{\"driverDirectSign\":{\"visualMatch\":true,"
                + "\"historicalBasis\":\"STORED_FRONT_VISUAL_MATCH\",\"unmetReason\":\"DRIVER_BIRTH_UNVERIFIED\",\"sourceDocumentId\":1234}}");
        assertThat(note).startsWith("目視照合").contains("本日提示なし").contains("生年月日の照合不可").doesNotContain("提示を受け");
        // A 審 P3②: 照合した旧写しを台帳・本人確認記録だけで辿れるように番号を書く（裁定原文「操作员目视对照既有证件 #id」）
        assertThat(note).contains("写し #1234");
        assertThat(note.length()).isLessThanOrEqualTo(200);
    }

    @Test void aPersonalVisualMatchNamesTheMissingReview() {
        assertThat(SlipLegalLedgerService.visualMatchNote("{\"storedFrontAdoption\":{\"visualMatch\":true,"
                + "\"historicalBasis\":\"STORED_FRONT_VISUAL_MATCH\",\"unmetReason\":\"MATERIAL_NOT_REVIEWED\"}}"))
                .startsWith("目視照合").contains("読取内容の確認なし");
    }

    @Test void theLongestNoteStaysWithinTheColumn() {
        String note = SlipLegalLedgerService.visualMatchNote("{\"storedFrontAdoption\":{\"visualMatch\":true,"
                + "\"historicalBasis\":\"STORED_FRONT_VISUAL_MATCH\",\"unmetReason\":\"REVIEW_STALE_FOR_CURRENT_MATERIAL\",\"sourceDocumentId\":" + Long.MAX_VALUE + "}}");
        assertThat(note).contains("写し #" + Long.MAX_VALUE);
        assertThat(note.length()).isLessThanOrEqualTo(200);
    }

    @Test void onlyTheServerMarkWithTheVisualBasisCounts() {
        // 厳密に使えた写し・印の無い受付・来歴が合わない印・壊れた JSON には書かない（推測で書かない）
        assertThat(SlipLegalLedgerService.visualMatchNote("{\"storedFrontAdoption\":{\"historicalBasis\":\"STORED_REVIEWED_FRONT\"}}")).isNull();
        assertThat(SlipLegalLedgerService.visualMatchNote("{\"mode\":\"PURCHASE\"}")).isNull();
        assertThat(SlipLegalLedgerService.visualMatchNote("{\"storedFrontAdoption\":{\"visualMatch\":true,\"historicalBasis\":\"STORED_REVIEWED_FRONT\"}}")).isNull();
        assertThat(SlipLegalLedgerService.visualMatchNote("{not json")).isNull();
        assertThat(SlipLegalLedgerService.visualMatchNote(null)).isNull();
    }

    @Test void theExportMethodCarriesTheVisualMarkAndThePaperLabelStaysShort() {
        String note = SlipLegalLedgerService.visualMatchNote("{\"driverDirectSign\":{\"visualMatch\":true,"
                + "\"historicalBasis\":\"STORED_FRONT_VISUAL_MATCH\",\"unmetReason\":\"DRIVER_BIRTH_UNVERIFIED\"}}");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("REUSED_FRONT_SIGNATURE_ONLY", note)).isEqualTo("旧写署名・目視照合");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("REUSED_FRONT_SIGNATURE_ONLY", null)).isEqualTo("旧写署名");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("REUSED_FRONT_SIGNATURE_ONLY")).isEqualTo("旧写署名");
    }

    @Test void theJudgmentOfASignedReuseStaysConfirmed() {
        // 目視照合でも方法は「旧写し再利用・署名のみ」。署名があれば確認済（要対応にしない・大王 10-07 Q-21）
        assertThat(LedgerLawJudgment.antiqueLaw(20000, "合成鉄", "REUSED_FRONT_SIGNATURE_ONLY", "UNKNOWN", true, true, null, null, false).label())
                .isEqualTo(LedgerLawJudgment.CONFIRMED);
    }

    /** 裁定 92: 控え（CSV・Excel）の確認の方法に印が出る。判定の語には触らない */
    @Test void theMethodLabelCarriesTheCheckMarkers() {
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("DECLARATION_AND_SIGNATURE", CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE))
                .isEqualTo("申告署名・未確認・要補完");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel(null, CounterTransactionProfileService.SAVE_FALLBACK_LEDGER_NOTE))
                .isEqualTo("記録なし・客の確認ではない");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("ID_PRESENTED", CounterTransactionProfileService.FALLBACK_LEDGER_NOTE))
                .isEqualTo("証明書提示");
        assertThat(LegalLedgerPdfService.antiqueMethodLabel("REUSED_FRONT_SIGNATURE_ONLY", CounterTransactionProfileService.FALLBACK_LEDGER_NOTE + "／目視照合：顔を確認"))
                .isEqualTo("旧写署名・目視照合");
    }
}
