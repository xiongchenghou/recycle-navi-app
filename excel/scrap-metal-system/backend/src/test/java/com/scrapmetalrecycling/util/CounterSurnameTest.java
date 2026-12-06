package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Q-20261008-01 A 審 1): 姓の比較は語の境界つき。文字の前方一致で別の姓を同じ姓にしない */
@DisplayName("車号＋姓の機械認定: 姓の比較（語の境界）")
class CounterSurnameTest {

    @Test @DisplayName("主档が姓だけ／全名で、証明書の姓（最初の語）または全名と一致 → 兼容")
    void matchesSurnameOrFullName() {
        assertThat(CounterSurname.boundaryCompatible("田村", "田村 弘己")).isTrue();
        assertThat(CounterSurname.boundaryCompatible("田村 弘己", "田村 弘己")).isTrue();
        assertThat(CounterSurname.boundaryCompatible("田村弘己", "田村 弘己")).isTrue();   // 空白の有無は識別キーで揃う
    }

    @Test @DisplayName("🔴 別の姓を文字の前方一致で拾わない（林/林田・田村/田村原）")
    void doesNotMatchADifferentSurnameThatStartsWithTheSameCharacters() {
        assertThat(CounterSurname.boundaryCompatible("林", "林田 太郎")).isFalse();
        assertThat(CounterSurname.boundaryCompatible("田村", "田村原 弘己")).isFalse();
        // 旧規則（文字の前方一致）は両方 true だった。2026-10-12（A 審）から legacyNameCompatible も語の境界を見る —— 揃ったことを固定する
        assertThat(CounterDocumentMatch.legacyNameCompatible("林", "林田 太郎")).isFalse();
        assertThat(CounterDocumentMatch.legacyNameCompatible("田村", "田村原 弘己")).isFalse();
    }

    @Test @DisplayName("全角空白でも姓が切れる")
    void fullWidthSpaceSplitsTheSurname() {
        assertThat(CounterSurname.boundaryCompatible("田村", "田村　弘己")).isTrue();
        assertThat(CounterSurname.boundaryCompatible("林", "林田　太郎")).isFalse();
        assertThat(CounterSurname.boundaryCompatible("田村", "田村 　 弘己")).isTrue();
    }

    @Test @DisplayName("🔴 証明書の名に空白が無く姓が切れないときは、全名が等しい場合だけ（姓だけで当てない）")
    void withoutAWhitespaceOnlyTheFullNameCanMatch() {
        assertThat(CounterSurname.boundaryCompatible("田村", "田村弘己")).isFalse();
        assertThat(CounterSurname.boundaryCompatible("田村弘己", "田村弘己")).isTrue();
    }

    @Test @DisplayName("主档が全名で姓が違う・名が違うのは不一致（親子の取り違え防止）")
    void aDifferentGivenNameIsNotCompatible() {
        assertThat(CounterSurname.boundaryCompatible("田村 太郎", "田村 弘己")).isFalse();
        assertThat(CounterSurname.boundaryCompatible("", "田村 弘己")).isFalse();
        assertThat(CounterSurname.boundaryCompatible("田村", "")).isFalse();
        assertThat(CounterSurname.boundaryCompatible(null, "田村 弘己")).isFalse();
    }

    @Test @DisplayName("補完で広げてよいのは、主档が姓だけで語の境界が成り立つときだけ")
    void expansionOnlyAtAWordBoundary() {
        assertThat(CounterSurname.expandsAtWordBoundary("田村", "田村 弘己")).isTrue();
        assertThat(CounterSurname.expandsAtWordBoundary("林", "林田 太郎")).isFalse();
        assertThat(CounterSurname.expandsAtWordBoundary("田村", "田村弘己")).isFalse();
        assertThat(CounterSurname.expandsAtWordBoundary("田村 弘己", "田村 弘己")).isFalse();
        assertThat(CounterSurname.expandsAtWordBoundary("田村 太郎", "田村 弘己")).isFalse();
    }

    @Test @DisplayName("🔴 異体字は同じ姓（大王 10-11）。林/林田・田村/田村原 は今まで通り別")
    void variantCharactersAreTheSameSurname() {
        assertThat(CounterSurname.boundaryCompatible("渡辺", "渡邉 謙成")).isTrue();
        assertThat(CounterSurname.boundaryCompatible("高田", "髙田 裕一")).isTrue();
        assertThat(CounterSurname.expandsAtWordBoundary("渡辺", "渡邉 謙成")).isTrue();
        assertThat(CounterSurname.boundaryCompatible("林", "林田 太郎")).isFalse();
        assertThat(CounterSurname.expandsAtWordBoundary("田村", "田村原 弘己")).isFalse();
    }
}
