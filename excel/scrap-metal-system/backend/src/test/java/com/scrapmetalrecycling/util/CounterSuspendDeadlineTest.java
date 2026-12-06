package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.time.LocalTime;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 一時中断は<b>当日の営業終了まで</b>（大王 2026-09-26 13:3x 問答卡・Q-20260924-05 ①）。
 */
@DisplayName("一時中断の期限 = 当日の営業終了")
class CounterSuspendDeadlineTest {

    private static final LocalTime END = LocalTime.of(17, 0);

    @Test
    @DisplayName("営業中に中断したら、その日の営業終了まで")
    void untilTodaysClose() {
        assertThat(CounterSuspendDeadline.until(LocalDateTime.of(2026, 9, 26, 10, 30), END))
                .isEqualTo(LocalDateTime.of(2026, 9, 26, 17, 0));
    }

    /** 営業終了を過ぎてから押した中断を「その場で期限切れ」にしない（押した瞬間に消える釦は出口にならない） */
    @Test
    @DisplayName("営業終了の後に中断したら、その日の終わり（23:59:59）まで")
    void afterCloseUntilEndOfDay() {
        assertThat(CounterSuspendDeadline.until(LocalDateTime.of(2026, 9, 26, 17, 30), END))
                .isEqualTo(LocalDateTime.of(2026, 9, 26, 23, 59, 59));
    }

    @Test
    @DisplayName("営業終了のちょうどその時刻も「その日の終わり」へ（0 秒で切れない）")
    void exactlyAtClose() {
        assertThat(CounterSuspendDeadline.until(LocalDateTime.of(2026, 9, 26, 17, 0), END))
                .isEqualTo(LocalDateTime.of(2026, 9, 26, 23, 59, 59));
    }

    @Test
    @DisplayName("日を跨がない（翌日へ持ち越さない）")
    void neverCrossesMidnight() {
        LocalDateTime late = LocalDateTime.of(2026, 9, 26, 23, 59, 30);
        assertThat(CounterSuspendDeadline.until(late, END).toLocalDate()).isEqualTo(late.toLocalDate());
    }
}
