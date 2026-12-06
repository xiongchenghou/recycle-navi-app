package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.service.CounterTransactionProfileService;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 裁定 92: 台帳の「確認の理由（文）」の読み方。書く側の実物の定数で確かめる（別々の文字列にして噛み合わなくなるのを防ぐ） */
class LedgerCheckNoteTest {

    @Test void theForcedPrintNoteReadsAsNeedsCompletionSignedOrNot() {
        assertThat(LedgerCheckNote.marker(CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE)).isEqualTo(LedgerCheckNote.NEEDS_COMPLETION);
        assertThat(LedgerCheckNote.marker(CounterTransactionProfileService.FORCED_PRINT_SIGNED_LEDGER_NOTE)).isEqualTo(LedgerCheckNote.NEEDS_COMPLETION);
    }

    /** 🔴 裁定 92 が要補完と言うのは強制印刷だけ。SAVE_FALLBACK に名乗らせない */
    @Test void theSaveFallbackNoteSaysNotCustomerConfirmedAndNotNeedsCompletion() {
        assertThat(LedgerCheckNote.marker(CounterTransactionProfileService.SAVE_FALLBACK_LEDGER_NOTE)).isEqualTo(LedgerCheckNote.NOT_CUSTOMER_CONFIRMED);
    }

    @Test void otherNotesAddNoMarker() {
        assertThat(LedgerCheckNote.marker(null)).isNull();
        assertThat(LedgerCheckNote.marker(CounterTransactionProfileService.FALLBACK_LEDGER_NOTE)).isNull();
        assertThat(LedgerCheckNote.marker("目視照合：登録の写しで顔を確認")).isNull();
    }

    /** 🔴 代替保存の一言が先頭に付いても目視照合の印が消えない（旧 startsWith は消えていた） */
    @Test void aVisualMatchBehindAFallbackNoteStillCounts() {
        assertThat(LedgerCheckNote.visualMatch("目視照合：顔を確認")).isTrue();
        assertThat(LedgerCheckNote.visualMatch(CounterTransactionProfileService.FALLBACK_LEDGER_NOTE + "／目視照合：顔を確認")).isTrue();
        assertThat(LedgerCheckNote.visualMatch(CounterTransactionProfileService.FALLBACK_LEDGER_NOTE)).isFalse();
        assertThat(LedgerCheckNote.visualMatch(null)).isFalse();
    }
}
