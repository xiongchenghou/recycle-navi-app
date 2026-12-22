package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("大秤が空のまま 0 に戻っていないのを 10 分で知らせる（大王 12-21）")
class ScaleEmptyWatchTest {
    private Instant now = Instant.parse("2026-12-21T01:00:00Z"); // 10:00 JST
    private final ScaleReadingHub hub = new ScaleReadingHub(new Clock() {
        @Override public ZoneId getZone() { return ZoneId.of("UTC"); }
        @Override public Clock withZone(ZoneId z) { return this; }
        @Override public Instant instant() { return now; }
    });

    private String last;

    /** その時刻まで前の値の心跳を続けてから（秤旁の機械は 1 秒ごとに送る）、新しい値を届ける */
    private void at(int minutes, String kg) {
        Instant to = Instant.parse("2026-12-21T01:00:00Z").plusSeconds(minutes * 60L);
        while (last != null && now.plusSeconds(5).isBefore(to)) {
            now = now.plusSeconds(5);
            hub.report("truck", new BigDecimal(last), true, "a");
        }
        afterSilence(minutes, kg);
    }

    /** 便りが無いままその時刻になって、値が届く */
    private void afterSilence(int minutes, String kg) {
        now = Instant.parse("2026-12-21T01:00:00Z").plusSeconds(minutes * 60L);
        last = kg;
        hub.report("truck", new BigDecimal(kg), true, "a");
    }

    private Long minutes() { return hub.truckEmptyMinutes(now); }

    @Test
    void tenMinutes() {
        at(0, "30");
        at(9, "30");
        assertThat(minutes()).isNull();
        at(10, "40"); // 1 刻みの行き来は同じ数
        assertThat(minutes()).isEqualTo(10L);
        at(12, "30");
        assertThat(minutes()).isEqualTo(12L);
        var s = ScaleStatusView.both(hub, new ScaleSettingsService.Settings(false, true, null, BigDecimal.TEN));
        assertThat(s.truck().emptyMin()).isEqualTo(12L);
        assertThat(s.small().emptyMin()).isNull();
        at(13, "0");
        assertThat(minutes()).isNull();
    }

    @Test
    void normalZeroAndTrucksAreQuiet() {
        at(0, "20");
        at(15, "20");
        assertThat(minutes()).as("0〜20 kg は普段の揺れ").isNull();
        at(16, "700");
        at(30, "700");
        assertThat(minutes()).as("700 kg からは車").isNull();
    }

    @Test
    void changeRestarts() {
        at(0, "30");
        at(8, "60");
        at(12, "60");
        assertThat(minutes()).isNull();
        at(18, "60");
        assertThat(minutes()).isEqualTo(10L);
        now = now.plusSeconds(10);
        assertThat(minutes()).as("未接続").isNull();
    }

    @Test
    @DisplayName("途切れている間に車が乗ったかもしれないので、繋がり直したら数え直す（#109 Codex P2）")
    void silenceIsNotCounted() {
        at(0, "30");
        at(12, "30");
        assertThat(minutes()).isEqualTo(12L);
        afterSilence(72, "30");
        assertThat(minutes()).isNull();
        at(81, "30");
        assertThat(minutes()).isNull();
        at(82, "30");
        assertThat(minutes()).isEqualTo(10L);
    }

    @Test
    void onlyInBusinessHours() {
        at(0, "30");
        at(9 * 60 + 30, "30"); // 19:30
        assertThat(minutes()).as("夕方の計量が終わるまで（大王 12-22）").isNotNull();
        at(9 * 60 + 31, "30"); // 19:31
        assertThat(minutes()).isNull();
        at(22 * 60 + 29, "30"); // 翌 8:29
        assertThat(minutes()).isNull();
        at(22 * 60 + 30, "30");
        assertThat(minutes()).isNotNull();
    }
}
