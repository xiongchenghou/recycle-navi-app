package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.ScaleTakeRules.Code;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("秤の取り入れ判定（安定・2 秒以内・未使用・0.5kg 切り下げ）")
class ScaleTakeRulesTest {
    private static final Instant T0 = Instant.parse("2026-10-24T01:00:00Z");
    private static final BigDecimal HALF = new BigDecimal("0.5");

    private static ScaleReadingHub.Reading reading(String v, boolean stable, long seq, Duration readAgo, Duration beatAgo, boolean taken) {
        return new ScaleReadingHub.Reading("small", new BigDecimal(v), stable, seq, T0.minus(readAgo), T0.minus(beatAgo), "pi", taken);
    }

    private static ScaleReadingHub.Reading good(String v) {
        return reading(v, true, 7, Duration.ofMillis(300), Duration.ofMillis(300), false);
    }

    @Test void okFloorsSmallScaleToHalfKilogram() {
        var v = ScaleTakeRules.judge(true, HALF, good("128.49"), 7, T0);
        assertThat(v.code()).isEqualTo(Code.OK);
        assertThat(v.takenValue()).isEqualByComparingTo("128.0");
    }

    @ParameterizedTest
    @CsvSource({"0.000,0.0", "0.499,0.0", "0.5,0.5", "0.999,0.5", "1.0,1.0", "128.75,128.5", "128.5,128.5", "999.999,999.5"})
    void floorToStep(String raw, String want) {
        assertThat(ScaleTakeRules.floorToStep(new BigDecimal(raw), HALF)).isEqualByComparingTo(want);
    }

    @Test void flooredValueKeepsOneDecimal() {
        assertThat(ScaleTakeRules.floorToStep(new BigDecimal("12.7"), HALF).toPlainString()).isEqualTo("12.5");
    }

    @Test void switchOffRefusesEvenAPerfectReading() {
        assertThat(ScaleTakeRules.judge(false, HALF, good("10"), 7, T0).code()).isEqualTo(Code.DISABLED);
    }

    @Test void noReadingYet() {
        assertThat(ScaleTakeRules.judge(true, HALF, null, 7, T0).code()).isEqualTo(Code.NO_READING);
    }

    @Test void offlineAfterFiveSecondsWithoutHeartbeat() {
        var r = reading("10", true, 7, Duration.ofMillis(5001), Duration.ofMillis(5001), false);
        assertThat(ScaleTakeRules.judge(true, HALF, r, 7, T0).code()).isEqualTo(Code.OFFLINE);
        var atLimit = reading("10", true, 7, Duration.ofSeconds(1), Duration.ofSeconds(5), false);
        assertThat(ScaleTakeRules.judge(true, HALF, atLimit, 7, T0).code()).isNotEqualTo(Code.OFFLINE);
    }

    @Test void valueMovedSinceTheScreenSawIt() {
        assertThat(ScaleTakeRules.judge(true, HALF, good("10"), 6, T0).code()).isEqualTo(Code.MOVED);
    }

    @Test void alreadyTaken() {
        var r = reading("10", true, 7, Duration.ofMillis(100), Duration.ofMillis(100), true);
        assertThat(ScaleTakeRules.judge(true, HALF, r, 7, T0).code()).isEqualTo(Code.TAKEN);
    }

    @Test void unstable() {
        var r = reading("10", false, 7, Duration.ofMillis(100), Duration.ofMillis(100), false);
        assertThat(ScaleTakeRules.judge(true, HALF, r, 7, T0).code()).isEqualTo(Code.UNSTABLE);
    }

    @Test void staleBeyondTwoSeconds() {
        var r = reading("10", true, 7, Duration.ofMillis(2001), Duration.ofMillis(100), false);
        assertThat(ScaleTakeRules.judge(true, HALF, r, 7, T0).code()).isEqualTo(Code.STALE);
        var at = reading("10", true, 7, Duration.ofSeconds(2), Duration.ofMillis(100), false);
        assertThat(ScaleTakeRules.judge(true, HALF, at, 7, T0).code()).isEqualTo(Code.OK);
    }

    @Test void negative() {
        assertThat(ScaleTakeRules.judge(true, HALF, good("-0.5"), 7, T0).code()).isEqualTo(Code.NEGATIVE);
    }

    @Test void stepUnsetRefuses() {
        var r = new ScaleReadingHub.Reading("truck", new BigDecimal("12340"), true, 7, T0, T0, "pi", false);
        assertThat(ScaleTakeRules.judge(true, null, r, 7, T0).code()).isEqualTo(Code.STEP_UNSET);
        assertThat(ScaleTakeRules.judge(true, BigDecimal.ZERO, r, 7, T0).code()).isEqualTo(Code.STEP_UNSET);
    }

    @Test void theConfiguredStepIsUsed() {
        var r = new ScaleReadingHub.Reading("truck", new BigDecimal("12345.6"), true, 7, T0, T0, "pi", false);
        var v = ScaleTakeRules.judge(true, new BigDecimal("10"), r, 7, T0);
        assertThat(v.code()).isEqualTo(Code.OK);
        assertThat(v.takenValue().toPlainString()).isEqualTo("12340.0");
    }
}
