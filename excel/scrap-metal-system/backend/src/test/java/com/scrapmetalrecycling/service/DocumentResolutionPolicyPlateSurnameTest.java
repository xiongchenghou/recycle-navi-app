package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static com.scrapmetalrecycling.service.CounterIdentityService.AutomaticEvidence;
import static com.scrapmetalrecycling.service.CounterIdentityService.AutomaticMatch;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.Action;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.decide;
import static org.assertj.core.api.Assertions.assertThat;

/** Q-20261008-01 規則 R（車号＋姓で一意）と既存判定の衝突表。純関数 */
@DisplayName("文書の顧客解決: 車号＋姓の機械認定（規則 R）")
class DocumentResolutionPolicyPlateSurnameTest {
    private static AutomaticMatch m(long id) { return new AutomaticMatch(id, "合成 太郎", "NAME"); }
    private static AutomaticEvidence ev(List<AutomaticMatch> matches, List<Long> possible, boolean truncated) {
        return new AutomaticEvidence(matches, possible, truncated);
    }

    @Test @DisplayName("R: 姓で当たる客がちょうど 1 人で他に不確かな候補が無い → 認定（PLATE_SURNAME）")
    void theOnlyOneIsRecognised() {
        var d = decide(true, true, ev(List.of(), List.of(7L), false), null, null, List.of(7L));
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(7L);
        assertThat(d.basis()).isEqualTo("PLATE_SURNAME");
    }

    @Test @DisplayName("2 人以上 → 選択頁（NEEDS_CHOICE）")
    void twoGoToTheChoicePage() {
        var d = decide(true, true, ev(List.of(), List.of(7L, 8L), false), null, null, List.of(7L, 8L));
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
        assertThat(d.candidateIds()).containsExactly(7L, 8L);
    }

    @Test @DisplayName("0 人 → 新客（従来）")
    void noneIsNew() {
        var d = decide(true, true, ev(List.of(), List.of(), false), null, null, List.of());
        assertThat(d.action()).isEqualTo(Action.NEW_READY);
    }

    @Test @DisplayName("🔴 他に不確かな候補（possibleIds）が居れば認定しない（保守）")
    void anotherUncertainCandidateBlocksIt() {
        var d = decide(true, true, ev(List.of(), List.of(7L, 9L), false), null, null, List.of(7L));
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("証明書の matches が有るとき R は働かない（従来の規則が先）")
    void documentMatchesTakePrecedence() {
        var one = decide(true, true, ev(List.of(m(5L)), List.of(), false), null, null, List.of());
        assertThat(one.basis()).isEqualTo("NAME");
        var matchPlusSurname = decide(true, true, ev(List.of(m(5L)), List.of(7L), false), null, null, List.of(7L));
        assertThat(matchPlusSurname.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("候補が多すぎて切れたとき（truncated）は認定しない")
    void truncatedBlocksIt() {
        var d = decide(true, true, ev(List.of(), List.of(7L), true), null, null, List.of(7L));
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("PC が別の客を指定しているときは機械が覆さない／同じ客なら通す")
    void aDifferentPcPickIsNotOverridden() {
        assertThat(decide(true, true, ev(List.of(), List.of(7L), false), 99L, null, List.of(7L)).action()).isEqualTo(Action.NEEDS_CHOICE);
        var same = decide(true, true, ev(List.of(), List.of(7L), false), 7L, null, List.of(7L));
        assertThat(same.action()).isEqualTo(Action.EXISTING);
        assertThat(same.basis()).isEqualTo("PLATE_SURNAME");
    }

    @Test @DisplayName("証明書の材料が足りなければ（INCOMPLETE）決めない")
    void incompleteMaterialIsNeverDecided() {
        assertThat(decide(false, true, ev(List.of(), List.of(7L), false), null, null, List.of(7L)).action()).isEqualTo(Action.INCOMPLETE);
    }

    @Test @DisplayName("従来の呼び出し（plateSurnameIds なし）は挙動が変わらない")
    void legacyOverloadsAreUnchanged() {
        assertThat(decide(true, true, ev(List.of(), List.of(7L), false), null).action()).isEqualTo(Action.NEEDS_CHOICE);
        assertThat(decide(true, true, ev(List.of(m(5L)), List.of(), false), null).action()).isEqualTo(Action.EXISTING);
    }
}
