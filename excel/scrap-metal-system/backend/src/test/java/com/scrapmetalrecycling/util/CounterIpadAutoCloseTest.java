package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** 印刷を出してから 30 秒で iPad を閉じる・再表示（大王 2026-11-10 問答卡・裁定 253〔仮番〕）。 */
class CounterIpadAutoCloseTest {

    private static final LocalDateTime T = LocalDateTime.of(2026, 11, 10, 10, 0, 0);

    @Test
    void 閉じる時刻は出した時から30秒後() {
        assertThat(CounterIpadAutoClose.SECONDS).isEqualTo(30);
        assertThat(CounterIpadAutoClose.deadline(T)).isEqualTo(T.plusSeconds(30));
    }

    @Test
    void 刻まれていなければ閉じない_印刷していない確認は残る() {
        assertThat(CounterIpadAutoClose.due(null, T)).isFalse();
        assertThat(CounterIpadAutoClose.remainingMs(null, T)).isNull();
    }

    @Test
    void 時刻ちょうどから閉じる_1ミリ前は閉じない() {
        LocalDateTime at = CounterIpadAutoClose.deadline(T);
        assertThat(CounterIpadAutoClose.due(at, at.minusNanos(1_000_000))).isFalse();
        assertThat(CounterIpadAutoClose.due(at, at)).isTrue();
        assertThat(CounterIpadAutoClose.due(at, at.plusMinutes(5))).isTrue();
    }

    @Test
    void 残りは秒読みに使う_過ぎたら0で負にしない() {
        LocalDateTime at = CounterIpadAutoClose.deadline(T);
        assertThat(CounterIpadAutoClose.remainingMs(at, T)).isEqualTo(30_000L);
        assertThat(CounterIpadAutoClose.remainingMs(at, T.plusSeconds(6))).isEqualTo(24_000L);
        assertThat(CounterIpadAutoClose.remainingMs(at, at.plusSeconds(9))).isZero();
    }

    @Test
    void 再表示できるのは印刷に伴って閉じた確認だけ() {
        assertThat(CounterIpadAutoClose.reshowable("AUTO_PRINT", false, true)).isTrue();
        assertThat(CounterIpadAutoClose.reshowable("PRINTED", false, true)).isTrue();
        // PC が手で閉じた・日終い・強制終了は再表示しない
        assertThat(CounterIpadAutoClose.reshowable("PC_CLOSED", false, true)).isFalse();
        assertThat(CounterIpadAutoClose.reshowable("SHIFT_END", false, true)).isFalse();
        assertThat(CounterIpadAutoClose.reshowable("FORCE_RELEASE", false, true)).isFalse();
        // まだ出ている（閉じていない）
        assertThat(CounterIpadAutoClose.reshowable(null, false, true)).isFalse();
    }

    @Test
    void 古くなった確認_直した明細は再表示しない() {
        assertThat(CounterIpadAutoClose.reshowable("AUTO_PRINT", true, true)).isFalse();
        assertThat(CounterIpadAutoClose.reshowable("AUTO_PRINT", false, false)).isFalse();
    }
}
