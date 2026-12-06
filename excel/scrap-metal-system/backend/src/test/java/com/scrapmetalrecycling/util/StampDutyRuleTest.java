package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 収入印紙の要否 — <b>境目そのもの</b>を固定する。
 *
 * <p>2026-08-16 に意味を変えている: 従来の {@code > 50000} は
 * <b>ちょうど5万円の伝票で印紙を貼り忘れる</b>側の誤りだった
 * （印紙税法 別表第一 第17号の非課税は「5万円<b>未満</b>」）。
 * ¥50,000 が「要る」側であることを明示的に断言しておく。</p>
 */
@DisplayName("収入印紙の要否: 5万円ちょうどは要る")
class StampDutyRuleTest {

    @ParameterizedTest(name = "¥{0} → 印紙 {1}")
    @CsvSource({
            "0,      false",
            "9880,   false",   // 大王が見た実例。ここに枠が刷られていた
            "49999,  false",
            "50000,  true",    // ★ 意味変更点 — 従来は false だった
            "50001,  true",
            "770940, true",
    })
    void boundary(String amount, boolean expected) {
        assertThat(StampDutyRule.required(new BigDecimal(amount))).isEqualTo(expected);
    }

    @Test
    @DisplayName("金額が無い伝票は「要らない」側へ倒す（判らないのに枠を刷らない）")
    void nullIsNotRequired() {
        assertThat(StampDutyRule.required(null)).isFalse();
    }

    @Test
    @DisplayName("小数を持つ金額でも切り捨てない — intValue() を挟むと 50000.5 を取りこぼす")
    void doesNotTruncate() {
        assertThat(StampDutyRule.required(new BigDecimal("49999.5"))).isFalse();
        assertThat(StampDutyRule.required(new BigDecimal("50000.5"))).isTrue();
        // 末尾ゼロの表記違いで結果が変わらないこと（equals ではなく compareTo で判定している証拠）
        assertThat(StampDutyRule.required(new BigDecimal("50000.00"))).isTrue();
    }
}
