package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 経費別名の正規化器テスト（F4 Part2）
 *
 * 別名照合は完全一致のみなので、「同じものを同じキーに落とす」責務は
 * すべてこの正規化器にある。ここが崩れると経費が黙って未分類に落ちる。
 */
@DisplayName("ExpenseAccountNormalizer 経費別名の正規化")
class ExpenseAccountNormalizerTest {

    @Nested
    @DisplayName("基本規則")
    class BasicRules {

        @Test
        @DisplayName("null は null、空白のみは空文字になる")
        void nullAndBlank() {
            assertThat(ExpenseAccountNormalizer.normalize(null)).isNull();
            assertThat(ExpenseAccountNormalizer.normalize("   ")).isEmpty();
            assertThat(ExpenseAccountNormalizer.normalize("　　")).isEmpty();
        }

        @Test
        @DisplayName("前後・内部の空白（半角/全角）をすべて除去する")
        void whitespaceRemoved() {
            assertThat(ExpenseAccountNormalizer.normalize("  手数料  ")).isEqualTo("手数");
            assertThat(ExpenseAccountNormalizer.normalize("手数　料")).isEqualTo("手数");
            assertThat(ExpenseAccountNormalizer.normalize("ガソリン 代")).isEqualTo("ガソリン");
        }

        @Test
        @DisplayName("NFKC: 半角カナは全角カナへ、全角英数は半角英数へ寄る")
        void nfkcWidthUnified() {
            assertThat(ExpenseAccountNormalizer.normalize("ｶﾞｿﾘﾝ代"))
                    .isEqualTo(ExpenseAccountNormalizer.normalize("ガソリン代"));
            assertThat(ExpenseAccountNormalizer.normalize("ＥＴＣ代"))
                    .isEqualTo(ExpenseAccountNormalizer.normalize("ETC代"));
        }

        @Test
        @DisplayName("ASCII は小文字化して同一視する（ETC / etc）")
        void asciiLowercased() {
            assertThat(ExpenseAccountNormalizer.normalize("ETC代")).isEqualTo("etc");
            assertThat(ExpenseAccountNormalizer.normalize("etc")).isEqualTo("etc");
        }

        @Test
        @DisplayName("長音記号の異体字（ハイフン・ダッシュ・マイナス）を 'ー' に統一する")
        void longVowelUnified() {
            String canonical = ExpenseAccountNormalizer.normalize("機器リース・修理");
            assertThat(ExpenseAccountNormalizer.normalize("機器リ-ス・修理")).isEqualTo(canonical);
            assertThat(ExpenseAccountNormalizer.normalize("機器リ－ス・修理")).isEqualTo(canonical);
            assertThat(ExpenseAccountNormalizer.normalize("機器リ−ス・修理")).isEqualTo(canonical);
            assertThat(ExpenseAccountNormalizer.normalize("機器リ―ス・修理")).isEqualTo(canonical);
            assertThat(ExpenseAccountNormalizer.normalize("機器ﾘｰｽ・修理")).isEqualTo(canonical);
        }
    }

    @Nested
    @DisplayName("末尾「代」「料」の反復除去")
    class TrailingSuffix {

        @Test
        @DisplayName("「ガソリン代」と「ガソリン」は同じキーになる")
        void suffixDaiStripped() {
            assertThat(ExpenseAccountNormalizer.normalize("ガソリン代")).isEqualTo("ガソリン");
            assertThat(ExpenseAccountNormalizer.normalize("ガソリン")).isEqualTo("ガソリン");
        }

        @Test
        @DisplayName("「手数料」→「手数」・「保険料」→「保険」")
        void suffixRyoStripped() {
            assertThat(ExpenseAccountNormalizer.normalize("手数料")).isEqualTo("手数");
            assertThat(ExpenseAccountNormalizer.normalize("保険料")).isEqualTo("保険");
        }

        @Test
        @DisplayName("反復除去: 「飲料代」も「飲料」も同じキー（1回だけの除去だと分裂する）")
        void suffixStrippedRepeatedly() {
            assertThat(ExpenseAccountNormalizer.normalize("飲料代")).isEqualTo("飲");
            assertThat(ExpenseAccountNormalizer.normalize("飲料")).isEqualTo("飲");
            assertThat(ExpenseAccountNormalizer.normalize("飲料代"))
                    .isEqualTo(ExpenseAccountNormalizer.normalize("飲料"));
        }

        @Test
        @DisplayName("「費」は除去しない（水道光熱費・郵送費はそのまま）")
        void hiNotStripped() {
            assertThat(ExpenseAccountNormalizer.normalize("水道光熱費")).isEqualTo("水道光熱費");
            assertThat(ExpenseAccountNormalizer.normalize("郵送費")).isEqualTo("郵送費");
        }

        @Test
        @DisplayName("1文字だけの「代」「料」は削り切らない（空キーを作らない）")
        void singleCharNotStripped() {
            assertThat(ExpenseAccountNormalizer.normalize("代")).isEqualTo("代");
            assertThat(ExpenseAccountNormalizer.normalize("料")).isEqualTo("料");
        }
    }

    @Test
    @DisplayName("冪等: normalize(normalize(x)) == normalize(x)")
    void idempotent() {
        List<String> samples = List.of(
                "ガソリン代", "手数料", "産業ゴミ", "工場用品", "事務所用品", "飲料代",
                "ＥＴＣ代", "機器リ-ス・修理", "  昼食・飲料代  ", "保険料", "代", "料", "");
        for (String s : samples) {
            String once = ExpenseAccountNormalizer.normalize(s);
            assertThat(ExpenseAccountNormalizer.normalize(once))
                    .as("冪等であること: " + s)
                    .isEqualTo(once);
        }
    }

    @Test
    @DisplayName("実物CSV（202606 経費一覧）の6表記が衝突なく別キーになる")
    void realWorldSpellingsAreDistinct() {
        List<String> real = List.of("工場用品", "手数料", "産業ゴミ", "ガソリン代", "事務所用品", "飲料代");
        List<String> keys = real.stream().map(ExpenseAccountNormalizer::normalize).toList();
        assertThat(keys).doesNotHaveDuplicates();
        assertThat(keys).allSatisfy(k -> assertThat(k).isNotEmpty());
    }
}
