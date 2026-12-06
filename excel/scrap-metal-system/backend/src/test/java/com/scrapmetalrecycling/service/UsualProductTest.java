package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「いつも○○を持ってくる」と言ってよい線引き。
 *
 * <p><b>なぜ要るのか。</b> 開単で車号を打つと候補が複数出るが、画面にある材料
 * （名前・金額・回数・最終取引日）は<b>どれも目の前のトラックを見ても確かめられない</b>。
 * 「この人はいつも銅を持ってくる」だけは荷台を見れば合う — だから見分けの材料になる。</p>
 *
 * <p><b>なぜ線を引くのか。</b> 過半に満たないものを「いつも」と出すと、
 * 見分けの材料どころか<b>誤認の材料</b>になる。1 回しか来ていない客の「いつも銅」は
 * 癖ではなく単に「前回」。本番ミラー実測では 2 回以上来た客 3,615 人のうち
 * 3,419 人(94.6%)が過半を占める品目を持つので、この線でも大半には出る。</p>
 */
class UsualProductTest {

    @ParameterizedTest(name = "{0} が {1}/{2} 回 → {3}")
    @CsvSource({
            // 実測にあった形
            "上雑品, 273, 278, 上雑品",   // 駒場
            "給湯器, 191, 195, 給湯器",   // 山口
            "鉄くず, 465, 686, 鉄くず",   // 富山繫 — 7 割弱でも「いつも」で通る
            // ちょうど半分は通す（2 回中 1 回は弱いが、下の total<2 で別途弾かれる）
            "銅B, 5, 10, 銅B",
            "銅B, 6, 10, 銅B",
    })
    @DisplayName("過半を占めていれば「いつも」と言ってよい")
    void majorityBecomesUsual(String name, int hits, int total, String expected) {
        assertThat(CustomerService.pickUsualProduct(name, hits, total)).isEqualTo(expected);
    }

    @ParameterizedTest(name = "{0} が {1}/{2} 回 → 出さない")
    @CsvSource({
            "銅B, 4, 10",   // 4 割 — バラバラに持ってくる客
            "銅B, 1, 3",
            "銅B, 49, 100",
    })
    @DisplayName("過半に満たないなら出さない — 「いつも」でないものを「いつも」と言わない")
    void minorityIsNotUsual(String name, int hits, int total) {
        assertThat(CustomerService.pickUsualProduct(name, hits, total)).isNull();
    }

    @Test
    @DisplayName("1 回きりの客には出さない — それは癖ではなく「前回」")
    void singleVisitIsNotAHabit() {
        assertThat(CustomerService.pickUsualProduct("銅B", 1, 1)).isNull();
    }

    @Test
    @DisplayName("品名が無い・空なら出さない")
    void blankNameNeverShown() {
        assertThat(CustomerService.pickUsualProduct(null, 9, 10)).isNull();
        assertThat(CustomerService.pickUsualProduct("", 9, 10)).isNull();
        assertThat(CustomerService.pickUsualProduct("   ", 9, 10)).isNull();
    }

    @Test
    @DisplayName("2 回中 2 回なら出す — 少なくとも繰り返してはいる")
    void twoOutOfTwoCounts() {
        assertThat(CustomerService.pickUsualProduct("アルミ", 2, 2)).isEqualTo("アルミ");
    }
}
