package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("秤の読数（メモリ）")
class ScaleReadingHubTest {
    private final ScaleTestClock clock = new ScaleTestClock();
    private final ScaleReadingHub hub = new ScaleReadingHub(clock);

    private static BigDecimal kg(String v) { return new BigDecimal(v); }

    @Test void seqAdvancesOnlyWhenTheValueChanges() {
        long a = hub.report("small", kg("10.0"), false, "pi").seq();
        long b = hub.report("small", kg("10.000"), true, "pi").seq();   // 同じ値（表記違い）＋安定へ
        long c = hub.report("small", kg("10.5"), false, "pi").seq();
        assertThat(b).isEqualTo(a);
        assertThat(c).isGreaterThan(b);
    }

    @Test void heartbeatWithSameValueDoesNotWakeWaiters() {
        hub.report("small", kg("10"), true, "pi");
        String t = hub.token();
        clock.advance(Duration.ofSeconds(1));
        hub.report("small", kg("10"), true, "pi");
        assertThat(hub.token()).isEqualTo(t);
        // ただし確かめた時刻は進む（2 秒以内の判定に使う）
        assertThat(hub.current("small").readAt()).isEqualTo(clock.instant());
    }

    @Test void stableFlipWakesWaiters() {
        hub.report("small", kg("10"), false, "pi");
        String t = hub.token();
        hub.report("small", kg("10"), true, "pi");
        assertThat(hub.token()).isNotEqualTo(t);
    }

    @Test void oneReadingIsTakenOnce() {
        long s = hub.report("small", kg("10"), true, "pi").seq();
        assertThat(hub.markTaken("small", s)).isTrue();
        assertThat(hub.markTaken("small", s)).isFalse();
        // 心跳で同じ値が来ても取り入れ済みのまま
        hub.report("small", kg("10"), true, "pi");
        assertThat(hub.current("small").taken()).isTrue();
        // 下ろして（値が変わって）初めて次の番号
        long s2 = hub.report("small", kg("0"), true, "pi").seq();
        assertThat(hub.current("small").taken()).isFalse();
        assertThat(hub.markTaken("small", s2)).isTrue();
    }

    @Test void markTakenRefusesAnOldSeq() {
        long s = hub.report("small", kg("10"), true, "pi").seq();
        hub.report("small", kg("11"), true, "pi");
        assertThat(hub.markTaken("small", s)).isFalse();
    }

    @Test void seqIsNotReusedAfterARestart() {
        // #1075 Codex P2: 再起動前に画面が見ていた番号が、再起動後の別の重さに当たらない
        long before = hub.report("small", kg("12"), true, "pi").seq();
        clock.advance(Duration.ofSeconds(1));
        ScaleReadingHub restarted = new ScaleReadingHub(clock);
        long after = restarted.report("small", kg("80"), true, "pi").seq();
        assertThat(after).isGreaterThan(before);
        assertThat(restarted.markTaken("small", before)).isFalse();
        // 画面へ返す番号は JS の数で欠けない
        assertThat(after).isLessThan(1L << 53);
    }

    @Test void claimChecksTheCurrentReadingUnderTheSameLock() {
        long s = hub.report("small", kg("10"), true, "pi").seq();
        hub.report("small", kg("10"), false, "pi");   // 同じ重さ・不安定（番号は進まない）
        assertThat(hub.current("small").seq()).isEqualTo(s);
        assertThat(hub.claim("small", s, ScaleReadingHub.Reading::stable)).isNull();
        assertThat(hub.current("small").taken()).isFalse();
        hub.report("small", kg("10"), true, "pi");
        assertThat(hub.claim("small", s, ScaleReadingHub.Reading::stable)).isNotNull();
        assertThat(hub.current("small").taken()).isTrue();
    }

    @Test void unmarkRestores() {
        long s = hub.report("small", kg("10"), true, "pi").seq();
        hub.markTaken("small", s);
        hub.unmarkTaken("small", s);
        assertThat(hub.current("small").taken()).isFalse();
    }

    @Test void offlineFlipWakesWaitersOnce() {
        hub.report("small", kg("10"), true, "pi");
        hub.watchOffline();
        String t = hub.token();
        clock.advance(Duration.ofSeconds(5));
        hub.watchOffline();
        assertThat(hub.token()).as("5 秒ちょうどはまだ繋がっている").isEqualTo(t);
        clock.advance(Duration.ofMillis(1));
        hub.watchOffline();
        String t2 = hub.token();
        assertThat(t2).isNotEqualTo(t);
        hub.watchOffline();
        assertThat(hub.token()).as("切れたままなら起こし続けない").isEqualTo(t2);
        hub.report("small", kg("10"), true, "pi");
        assertThat(hub.token()).as("戻ったら起こす").isNotEqualTo(t2);
    }

    @Test void awaitAnswersAtOnceForUnknownTokenAndWakesOnChange() {
        var first = hub.await(null, () -> "x");
        assertThat(first.hasResult()).isTrue();
        var waiting = hub.await(hub.token(), () -> "y");
        assertThat(waiting.hasResult()).isFalse();
        assertThat(hub.waiterCount()).isEqualTo(1);
        hub.report("small", kg("1"), false, "pi");
        assertThat(waiting.hasResult()).isTrue();
    }

    @Test void unknownSourceIsRejected() {
        assertThatThrownBy(() -> hub.report("big", kg("1"), true, "pi")).isInstanceOf(IllegalArgumentException.class);
    }
}
