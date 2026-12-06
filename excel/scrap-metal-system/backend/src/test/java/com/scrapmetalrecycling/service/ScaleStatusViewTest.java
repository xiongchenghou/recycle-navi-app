package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("画面へ返す秤の姿")
class ScaleStatusViewTest {
    private final ScaleTestClock clock = new ScaleTestClock();
    private final ScaleReadingHub hub = new ScaleReadingHub(clock);

    @Test void switchOffHidesTheValueEvenWhenThePiIsSending() {
        hub.report("small", new BigDecimal("12.7"), true, "pi");
        var both = ScaleStatusView.both(hub, new ScaleSettingsService.Settings(false, false, new BigDecimal("0.5"), null));
        assertThat(both.small()).isEqualTo(new ScaleStatusView.One(false, false, null, false, null, false, null, null));
    }

    @Test void onAndConnected() {
        long s = hub.report("small", new BigDecimal("12.7"), true, "pi").seq();
        clock.advance(Duration.ofMillis(400));
        var one = ScaleStatusView.both(hub, new ScaleSettingsService.Settings(true, false, new BigDecimal("0.5"), null)).small();
        assertThat(one.enabled()).isTrue();
        assertThat(one.connected()).isTrue();
        assertThat(one.value()).isEqualByComparingTo("12.7");
        assertThat(one.seq()).isEqualTo(s);
        assertThat(one.ageMs()).isEqualTo(400L);
        assertThat(one.step()).as("画面が入る数と同じに切り下げて見せる").isEqualByComparingTo("0.5");
    }

    @Test void truckStepUnsetIsSentAsNull() {
        hub.report("truck", new BigDecimal("12340"), true, "pi");
        var s = new ScaleSettingsService.Settings(true, true, new BigDecimal("0.5"), new BigDecimal("10"));
        assertThat(ScaleStatusView.both(hub, s).truck().step()).isEqualByComparingTo("10");
        assertThat(ScaleStatusView.both(hub, s).small().step()).as("繋がっていなくても単位は返す").isEqualByComparingTo("0.5");
        var unset = new ScaleSettingsService.Settings(true, true, new BigDecimal("0.5"), null);
        assertThat(ScaleStatusView.both(hub, unset).truck().step()).isNull();
    }

    @Test void offlineCarriesTheLineReasonFromTheAgent() {
        var s = new ScaleSettingsService.Settings(true, true, new BigDecimal("0.5"), new BigDecimal("10"));
        assertThat(ScaleStatusView.both(hub, s).truck().line()).as("知らせが無ければ理由は言わない").isNull();
        hub.reportPort("truck", "SEARCHING", "COM3");
        assertThat(ScaleStatusView.both(hub, s).truck().line()).isEqualTo("SEARCHING");
        hub.reportPort("truck", "NOT_FOUND", null);
        assertThat(ScaleStatusView.both(hub, s).truck().line()).isEqualTo("NOT_FOUND");
        clock.advance(Duration.ofSeconds(31));
        assertThat(ScaleStatusView.both(hub, s).truck().line()).as("機械ごと止まったら古い理由を言い続けない").isNull();
        hub.reportPort("truck", "CONNECTED", "COM4");
        hub.report("truck", new BigDecimal("1070"), true, "pc");
        var one = ScaleStatusView.both(hub, s).truck();
        assertThat(one.connected()).isTrue();
        assertThat(one.line()).isNull();
        assertThat(ScaleStatusView.both(hub, new ScaleSettingsService.Settings(true, false, new BigDecimal("0.5"), null)).truck().line())
                .as("開関 OFF なら何も言わない").isNull();
    }

    @Test void portStateChangeWakesWaiters() {
        String before = hub.token();
        hub.reportPort("truck", "SEARCHING", null);
        String afterChange = hub.token();
        assertThat(afterChange).isNotEqualTo(before);
        hub.reportPort("truck", "SEARCHING", null);
        assertThat(hub.token()).as("同じ状態の繰り返しでは起こさない").isEqualTo(afterChange);
    }

    @Test void onButOfflineShowsNoValue() {
        hub.report("small", new BigDecimal("12.7"), true, "pi");
        clock.advance(Duration.ofSeconds(6));
        var one = ScaleStatusView.both(hub, new ScaleSettingsService.Settings(true, false, new BigDecimal("0.5"), null)).small();
        assertThat(one.enabled()).isTrue();
        assertThat(one.connected()).isFalse();
        assertThat(one.value()).isNull();
    }
}
