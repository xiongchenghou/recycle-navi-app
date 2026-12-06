package com.scrapmetalrecycling.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("SlipItemScaleSource: 格の大秤の出所を保存してよい形へ揃える（V203・第 3 条〔仮番〕）")
class SlipItemScaleSourceTest {
    private static final BigDecimal V = new BigDecimal("5620");

    @Test
    @DisplayName("TRUCK: 値と takeId を残す・小文字や空白も受ける")
    void truck() {
        assertThat(SlipItemScaleSource.of(" truck ", V, 41L)).isEqualTo(new SlipItemScaleSource.Source("TRUCK", V, 41L));
    }

    @Test
    @DisplayName("TRUCK で値が無い・0・負・上限超え → 出所なし")
    void truckNeedsValue() {
        assertThat(SlipItemScaleSource.of("TRUCK", null, 41L)).isEqualTo(SlipItemScaleSource.Source.NONE);
        assertThat(SlipItemScaleSource.of("TRUCK", BigDecimal.ZERO, 41L)).isEqualTo(SlipItemScaleSource.Source.NONE);
        assertThat(SlipItemScaleSource.of("TRUCK", new BigDecimal("-5"), 41L)).isEqualTo(SlipItemScaleSource.Source.NONE);
        assertThat(SlipItemScaleSource.of("TRUCK", new BigDecimal("100000"), 41L)).isEqualTo(SlipItemScaleSource.Source.NONE);
        assertThat(SlipItemScaleSource.of("TRUCK", new BigDecimal("99999.9"), null).value()).isEqualByComparingTo("99999.9");
    }

    @Test
    @DisplayName("COPY: 値なしでも残す（複写を手で直した）・takeId は持たない")
    void copy() {
        assertThat(SlipItemScaleSource.of("COPY", null, null)).isEqualTo(new SlipItemScaleSource.Source("COPY", null, null));
        assertThat(SlipItemScaleSource.of("COPY", V, 41L)).isEqualTo(new SlipItemScaleSource.Source("COPY", V, null));
        assertThat(SlipItemScaleSource.of("COPY", BigDecimal.ZERO, null).value()).isNull();
    }

    @Test
    @DisplayName("takeId は正の数だけ")
    void takeIdPositive() {
        assertThat(SlipItemScaleSource.of("TRUCK", V, 0L).takeId()).isNull();
        assertThat(SlipItemScaleSource.of("TRUCK", V, -3L).takeId()).isNull();
    }

    @Test
    @DisplayName("知らない出所・空 → 3 つとも NULL")
    void unknown() {
        assertThat(SlipItemScaleSource.of("HAND", V, 1L)).isEqualTo(SlipItemScaleSource.Source.NONE);
        assertThat(SlipItemScaleSource.of(null, V, 1L)).isEqualTo(SlipItemScaleSource.Source.NONE);
        assertThat(SlipItemScaleSource.of("", V, 1L)).isEqualTo(SlipItemScaleSource.Source.NONE);
    }
}
