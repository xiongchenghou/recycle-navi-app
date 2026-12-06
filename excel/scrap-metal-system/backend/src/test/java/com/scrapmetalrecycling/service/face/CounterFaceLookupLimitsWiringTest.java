package com.scrapmetalrecycling.service.face;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.test.util.ReflectionTestUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * 本番と同じ道（Spring が {@code @Value} 付きの構築子で作る）を通った CounterFaceLookupService の関所の数字を見る。
 * FaceGateTest / CounterFaceLookupServiceTest は DEFAULT を直接渡すので、{@code @Value} 側に既定を書き写して
 * ずれていても緑のまま（2026-11-24・30° に上げたのに本番は 20° のままだったのを A が査読で発見）。
 */
class CounterFaceLookupLimitsWiringTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withBean(FaceInspector.class, () -> mock(FaceInspector.class))
            .withBean(CounterFaceSearchService.class, () -> mock(CounterFaceSearchService.class))
            .withBean(CounterFaceSearchSettings.class, () -> mock(CounterFaceSearchSettings.class))
            .withBean(CounterFaceLookupService.class);

    private static FaceGate.Limits limitsOf(org.springframework.context.ApplicationContext ctx) {
        return (FaceGate.Limits) ReflectionTestUtils.getField(ctx.getBean(CounterFaceLookupService.class), "limits");
    }

    @Test @DisplayName("設定が無ければ Spring で作っても FaceGate.Limits.DEFAULT そのもの（左右 45°・上下 30°・明るさ 25・距離 22% は据え置き・大王 2026-11-25）")
    void defaultsComeFromFaceGate() {
        runner.run(ctx -> {
            assertThat(ctx).hasNotFailed();
            FaceGate.Limits limits = limitsOf(ctx);
            assertThat(limits).isEqualTo(FaceGate.Limits.DEFAULT);
            assertThat(limits).isEqualTo(new FaceGate.Limits(0.22, 0.5, 45, 30, 25, 0.15));
        });
    }

    @Test @DisplayName("app.face.lookup.* を書けばその項目だけ差し替わる")
    void propertiesOverrideOnlyTheirItem() {
        runner.withPropertyValues("app.face.lookup.max-turn-degrees=25").run(ctx -> {
            FaceGate.Limits limits = limitsOf(ctx);
            assertThat(limits.maxYaw()).isEqualTo(25.0);
            assertThat(limits.maxPitch()).isEqualTo(FaceGate.Limits.DEFAULT.maxPitch());
            assertThat(limits.minHeight()).isEqualTo(FaceGate.Limits.DEFAULT.minHeight());
            assertThat(limits.minBrightness()).isEqualTo(FaceGate.Limits.DEFAULT.minBrightness());
        });
    }
}
