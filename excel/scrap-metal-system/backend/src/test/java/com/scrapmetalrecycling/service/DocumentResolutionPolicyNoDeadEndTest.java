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
 * 大王 2026-10-08「不要再挡任何客户的签字请求」: 候補は在るが<b>この車号で PC が選べる候補が 0</b>で、PC も誰も指定していない
 * ——「選べと言うのに選べるものが無い」死路を作らない（Q-20261008-07・車号 356 の実例）。規則「車号の下に同姓が居なければ新客」へ。
 */
@DisplayName("文書の顧客解決: 選べない NEEDS_CHOICE の死路を作らない")
class DocumentResolutionPolicyNoDeadEndTest {
    private static AutomaticMatch m(long id) { return new AutomaticMatch(id, "合成 太郎", "NAME"); }
    /** possible は全部「控えを持たない旧い主档の氏名だけの当たり」 */
    private static AutomaticEvidence ev(List<AutomaticMatch> matches, List<Long> possible, boolean truncated) {
        return new AutomaticEvidence(matches, possible, truncated, possible);
    }
    /** 控えの食い違い（同じ証件が別人に在る等）を含む当たり */
    private static AutomaticEvidence evStored(List<AutomaticMatch> matches, List<Long> possible) {
        return new AutomaticEvidence(matches, possible, false, List.of());
    }

    @Test @DisplayName("🔴 不確かな候補は別の車号の客だけ・PC 指定なし・申告完備 → 新客（NEW_READY）で署名へ進める")
    void outOfPlateCandidatesBecomeNew() {
        var d = decide(true, true, ev(List.of(), List.of(42983L), false), null, null, List.of(), List.of());
        assertThat(d.action()).isEqualTo(Action.NEW_READY);
    }

    @Test @DisplayName("申告が揃っていなければ新客にせず INCOMPLETE（客は申告を直せば進める・選べない選択頁にはしない）")
    void incompleteDeclarationIsIncompleteNotADeadEnd() {
        var d = decide(true, false, ev(List.of(), List.of(42983L), false), null, null, List.of(), List.of());
        assertThat(d.action()).isEqualTo(Action.INCOMPLETE);
    }

    @Test @DisplayName("〔2026-10-22 で反転〕旧い記録がこの車号で選べても、氏名だけの当たりなら選択頁は出さず新客（大王「没扫过证件…不要再弹出来干扰」）")
    void pickableCandidatesStillAsk() {
        var d = decide(true, true, ev(List.of(), List.of(7L, 8L), false), null, null, List.of(), List.of(7L, 8L));
        assertThat(d.action()).isEqualTo(Action.NEW_READY);
    }

    @Test @DisplayName("証明書で確定した 1 人＋別の車号の同名の旧い記録だけ → 確定した 1 人（新客は作らない・選択頁も出さない）")
    void aCertainDocumentMatchBeatsWeakHintsElsewhere() {
        var d = decide(true, true, ev(List.of(m(5L)), List.of(9L), false), null, null, List.of(), List.of(5L));
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(5L);
    }

    @Test @DisplayName("🔴 控えの食い違い（同じ証明書が別人・生年月日違い・未読取の控え）は従来どおり確認（同じ証明書を 2 人に付けない）")
    void storedDocumentConflictsStillAsk() {
        assertThat(decide(true, true, evStored(List.of(), List.of(9L)), null, null, List.of(), List.of()).action())
                .isEqualTo(Action.NEEDS_CHOICE);
        assertThat(decide(true, true, evStored(List.of(m(5L)), List.of(9L)), null, null, List.of(), List.of(5L)).action())
                .isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("〔2026-10-22 で反転〕証明書で確定した 1 人＋同じ車号の旧い記録 → 確定した 1 人（旧い記録は選択頁を作らない）")
    void weakHintOnThisPlateStillAsks() {
        var d = decide(true, true, ev(List.of(m(5L)), List.of(9L), false), null, null, List.of(), List.of(5L, 9L));
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(5L);
    }

    @Test @DisplayName("PC が客を指定しているときは新客にしない（従来の扱い）")
    void pcPickIsNotReplacedByNew() {
        assertThat(decide(true, true, ev(List.of(), List.of(9L), false), 3L, null, List.of(), List.of()).action())
                .isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("候補が多すぎて切れた（truncated）ときは新客にしない")
    void truncatedIsNotNew() {
        assertThat(decide(true, true, ev(List.of(), List.of(9L), true), null, null, List.of(), List.of()).action())
                .isEqualTo(Action.NEEDS_CHOICE);
    }

    @Test @DisplayName("〔2026-10-22 で反転〕従来の呼び出し（選べる候補を渡さない）でも、旧い記録の氏名だけの当たりは新客")
    void legacyOverloadUnchanged() {
        assertThat(decide(true, true, ev(List.of(), List.of(9L), false), null, null, List.of()).action())
                .isEqualTo(Action.NEW_READY);
    }
}
