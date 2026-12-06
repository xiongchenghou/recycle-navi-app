package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.CounterIdentityMatch.Candidate;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Outcome;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Resolution;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("証明書で人を決める（裁定 71-1・便1）")
class CounterIdentityMatchTest {

    private static final LocalDate BIRTH = LocalDate.of(1978, 4, 2);

    private static Candidate c(long id, String name) {
        return new Candidate(id, name, BIRTH);
    }

    @Nested
    @DisplayName("控えに当たったとき")
    class Hit {

        @Test
        @DisplayName("氏名と生年月日で 1 件 → そのまま結ぶ")
        void one() {
            Resolution r = CounterIdentityMatch.resolve("駒場 誠", BIRTH, List.of(c(42, "駒場 誠")), List.of());
            assertThat(r.outcome()).isEqualTo(Outcome.ONE);
            assertThat(r.customerId()).isEqualTo(42L);
        }

        @Test
        @DisplayName("同じ氏名と生年月日が 2 件 → 人に選ばせる（黙って先頭を取らない）")
        void many() {
            Resolution r = CounterIdentityMatch.resolve("田中 太郎", BIRTH,
                    List.of(c(7, "田中 太郎"), c(9, "田中 太郎")), List.of());
            assertThat(r.outcome()).isEqualTo(Outcome.AMBIGUOUS);
            assertThat(r.customerId()).isNull();
            assertThat(r.candidateIds()).containsExactly(7L, 9L);
        }

        @Test
        @DisplayName("同じ顧客が二重に返ってきても 1 件に畳む")
        void dedupe() {
            Resolution r = CounterIdentityMatch.resolve("駒場 誠", BIRTH,
                    List.of(c(42, "駒場 誠"), c(42, "駒場 誠")), List.of());
            assertThat(r.outcome()).isEqualTo(Outcome.ONE);
            assertThat(r.customerId()).isEqualTo(42L);
        }
    }

    @Nested
    @DisplayName("🔴 生年月日が読めなかった回は自動で決めない")
    class NoBirthDate {

        @Test
        @DisplayName("氏名が 1 件だけ当たっても ONE にしない")
        void singleHitIsStillAmbiguous() {
            Resolution r = CounterIdentityMatch.resolve("駒場 誠", null, List.of(c(42, "駒場 誠")), List.of());
            assertThat(r.outcome())
                    .as("裁定 71-1 は「全名 <b>と</b> 生年月日」。本番顧客の 8 割は姓だけなので氏名一致は頻繁に起きる")
                    .isEqualTo(Outcome.AMBIGUOUS);
            assertThat(r.customerId()).isNull();
            assertThat(r.candidateIds()).containsExactly(42L);
        }

        @Test
        @DisplayName("候補が 0 件でも ONE にはならない")
        void noHit() {
            Resolution r = CounterIdentityMatch.resolve("駒場 誠", null, List.of(), List.of());
            assertThat(r.outcome()).isEqualTo(Outcome.AMBIGUOUS);
        }
    }

    @Nested
    @DisplayName("控えに居ないとき（過渡期がいちばん長い）")
    class Miss {

        @Test
        @DisplayName("車号の候補を手がかりとして返す — 常連でも初回は必ずここを通る")
        void handsBackPlateHints() {
            Resolution r = CounterIdentityMatch.resolve("駒場 誠", BIRTH, List.of(),
                    List.of(c(11, "駒場"), c(12, "杉山")));
            assertThat(r.outcome()).isEqualTo(Outcome.NOT_FOUND);
            assertThat(r.hints())
                    .as("ここを空にすると、300 回来ている人の隣に二人目が生える")
                    .containsExactly(11L, 12L);
        }

        @Test
        @DisplayName("車号でも当たらなければ本当の新規")
        void trulyNew() {
            Resolution r = CounterIdentityMatch.resolve("張 三", BIRTH, List.of(), List.of());
            assertThat(r.outcome()).isEqualTo(Outcome.NOT_FOUND);
            assertThat(r.hints()).isEmpty();
        }
    }

    @Nested
    @DisplayName("氏名の揃え方")
    class NameKey {

        @Test
        @DisplayName("全角空白の有無は同じ人")
        void spacesIgnored() {
            assertThat(CounterIdentityMatch.sameName("田中　太郎", "田中太郎")).isTrue();
            assertThat(CounterIdentityMatch.sameName("田中 太郎", "田中太郎")).isTrue();
        }

        @Test
        @DisplayName("🔴 姓だけと全名は別人 — 前方一致にすると同姓が全部当たる")
        void familyNameOnlyIsNotTheSame() {
            assertThat(CounterIdentityMatch.sameName("田中", "田中太郎")).isFalse();
        }

        @Test
        @DisplayName("記号の全半角は無視する（マスタは全角に揃っている）")
        void symbolWidthIgnored() {
            assertThat(CounterIdentityMatch.sameName("(株)高橋金属", "（株）高橋金属")).isTrue();
        }

        @Test
        @DisplayName("空の名前は誰とも一致しない")
        void emptyMatchesNobody() {
            assertThat(CounterIdentityMatch.sameName("", "")).isFalse();
            assertThat(CounterIdentityMatch.sameName(null, "田中太郎")).isFalse();
        }

        @Test
        @DisplayName("氏名が読めていない回は当てにいかない")
        void blankNameNeverResolves() {
            Resolution r = CounterIdentityMatch.resolve("  ", BIRTH, List.of(c(42, "駒場 誠")), List.of(c(11, "駒場")));
            assertThat(r.outcome()).isEqualTo(Outcome.NOT_FOUND);
            assertThat(r.customerId()).isNull();
            assertThat(r.hints()).containsExactly(11L);
        }
    }

    @Nested
    @DisplayName("理由に個人情報を混ぜない")
    class ReasonHasNoPii {

        @Test
        @DisplayName("氏名も生年月日も理由に出さない")
        void noNameNoBirth() {
            for (Resolution r : List.of(
                    CounterIdentityMatch.resolve("駒場 誠", BIRTH, List.of(c(42, "駒場 誠")), List.of()),
                    CounterIdentityMatch.resolve("駒場 誠", null, List.of(c(42, "駒場 誠")), List.of()),
                    CounterIdentityMatch.resolve("駒場 誠", BIRTH, List.of(), List.of(c(11, "駒場"))),
                    CounterIdentityMatch.resolve("", BIRTH, List.of(), List.of()))) {
                assertThat(r.reason()).doesNotContain("駒場").doesNotContain("1978");
            }
        }
    }
}
