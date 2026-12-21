package com.scrapmetalrecycling.service;

import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.async.DeferredResult;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;

/**
 * 秤の「いまの読数」をサーバのメモリに持つ（2.5 方案 v1 §4.4・大王 2026-10-24）。DB には書かない・費用ゼロ。
 *
 * <p>樹莓派が値の変わったとき（最多 5 回/秒）と 1 秒ごとの心跳で {@link #report} を呼ぶ。
 * <b>値が変わったときだけ読数の番号を進める</b> —— 番号は「一つの読数は一行にだけ」の単位で、
 * 取り入れた後に「↓」が灰色のまま「秤を下ろす（値が変わる）まで」待つのはこの番号のおかげ。</p>
 *
 * <p>PC・DT3 は {@link #await} で長ポーリングする（{@link SharedWorkChangeHub} と同じ形）。
 * 心跳が {@link #OFFLINE_AFTER} 来なければ「未接続」—— その切り替わりも 1 秒ごとの見回りで待ち手を起こす。</p>
 *
 * <p>再起動すれば全部消える（それでよい：樹莓派は 1 秒以内に次の心跳を送ってくる）。
 * 🔴 番号は再起動しても<b>使い回さない</b>（起動時刻のミリ秒×1000 から数える・変化は最多 5 回/秒なので前の起動の番号を追い越さない）。
 * 0 から数え直すと、再起動前に画面が見ていた「seq=1・12kg」の押下が再起動後の「seq=1・80kg」で通ってしまう（#1075 Codex P2）。
 * 取り入れの記録は念のため {@link #bootId()} と組で一意にする。</p>
 */
@Component
public class ScaleReadingHub {
    public static final Set<String> SOURCES = Set.of("small", "truck");
    public static final Duration OFFLINE_AFTER = Duration.ofSeconds(5);
    /** 待ちの上限。nginx の 60 秒より十分短く（{@link SharedWorkChangeHub#MAX_WAIT_MS} と同じ） */
    public static final long MAX_WAIT_MS = 25_000;

    /**
     * @param readAt 最後にこの値を確かめた時刻（心跳でも更新）
     * @param beatAt 最後に樹莓派から便りがあった時刻
     * @param taken  この番号の読数はもう取り入れた
     */
    public record Reading(String source, BigDecimal value, boolean stable, long seq,
                          Instant readAt, Instant beatAt, String agentId, boolean taken) {}

    private final String boot = UUID.randomUUID().toString().substring(0, 8);
    private final Clock clock;
    private final AtomicLong seq;
    private final AtomicLong version = new AtomicLong();
    private final Map<String, Reading> readings = new ConcurrentHashMap<>();
    private final Map<String, Boolean> lastConnected = new ConcurrentHashMap<>();
    private final Map<String, PortStatus> ports = new ConcurrentHashMap<>();

    /** 秤の横の機械が線の口を探している・見つからない（11-09 USB の差し口を替えて COM 番号が変わった件） */
    public static final Set<String> PORT_STATES = Set.of("SEARCHING", "NOT_FOUND", "CONNECTED");
    /** 機械は無い間 10 秒ごとに知らせる。これより古い知らせは信じない（機械ごと止まったなら「未接続」のまま） */
    public static final Duration PORT_STATUS_FRESH = Duration.ofSeconds(30);

    public record PortStatus(String state, String port, Instant at) {}
    private final CopyOnWriteArrayList<Runnable> waiters = new CopyOnWriteArrayList<>();

    /**
     * 直前の安定値・揺れの値（大秤データ活用 第 1・2 条）。大秤だけ —— 小秤は今までどおり。
     * 触るのは必ずこの hub の鍵（synchronized）の中。
     */
    private final Map<String, ScaleRecentReadings> recent =
            Map.of("truck", new ScaleRecentReadings(ScaleHistoryRecorder.ZERO_BAND.get("truck")));
    private final Map<String, String> lastRecentFace = new ConcurrentHashMap<>();
    /** 大秤が空なのに 0 に戻っていないか（大王 12-21）。触るのは必ずこの hub の鍵の中 */
    private final ScaleEmptyWatch emptyWatch = new ScaleEmptyWatch();

    /** 直前・揺れの取り入れの関門の答え。{@code value}・{@code seq} は OK のときだけ意味がある */
    public record RecentClaim(ScaleTakeRules.Code code, BigDecimal value, Long seq) {
        public boolean ok() { return code == ScaleTakeRules.Code.OK; }
    }

    public ScaleReadingHub() {
        this(Clock.systemUTC());
    }

    ScaleReadingHub(Clock clock) {
        this.clock = clock;
        this.seq = new AtomicLong(clock.millis() * 1000);
    }

    public String bootId() {
        return boot;
    }

    public Instant now() {
        return clock.instant();
    }

    public static boolean connected(Reading r, Instant now) {
        return r != null && Duration.between(r.beatAt(), now).compareTo(OFFLINE_AFTER) <= 0;
    }

    public Reading current(String source) {
        return readings.get(source);
    }

    /** 樹莓派からの読数（変化・心跳とも）。値が変わったら番号を進める */
    public synchronized Reading report(String source, BigDecimal value, boolean stable, String agentId) {
        requireSource(source);
        if (value == null) throw new IllegalArgumentException("value");
        Instant now = clock.instant();
        Reading prev = readings.get(source);
        boolean changed = prev == null || prev.value().compareTo(value) != 0;
        boolean wasConnected = connected(prev, now);
        Reading next = new Reading(source, value, stable,
                changed ? seq.incrementAndGet() : prev.seq(), now, now, agentId,
                !changed && prev.taken());
        readings.put(source, next);
        lastConnected.put(source, true);
        ScaleRecentReadings rr = recent.get(source);
        if (rr != null) rr.observe(value, stable, next.seq(), next.taken(), now);
        if ("truck".equals(source)) {
            // 途切れていた間は見ていない（車が乗ったかもしれない）ので、繋がり直したら 0 分から数える
            if (!wasConnected) emptyWatch.reset();
            emptyWatch.observe(value, now);
        }
        // 心跳だけ（値も安定も変わらない・繋がったまま）なら待ち手を起こさない
        if (changed || prev.stable() != stable || !wasConnected) bump();
        return next;
    }

    /** 線の口の様子。変わったときだけ待ち手を起こす */
    public void reportPort(String source, String state, String port) {
        requireSource(source);
        if (!PORT_STATES.contains(state)) throw new IllegalArgumentException("state");
        PortStatus prev = ports.put(source, new PortStatus(state, port, clock.instant()));
        if (prev == null || !prev.state().equals(state)) bump();
    }

    /** 新しい知らせがあれば、まだ繋がっていない理由（SEARCHING / NOT_FOUND）。無ければ null */
    public String lineState(String source, Instant now) {
        PortStatus p = ports.get(source);
        if (p == null || "CONNECTED".equals(p.state()) || Duration.between(p.at(), now).compareTo(PORT_STATUS_FRESH) > 0) return null;
        return p.state();
    }

    /** 取り入れの関門。今の番号が {@code expectedSeq} でまだ取り入れていなければ印を付けて true */
    public boolean markTaken(String source, long expectedSeq) {
        return claim(source, expectedSeq, r -> true) != null;
    }

    /**
     * 判定と印付けを<b>同じ鍵の中で</b>行う（#1075 Codex P2）。番号が同じでも、判定の後に樹莓派が
     * 「同じ重さ・不安定」を送ってくれば（大秤の安定の印は重さと別に変わる）{@code stillOk} が断る。
     * 通れば印を付けた<b>その時の読数</b>を返す —— 記録と画面へ返す値はこれから作る。断れば null。
     */
    public synchronized Reading claim(String source, long expectedSeq, java.util.function.Predicate<Reading> stillOk) {
        Reading r = readings.get(source);
        if (r == null || r.seq() != expectedSeq || r.taken() || !stillOk.test(r)) return null;
        readings.put(source, new Reading(r.source(), r.value(), r.stable(), r.seq(), r.readAt(), r.beatAt(),
                r.agentId(), true));
        ScaleRecentReadings rr = recent.get(source);
        if (rr != null) rr.markTaken(r.seq());
        bump();
        return r;
    }

    /** 大秤が空のまま 0 に戻っていない分数（10 分から）。そうでなければ・未接続なら null */
    public synchronized Long truckEmptyMinutes(Instant now) {
        return connected(readings.get("truck"), now) ? emptyWatch.minutes(now) : null;
    }

    /** いま取り入れられる直前の安定値（車が降りて {@link ScaleRecentReadings#JUST_LEFT_WITHIN} 以内）。無ければ・未接続なら null */
    public synchronized ScaleRecentReadings.JustLeft justLeft(String source, Instant now) {
        ScaleRecentReadings rr = recent.get(source);
        return rr == null ? null : rr.justLeft(now);
    }

    /** いま取り入れられる揺れの値（不安定が {@link ScaleRecentReadings#SWING_AFTER} 続いた後）。無ければ・安定した・未接続なら null */
    public synchronized ScaleRecentReadings.Swing swing(String source, Instant now) {
        ScaleRecentReadings rr = recent.get(source);
        return rr == null ? null : rr.swing(now);
    }

    /**
     * 直前の安定値の関門（第 1 条）。画面が見て押した番号 {@code expectedSeq} が、いま出せる直前の値の番号と同じときだけ印を付ける。
     * 🔴 次の車が乗っていれば（0 付近を離れていれば）直前の値はもう無い —— 「押したら前の車の数が入った」を作らない。
     */
    public synchronized RecentClaim claimJustLeft(String source, long expectedSeq) {
        Instant now = clock.instant();
        Reading r = readings.get(source);
        ScaleRecentReadings rr = recent.get(source);
        if (r == null || rr == null) return new RecentClaim(ScaleTakeRules.Code.NO_READING, null, null);
        if (!connected(r, now)) return new RecentClaim(ScaleTakeRules.Code.OFFLINE, null, r.seq());
        ScaleRecentReadings.JustLeft j = rr.justLeft(now);
        if (j == null || j.seq() != expectedSeq) {
            ScaleTakeRules.Code why = rr.justLeftTaken(now, expectedSeq) ? ScaleTakeRules.Code.TAKEN
                    : rr.justLeftExpired(now, expectedSeq) ? ScaleTakeRules.Code.STALE : ScaleTakeRules.Code.MOVED;
            return new RecentClaim(why, null, r.seq());
        }
        rr.markTaken(j.seq());
        bump();
        return new RecentClaim(ScaleTakeRules.Code.OK, j.value(), j.seq());
    }

    /**
     * 揺れの値の関門（第 2 条）。揺れている間は番号が毎回進むので番号では合わせず、
     * 画面が見て押した「一番長く出ていた値」{@code expectedValue} が<b>いまサーバで数え直した値と同じ</b>ときだけ通す
     * （入る数は必ずサーバの数・見た数字と違う数字を入れない）。
     */
    public synchronized RecentClaim claimSwing(String source, BigDecimal expectedValue) {
        Instant now = clock.instant();
        Reading r = readings.get(source);
        ScaleRecentReadings rr = recent.get(source);
        if (r == null || rr == null) return new RecentClaim(ScaleTakeRules.Code.NO_READING, null, null);
        if (!connected(r, now)) return new RecentClaim(ScaleTakeRules.Code.OFFLINE, null, r.seq());
        // 途中で安定した: 普通の取り入れの番（画面は次の姿で「秤」として押し直す）
        if (r.stable()) return new RecentClaim(ScaleTakeRules.Code.MOVED, null, r.seq());
        if (Duration.between(r.readAt(), now).compareTo(ScaleTakeRules.FRESH_WITHIN) > 0) {
            return new RecentClaim(ScaleTakeRules.Code.STALE, null, r.seq());
        }
        ScaleRecentReadings.Swing s = rr.swing(now);
        if (s == null) return new RecentClaim(ScaleTakeRules.Code.UNSTABLE, null, r.seq());
        if (expectedValue == null || s.mode().compareTo(expectedValue) != 0) {
            return new RecentClaim(ScaleTakeRules.Code.MOVED, null, r.seq());
        }
        if (s.mode().signum() <= 0) return new RecentClaim(ScaleTakeRules.Code.NEGATIVE, null, r.seq());
        // 🔴 読数の番号では記録しない（A 11-12 実 DB 再現）: 揺れの後に同じ値のまま安定すると番号が変わらず、
        // その安定値の普通の取り入れが一意索引に当たって TAKEN で断られていた。揺れの取り入れには
        // 読数と重ならない負の番号を配る（同じ起動の中で一意・捨てる／戻すはこの番号で行う）
        long swingSeq = -seq.incrementAndGet();
        rr.swingTaken(swingSeq, now);
        bump();
        return new RecentClaim(ScaleTakeRules.Code.OK, s.mode(), swingSeq);
    }

    /**
     * 履歴から入れた読数が今の起動の読数なら、今の読数・直前の値にも印を付ける（#1586 Codex P2 の逆向き）。
     * 付けないと、履歴から入れた同じ読数を「秤」「直前」でもう一度入れられる。戻すときは {@link #unmarkTaken}
     */
    public synchronized void markTakenFromHistory(String source, long readingSeq) {
        Reading r = readings.get(source);
        if (r != null && r.seq() == readingSeq && !r.taken()) {
            readings.put(source, new Reading(r.source(), r.value(), r.stable(), r.seq(), r.readAt(), r.beatAt(),
                    r.agentId(), true));
        }
        ScaleRecentReadings rr = recent.get(source);
        if (rr != null) rr.markTaken(readingSeq);
        bump();
    }

    /**
     * 印を戻す（番号が同じときだけ）—— DB へ書けなかったとき・画面が値を捨てたとき。
     * @return 戻した（同じ読数をもう一度取れるようになった）なら true。番号が進んでいれば何もせず false
     */
    public synchronized boolean unmarkTaken(String source, long expectedSeq) {
        // 直前・揺れの印も戻す（戻り値は今までどおり「今の読数を戻したか」だけ）
        ScaleRecentReadings rr = recent.get(source);
        boolean recentReleased = rr != null && rr.release(expectedSeq);
        Reading r = readings.get(source);
        if (r == null || r.seq() != expectedSeq || !r.taken()) {
            if (recentReleased) bump();
            return false;
        }
        readings.put(source, new Reading(r.source(), r.value(), r.stable(), r.seq(), r.readAt(), r.beatAt(),
                r.agentId(), false));
        bump();
        return true;
    }

    /** 開関を切り替えたときなど、外から待ち手を起こす */
    public void bump() {
        version.incrementAndGet();
        for (Runnable w : waiters) w.run();
    }

    /** 心跳が途切れた（未接続になった）ことを 1 秒以内に待ち手へ知らせる */
    @Scheduled(fixedDelay = 1000)
    public void watchOffline() {
        Instant now = clock.instant();
        boolean flipped = false;
        for (String s : SOURCES) {
            boolean c = connected(readings.get(s), now);
            Boolean before = lastConnected.put(s, c);
            if (before != null && before != c) flipped = true;
        }
        // 直前の値が 60 秒で消えた・揺れの値が出せるようになった、も読数の変化なしに起きる
        synchronized (this) {
            for (String s : recent.keySet()) {
                ScaleRecentReadings.JustLeft j = justLeft(s, now);
                ScaleRecentReadings.Swing w = swing(s, now);
                // 揺れは出る／出ないだけでなく、窓が動いて最多・幅が変わったときも起こす（#1586 Codex P2）
                String face = (j == null ? "-" : String.valueOf(j.seq())) + "/"
                        + (w == null ? "-" : w.mode().toPlainString() + "," + w.min().toPlainString() + "," + w.max().toPlainString());
                String before = lastRecentFace.put(s, face);
                if (before != null && !before.equals(face)) flipped = true;
            }
        }
        if (flipped) bump();
    }

    public String token() {
        return boot + ":" + version.get();
    }

    /**
     * {@code known} から変わるまで最大 {@link #MAX_WAIT_MS} 待ち、{@code reply} で作った今の姿を返す。
     * 変わっていれば（初回・再起動を含む）即答。
     */
    public <T> DeferredResult<ResponseEntity<T>> await(String known, Supplier<T> reply) {
        DeferredResult<ResponseEntity<T>> deferred =
                new DeferredResult<>(MAX_WAIT_MS, (Supplier<ResponseEntity<T>>) () -> ResponseEntity.ok(reply.get()));
        if (known == null || !known.equals(token())) {
            deferred.setResult(ResponseEntity.ok(reply.get()));
            return deferred;
        }
        Runnable waiter = () -> {
            if (!known.equals(token()) && !deferred.isSetOrExpired()) deferred.setResult(ResponseEntity.ok(reply.get()));
        };
        deferred.onCompletion(() -> waiters.remove(waiter));
        waiters.add(waiter);
        // 判定と登録の隙に進んだ番号を取りこぼさない一度きりの再確認
        waiter.run();
        return deferred;
    }

    int waiterCount() {
        return waiters.size();
    }

    static void requireSource(String source) {
        if (source == null || !SOURCES.contains(source)) throw new IllegalArgumentException("source");
    }
}
