package com.scrapmetalrecycling.service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/** 秤のテスト用の進められる時計 */
final class ScaleTestClock extends Clock {
    private Instant now = Instant.parse("2026-10-24T01:00:00Z");
    private Runnable onNextRead;

    void advance(Duration d) { now = now.plus(d); }

    /** 次に時刻を読まれた瞬間に一度だけ走らせる（判定と関門の隙に読数を差し込む用） */
    void onNextRead(Runnable r) { onNextRead = r; }

    @Override public ZoneId getZone() { return ZoneOffset.UTC; }
    @Override public Clock withZone(ZoneId zone) { return this; }
    @Override public Instant instant() {
        Runnable r = onNextRead;
        onNextRead = null;
        if (r != null) r.run();
        return now;
    }
}
