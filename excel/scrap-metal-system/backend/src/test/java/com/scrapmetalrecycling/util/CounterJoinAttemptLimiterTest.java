package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 今日のコードの打ち間違い（草稿 G「连输错 5 次，这个 iPad 要等 5 分钟才能再试」）。6 桁を総当たりさせない */
@DisplayName("今日のコードの打ち間違いの回数制限")
class CounterJoinAttemptLimiterTest {

    private static final long MIN = 60_000L;

    @Test
    @DisplayName("🔴 5 回続けて間違えたら 5 分待たせる")
    void fiveFailuresLockForFiveMinutes() {
        CounterJoinAttemptLimiter l = new CounterJoinAttemptLimiter();
        for (int i = 0; i < 4; i++) l.recordFailure("10.0.0.1", i * 1000L);
        assertThat(l.allowed("10.0.0.1", 5_000L)).as("4 回までは打てる").isTrue();
        l.recordFailure("10.0.0.1", 5_000L);
        assertThat(l.allowed("10.0.0.1", 6_000L)).isFalse();
        assertThat(l.allowed("10.0.0.1", 5_000L + 5 * MIN)).as("5 分たてば打てる").isTrue();
    }

    @Test
    @DisplayName("別の端末（接続元）は巻き込まない")
    void otherSourcesAreNotLocked() {
        CounterJoinAttemptLimiter l = new CounterJoinAttemptLimiter();
        for (int i = 0; i < 5; i++) l.recordFailure("10.0.0.1", i);
        assertThat(l.allowed("10.0.0.2", 10)).isTrue();
    }

    @Test
    @DisplayName("正しく入れたら数え直す")
    void successResets() {
        CounterJoinAttemptLimiter l = new CounterJoinAttemptLimiter();
        for (int i = 0; i < 4; i++) l.recordFailure("10.0.0.1", i);
        l.recordSuccess("10.0.0.1");
        l.recordFailure("10.0.0.1", 10);
        assertThat(l.allowed("10.0.0.1", 11)).isTrue();
    }

    @Test
    @DisplayName("5 分より前の間違いは数えない")
    void oldFailuresExpire() {
        CounterJoinAttemptLimiter l = new CounterJoinAttemptLimiter();
        for (int i = 0; i < 4; i++) l.recordFailure("10.0.0.1", i);
        l.recordFailure("10.0.0.1", 6 * MIN);
        assertThat(l.allowed("10.0.0.1", 6 * MIN + 1)).isTrue();
    }

    @Test
    @DisplayName("🔴 接続元を散らした総当たり: 店全体で 5 分に 100 回間違えたら、誰も 5 分打てない")
    void distributedGuessingLocksEveryone() {
        CounterJoinAttemptLimiter l = new CounterJoinAttemptLimiter();
        for (int i = 0; i < 99; i++) l.recordFailure("10.1." + i, i);
        assertThat(l.allowed("10.9.9.9", 100)).as("99 回まではほかの端末は打てる").isTrue();
        l.recordFailure("10.1.99", 100);
        assertThat(l.allowed("10.9.9.9", 101)).isFalse();
        assertThat(l.allowed("10.9.9.9", 100 + 5 * MIN)).as("5 分たてば打てる").isTrue();
    }

    @Test
    @DisplayName("接続元の記憶は際限なく増えない（古い接続元は掃除される）")
    void staleSourcesAreSwept() {
        CounterJoinAttemptLimiter l = new CounterJoinAttemptLimiter();
        for (int i = 0; i < 20_000; i++) l.recordFailure("s" + i, i * 60L);
        assertThat(l.trackedSources()).isLessThanOrEqualTo(CounterJoinAttemptLimiter.MAX_TRACKED + 1);
    }
}
