package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("秤の切り下げ単位の設定値（0 より大きく 1000 以下・小数 1 桁まで）")
class ScaleSettingsStepTest {

    @ParameterizedTest
    @ValueSource(strings = {"0.1", "0.5", "1", "10", "20.0", "1000"})
    void accepted(String step) {
        assertThat(ScaleSettingsService.validStep(new BigDecimal(step))).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-0.5", "0.05", "0.25", "1000.1", "5000"})
    void refused(String step) {
        assertThat(ScaleSettingsService.validStep(new BigDecimal(step))).isFalse();
    }
}
