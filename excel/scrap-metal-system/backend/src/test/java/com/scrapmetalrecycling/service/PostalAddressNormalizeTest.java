package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 郵便番号の正規化（便4）。
 *
 * <p>客は iPad の数字盤で打つので基本は半角 7 桁だが、操作員が PC から
 * コピペした値や、客が自分の手機で打った全角が来ることがある。
 * ここで吸収しないと「見つかりません」とだけ出て、客も操作員も理由が分からない。</p>
 */
@DisplayName("PostalAddressService.normalizeCode — 郵便番号の受け口を広くする")
class PostalAddressNormalizeTest {

    @ParameterizedTest(name = "{0} → {1}")
    @CsvSource({
            "2520328,     2520328",
            "252-0328,    2520328",
            "'252 0328',  2520328",
            "〒252-0328,  2520328",
            "２５２０３２８, 2520328",   // 全角
            "２５２－０３２８, 2520328", // 全角＋全角ハイフン
    })
    void 記号と全角を落として7桁にする(String raw, String expected) {
        assertThat(PostalAddressService.normalizeCode(raw)).isEqualTo(expected);
    }

    @Test
    @DisplayName("null と空は空文字。例外を投げない —— 客が 1 文字目を打つ前から呼ばれる")
    void nullと空は空文字() {
        assertThat(PostalAddressService.normalizeCode(null)).isEmpty();
        assertThat(PostalAddressService.normalizeCode("")).isEmpty();
        assertThat(PostalAddressService.normalizeCode("　")).isEmpty();
    }

    @Test
    @DisplayName("桁が足りない・多いものはそのまま返す（判定は呼ぶ側）")
    void 桁数の判定はここではしない() {
        assertThat(PostalAddressService.normalizeCode("252")).isEqualTo("252");
        assertThat(PostalAddressService.normalizeCode("25203281")).isEqualTo("25203281");
    }
}
