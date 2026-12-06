package com.scrapmetalrecycling.util;

import java.time.LocalDateTime;
import java.time.LocalTime;

/**
 * 一時中断した受付を<b>いつまで残すか</b>（大王 2026-09-26 13:3x 問答卡・Q-20260924-05 ①「最長到当天营业结束」）。
 *
 * <p>営業終了の時刻は {@code app.sync-health.business-hours.end}（既定 17:00）を使う ——
 * システムの中で「営業時間」を持っているのはここだけ。</p>
 *
 * <p>🔴 <b>営業終了を過ぎてから押した中断は、その日の終わり（23:59:59）まで</b>残す。
 * 同じ式をそのまま当てると押した瞬間に期限切れになり、客が車へ戻った間に受付が消える
 * （押しても何も残らない釦は出口にならない）。日は跨がない。</p>
 */
public final class CounterSuspendDeadline {

    private static final LocalTime END_OF_DAY = LocalTime.of(23, 59, 59);

    private CounterSuspendDeadline() {}

    public static LocalDateTime until(LocalDateTime now, LocalTime businessEnd) {
        LocalTime end = businessEnd == null ? END_OF_DAY : businessEnd;
        if (now.toLocalTime().isBefore(end)) return now.toLocalDate().atTime(end);
        return now.toLocalDate().atTime(END_OF_DAY);
    }
}
