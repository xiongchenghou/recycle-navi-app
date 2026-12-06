package com.scrapmetalrecycling.service;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/**
 * Spring が YardArrivalService を作れるか（PR #1848 の Codex 指摘・memory「構築子を 2 つ書くと Spring が起きない」）。
 * 試験は {@code new} で直接作るので、構築子が 2 つになって文脈が起きなくなっても他の試験は緑のまま —— ここで形を見る。
 * 構築子は 1 つだけ（@Autowired なしで Spring が選べる形）。
 */
class YardArrivalServiceWiringTest {

    @Test
    void hasExactlyOneConstructorSoSpringCanInject() {
        assertThat(YardArrivalService.class.getDeclaredConstructors()).hasSize(1);
    }

    /** 開単へ出すのは「読み取り」と「開単へ出す」の両方が入のときだけ（既定は両方とも切・大王 2026-11-25 後台試跑）。 */
    @Test
    void orderPageNeedsBothSwitches() {
        assertThat(enabledWith(java.util.Map.of())).isFalse();
        assertThat(enabledWith(java.util.Map.of("app.yard.read.enabled", "true"))).isFalse();
        assertThat(enabledWith(java.util.Map.of("app.yard.order-page.enabled", "true"))).isFalse();
        assertThat(enabledWith(java.util.Map.of("app.yard.read.enabled", "true", "app.yard.order-page.enabled", "true"))).isTrue();
    }

    private static boolean enabledWith(java.util.Map<String, Object> props) {
        try (var ctx = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            ctx.getEnvironment().getPropertySources()
                    .addFirst(new org.springframework.core.env.MapPropertySource("t", props));
            ctx.registerBean(org.springframework.jdbc.core.JdbcTemplate.class,
                    () -> org.mockito.Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class));
            ctx.registerBean(YardArrivalHub.class, () -> org.mockito.Mockito.mock(YardArrivalHub.class));
            ctx.registerBean(YardPlateHistory.class);
            ctx.registerBean(YardArrivalService.class);
            ctx.refresh();
            return (boolean) org.springframework.test.util.ReflectionTestUtils.getField(
                    ctx.getBean(YardArrivalService.class), "enabled");
        }
    }

    /** 「看车牌」は構築子が 2 つ（試験用の時計）。Spring が選べること・既定は切であること */
    @Test
    void plateLookIsWiredAndOffByDefault() {
        assertThat(lookEnabledWith(java.util.Map.of())).isFalse();
        assertThat(lookEnabledWith(java.util.Map.of("app.yard.look.enabled", "true"))).isTrue();
    }

    private static boolean lookEnabledWith(java.util.Map<String, Object> props) {
        try (var ctx = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            ctx.getEnvironment().getPropertySources()
                    .addFirst(new org.springframework.core.env.MapPropertySource("t", props));
            ctx.registerBean(org.springframework.jdbc.core.JdbcTemplate.class,
                    () -> org.mockito.Mockito.mock(org.springframework.jdbc.core.JdbcTemplate.class));
            YardPlateReader reader = org.mockito.Mockito.mock(YardPlateReader.class);
            org.mockito.Mockito.when(reader.isConfigured()).thenReturn(true);
            ctx.registerBean(YardPlateReader.class, () -> reader);
            ctx.registerBean(CameraRelayQueue.class);
            ctx.registerBean(YardPlateHistory.class);
            ctx.register(com.scrapmetalrecycling.config.YardReadAsyncConfig.class);
            ctx.registerBean(YardPlateLookService.class);
            ctx.refresh();
            return ctx.getBean(YardPlateLookService.class).enabled();
        }
    }
}
