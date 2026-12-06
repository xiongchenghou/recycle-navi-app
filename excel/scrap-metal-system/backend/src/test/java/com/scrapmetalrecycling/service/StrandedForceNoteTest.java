package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 押し切りの監査文面が <code>customer_id_document_audit.detail VARCHAR(300)</code> に収まること。
 *
 * <p>収まらないと INSERT が落ち、落ちるのは<b>ボタンを押した人</b>であって
 * この文面を書いた人ではない。理由書の長さは画面が制限してくれない前提で切る。</p>
 */
@DisplayName("押し切りの監査文面")
class StrandedForceNoteTest {

    private static final int DETAIL_LIMIT = 300;

    @Test
    @DisplayName("どんなに長い理由書でも 300 文字に収まる")
    void neverExceedsTheDetailColumn() {
        String huge = "あ".repeat(5000);
        for (String status : new String[] {"CANCELLED", "EXPIRED", null, "SUSPENDED"}) {
            String note = CustomerIdDocumentIntakeService.forceNote(status, huge);
            assertThat(note.length())
                    .as("status=%s の文面が長すぎる", status)
                    .isLessThanOrEqualTo(DETAIL_LIMIT);
        }
    }

    @Test
    @DisplayName("普通の長さの理由書はそのまま残る（切り詰めが効きすぎない）")
    void keepsAnOrdinaryReasonIntact() {
        String reason = "接客条を誤って取り消したが、現金は実際に支払い済み";
        String note = CustomerIdDocumentIntakeService.forceNote("CANCELLED", reason);
        assertThat(note).contains(reason).contains("CANCELLED");
        assertThat(note.length()).isLessThanOrEqualTo(DETAIL_LIMIT);
    }

    @Test
    @DisplayName("受付が見つからない場合も文面が成立する")
    void handlesMissingSession() {
        String note = CustomerIdDocumentIntakeService.forceNote(null, "受付条が消えていた事情の説明");
        assertThat(note).contains("見当たらない");
        assertThat(note.length()).isLessThanOrEqualTo(DETAIL_LIMIT);
    }
}
