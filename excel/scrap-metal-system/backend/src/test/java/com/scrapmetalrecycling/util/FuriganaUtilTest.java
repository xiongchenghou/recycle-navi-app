package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * ふりがな生成の実挙動を固定する。
 *
 * <p>このクラスは長らく<b>テストが1件も無かった</b>。そのあいだに
 * 「中国語入力で打たれた名前は、空ではなく<b>間違った読み</b>になる」
 * という挙動が誰にも気づかれずに本番で動いていた。</p>
 */
class FuriganaUtilTest {

    @Nested
    @DisplayName("読める名前 — 従来どおり")
    class Readable {

        @Test
        @DisplayName("ふつうの名字")
        void plainNames() {
            assertThat(FuriganaUtil.toHiragana("石川")).isEqualTo("いしかわ");
            assertThat(FuriganaUtil.toHiragana("山口")).isEqualTo("やまぐち");
            assertThat(FuriganaUtil.toHiragana("中村")).isEqualTo("なかむら");
            assertThat(FuriganaUtil.toHiragana("田中")).isEqualTo("たなか");
        }

        @Test
        @DisplayName("日本語字形の「渡辺」は正しく読める")
        void watanabe() {
            assertThat(FuriganaUtil.toHiragana("渡辺")).isEqualTo("わたなべ");
        }

        @Test
        @DisplayName("読めた名前は toReliableHiragana でもそのまま返る")
        void reliableReturnsSameWhenComplete() {
            assertThat(FuriganaUtil.toReliableHiragana("石川")).isEqualTo("いしかわ");
            assertThat(FuriganaUtil.toReliableHiragana("渡辺")).isEqualTo("わたなべ");
        }

        @Test
        @DisplayName("記号・登録番号は読みを持たないが、欠落とは見なさない")
        void symbolsAreNotTreatedAsDropped() {
            // ㈲ や （T…） は読みが無くて当たり前。ここで null にしてはいけない
            assertThat(FuriganaUtil.toReliableHiragana("石川商事㈲")).isNotNull();
            assertThat(FuriganaUtil.toReliableHiragana("西田金属（T1234567890123）"))
                    .isEqualTo("にしだきんぞく");
        }
    }

    @Nested
    @DisplayName("⚠️ 中国語入力の字形 — 空ではなく「間違った読み」になる")
    class ChineseGlyphs {

        @Test
        @DisplayName("渡边（中国語字形）は「わたり」という誤読を生む — これが本体の欠陥")
        void watanabeChineseGlyphProducesWrongReading() {
            String kana = FuriganaUtil.toHiragana("渡边");
            // 「边」が捨てられ「渡」だけが読まれる。空ではないので
            // 呼び出し側の isBlank() チェックは素通りしてしまう
            assertThat(kana).isNotBlank();
            assertThat(kana).isNotEqualTo("わたなべ");
        }

        @Test
        @DisplayName("番人は誤読を弾く（null を返す）")
        void reliableRejectsWrongReading() {
            assertThat(FuriganaUtil.toReliableHiragana("渡边")).isNull();
            assertThat(FuriganaUtil.toReliableHiragana("泽田")).isNull();
            assertThat(FuriganaUtil.toReliableHiragana("广田")).isNull();
            assertThat(FuriganaUtil.toReliableHiragana("齐藤")).isNull();
            assertThat(FuriganaUtil.toReliableHiragana("宫本")).isNull();
        }

        @Test
        @DisplayName("捨てたのが漢字かどうかで判定している")
        void dropFlagOnlyForKanji() {
            assertThat(FuriganaUtil.analyze("渡边").droppedKanji()).isTrue();
            assertThat(FuriganaUtil.analyze("渡辺").droppedKanji()).isFalse();
            // 記号は捨てても欠落ではない
            assertThat(FuriganaUtil.analyze("石川商事㈲").droppedKanji()).isFalse();
        }
    }

    @Nested
    @DisplayName("境界")
    class Edges {

        @Test
        @DisplayName("空・null は空文字／null")
        void empties() {
            assertThat(FuriganaUtil.toHiragana(null)).isEmpty();
            assertThat(FuriganaUtil.toHiragana("")).isEmpty();
            assertThat(FuriganaUtil.toHiragana("   ")).isEmpty();
            assertThat(FuriganaUtil.toReliableHiragana(null)).isNull();
            assertThat(FuriganaUtil.toReliableHiragana("")).isNull();
        }

        @Test
        @DisplayName("片仮名はひらがなへ倒す（仕様どおり — 表示側で剥がしている）")
        void katakanaBecomesHiragana() {
            assertThat(FuriganaUtil.toHiragana("クラフト")).isEqualTo("くらふと");
            assertThat(FuriganaUtil.toHiragana("（株）クラフト"))
                    .isEqualTo("かぶしきがいしゃくらふと");
        }

        @Test
        @DisplayName("長音符はそのまま残す")
        void longVowelMarkKept() {
            assertThat(FuriganaUtil.katakanaToHiragana("モーター")).isEqualTo("もーたー");
        }

        @Test
        @DisplayName("英数字だけの名前は読みが空 — 番人は null を返す")
        void alphanumericOnly() {
            assertThat(FuriganaUtil.toReliableHiragana("ABC")).isNull();
        }
    }
}
