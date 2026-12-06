package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 五十音の行分け（便4）。
 *
 * <p>ここが崩れると住所の絞りが全部ずれる。町名が最多の市区町村は 1,122 件あり、
 * 絞りが効かないと客は選べない。</p>
 *
 * <p>⚠️ <b>@Nested を使っていない</b>。この仓库では @Nested の中身が surefire に
 * 発見されず 1 例も走らない（2026-09-20 実測・93 クラス 2,017 例が該当）。
 * 走らないテストは守衛ではないので、ここは平らに書く。</p>
 */
@DisplayName("JapaneseKanaRow — 読みを五十音の行へ")
class JapaneseKanaRowTest {

    // ───────── 半角カナ（日本郵便データの読み） ─────────

    @ParameterizedTest(name = "半角 {0} → {1} 行")
    @CsvSource({
            "ｱｻﾋﾁｮｳ,      あ",   // 旭町
            "ｱｻﾐｿﾞﾀﾞｲ,    あ",   // 麻溝台 —— 漢字からは「あ」と分からない代表例
            "ｶﾅｶﾞﾜｹﾝ,     か",
            "ｻｶﾞﾐﾊﾗｼﾐﾅﾐｸ, さ",
            "ﾄﾔﾏｼ,        た",
            "ﾅｶｲﾏﾁ,       な",
            "ﾊｺﾈﾏﾁ,       は",
            "ﾏﾂﾀﾞﾏﾁ,      ま",
            "ﾔﾏｷﾀﾏﾁ,      や",
            "ﾘｸﾍﾞﾂﾁｮｳ,    ら",
            "ﾜｶﾏﾂ,        わ",
    })
    void 半角カナは先頭の字で行が決まる(String kana, String expected) {
        assertThat(JapaneseKanaRow.of(kana)).isEqualTo(expected);
    }

    /**
     * 🔴 このテストが本便の核心。
     *
     * <p>半角カナの濁点は<b>独立した 2 文字目</b>（'ｶﾞ' = 'ｶ' + 'ﾞ'、長さ 2）。
     * だから先頭 1 文字を見るだけで「が」は自動的に「か行」へ落ちる。
     * 全国データに 2 文字目が濁点/半濁点の読みは 3,452 件ある。</p>
     */
    @ParameterizedTest(name = "{0} は濁点が 2 文字目なので {1} 行")
    @CsvSource({
            "ｶﾞｯｺｳﾁｮｳ, か",   // 学校町
            "ｷﾞﾝｻﾞ,    か",   // 銀座
            "ｽﾞｼｼ,     さ",   // 逗子市
            "ﾀﾞｲﾄｳ,    た",
            "ﾊﾞﾝﾊﾞ,    は",   // 馬場
            "ﾎﾟｰﾄ,     は",   // 半濁点も同じ
    })
    void 半角の濁点半濁点は2文字目なので先頭だけ見ればよい(String kana, String expected) {
        assertThat(JapaneseKanaRow.of(kana)).isEqualTo(expected);
    }

    @Test
    @DisplayName("濁点つきの字が本当に 2 文字であることを実測で固定する")
    void 半角の濁点は独立した文字である() {
        // この前提が崩れたら上の一族が全部無意味になるので、前提そのものを釘で留める
        assertThat("ｶﾞ").hasSize(2);
        assertThat("ｶﾞ".charAt(0)).isEqualTo('ｶ');
        assertThat("ﾎﾟ").hasSize(2);
    }

    @ParameterizedTest(name = "小書き {0} は大書きの行 {1} へ")
    @CsvSource({
            "ｬｸｼ,  や",   // 小書きのャ → や行（大書きへ寄せる）
            "ｯﾎﾟ,  た",   // 小書きのッ → ツ → た行
            "ｨﾝ,   あ",   // 小書きのィ → イ → あ行
    })
    void 小書きは大書きへ寄せる(String kana, String expected) {
        assertThat(JapaneseKanaRow.of(kana)).isEqualTo(expected);
    }

    // ───────── 全角カナ・ひらがな（人が打った値が来たとき） ─────────

    @ParameterizedTest(name = "全角 {0} → {1} 行")
    @CsvSource({
            "アサヒ,   あ",
            "ガッコウ, か",   // 合成済みの濁音。半角と違い 1 文字目そのものが濁音
            "ザマシ,   さ",
            "バンバ,   は",
            "パーク,   は",
            "あさひ,   あ",
            "がっこう, か",
            "ぱん,     は",
            "ヴィソン, わ",   // ヴ は「わ行」の席に置いてある
    })
    void 合成済みの濁音にも席がある(String kana, String expected) {
        assertThat(JapaneseKanaRow.of(kana)).isEqualTo(expected);
    }

    // ───────── 読めないもの ─────────

    @ParameterizedTest
    @ValueSource(strings = {"1丁目", "ABC", "－", "漢字"})
    void 席が無ければ他へ(String kana) {
        assertThat(JapaneseKanaRow.of(kana)).isEqualTo(JapaneseKanaRow.OTHER);
    }

    @Test
    void 空とnullも他へ() {
        assertThat(JapaneseKanaRow.of("")).isEqualTo(JapaneseKanaRow.OTHER);
        assertThat(JapaneseKanaRow.of(null)).isEqualTo(JapaneseKanaRow.OTHER);
    }

    @Test
    @DisplayName("「他」は空文字ではない —— 列が NOT NULL なので空にすると取り込みが落ちる")
    void 他は空文字ではない() {
        assertThat(JapaneseKanaRow.OTHER).isNotEmpty();
    }

    // ───────── 画面に並べる行の一覧 ─────────

    @Test
    void 十一席_五十音十行と他() {
        assertThat(JapaneseKanaRow.ROWS)
                .containsExactly("あ", "か", "さ", "た", "な", "は", "ま", "や", "ら", "わ", "他");
    }

    @Test
    @DisplayName("「他」は最後 —— 先頭に来ると客が最初に見る選択肢が「他」になる")
    void 他は最後() {
        assertThat(JapaneseKanaRow.ROWS.get(JapaneseKanaRow.ROWS.size() - 1))
                .isEqualTo(JapaneseKanaRow.OTHER);
    }

    @Test
    @DisplayName("どの行にも実際に落ちる字がある（席だけあって空の行を作らない）")
    void 全ての行に到達できる() {
        String[][] reach = {
                {"あ", "ｱｻﾋ"}, {"か", "ｶﾅｶﾞﾜ"}, {"さ", "ｻｶﾞﾐ"}, {"た", "ﾄﾔﾏ"}, {"な", "ﾅｶｲ"},
                {"は", "ﾊｺﾈ"}, {"ま", "ﾏﾂﾀﾞ"}, {"や", "ﾔﾏｷﾀ"}, {"ら", "ﾘｸﾍﾞﾂ"}, {"わ", "ﾜｶﾏﾂ"},
        };
        for (String[] r : reach) {
            assertThat(JapaneseKanaRow.of(r[1]))
                    .as("%s から %s 行へ到達できる", r[1], r[0])
                    .isEqualTo(r[0]);
        }
    }
}
