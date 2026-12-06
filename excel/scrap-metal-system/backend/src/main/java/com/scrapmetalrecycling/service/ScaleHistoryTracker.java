package com.scrapmetalrecycling.service;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * 1 台の秤の読数の流れを、残す出来事へ畳む（裁定 229〔仮番〕）。DB を知らない純粋な状態機械。
 *
 * <ul>
 *   <li>0 付近から離れた瞬間が「一度の乗り降り」の始まり、0 付近へ戻ると終わり</li>
 *   <li>安定した値は 1 行（同じ値が続く間は同じ行・値が変わった瞬間に閉じる）</li>
 *   <li>一度も安定せずに降りたら最大値を PEAK で 1 行（途中の値は残さない）</li>
 *   <li>読数が {@link #GAP} 途切れたら、その時点で線が切れたものとして全部閉じる
 *       （閉じる時刻は最後に読数が届いた時刻。推測で伸ばさない）</li>
 * </ul>
 */
final class ScaleHistoryTracker {
    /** 画面が「未接続」と言うのと同じ長さ（{@link ScaleReadingHub} の OFFLINE_AFTER） */
    static final Duration GAP = Duration.ofSeconds(5);
    /** 繋がっている間の控えの更新間隔。後端が突然落ちても「繋がっていた」の誤差はこの長さまで */
    static final Duration SPAN_TOUCH = Duration.ofSeconds(60);

    sealed interface Op permits OpenSpan, TouchSpan, CloseSpan, InsertStable, CloseStable, InsertPeak {}
    record OpenSpan(LocalDateTime at, String agentId) implements Op {}
    record TouchSpan(LocalDateTime at) implements Op {}
    record CloseSpan(LocalDateTime at) implements Op {}
    record InsertStable(BigDecimal value, LocalDateTime tripStartedAt, LocalDateTime at,
                        String bootId, long seq, String agentId) implements Op {}
    record CloseStable(LocalDateTime at) implements Op {}
    record InsertPeak(BigDecimal value, LocalDateTime tripStartedAt, LocalDateTime endedAt, String agentId) implements Op {}

    private final BigDecimal zeroBand;

    private LocalDateTime lastBeat;
    private LocalDateTime spanTouchedAt;
    private String lastAgent;
    private LocalDateTime tripStartedAt;
    private boolean tripHadStable;
    private BigDecimal peak;
    private BigDecimal openValue;

    ScaleHistoryTracker(BigDecimal zeroBand) {
        this.zeroBand = zeroBand;
    }

    List<Op> observe(BigDecimal value, boolean stable, LocalDateTime at, String bootId, long seq, String agentId) {
        List<Op> ops = new ArrayList<>();
        if (lastBeat != null && Duration.between(lastBeat, at).compareTo(GAP) > 0) endContact(ops);
        if (lastBeat == null) {
            ops.add(new OpenSpan(at, agentId));
            spanTouchedAt = at;
        } else if (Duration.between(spanTouchedAt, at).compareTo(SPAN_TOUCH) >= 0) {
            ops.add(new TouchSpan(at));
            spanTouchedAt = at;
        }
        lastBeat = at;
        lastAgent = agentId;

        if (value.abs().compareTo(zeroBand) <= 0) {
            closeOpen(ops, at);
            endTrip(ops, at);
            return ops;
        }
        if (tripStartedAt == null) {
            tripStartedAt = at;
            tripHadStable = false;
            peak = value;
        } else if (value.abs().compareTo(peak.abs()) > 0) {
            peak = value;
        }
        if (openValue != null && openValue.compareTo(value) != 0) closeOpen(ops, at);
        if (stable && openValue == null) {
            ops.add(new InsertStable(value, tripStartedAt, at, bootId, seq, agentId));
            openValue = value;
            tripHadStable = true;
        }
        return ops;
    }

    /** 読数が来ない間に呼ぶ。途切れていれば閉じる */
    List<Op> tick(LocalDateTime now) {
        List<Op> ops = new ArrayList<>();
        if (lastBeat != null && Duration.between(lastBeat, now).compareTo(GAP) > 0) endContact(ops);
        return ops;
    }

    /** 後端を止めるとき。次の起動までを「繋がっていない」にする */
    List<Op> shutdown() {
        List<Op> ops = new ArrayList<>();
        if (lastBeat != null) endContact(ops);
        return ops;
    }

    private void endContact(List<Op> ops) {
        LocalDateTime at = lastBeat;
        closeOpen(ops, at);
        endTrip(ops, at);
        ops.add(new CloseSpan(at));
        lastBeat = null;
        spanTouchedAt = null;
    }

    private void closeOpen(List<Op> ops, LocalDateTime at) {
        if (openValue == null) return;
        ops.add(new CloseStable(at));
        openValue = null;
    }

    private void endTrip(List<Op> ops, LocalDateTime at) {
        if (tripStartedAt == null) return;
        if (!tripHadStable) ops.add(new InsertPeak(peak, tripStartedAt, at, lastAgent));
        tripStartedAt = null;
        peak = null;
    }
}
