package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 1 台の秤の「直前の安定値」と「揺れている間の値の流れ」（大秤データ活用 第 1・2 条・大王 2026-11-10 問答卡）。
 * メモリだけの純粋な状態機械 —— DB を知らない・再起動すれば消える（{@link ScaleReadingHub} と同じ）。
 *
 * <ul>
 *   <li><b>直前（第 1 条）</b>: 車が降りて 0 付近へ戻ってから {@link #JUST_LEFT_WITHIN} の間、その趟の最後の安定値をまだ取り入れられる。
 *       次の車が乗った（0 付近を離れた）瞬間に消す —— 「押したら前の車の数が入った」を作らない。</li>
 *   <li><b>揺れ（第 2 条）</b>: 不安定が {@link #SWING_AFTER} 続いたら、直近 {@link #SWING_WINDOW} で一番長く出ていた値を出す。
 *       途中で安定したら数え直し。安定の口径そのもの（裁定 215）はここでは触らない。</li>
 * </ul>
 * 便りが {@link ScaleReadingHub#OFFLINE_AFTER} 途切れたら全部捨てる（途切れている間に何が乗り降りしたか分からない）。
 */
public final class ScaleRecentReadings {
    /** 大王 2026-11-10: 下秤後 60 秒 */
    static final Duration JUST_LEFT_WITHIN = Duration.ofSeconds(60);
    /** D の建議 10 秒（業務口径ではなく手触り。現場で調整してよい） */
    static final Duration SWING_AFTER = Duration.ofSeconds(10);
    /** ずっと前の値が今の値を押し負かさないよう、直近だけを見る */
    static final Duration SWING_WINDOW = Duration.ofSeconds(30);

    /** @param leftAt 0 付近へ戻った時刻 */
    public record JustLeft(BigDecimal value, long seq, Instant leftAt) {}

    /** @param mode 一番長く出ていた値（同じ長さなら新しい方） @param since 不安定が続き始めた時刻 */
    public record Swing(BigDecimal min, BigDecimal max, BigDecimal mode, Instant since) {}

    private record Sample(BigDecimal value, Instant from) {}

    private final BigDecimal zeroBand;

    private Instant lastBeat;
    private BigDecimal stableValue;
    private long stableSeq;
    private boolean stableTaken;
    private Instant leftAt;
    private Instant unstableSince;
    private Instant swingTakenAt;
    private long swingTakenSeq;
    private final ArrayDeque<Sample> samples = new ArrayDeque<>();

    ScaleRecentReadings(BigDecimal zeroBand) {
        this.zeroBand = zeroBand;
    }

    boolean isZero(BigDecimal value) {
        return value.abs().compareTo(zeroBand) <= 0;
    }

    /** 読数が届くたび（変化・心跳とも）。{@code taken} はその読数がもう取り入れ済みか */
    void observe(BigDecimal value, boolean stable, long seq, boolean taken, Instant now) {
        if (lastBeat != null && Duration.between(lastBeat, now).compareTo(ScaleReadingHub.OFFLINE_AFTER) > 0) reset();
        lastBeat = now;

        if (isZero(value)) {
            if (stableValue != null && leftAt == null) leftAt = now;
            clearSwing();
            return;
        }
        if (leftAt != null) {
            // 次の車が乗った: 前の車の安定値は即座に無効
            stableValue = null;
            leftAt = null;
        }
        if (stable) {
            // 負の安定値は取り入れられない（{@link ScaleTakeRules.Code#NEGATIVE}）ので、直前の値としても持たない
            if (value.signum() > 0) {
                stableValue = value;
                stableSeq = seq;
                stableTaken = taken;
            }
            clearSwing();
            return;
        }
        if (unstableSince == null) unstableSince = now;
        Sample last = samples.peekLast();
        if (last == null || last.value().compareTo(value) != 0) samples.addLast(new Sample(value, now));
        // 窓より前に終わった値は捨てる（窓の端をまたぐ 1 件は残す）
        Instant floor = now.minus(SWING_WINDOW);
        while (samples.size() > 1) {
            Sample first = samples.pollFirst();
            if (samples.peekFirst().from().isAfter(floor)) {
                samples.addFirst(first);
                break;
            }
        }
    }

    /** いま取り入れられる直前の安定値。無ければ null */
    JustLeft justLeft(Instant now) {
        if (!alive(now) || stableValue == null || leftAt == null || stableTaken) return null;
        if (Duration.between(leftAt, now).compareTo(JUST_LEFT_WITHIN) > 0) return null;
        return new JustLeft(stableValue, stableSeq, leftAt);
    }

    /** 直前の安定値が「もう取り入れ済み」で出せないだけか（理由を言い分けるため） */
    boolean justLeftTaken(Instant now, long seq) {
        return alive(now) && stableValue != null && leftAt != null && stableTaken && stableSeq == seq;
    }

    /** 直前の安定値が 60 秒を過ぎただけか */
    boolean justLeftExpired(Instant now, long seq) {
        return alive(now) && stableValue != null && leftAt != null && stableSeq == seq
                && Duration.between(leftAt, now).compareTo(JUST_LEFT_WITHIN) > 0;
    }

    /** いま取り入れられる揺れの値。不安定が {@link #SWING_AFTER} 続くまでは null */
    Swing swing(Instant now) {
        if (!alive(now) || unstableSince == null || samples.isEmpty()) return null;
        if (Duration.between(unstableSince, now).compareTo(SWING_AFTER) < 0) return null;
        // 取り入れた直後は出さない（同じ揺れの値を続けて 2 つの格へ入れさせない・裁定 215）
        if (swingTakenAt != null && Duration.between(swingTakenAt, now).compareTo(SWING_AFTER) < 0) return null;
        Instant floor = now.minus(SWING_WINDOW);
        Map<BigDecimal, long[]> held = new LinkedHashMap<>(); // 値 → [出ていた長さ ms, 最後に出た時刻 ms]
        BigDecimal min = null;
        BigDecimal max = null;
        Sample[] all = samples.toArray(new Sample[0]);
        for (int i = 0; i < all.length; i++) {
            Instant from = all[i].from().isBefore(floor) ? floor : all[i].from();
            Instant to = i + 1 < all.length ? all[i + 1].from() : now;
            if (!to.isAfter(floor)) continue;
            BigDecimal v = plain(all[i].value());
            long[] h = held.computeIfAbsent(v, k -> new long[2]);
            h[0] += Duration.between(from, to).toMillis();
            h[1] = to.toEpochMilli();
            if (min == null || v.compareTo(min) < 0) min = v;
            if (max == null || v.compareTo(max) > 0) max = v;
        }
        BigDecimal mode = null;
        long[] best = null;
        for (Map.Entry<BigDecimal, long[]> e : held.entrySet()) {
            long[] h = e.getValue();
            if (best == null || h[0] > best[0] || (h[0] == best[0] && h[1] > best[1])) {
                best = h;
                mode = e.getKey();
            }
        }
        return mode == null ? null : new Swing(min, max, mode, unstableSince);
    }

    /** 通常の取り入れ・直前の取り入れで、その読数に印が付いた */
    void markTaken(long seq) {
        if (stableValue != null && stableSeq == seq) stableTaken = true;
    }

    /**
     * 揺れの値を取り入れた: 次に取れるのは {@link #SWING_AFTER} 後（一つの読数は一つの格にだけ）。
     * {@code seq} は揺れの取り入れ専用の番号（{@link ScaleReadingHub#claimSwing} が配る負の数）—— 読数の番号ではない
     */
    void swingTaken(long seq, Instant now) {
        swingTakenAt = now;
        swingTakenSeq = seq;
    }

    /** 印を戻す（DB へ書けなかった・画面が値を捨てた）。戻したものがあれば true */
    boolean release(long seq) {
        boolean changed = false;
        if (stableValue != null && stableSeq == seq && stableTaken) {
            stableTaken = false;
            changed = true;
        }
        if (swingTakenAt != null && swingTakenSeq == seq) {
            swingTakenAt = null;
            changed = true;
        }
        return changed;
    }

    /** 6170.0 と 6170 を同じ値として数える。12340 を 1.234E+4 にしない（JSON に指数表記を出さない・A 11-12 意見 2） */
    private static BigDecimal plain(BigDecimal v) {
        BigDecimal s = v.stripTrailingZeros();
        return s.scale() < 0 ? s.setScale(0) : s;
    }

    private boolean alive(Instant now) {
        return lastBeat != null && Duration.between(lastBeat, now).compareTo(ScaleReadingHub.OFFLINE_AFTER) <= 0;
    }

    private void clearSwing() {
        unstableSince = null;
        swingTakenAt = null;
        samples.clear();
    }

    private void reset() {
        stableValue = null;
        leftAt = null;
        stableTaken = false;
        clearSwing();
    }
}
