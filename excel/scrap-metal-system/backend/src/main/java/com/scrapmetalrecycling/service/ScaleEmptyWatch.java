package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;

/**
 * 大秤が空なのに 0 に戻っていないのを見張る（大王 2026-12-21 問答卡「照草稿做」・D 稿 JXVwame 第 1 段）。
 *
 * <p>20 kg を超え 700 kg 未満の同じ数が 10 分続いたら「空のまま」とみなす。表示は 10 kg 刻みなので、
 * 1 刻みの行き来は同じ数とみなす。🔴 知らせるだけ —— 秤へは何も送らない（ゼロは人が秤で押す）・取り入れも止めない。</p>
 *
 * <p>触るのは {@link ScaleReadingHub} の鍵の中だけ。再起動すれば数え直す。</p>
 */
final class ScaleEmptyWatch {
    static final BigDecimal OVER = ScaleHistoryRecorder.ZERO_BAND.get("truck");
    /** 車とみなす下限（画面の TRUCK_MIN_KG と同じ） */
    static final BigDecimal UNDER = new BigDecimal("700");
    static final BigDecimal WOBBLE = BigDecimal.TEN;
    static final Duration AFTER = Duration.ofMinutes(10);
    private static final LocalTime OPEN = LocalTime.of(8, 30);
    /** 17 時を過ぎても計量は続く（2026-12-22 は 18:15〜18:41 に 470 kg のまま）。大王 12-22 問答卡で 19:30 まで */
    private static final LocalTime CLOSE = LocalTime.of(19, 30);

    private BigDecimal anchor;
    private Instant since;

    void observe(BigDecimal value, Instant now) {
        if (value.compareTo(OVER) <= 0 || value.compareTo(UNDER) >= 0) {
            reset();
        } else if (anchor == null || value.subtract(anchor).abs().compareTo(WOBBLE) > 0) {
            anchor = value;
            since = now;
        }
    }

    void reset() {
        anchor = null;
        since = null;
    }

    /** 空のまま何分か。10 分に満たない・8:30〜19:30 の外なら null */
    Long minutes(Instant now) {
        if (since == null) return null;
        LocalTime t = now.atZone(JstBusinessDate.ZONE).toLocalTime();
        if (t.isBefore(OPEN) || t.isAfter(CLOSE)) return null;
        Duration d = Duration.between(since, now);
        return d.compareTo(AFTER) < 0 ? null : d.toMinutes();
    }
}
