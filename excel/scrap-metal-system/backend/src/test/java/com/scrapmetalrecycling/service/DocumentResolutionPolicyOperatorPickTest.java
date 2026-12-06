package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static com.scrapmetalrecycling.service.CounterIdentityService.AutomaticEvidence;
import static com.scrapmetalrecycling.service.CounterIdentityService.AutomaticMatch;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.Action;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.decide;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * 操作員が PC で選んだお客様（大王 2026-10-07 Q-20261007-18「操作員已选仍被拦签字」）。
 * 同じ証件に複数の顧客記録が当たる（同名・重複顧客）とき、操作員が<b>その候補のどれか</b>を選んだなら放行する。
 * 証件の人が候補に居ない（明らかに別人）なら従来どおり確認を求める（保守）。
 */
@DisplayName("文書の顧客解決: 操作員の指定（同名多記録の放行・明らかな別人は確認）")
class DocumentResolutionPolicyOperatorPickTest {
    private static AutomaticMatch m(long id) { return new AutomaticMatch(id, "合成 太郎", "NAME_BIRTH"); }
    private static AutomaticEvidence ev(List<AutomaticMatch> matches, List<Long> possible) {
        return new AutomaticEvidence(matches, possible, false);
    }

    @Test @DisplayName("同名の 2 記録（どちらも matches）: 操作員が選んだ方へ放行する")
    void picksOneOfTwoMatchedRecords() {
        var d = decide(true, true, ev(List.of(m(10), m(11)), List.of()), 11L, 11L);
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(11L);
        assertThat(d.basis()).isEqualTo("OPERATOR_ATTACHED");
        assertThat(d.candidateIds()).containsExactly(10L, 11L);
    }

    @Test @DisplayName("操作員の選んだ顧客が possibleIds（番号が不足した控え）の候補なら、それも放行する")
    void picksFromPossibleIds() {
        var d = decide(true, true, ev(List.of(m(10)), List.of(12L)), 12L, 12L);
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(12L);
        assertThat(d.basis()).isEqualTo("OPERATOR_ATTACHED");
    }

    @Test @DisplayName("matches が空で possibleIds だけの候補でも、操作員が選んだなら放行する")
    void picksWhenOnlyPossibleIds() {
        var d = decide(true, true, ev(List.of(), List.of(12L)), null, 12L);
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(12L);
    }

    @Test @DisplayName("🔴 証明書の候補に居ない顧客（明らかな別人）を操作員が選んだときは、従来どおり確認を求める")
    void aClearlyDifferentPersonStillNeedsConfirmation() {
        var d = decide(true, true, ev(List.of(m(10), m(11)), List.of()), 99L, 99L);
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
        assertThat(d.customerId()).isNull();
        var single = decide(true, true, ev(List.of(m(10)), List.of()), 99L, 99L);
        assertThat(single.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("truncated（候補が多すぎて途中で切れた）は、操作員が選んでも自動では決めない")
    void truncatedStillNeedsConfirmation() {
        var d = decide(true, true, new AutomaticEvidence(List.of(m(10), m(11)), List.of(), true), 11L, 11L);
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("PC の指定（picked）と操作員の紐付けが食い違うときは放行しない")
    void pickedAndAttachedMustAgree() {
        var d = decide(true, true, ev(List.of(m(10), m(11)), List.of()), 10L, 11L);
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("証明書の材料が足りなければ（INCOMPLETE）操作員が選んでも決めない")
    void incompleteMaterialIsNeverDecided() {
        var d = decide(false, true, ev(List.of(m(10)), List.of()), 10L, 10L);
        assertThat(d.action()).isEqualTo(Action.INCOMPLETE);
    }

    @Test @DisplayName("操作員の紐付けが無く複数候補なら従来どおり確認（自動では決めない）")
    void noOperatorPickStillNeedsChoice() {
        var d = decide(true, true, ev(List.of(m(10), m(11)), List.of()), null, null);
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("一意に一致し操作員の選択も同じなら従来どおり放行（理由は同じ紐付けの一言のまま）")
    void uniqueMatchUnchanged() {
        var d = decide(true, true, ev(List.of(m(10)), List.of()), 10L, 10L);
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(10L);
    }
}
