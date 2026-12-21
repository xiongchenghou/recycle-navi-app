package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;

/**
 * PC・DT3 へ返す秤の今の姿（純関数で組む）。
 *
 * <p>🔴 <b>開関が OFF の秤は値を返さない</b>（{@code enabled=false} だけ）。画面は OFF のとき何も描かない
 * ＝今までどおり（方案 §4.5「開関が閉じていれば 1 像素も変えない」）。</p>
 *
 * <p>{@code @JsonInclude(ALWAYS)}: このアプリは non_null なので、false や null の鍵が消えて
 * 「鍵が無い」と「false」を画面が取り違えるのを防ぐ（{@code YardAgentController} と同じ理由）。</p>
 */
public final class ScaleStatusView {
    private ScaleStatusView() {}

    /**
     * {@code step} は取り入れるときの切り下げ単位（kg）。画面は値をこの単位で切り下げて見せ、入る数と揃える
     * （128.3 と見せて 128.0 が入る食い違いを作らない）。空＝単位が未決定で取り入れは断られる（大秤・方案 §8）。
     */
    /**
     * {@code line}: 未接続のとき、秤の横の機械が知らせてきた理由。SEARCHING＝線の口を探している／
     * NOT_FOUND＝刺さっている口を全部聞いたが秤が居ない。null＝機械からの知らせが無い（機械ごと止まった・旧版）。
     */
    /**
     * {@code justLeft}: 車が降りた後もまだ取り入れられる直前の安定値（大秤だけ・無ければ null）。
     * {@code swing}: 揺れが続いていて取り入れられる値（大秤だけ・無ければ null）。
     * {@code emptyMin}: 空なのに 0 に戻っていない分数（大秤だけ・10 分から・無ければ null）。知らせるだけで取り入れは止めない。
     */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record One(boolean enabled, boolean connected, BigDecimal value, boolean stable,
                      Long seq, boolean taken, Long ageMs, BigDecimal step, String line,
                      JustLeft justLeft, Swing swing, Long emptyMin) {
        public One(boolean enabled, boolean connected, BigDecimal value, boolean stable,
                   Long seq, boolean taken, Long ageMs, BigDecimal step, String line) {
            this(enabled, connected, value, stable, seq, taken, ageMs, step, line, null, null, null);
        }

        public One(boolean enabled, boolean connected, BigDecimal value, boolean stable,
                   Long seq, boolean taken, Long ageMs, BigDecimal step) {
            this(enabled, connected, value, stable, seq, taken, ageMs, step, null, null, null, null);
        }
    }

    /**
     * 直前の安定値（第 1 条）。{@code seq} を取り入れのとき送り返す。
     * {@code agoMs}＝車が降りてから／{@code remainMs}＝あと何ミリ秒取り入れられるか（60 秒の残り）。
     */
    public record JustLeft(BigDecimal value, long seq, long agoMs, long remainMs) {}

    /** 揺れの値（第 2 条）。{@code mode}＝一番長く出ていた値。取り入れのとき {@code mode} を送り返す */
    public record Swing(BigDecimal min, BigDecimal max, BigDecimal mode) {}

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Both(String token, One small, One truck) {}

    public static One of(boolean enabled, BigDecimal step, ScaleReadingHub.Reading r, Instant now) {
        return of(enabled, step, r, now, null);
    }

    public static One of(boolean enabled, BigDecimal step, ScaleReadingHub.Reading r, Instant now, String line) {
        return of(enabled, step, r, now, line, null, null, null);
    }

    /** 🔴 直前・揺れも、開関が OFF・未接続なら返さない（断線前の古い数を出さない） */
    public static One of(boolean enabled, BigDecimal step, ScaleReadingHub.Reading r, Instant now, String line,
                         ScaleRecentReadings.JustLeft justLeft, ScaleRecentReadings.Swing swing, Long emptyMin) {
        if (!enabled) return new One(false, false, null, false, null, false, null, null);
        if (r == null || !ScaleReadingHub.connected(r, now)) return new One(true, false, null, false, null, false, null, step, line);
        JustLeft j = null;
        if (justLeft != null) {
            long ago = Duration.between(justLeft.leftAt(), now).toMillis();
            j = new JustLeft(justLeft.value(), justLeft.seq(), ago,
                    Math.max(0, ScaleRecentReadings.JUST_LEFT_WITHIN.toMillis() - ago));
        }
        Swing w = swing == null ? null : new Swing(swing.min(), swing.max(), swing.mode());
        return new One(true, true, r.value(), r.stable(), r.seq(), r.taken(),
                Duration.between(r.readAt(), now).toMillis(), step, null, j, w, emptyMin);
    }

    public static Both both(ScaleReadingHub hub, ScaleSettingsService.Settings s) {
        // token は姿より先に読む：その間に進んだら、次の待ちが即答して読み直す（取りこぼさない）
        String token = hub.token();
        Instant now = hub.now();
        return new Both(token, of(s.smallEnabled(), s.smallStep(), hub.current("small"), now, hub.lineState("small", now)),
                of(s.truckEnabled(), s.truckStep(), hub.current("truck"), now, hub.lineState("truck", now),
                        s.truckEnabled() ? hub.justLeft("truck", now) : null, s.truckEnabled() ? hub.swing("truck", now) : null,
                        hub.truckEmptyMinutes(now)));
    }
}
