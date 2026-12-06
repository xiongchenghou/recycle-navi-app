package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static com.scrapmetalrecycling.service.CounterIdentityService.AutomaticEvidence;
import static com.scrapmetalrecycling.service.CounterIdentityService.AutomaticMatch;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.Action;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.Decision;
import static com.scrapmetalrecycling.service.DocumentResolutionPolicy.pickedIsSomeoneElse;
import static org.assertj.core.api.Assertions.assertThat;

/** 裁定 96（大王 2026-11-06）: PC の A と証件の氏名が本当に違う受付で、証件の人へ替えてよいときだけ判定を返す。疑いが残れば A のまま */
@DisplayName("裁定 96: 証件の人へ替えてよいか")
class DocumentResolutionPolicyPickedIsSomeoneElseTest {
    private static final long A = 10L, B = 20L;
    private static final Decision CHOICE = new Decision(Action.NEEDS_CHOICE, null, "x", "x", List.of());
    private static AutomaticMatch m(long id) { return new AutomaticMatch(id, "鈴木 一郎", "ID_NUMBER"); }
    private static AutomaticEvidence ev(List<AutomaticMatch> matches, List<Long> possible, List<Long> legacy, boolean truncated) {
        return new AutomaticEvidence(matches, possible, truncated, legacy);
    }

    @Test @DisplayName("誰にも当たらない → 新しい B")
    void nobodyBecomesNew() {
        var d = pickedIsSomeoneElse(CHOICE, ev(List.of(), List.of(), List.of(), false), A, List.of());
        assertThat(d.action()).isEqualTo(Action.NEW_READY);
        assertThat(d.customerId()).isNull();
    }

    @Test @DisplayName("控えの無い旧い主档の氏名だけの当たりは疑いに数えない（裁定 10-22）→ 新しい B")
    void legacyOnlyStillNew() {
        var d = pickedIsSomeoneElse(CHOICE, ev(List.of(), List.of(7L), List.of(7L), false), A, List.of());
        assertThat(d.action()).isEqualTo(Action.NEW_READY);
    }

    @Test @DisplayName("証件で 1 人に決まる → その B")
    void uniqueMatchBecomesThatCustomer() {
        var d = pickedIsSomeoneElse(CHOICE, ev(List.of(m(B)), List.of(), List.of(), false), A, List.of());
        assertThat(d.action()).isEqualTo(Action.EXISTING);
        assertThat(d.customerId()).isEqualTo(B);
    }

    @Test @DisplayName("🔴 Q3: 疑いの候補が残る／候補が切れた／複数に当たる → 替えない（A のまま・PC の 2 つの釦）")
    void doubtStaysOnA() {
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(), List.of(7L), List.of(), false), A, List.of())).isNull();
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(), List.of(), List.of(), true), A, List.of())).isNull();
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(m(B), m(30L)), List.of(), List.of(), false), A, List.of())).isNull();
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(m(B)), List.of(7L), List.of(), false), A, List.of())).isNull();
    }

    @Test @DisplayName("🔴 車号＋姓で当たる客が居る → 替えない")
    void plateSurnameStaysOnA() {
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(), List.of(), List.of(), false), A, List.of(7L))).isNull();
    }

    @Test @DisplayName("🔴 証件の人が A 本人／PC が誰も選んでいない／選択を求めていない判定 → 触らない")
    void notOurCase() {
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(m(A)), List.of(), List.of(), false), A, List.of())).isNull();
        assertThat(pickedIsSomeoneElse(CHOICE, ev(List.of(), List.of(), List.of(), false), null, List.of())).isNull();
        var incomplete = new Decision(Action.INCOMPLETE, null, "x", "x", List.of());
        assertThat(pickedIsSomeoneElse(incomplete, ev(List.of(), List.of(), List.of(), false), A, List.of())).isNull();
    }
}
