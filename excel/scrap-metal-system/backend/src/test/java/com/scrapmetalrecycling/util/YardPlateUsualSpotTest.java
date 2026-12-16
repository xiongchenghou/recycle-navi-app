package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.PropertiesLoaderUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

@DisplayName("ナンバーがいつも写る所")
class YardPlateUsualSpotTest {

    private final YardPlateUsualSpot spot = new YardPlateUsualSpot();

    private void learn(int times, double... box) {
        for (int i = 0; i < times; i++) spot.learn(2, box);
    }

    @Test
    void 九件までは初期値_十件で覚えた所へ替わる_通道ごとに別() {
        assertThat(spot.window(2)).isEmpty();
        assertThat(spot.seed("2:0.1,0.1,0.5,0.5;7:0.2,0.2,0.6,0.6")).isTrue();
        learn(9, 0.4, 0.5, 0.5, 0.6);
        assertThat(spot.window(2).orElseThrow()).containsExactly(0.1, 0.1, 0.5, 0.5);
        learn(1, 0.4, 0.5, 0.5, 0.6);
        assertThat(spot.window(2).orElseThrow()).containsExactly(new double[] {0.38, 0.48, 0.52, 0.62}, within(1e-9));
        assertThat(spot.window(7).orElseThrow()).containsExactly(0.2, 0.2, 0.6, 0.6);
    }

    @Test
    void 離れた一台では広げない_カメラの向きが変われば新しい位置へ移る() {
        learn(79, 0.4, 0.5, 0.5, 0.6);
        learn(1, 0.0, 0.0, 0.1, 0.1);
        assertThat(spot.window(2).orElseThrow()[0]).isEqualTo(0.38, within(1e-9));
        learn(80, 0.7, 0.7, 0.8, 0.8);
        assertThat(spot.window(2).orElseThrow()).containsExactly(new double[] {0.68, 0.68, 0.82, 0.82}, within(1e-9));
    }

    @Test
    void 散らばって広すぎるなら窓は無い_画面の外へは出ない() {
        learn(10, 0.0, 0.0, 0.1, 0.1);
        assertThat(spot.window(2).orElseThrow()).containsExactly(new double[] {0, 0, 0.12, 0.12}, within(1e-9));
        learn(10, 0.9, 0.9, 1.0, 1.0);
        assertThat(spot.window(2)).isEmpty();
    }

    @Test
    void 形の悪い初期値は一つも使わない() {
        for (String bad : new String[] {"2:0.1,0.1,0.5", "9:0.1,0.1,0.5,0.5", "2:0.5,0.1,0.1,0.5", "2:0,0,1,1", "x",
                "2:0.1,0.1,0.5,0.5;2:0.1,0.1,0.5,0.5", "2:0.1,0.1,0.5,0.5;7:0.1", "2:0.8,0.8,1.2,0.9"}) {
            assertThat(spot.seed(bad)).as(bad).isFalse();
            assertThat(spot.window(2)).as(bad).isEmpty();
        }
        assertThat(spot.seed("")).isTrue();
    }

    @Test
    void 縁に掛かった枠だけを切れたとみなす_画面の端は数えない() {
        double[] w = {0.2, 0.3, 0.7, 1.0};
        assertThat(YardPlateUsualSpot.cutOff(w, new double[] {0.4, 0.4, 0.6, 0.5})).isFalse();
        assertThat(YardPlateUsualSpot.cutOff(w, new double[] {0.0, 0.4, 0.2, 0.5})).as("左").isTrue();
        assertThat(YardPlateUsualSpot.cutOff(w, new double[] {0.4, 0.005, 0.6, 0.1})).as("上").isTrue();
        assertThat(YardPlateUsualSpot.cutOff(w, new double[] {0.8, 0.4, 0.995, 0.5})).as("右").isTrue();
        assertThat(YardPlateUsualSpot.cutOff(w, new double[] {0.4, 0.9, 0.6, 1.0})).as("下は画面の端").isFalse();
        assertThat(YardPlateUsualSpot.cutOff(w, null)).isFalse();
    }

    @Test
    void 配る初期値は読める形で二台ぶん在る() throws Exception {
        var env = new org.springframework.core.env.StandardEnvironment();
        env.getPropertySources().addLast(new org.springframework.core.env.PropertiesPropertySource("app",
                PropertiesLoaderUtils.loadProperties(new ClassPathResource("application.properties"))));
        String spec = env.getProperty("app.yard.look.usual-spots");
        assertThat(spot.seed(spec)).as(spec).isTrue();
        assertThat(spot.window(2)).isPresent();
        assertThat(spot.window(7)).isPresent();
    }
}
