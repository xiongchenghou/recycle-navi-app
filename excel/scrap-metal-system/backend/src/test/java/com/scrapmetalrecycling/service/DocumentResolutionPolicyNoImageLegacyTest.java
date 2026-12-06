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
 * 大王 2026-10-22 問答卡「没扫过证件、没证件图片的人登记时不要再弹出来干扰」: 証件の控えを持たない旧い主档の
 * 氏名だけの当たり（legacyPossibleIds）は不確かな候補に数えない。残る使い道は規則 R（車号＋姓で 1 人）と操作員の選択だけ。
 */
@DisplayName("文書の顧客解決: 証件の控えを持たない旧い主档は選択頁・候補の列を作らない（2026-10-22）")
class DocumentResolutionPolicyNoImageLegacyTest {
    private static AutomaticMatch m(long id) { return new AutomaticMatch(id, "合成 太郎", "NAME"); }

    @Test @DisplayName("🔴 同じ車号に旧い記録が 2 人（選べる）・規則 R に当たらない → 新客。候補の列にも載せない")
    void sameplateLegacyBecomesNew() {
        var d = decide(true, true, new AutomaticEvidence(List.of(), List.of(7L, 8L), false, List.of(7L, 8L)),
                null, null, List.of(7L, 8L), List.of(7L, 8L), List.of());
        assertThat(d.action()).isEqualTo(Action.NEW_READY);
        assertThat(d.candidateIds()).isEmpty();
    }

    @Test @DisplayName("申告が揃っていなければ INCOMPLETE（選択頁にはしない）")
    void incompleteIsIncomplete() {
        var d = decide(true, false, new AutomaticEvidence(List.of(), List.of(7L), false, List.of(7L)),
                null, null, List.of(), List.of(7L), List.of());
        assertThat(d.action()).isEqualTo(Action.INCOMPLETE);
    }

    @Test @DisplayName("🔴 規則 R は残る: 車号＋姓で 1 人＋別の車号の同名の旧い記録 → その 1 人（旧い記録が規則 R を邪魔しない）")
    void ruleRStillAutoAttaches() {
        var d = decide(true, true, new AutomaticEvidence(List.of(), List.of(7L, 9L), false, List.of(7L, 9L)),
                null, null, List.of(7L), List.of(7L), List.of());
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(7L);
        assertThat(d.basis()).isEqualTo(DocumentResolutionPolicy.PLATE_SURNAME);
    }

    @Test @DisplayName("🔴 操作員が旧い記録を選んで付けた客は放行する（#22 ②: 選んだ客へ付けて主档を証件の全名へ）")
    void operatorAttachedLegacyPasses() {
        var d = decide(true, true, new AutomaticEvidence(List.of(), List.of(9L), false, List.of(9L)),
                null, 9L, List.of(), List.of(9L), List.of());
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(9L);
        assertThat(d.basis()).isEqualTo("OPERATOR_ATTACHED");
    }

    @Test @DisplayName("🔴 控えの食い違い（不確かな候補 6）は従来どおり確認。ただし候補の列に旧い記録 9 は載せない")
    void storedConflictAsksWithoutLegacy() {
        var d = decide(true, true, new AutomaticEvidence(List.of(), List.of(6L, 9L), false, List.of(9L)),
                null, null, List.of(), List.of(9L), List.of());
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
        assertThat(d.candidateIds()).containsExactly(6L);
    }

    @Test @DisplayName("証明書の確定 1 人＋操作員が別の客を指定 → 確認。候補の列に旧い記録は載せない")
    void pcMismatchListsWithoutLegacy() {
        var d = decide(true, true, new AutomaticEvidence(List.of(m(5L)), List.of(9L), false, List.of(9L)),
                3L, null, List.of(), List.of(5L, 9L), List.of());
        assertThat(d.action()).isEqualTo(Action.NEEDS_CHOICE);
        assertThat(d.candidateIds()).containsExactly(5L);
    }
}
