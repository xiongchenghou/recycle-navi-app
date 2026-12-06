package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 証件番号の伏せ字（V74）。前端 {@code maskIdDocument} と<b>同じ規則</b>でなければならない。
 *
 * <p>規則: 空なら null / 4 桁以下は全部伏せる / それ以上は末尾 4 桁だけ残す。
 * 4 桁以下を「そのまま出す」にすると、短い番号ほど丸見えになるという逆転が起きる。</p>
 */
@DisplayName("証明書番号の伏せ字（前端 maskIdDocument と同一規則）")
class IdDocumentMaskTest {

    @Test
    @DisplayName("空・null は null（画面は項目ごと出さない）")
    void blankBecomesNull() {
        assertThat(IdDocumentMask.mask(null)).isNull();
        assertThat(IdDocumentMask.mask("")).isNull();
        assertThat(IdDocumentMask.mask("   ")).isNull();
    }

    @Test
    @DisplayName("4 桁以下は全部伏せる（短い番号ほど丸見え、を作らない）")
    void shortNumbersAreFullyMasked() {
        assertThat(IdDocumentMask.mask("1")).isEqualTo("●●●●");
        assertThat(IdDocumentMask.mask("1234")).isEqualTo("●●●●");
    }

    @Test
    @DisplayName("5 桁以上は末尾 4 桁だけ残す")
    void longNumbersKeepTheLastFour() {
        assertThat(IdDocumentMask.mask("12345")).isEqualTo("●●●●2345");
        assertThat(IdDocumentMask.mask("123456789012")).isEqualTo("●●●●9012");
    }

    @Test
    @DisplayName("前後の空白は落としてから数える（桁数の判定がぶれない）")
    void surroundingWhitespaceIsTrimmed() {
        assertThat(IdDocumentMask.mask("  123456789012  ")).isEqualTo("●●●●9012");
    }
}
