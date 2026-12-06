package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("HoujinNameQuery: 国税庁の名称検索へ送る形（全角へ寄せる）")
class HoujinNameQueryTest {

    @Test
    @DisplayName("半角英数・記号・空白は全角へ")
    void asciiToFullWidth() {
        assertThat(HoujinNameQuery.toFullWidth("ABC-123 & Co.")).isEqualTo("ＡＢＣ－１２３　＆　Ｃｏ．");
        assertThat(HoujinNameQuery.toFullWidth("!~")).isEqualTo("！～");
    }

    @Test
    @DisplayName("半角カナは全角カナへ（濁点・半濁点は 1 文字に）")
    void halfWidthKana() {
        assertThat(HoujinNameQuery.toFullWidth("ﾊﾟｰﾂｾﾝﾀｰ")).isEqualTo("パーツセンター");
        assertThat(HoujinNameQuery.toFullWidth("ｶﾞｽ")).isEqualTo("ガス");
    }

    @Test
    @DisplayName("既に全角・漢字・かなは 1 文字も変えない（NFKC を全体に掛けていないこと）")
    void leavesFullWidthAlone() {
        assertThat(HoujinNameQuery.toFullWidth("株式会社ＣＯＯＬＳ　仁和")).isEqualTo("株式会社ＣＯＯＬＳ　仁和");
        assertThat(HoujinNameQuery.toFullWidth("㈱にんわ①")).isEqualTo("㈱にんわ①");
    }

    @Test
    @DisplayName("null はそのまま")
    void nullSafe() {
        assertThat(HoujinNameQuery.toFullWidth(null)).isNull();
    }
}
