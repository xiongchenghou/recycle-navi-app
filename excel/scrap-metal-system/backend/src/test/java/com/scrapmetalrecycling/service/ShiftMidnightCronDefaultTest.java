package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.ResourcePropertySource;
import org.springframework.scheduling.annotation.Scheduled;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 0 時の自動終了の cron は属性で上書きできる（統合テストが "-" で止めるため）。
 * 🔴 生産の設定（application.properties）で解決したとき、2 つとも毎日 0 時・東京のままであること。
 *    属性を消したり既定値を書き換えたりすると、営業の回が 0 時に閉じなくなる。
 */
@DisplayName("0 時の自動終了: 生産設定で解決した cron は 0 0 0 * * *（Asia/Tokyo）")
class ShiftMidnightCronDefaultTest {

    @ParameterizedTest
    @ValueSource(classes = {CounterShiftService.class, FieldShiftService.class})
    void productionConfigResolvesToMidnight(Class<?> service) throws Exception {
        Scheduled s = service.getMethod("closeAtMidnight").getAnnotation(Scheduled.class);
        assertThat(s).as("closeAtMidnight は @Scheduled").isNotNull();
        assertThat(s.cron()).as("属性で上書きできる形").startsWith("${");

        StandardEnvironment env = new StandardEnvironment();
        MutablePropertySources sources = env.getPropertySources();
        sources.remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        sources.remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        sources.addFirst(new ResourcePropertySource(new ClassPathResource("application.properties")));

        assertThat(env.resolveRequiredPlaceholders(s.cron())).isEqualTo("0 0 0 * * *");
        assertThat(s.zone()).isEqualTo("Asia/Tokyo");
    }
}
