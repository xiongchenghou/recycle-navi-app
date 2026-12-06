package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** カメラ → 場所の設定の読み方。崩れた組は捨てて起動は止めない。 */
class YardLocationsTest {

    @Test
    void 組を読み_大秤のカメラだけを数える() {
        YardLocations l = YardLocations.parse(" nvr-ch6=SCALE, nvr-ch1 = gate ,nvr-ch7=Scale,nvr-ch9=SMALL");

        assertThat(l.of("nvr-ch6")).isEqualTo(YardLocations.SCALE);
        assertThat(l.of("nvr-ch1")).isEqualTo(YardLocations.GATE);
        assertThat(l.of("nvr-ch9")).isEqualTo(YardLocations.SMALL);
        assertThat(l.scaleCameras()).containsExactly("nvr-ch6", "nvr-ch7");
    }

    @Test
    void 書いていないカメラと崩れた組は場所不明() {
        YardLocations l = YardLocations.parse("nvr-ch6=SCALE,=GATE,nvr-ch2,nvr-ch3=ROOF");

        assertThat(l.of("nvr-ch2")).isNull();
        assertThat(l.of("nvr-ch3")).isNull();
        assertThat(l.of(null)).isNull();
        assertThat(l.scaleCameras()).containsExactly("nvr-ch6");
    }

    @Test
    void 空なら何も出さない() {
        assertThat(YardLocations.parse(null)).isSameAs(YardLocations.NONE);
        assertThat(YardLocations.parse("  ")).isSameAs(YardLocations.NONE);
        assertThat(YardLocations.parse("x=ROOF")).isSameAs(YardLocations.NONE);
        assertThat(YardLocations.NONE.scaleCameras()).isEmpty();
    }
}
