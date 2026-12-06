package com.scrapmetalrecycling.util;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Component;

/**
 * 今日のコード（6 桁）の打ち間違いの回数制限（草稿 G・BOARD #66）。
 *
 * <p>🔴 6 桁は 100 万通りしかないので、回数を縛らないと総当たりで他人の回に入れる。
 * 接続元ごとに <b>5 分の間に 5 回</b>間違えたら、5 回目から 5 分は打たせない。正しく入れたら数え直す。
 * 接続元を散らされたときの底として、<b>店全体で 5 分に 100 回</b>間違えたら誰も 5 分打てない
 * （店の人の打ち間違いで届く数ではない。回は 0 時に閉じるので、1 日に試せる数がこれで頭打ちになる）。
 * 記憶はプロセスの中だけ（再起動で消えてよい —— 回は 1 日で閉じる）。</p>
 *
 * <p>🔴 固定端末の登録（V166・大王 2026-10-19）からは<b>OCR と外場で 1 つの入れ物を共有する</b>（Spring の bean）。
 * 別々に持つと、同じ接続元が両方の口で 5 回ずつ ＝ 10 回試せてしまう。</p>
 */
@Component
public final class CounterJoinAttemptLimiter {

    static final int MAX_FAILURES = 5;
    static final long WINDOW_MS = 5 * 60_000L;
    static final int MAX_GLOBAL_FAILURES = 100;
    /** これを超えたら、窓の外に出た接続元を掃除する（偽の接続元で記憶を膨らませない） */
    static final int MAX_TRACKED = 10_000;

    private final Map<String, Deque<Long>> failures = new ConcurrentHashMap<>();
    private final Deque<Long> global = new ArrayDeque<>();

    public boolean allowed(String source, long nowMs) {
        synchronized (global) {
            prune(global, nowMs);
            if (global.size() >= MAX_GLOBAL_FAILURES) return false;
        }
        Deque<Long> q = failures.get(key(source));
        if (q == null) return true;
        synchronized (q) {
            prune(q, nowMs);
            return q.size() < MAX_FAILURES;
        }
    }

    public void recordFailure(String source, long nowMs) {
        Deque<Long> q = failures.computeIfAbsent(key(source), k -> new ArrayDeque<>());
        synchronized (q) {
            prune(q, nowMs);
            q.addLast(nowMs);
        }
        synchronized (global) {
            prune(global, nowMs);
            global.addLast(nowMs);
        }
        if (failures.size() > MAX_TRACKED) sweep(nowMs);
    }

    int trackedSources() {
        return failures.size();
    }

    private void sweep(long nowMs) {
        failures.entrySet().removeIf(e -> {
            Deque<Long> q = e.getValue();
            synchronized (q) {
                prune(q, nowMs);
                return q.isEmpty();
            }
        });
    }

    public void recordSuccess(String source) {
        failures.remove(key(source));
    }

    private static void prune(Deque<Long> q, long nowMs) {
        while (!q.isEmpty() && nowMs - q.peekFirst() >= WINDOW_MS) q.pollFirst();
    }

    private static String key(String source) {
        return source == null || source.isBlank() ? "?" : source.trim();
    }
}
