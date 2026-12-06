package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 拼音検索の変換ロジック。
 *
 * <p>この顧客検索は「中国語話者の操作員が、日本語の姓を中国語読みの拼音として
 * タイプする」という前提で作られている（例: 田中 → tianzhong）。よくある姓は
 * 何年も問題なく使われてきたが、<b>国字（峠・榊・辻など、中国語には存在しない
 * 日本独自の漢字）が混じる姓が一切検索できない</b>というバグが実測で見つかった
 * （大王の裁定 2026-08-21）。原因は pinyin4j が読めない字を「読めなかった」ではなく
 * 「そのまま文字として扱ってよい」と誤解し、拼音欄に生の漢字を混入させていたこと —
 * 「峠田」の拼音が「峠tian」のような、検索しても絶対にヒットしない文字列になっていた。</p>
 */
@DisplayName("PinyinUtil — 拼音検索キーの生成")
class PinyinUtilTest {

    @Nested
    @DisplayName("既存の挙動（よくある姓）— 回帰確認")
    class ExistingBehavior {

        @Test
        @DisplayName("中国語の姓名: 张三 → zhangsan")
        void chineseNameUnaffected() {
            assertThat(PinyinUtil.toPinyin("张三")).isEqualTo("zhangsan");
            assertThat(PinyinUtil.toPinyinInitial("张三")).isEqualTo("zs");
        }

        @Test
        @DisplayName("よくある日本の姓は中国語読みの拼音のまま: 田中 → tianzhong")
        void commonJapaneseSurnameUnaffected() {
            assertThat(PinyinUtil.toPinyin("田中")).isEqualTo("tianzhong");
            assertThat(PinyinUtil.toPinyin("佐藤")).isEqualTo("zuoteng");
            assertThat(PinyinUtil.toPinyin("井下")).isEqualTo("jingxia");
            assertThat(PinyinUtil.toPinyin("四本松")).isEqualTo("sibensong");
        }

        @Test
        @DisplayName("ABC のような英数字は小文字化してそのまま残す")
        void alphanumericPassthrough() {
            assertThat(PinyinUtil.toPinyin("ABC123")).isEqualTo("abc123");
        }

        @Test
        @DisplayName("null・空文字・空白は空文字を返す（例外を投げない）")
        void nullAndBlank() {
            assertThat(PinyinUtil.toPinyin(null)).isEmpty();
            assertThat(PinyinUtil.toPinyin("")).isEmpty();
            assertThat(PinyinUtil.toPinyin("   ")).isEmpty();
        }
    }

    @Nested
    @DisplayName("国字混じりの姓 — 生の漢字を混入させず、日本語読みで補う")
    class KokujiSurnames {

        @Test
        @DisplayName("峠田: 生の「峠」を含まず、日本語読み(tougeta)が補われる")
        void togeta() {
            String py = PinyinUtil.toPinyin("峠田");
            assertThat(py).doesNotContain("峠");
            assertThat(py).contains("tougeta");
        }

        @Test
        @DisplayName("榊原: 生の「榊」を含まず、日本語読み(sakakibara)が補われる")
        void sakakibara() {
            String py = PinyinUtil.toPinyin("榊原");
            assertThat(py).doesNotContain("榊");
            assertThat(py).contains("sakakibara");
        }

        @Test
        @DisplayName("辻本: 生の「辻」を含まない")
        void tsujimoto() {
            String py = PinyinUtil.toPinyin("辻本");
            assertThat(py).doesNotContain("辻");
            assertThat(py).contains("tsujimoto");
        }

        @Test
        @DisplayName("麿（1文字がまるごと国字）: 生の漢字を含まず、まろ(maro)になる")
        void maro() {
            String py = PinyinUtil.toPinyin("麿");
            assertThat(py).doesNotContain("麿");
            assertThat(py).isEqualTo("maro");
        }

        @Test
        @DisplayName("笹: 生の漢字を含まず、ささ(sasa)になる")
        void sasa() {
            String py = PinyinUtil.toPinyin("笹");
            assertThat(py).doesNotContain("笹");
            assertThat(py).isEqualTo("sasa");
        }

        @Test
        @DisplayName("Kuromoji ですら読めない極めて稀な字は空へ落ちる — 例外は投げない")
        void extremelyRareCharacterDegradesGracefully() {
            // 「橲」は Kuromoji の辞書にも読みが無い。生の漢字さえ入らなければ良い
            String py = PinyinUtil.toPinyin("橲");
            assertThat(py).doesNotContain("橲");
        }

        @Test
        @DisplayName("拼音頭文字(toPinyinInitial)も生の漢字を混入させない")
        void initialAlsoAvoidsRawKanji() {
            String initial = PinyinUtil.toPinyinInitial("榊原");
            assertThat(initial).doesNotContain("榊");
            // 読めた「原」の頭文字 y + 日本語読み全体の頭文字 s（さかきばら）
            assertThat(initial).isEqualTo("ys");
        }
    }
}
