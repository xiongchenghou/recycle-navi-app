package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;

/**
 * 「↓」で秤の読数を取り入れてよいかの判定（純関数・2.5 方案 v1 §4.4・大王 2026-10-24）。
 *
 * <p>🔴 <b>取り入れる値はサーバの読数だけ</b>（画面が送ってきた数字は使わない）。画面から来るのは
 * 「どの読数を見て押したか」の番号だけで、ここで 4 つを確かめる:</p>
 * <ol>
 *   <li>いま安定している（秤に安定の印は無いので、樹莓派が「約 1 秒同じ値」で判定して送ってくる）</li>
 *   <li>読数が {@link #FRESH_WITHIN} 以内に確かめられたもの</li>
 *   <li>この読数の番号はまだ使われていない（一つの読数は一行にしか入らない）</li>
 *   <li>設定の単位へ切り下げる（小秤 0.5kg＝壁の告示。単位が空の秤＝大秤は未決定なので断る）</li>
 * </ol>
 * <p>加えて、押した後に秤の値が動いていたら（画面の番号と今の番号が違う）通さない —— 見た数字と違う数字を入れない。</p>
 */
public final class ScaleTakeRules {
    private ScaleTakeRules() {}

    public static final Duration FRESH_WITHIN = Duration.ofSeconds(2);

    public enum Code {
        OK,
        /** 開関が OFF（既定）。画面は今までどおり手で打つ */
        DISABLED,
        /** 樹莓派から 5 秒以上便りが無い */
        OFFLINE,
        /** 起動してからまだ一度も読数が来ていない */
        NO_READING,
        /** 押した後に秤の値が変わった（見た数字と違う） */
        MOVED,
        UNSTABLE,
        STALE,
        /** この読数はもう別の行に入っている。秤の値が変わる（下ろす）まで待つ */
        TAKEN,
        NEGATIVE,
        /** この秤の切り下げ単位が設定に無い（大秤は大王がまだ決めていない・方案 §8） */
        STEP_UNSET
    }

    public record Verdict(Code code, BigDecimal takenValue) {
        public boolean ok() { return code == Code.OK; }
        static Verdict no(Code c) { return new Verdict(c, null); }
    }

    /**
     * @param reading     サーバが持っている今の読数（null ＝まだ一度も来ていない）
     * @param step        設定の切り下げ単位（kg・null ＝未設定）
     * @param expectedSeq 画面が見て押した読数の番号
     */
    public static Verdict judge(boolean enabled, BigDecimal step, ScaleReadingHub.Reading reading,
                                long expectedSeq, Instant now) {
        if (!enabled) return Verdict.no(Code.DISABLED);
        if (reading == null) return Verdict.no(Code.NO_READING);
        if (!ScaleReadingHub.connected(reading, now)) return Verdict.no(Code.OFFLINE);
        if (reading.seq() != expectedSeq) return Verdict.no(Code.MOVED);
        if (reading.taken()) return Verdict.no(Code.TAKEN);
        if (!reading.stable()) return Verdict.no(Code.UNSTABLE);
        if (Duration.between(reading.readAt(), now).compareTo(FRESH_WITHIN) > 0) return Verdict.no(Code.STALE);
        if (reading.value().signum() < 0) return Verdict.no(Code.NEGATIVE);
        if (step == null || step.signum() <= 0) return Verdict.no(Code.STEP_UNSET);
        return new Verdict(Code.OK, floorToStep(reading.value(), step));
    }

    /** {@code step} の倍数へ切り下げる（0 以上の値だけ来る）。小数 1 桁で返す */
    public static BigDecimal floorToStep(BigDecimal value, BigDecimal step) {
        BigDecimal units = value.divide(step, 0, RoundingMode.FLOOR);
        return units.multiply(step).setScale(1, RoundingMode.UNNECESSARY);
    }
}
