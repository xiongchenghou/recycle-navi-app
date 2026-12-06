package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("KanaRomajiUtil — ひらがな→ローマ字（ヘボン式簡易版）")
class KanaRomajiUtilTest {

    @Test
    @DisplayName("基本音: あいうえお")
    void basicVowels() {
        assertThat(KanaRomajiUtil.toRomaji("あいうえお")).isEqualTo("aiueo");
    }

    @Test
    @DisplayName("清音の姓名: たなか → tanaka")
    void basicSurname() {
        assertThat(KanaRomajiUtil.toRomaji("たなか")).isEqualTo("tanaka");
        assertThat(KanaRomajiUtil.toRomaji("やまだ")).isEqualTo("yamada");
    }

    @Test
    @DisplayName("し・ち・つ・じ・ふ はヘボン式（si/ti/tu/zi/hu ではない）")
    void hepburnIrregulars() {
        assertThat(KanaRomajiUtil.toRomaji("し")).isEqualTo("shi");
        assertThat(KanaRomajiUtil.toRomaji("ち")).isEqualTo("chi");
        assertThat(KanaRomajiUtil.toRomaji("つ")).isEqualTo("tsu");
        assertThat(KanaRomajiUtil.toRomaji("じ")).isEqualTo("ji");
        assertThat(KanaRomajiUtil.toRomaji("ふ")).isEqualTo("fu");
    }

    @Test
    @DisplayName("濁音・半濁音: が/ざ/だ/ば/ぱ 行")
    void voicedSounds() {
        assertThat(KanaRomajiUtil.toRomaji("がぎぐげご")).isEqualTo("gagigugego");
        assertThat(KanaRomajiUtil.toRomaji("ばびぶべぼ")).isEqualTo("babibubebo");
        assertThat(KanaRomajiUtil.toRomaji("ぱぴぷぺぽ")).isEqualTo("papipupepo");
    }

    @Test
    @DisplayName("拗音: きゃきゅきょ・しゃしゅしょ・ちゃちゅちょ")
    void youon() {
        assertThat(KanaRomajiUtil.toRomaji("きゃ")).isEqualTo("kya");
        assertThat(KanaRomajiUtil.toRomaji("しゃ")).isEqualTo("sha");
        assertThat(KanaRomajiUtil.toRomaji("ちょ")).isEqualTo("cho");
        assertThat(KanaRomajiUtil.toRomaji("じゅ")).isEqualTo("ju");
    }

    @Test
    @DisplayName("促音「っ」は次の子音を重ねる: きって → kitte")
    void sokuon() {
        assertThat(KanaRomajiUtil.toRomaji("きって")).isEqualTo("kitte");
        assertThat(KanaRomajiUtil.toRomaji("さっぽろ")).isEqualTo("sapporo");
    }

    @Test
    @DisplayName("撥音「ん」: にほん → nihon")
    void hatsuon() {
        assertThat(KanaRomajiUtil.toRomaji("にほん")).isEqualTo("nihon");
    }

    @Test
    @DisplayName("長音記号「ー」は素通しする（検索キーの安定性優先）")
    void longVowelMarkIgnored() {
        assertThat(KanaRomajiUtil.toRomaji("とうげた")).isEqualTo("tougeta");
    }

    @Test
    @DisplayName("実例: Kuromoji が返す代表的な国字姓の読み")
    void realWorldSurnames() {
        assertThat(KanaRomajiUtil.toRomaji("とうげた")).isEqualTo("tougeta");   // 峠田
        assertThat(KanaRomajiUtil.toRomaji("さかきばら")).isEqualTo("sakakibara"); // 榊原
        assertThat(KanaRomajiUtil.toRomaji("つじもと")).isEqualTo("tsujimoto"); // 辻本
        assertThat(KanaRomajiUtil.toRomaji("かばしま")).isEqualTo("kabashima"); // 椛島
        assertThat(KanaRomajiUtil.toRomaji("まろ")).isEqualTo("maro");         // 麿
    }

    @Test
    @DisplayName("null・空文字は空文字を返す（例外を投げない）")
    void nullAndBlank() {
        assertThat(KanaRomajiUtil.toRomaji(null)).isEmpty();
        assertThat(KanaRomajiUtil.toRomaji("")).isEmpty();
    }
}
