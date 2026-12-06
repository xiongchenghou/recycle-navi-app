package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Slack の客の呼び方（大王 11-21 卡答「只写姓＋様」）。名前はすべて架空 */
@DisplayName("Slack の客の呼び方: 姓＋様（全名を載せない）")
class RetentionNamesTest {

    @Test
    @DisplayName("個人で空白がある → 最初の語（半角・全角どちらの空白でも）")
    void surnameBeforeSpace() {
        assertThat(RetentionNames.salutation("山本 一郎")).isEqualTo("山本 様");
        assertThat(RetentionNames.salutation("佐々木　健")).isEqualTo("佐々木 様");
        assertThat(RetentionNames.salutation("  田中   花子 ")).isEqualTo("田中 様");
    }

    @Test
    @DisplayName("個人で空白が無い → 頭 2 字＋…（2 字以下はそのまま）")
    void noSpaceKeepsTwoChars() {
        assertThat(RetentionNames.salutation("中川由美")).isEqualTo("中川… 様");
        assertThat(RetentionNames.salutation("林")).isEqualTo("林 様");
        assertThat(RetentionNames.salutation("山本")).isEqualTo("山本 様");
    }

    @Test
    @DisplayName("法人 → 法人格を外した社名＋様（前置き・後置き・略号）")
    void company() {
        assertThat(RetentionNames.salutation("株式会社北山工業")).isEqualTo("北山工業 様");
        assertThat(RetentionNames.salutation("北山工業有限会社")).isEqualTo("北山工業 様");
        assertThat(RetentionNames.salutation("（有）北山工業")).isEqualTo("北山工業 様");
        assertThat(RetentionNames.salutation("㈱東部 メタル")).isEqualTo("東部 メタル 様");
        assertThat(RetentionNames.salutation("株式会社あいうえおかきくけこさしすせ"))
                .isEqualTo("あいうえおかきくけこさし… 様");
    }

    @Test
    @DisplayName("名前が無い → お客様")
    void blank() {
        assertThat(RetentionNames.salutation(null)).isEqualTo("お客様");
        assertThat(RetentionNames.salutation("  ")).isEqualTo("お客様");
        assertThat(RetentionNames.salutation("株式会社")).isEqualTo("お客様");
    }
}
