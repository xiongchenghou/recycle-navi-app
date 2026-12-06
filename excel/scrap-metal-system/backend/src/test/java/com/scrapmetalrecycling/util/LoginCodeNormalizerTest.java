package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("ログインID の照合形（全角・大文字・前後の空白）")
class LoginCodeNormalizerTest {

    @Test
    @DisplayName("IME が日本語のまま打った全角 ID も同じ人")
    void fullWidthBecomesHalfWidth() {
        assertThat(LoginCodeNormalizer.normalize("ｔａｎａｋａ")).isEqualTo("tanaka");
        assertThat(LoginCodeNormalizer.normalize("ＴＡＮＡＫＡ０１")).isEqualTo("tanaka01");
    }

    @Test
    @DisplayName("前後の空白（全角空白も）を落とし、小文字にする")
    void trimsAndLowercases() {
        assertThat(LoginCodeNormalizer.normalize("　Tanaka ")).isEqualTo("tanaka");
    }

    @Test
    @DisplayName("null は null のまま")
    void nullStaysNull() {
        assertThat(LoginCodeNormalizer.normalize(null)).isNull();
    }
}
