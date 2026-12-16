package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.YardPlateCrop;
import com.scrapmetalrecycling.util.YardPlateLookRules;
import com.scrapmetalrecycling.util.YardPlateLookRules.Answer;
import com.scrapmetalrecycling.util.YardPlateLookRules.Kind;
import com.scrapmetalrecycling.util.YardPlateReading;
import com.scrapmetalrecycling.util.YardPlateUsualSpot;
import com.scrapmetalrecycling.util.YardScaleRules;
import com.scrapmetalrecycling.util.YardSerialVote;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * 開単の画面の「看车牌」—— 人が車の止まったのを見て押し、大秤の前後のカメラを今撮って読む（大王 2026-11-25 問答卡）。
 *
 * <pre>
 *   画面 POST /yard/plate-look ─→ {@link CameraRelayQueue#issueLook} ─→ 店の camera-agent（PLATE_LOOK）
 *   camera-agent ─→ /camera-agent/look-frame（1 枚ずつ）→ ここで読む → 画面が GET で見に来る → 人が「填入」
 * </pre>
 *
 * <p>🔴 画像も読みも<b>メモリだけ</b>・{@link #KEEP} で忘れる。来場（{@code yard_vehicle_events}）には入れない ——
 * あちらは自動の来車・統計の母数で、人が何度も押した写りを混ぜると来車の並びと秤の記録が狂う。</p>
 *
 * <p>何が起きても開単は止めない: 代理が居ない・読めない・上限は、画面が「摄像头没连上」などと言うだけ。
 * ログには車牌を書かない。</p>
 */
@Slf4j
@Service
public class YardPlateLookService {

    public static final int MAX_FRAME_BYTES = 1_500_000;
    /** 1 通道から受ける枚数の上限（代理は主 5・補助 3。別の作りの代理が来ても費用を止める） */
    static final int MAX_FRAMES_PER_CHANNEL = 6;
    static final int MAX_CHANNELS = 2;
    /** 代理の長ポーリングは 20 秒。それより長く音沙汰が無ければ繋がっていない */
    static final Duration AGENT_ALIVE = Duration.ofSeconds(40);
    /** 命令を代理が取りに来ない */
    static final Duration TAKE_WITHIN = Duration.ofSeconds(10);
    static final Duration DEADLINE = Duration.ofSeconds(30);
    /**
     * これだけ経ったら、残りの写りを待たずに答える（大王 2026-12-04「不管如何都需要你瞬间做完」）。
     * 本番 12-03 は 8 枚を読み切るまで 12〜14 秒待っていた。主のカメラを 2 枚読んだ（または番号が出た）ら答える
     */
    static final Duration QUICK = Duration.ofSeconds(7);
    /**
     * いちばん速い読みに掛かる時間（本番 12-08〜12-15 の速いほうから 5%: 切り抜き 1.47 秒・全景 2.02 秒）。
     * これを足しても {@link #QUICK} を過ぎる読みは、答えに間に合わない
     */
    static final Duration FASTEST_CUT = Duration.ofMillis(1_400);
    static final Duration FASTEST_WHOLE = Duration.ofMillis(1_900);
    static final Duration KEEP = Duration.ofMinutes(5);
    static final long SWEEP_MS = 10_000;
    /**
     * 上秤の先読み（大王 2026-12-01 問答卡「上秤就后台先读，按钮瞬间出（推荐）」）を置いておく上限。
     * 車が秤を降りれば {@link #clearPrefetch()} で先に捨てる。これは降りの読みが来なかったときの保険
     */
    static final Duration PREFETCH_KEEP = Duration.ofMinutes(20);
    /** 日の上限のうち、人が押す分として先読みに使わせない回数 */
    static final int PREFETCH_RESERVE = 100;
    /**
     * 先読みを人へ渡してよい状態（止めた・繋がらなかった回は渡さずに撮り直す）。
     * 「写っていない（NONE）」も渡す —— 押してから 13 秒撮り直して同じ「没看到」を言うより、すぐ言って
     * 「再看一次」を押してもらう（大王 2026-12-04「读不到也要迅速知道」）
     */
    private static final java.util.Set<State> HANDABLE =
            java.util.EnumSet.of(State.READING, State.FULL, State.PART, State.SPLIT, State.UNSURE, State.NONE);

    /** 画面へ返す状態。{@code READING} の間は聞き直す */
    public enum State { READING, FULL, PART, SPLIT, UNSURE, NONE, OFFLINE, LIMIT, STOPPED }

    /** @param image 見せられる画像の版（0＝まだ無い）。変わったら取り直す */
    public record CameraView(int channel, boolean primary, int image, String plateNo) {}

    /** {@code plateNo} などは途中でも、いまの時点の答え。{@code takenAt} は撮り始め（サーバの JST） */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Look(UUID id, State state, LocalDateTime takenAt, String plateNo, String region, String classNo, String kana,
                       String other, boolean single, boolean fromHistory, boolean differs, List<CameraView> cameras) {}

    static final class Cam {
        int frames;
        boolean ended;
        boolean failed;
        byte[] image;
        int version;
        int rank = -1;
        /** 全景で見つけたナンバーの枠（左・上・右・下の割合）。次の写りからはここだけを原寸で読む */
        double[] focus;
        /** この回の位置をもう覚えた（1 回につき 1 件。同じ車を何度も数えない） */
        boolean learned;
    }

    private static final class Session {
        UUID id;
        Instant startedAt;
        LocalDateTime takenAt;
        Long excludeSlipId;
        /** 上秤の先読みで撮った回 */
        boolean prefetch;
        /** 秤が黙って撮った回（人の「再看一次」ではない） */
        boolean auto;
        /** 人が答えを見た（押した・先読みを渡した）。大秤の記録へ結ぶときの source＝F8／PREFETCH */
        boolean seen;
        /** カメラが読んだだけの答え（過去の伝票で補う前）。大秤の記録へはこちらを書く */
        YardPlateLookRules.Base base;
        State finished;
        int pending;
        /** 先読みの回で、間に合わないと分かっている読みを 1 つ始めた（{@link #worthReading}） */
        boolean lateTaken;
        /** 間に合わないので読まなかった回数（ログだけ） */
        int skipped;
        final Map<Integer, Cam> cams = new LinkedHashMap<>();
        final List<YardPlateLookRules.Read> reads = new ArrayList<>();
        final Map<String, List<YardScaleRules.Detail>> history = new HashMap<>();
        /** 撮る通道（代理の答え・主が先）。まだ分からなければ空 */
        List<Integer> channels = List.of();
        Answer answer = new Answer(Kind.NONE, null, null, null, null, null, false, false, false);
    }

    private final CameraRelayQueue relay;
    private final YardPlateReader reader;
    private final YardPlateHistory history;
    private final Executor executor;
    private final boolean enabled;
    private final int dailyCap;
    private final Clock clock;

    /** 撮る通道（app.yard.look.cameras）。null＝代理の CAMERA_LOOK。形は {@link #lookCameras(String)} で確かめる */
    private String lookCameras;

    private final Map<UUID, Session> sessions = new HashMap<>();
    private UUID current;
    /** いま秤の上にいる車の先読み（無ければ null） */
    private UUID prefetched;
    private LocalDate capDay;
    private int readsToday;
    /** カメラごとの、ナンバーがいつも写る所 */
    private final YardPlateUsualSpot usualSpot = new YardPlateUsualSpot();

    @Autowired
    public YardPlateLookService(CameraRelayQueue relay, YardPlateReader reader, YardPlateHistory history,
                                @Qualifier("yardPlateLookExecutor") Executor executor,
                                @Value("${app.yard.look.enabled:false}") boolean enabled,
                                @Value("${app.yard.look.daily-cap:1600}") int dailyCap) {
        this(relay, reader, history, executor, enabled, dailyCap, Clock.systemUTC());
    }

    YardPlateLookService(CameraRelayQueue relay, YardPlateReader reader, YardPlateHistory history, Executor executor,
                         boolean enabled, int dailyCap, Clock clock) {
        this.relay = relay;
        this.reader = reader;
        this.history = history;
        this.executor = executor;
        this.enabled = enabled;
        this.dailyCap = dailyCap;
        this.clock = clock;
    }

    public boolean enabled() {
        return enabled && reader.isConfigured();
    }

    public synchronized Optional<Look> start(Long excludeSlipId, String actor) {
        return start(excludeSlipId, actor, false);
    }

    /**
     * 1 回撮り始める。いま走っている 1 回が在れば、それに乗る（2 人が同時に押しても撮るのは 1 回）。
     * 新しい伝票で {@code fresh} でなければ、秤の上の車の先読みを渡す（撮らない・読まない＝すぐ出る）。
     * 「再看一次」は {@code fresh}＝必ず撮り直す
     */
    public synchronized Optional<Look> start(Long excludeSlipId, String actor, boolean fresh) {
        if (!enabled()) return Optional.empty();
        Instant now = clock.instant();
        if (!fresh && excludeSlipId == null) {
            Session pre = prefetchedSession(now);
            if (pre != null) {
                markSeen(pre);
                return Optional.of(view(pre));
            }
        }
        Session running = current == null ? null : sessions.get(current);
        if (running != null) {
            settle(running, now);
            // 書きかけ伝票は先読みに乗らない（先読みは伝票を除かずに過去を引くので、伝票自身の車牌が根拠に混ざる）
            if (running.finished == null && running.prefetch && excludeSlipId != null) {
                clearPrefetch();
            } else if (running.finished == null) {
                if (fresh) adoptAsPrefetch(running, excludeSlipId);
                markSeen(running);
                return Optional.of(view(running));
            }
        }
        Session s = open(excludeSlipId, actor, now, readsLeft() <= 0);
        if (fresh) adoptAsPrefetch(s, excludeSlipId);
        return Optional.of(view(s));
    }

    /**
     * 「再看一次」で撮り直した。古い先読みはもう渡さない（直した答えが閉じて開き直すと古い答えへ戻るため）。
     * 新しい伝票の撮り直しなら、それを秤の上の車の答えとして次からはこれを渡す
     */
    private void adoptAsPrefetch(Session s, Long excludeSlipId) {
        if (prefetched != null && !prefetched.equals(s.id)) prefetched = null;
        if (excludeSlipId == null && s.finished == null) {
            s.prefetch = true;
            prefetched = s.id;
        }
    }

    /**
     * 大秤に車が載って止まった（{@link YardPlatePrefetcher}）。黙って 1 回撮って読んでおく。
     * 撮らない: 使えない・もう先読みがある・誰かの回が走っている・代理が居ない・人が押す分の上限に掛かる
     * @return 撮り始めたか
     */
    public synchronized boolean prefetch() {
        if (!enabled()) return false;
        Instant now = clock.instant();
        if (prefetchedSession(now) != null) return false;
        Session running = current == null ? null : sessions.get(current);
        if (running != null) {
            settle(running, now);
            if (running.finished == null) return false;
        }
        if (!agentAlive(now) || readsLeft() <= PREFETCH_RESERVE) return false;
        Session s = open(null, "auto:scale", now, false);
        s.prefetch = true;
        s.auto = true;
        prefetched = s.id;
        return true;
    }

    /**
     * 車が秤を降りた（空の秤では毎秒呼ばれる）。先読みはもう別の車の写りなので渡さない。
     * 黙って撮った回は読んでいる途中でも止める。人が「再看一次」で撮った回は小窓が開いているので止めず、渡さないだけ
     */
    public synchronized void clearPrefetch() {
        if (prefetched == null) return;
        Session s = sessions.get(prefetched);
        prefetched = null;
        if (s != null && s.auto && s.finished == null) finish(s, State.STOPPED);
    }

    private Session prefetchedSession(Instant now) {
        Session s = prefetched == null ? null : sessions.get(prefetched);
        if (s == null || Duration.between(s.startedAt, now).compareTo(PREFETCH_KEEP) > 0) {
            prefetched = null;
            return null;
        }
        settle(s, now);
        if (s.finished != null && !HANDABLE.contains(s.finished)) {
            prefetched = null;
            return null;
        }
        return s;
    }

    private boolean agentAlive(Instant now) {
        Instant seen = relay.agentSeenAt();
        return seen != null && Duration.between(seen, now).compareTo(AGENT_ALIVE) <= 0;
    }

    private Session open(Long excludeSlipId, String actor, Instant now, boolean overCap) {
        Session s = new Session();
        s.startedAt = now;
        s.takenAt = JstBusinessDate.now();
        s.excludeSlipId = excludeSlipId;
        s.seen = actor == null || !actor.startsWith("auto:");
        if (!agentAlive(now)) {
            s.id = UUID.randomUUID();
            s.finished = State.OFFLINE;
        } else if (overCap) {
            s.id = UUID.randomUUID();
            s.finished = State.LIMIT;
            log.warn("yard plate look daily cap reached cap={}", dailyCap);
        } else {
            s.id = relay.issueLook(actor, lookArg()).id();
            current = s.id;
        }
        sessions.put(s.id, s);
        return s;
    }

    public synchronized Optional<Look> look(UUID id) {
        Instant now = clock.instant();
        forgetOld(now);
        Session s = sessions.get(id);
        if (s == null) return Optional.empty();
        settle(s, now);
        return Optional.of(view(s));
    }

    /** 画面が閉じられた・「停止」。もう撮らない・読まない（いま読んでいる 1 枚の答えは捨てる） */
    public synchronized boolean stop(UUID id) {
        Session s = sessions.get(id);
        if (s == null || s.finished != null) return false;
        finish(s, State.STOPPED);
        return true;
    }

    public synchronized Optional<byte[]> image(UUID id, int channel) {
        forgetOld(clock.instant());
        Session s = sessions.get(id);
        Cam c = s == null ? null : s.cams.get(channel);
        return c == null ? Optional.empty() : Optional.ofNullable(c.image);
    }

    /** 代理から 1 枚。まだ要るなら true（false なら代理はその通道を止める） */
    public synchronized boolean frame(UUID id, int channel, byte[] jpeg) {
        Instant now = clock.instant();
        Session s = sessions.get(id);
        if (s == null) return false;
        settle(s, now);
        if (s.finished != null || jpeg == null || jpeg.length > MAX_FRAME_BYTES || !CameraRelayQueue.isJpeg(jpeg)) return false;
        Cam c = cam(s, channel);
        if (c == null || c.ended || c.frames >= MAX_FRAMES_PER_CHANNEL) return false;
        if (readsLeft() <= 0) {
            c.ended = true;
            settle(s, now);
            return false;
        }
        c.frames++;
        if (c.rank < 0) show(c, jpeg, 0);
        try {
            s.pending++;
            readsToday++;
            boolean first = c.frames == 1;
            executor.execute(() -> read(s, channel, jpeg, first));
        } catch (RejectedExecutionException e) {
            s.pending--;
            readsToday--;
        }
        return c.frames < MAX_FRAMES_PER_CHANNEL;
    }

    public synchronized boolean end(UUID id, int channel, String error) {
        Session s = sessions.get(id);
        if (s == null || s.finished != null) return false;
        Cam c = cam(s, channel);
        if (c == null) return false;
        c.ended = true;
        c.failed = error != null;
        if (error != null) log.warn("yard plate look id={} channel={} failed: {}", id, channel, clip(error));
        settle(s, clock.instant());
        return true;
    }

    @Scheduled(fixedDelay = SWEEP_MS, initialDelay = SWEEP_MS)
    public synchronized void sweep() {
        Instant now = clock.instant();
        for (Session s : sessions.values()) settle(s, now);
        forgetOld(now);
    }

    /** 試験用 */
    synchronized int heldSessions() {
        return sessions.size();
    }

    // ───────────────────── 読む ─────────────────────

    /** 1 回の読み。{@code image} は AI へ渡した絵（全景か、原寸の切り抜き）。枠はその絵に対する割合 */
    private record Attempt(YardPlateReader.RawPlate raw, YardPlateReading reading, String partial, byte[] image) {
        int rank() { return YardPlateLookService.rank(reading, partial); }
        boolean plate() { return reading.serial() != null || partial != null; }
        boolean four() { return rank() == 5; }
        /** ナンバーが画面に在る（番号が潰れていても枠が出ていれば在る） */
        boolean seen() { return plate() || box() != null; }
        /**
         * 🔴 幅か高さの無い枠は「枠なし」。写っていないとき null を頼んでいるのに、AI は 0,0,0,0 を返す
         * （本番 12-08〜12-15 の 1,805 行中 752 行）。在ることにすると、何も写らない切り抜きから全景へ戻らない
         */
        double[] box() {
            Double l = raw.boxLeft(), t = raw.boxTop(), r = raw.boxRight(), b = raw.boxBottom();
            if (l == null || t == null || r == null || b == null || !(r > l) || !(b > t)) return null;
            return new double[] {l, t, r, b};
        }
    }

    private Attempt attempt(Session s, int channel, byte[] image) {
        try {
            YardPlateReader.RawPlate raw = reader.read(image, "image/jpeg").orElse(null);
            if (raw == null) return null;
            YardPlateReading reading = YardPlateReading.of(raw.region(), raw.classNo(), raw.kana(), raw.serial());
            String partial = reading.serial() == null ? YardSerialVote.partial(raw.serial()) : null;
            return new Attempt(raw, reading, partial, image);
        } catch (RuntimeException e) {
            log.warn("yard plate look id={} channel={} read failed: {}", s.id, channel, e.getClass().getSimpleName());
            return null;
        }
    }

    /**
     * 通道の全景に対するナンバーの枠（左,上,右,下の割合・小数 2 桁）。枠が無ければ null。
     * ログに出すのは位置だけで、車牌の字は出さない（通道ごとに枠が集まるかを測る・大王 12-08 問答卡①）。
     */
    static String spotOf(Cam c) {
        double[] f = c == null ? null : c.focus;
        if (f == null || f.length != 4) return null;
        return String.format(java.util.Locale.ROOT, "%.2f,%.2f,%.2f,%.2f", f[0], f[1], f[2], f[3]);
    }

    private static byte[] focusOf(byte[] jpeg, double[] box) {
        return box == null ? null : YardPlateCrop.focus(jpeg, box[0], box[1], box[2], box[3]).orElse(null);
    }

    /** 1 枚の写りにもう 1 回読む分を数える（日の上限の内）。終わった回には使わない */
    private synchronized boolean takeExtra(Session s) {
        if (s.finished != null || readsLeft() <= 0) return false;
        readsToday++;
        return true;
    }

    /**
     * この読みを始める値打ちがあるか（大王 2026-12-16 問答卡「一起省掉（推荐）」）。本番 8 日の AI 費用の 38% は、
     * 答えが出た後に読み終わって捨てた読みだった。もう答えられる（{@link #answerable}）のに、いちばん速くても
     * {@link #QUICK} に間に合わない読みは始めない。まだ答えられない回は、遅くても必ず読む。
     *
     * <p>人が待っている回は画面が聞きに来るので {@link #QUICK} で必ず締まる。先読みの回は誰も聞きに来ず、
     * 過ぎてから最初に読み終えた 1 枚まで答えに入る。その 1 枚は残す＝先読みの答えの材料を減らさない。</p>
     *
     * @param have 同じ写りでもう読めている分（まだ {@code s.reads} に入れていない）。無ければ null
     */
    private synchronized boolean worthReading(Session s, int channel, Attempt have, Duration fastest) {
        if (Duration.between(s.startedAt, clock.instant()).plus(fastest).compareTo(QUICK) <= 0) return true;
        boolean primary = !s.channels.isEmpty() && s.channels.get(0) == channel;
        if (!answerable(s) && !(primary && have != null && have.plate())) return true;
        if (!s.seen && !s.lateTaken) {
            s.lateTaken = true;
            return true;
        }
        s.skipped++;
        return false;
    }

    /**
     * 1 枚を読む。全景は AI に縮められて字が潰れるので（{@link YardPlateCrop#focus}）、
     * 枠が分かったらそのまわりを原寸で読む: 同じ通道で前に枠を見つけていれば最初から切り抜きだけ、
     * 無ければ全景 → 四要素が揃わず枠が出たらその場で切り抜きをもう 1 回。切り抜きに写っていなければ全景へ戻る。
     * 答えに入れるのは 1 枚につき 1 つ（同じ写りを 2 票に数えない）。
     *
     * <p>カメラごとの 1 枚目（{@code first}）は、いつもの所（{@link YardPlateUsualSpot}）だけを原寸で読む。
     * 2 枚目はいつも全景なので、いつもの所に居ない車も今までと同じ速さで見つかる（外れてから全景を読み直すと 2 秒遅れる）。</p>
     */
    private void read(Session s, int channel, byte[] jpeg, boolean first) {
        double[] focus;
        double[] usual;
        synchronized (this) {
            if (s.finished != null) {
                s.pending--;
                readsToday--;   // 呼ばなかった
                return;
            }
            Cam c = s.cams.get(channel);
            focus = c == null ? null : c.focus;
            usual = first && focus == null ? usualSpot.window(channel).orElse(null) : null;
            if (!worthReading(s, channel, null, focus == null && usual == null ? FASTEST_WHOLE : FASTEST_CUT)) {
                s.pending--;
                readsToday--;
                settle(s, clock.instant());
                return;
            }
        }
        Attempt best = null;
        String path = "whole";   // どの道で読めたか（ログだけ。車牌の位置を通道ごとに集める・大王 12-08 問答卡①）
        boolean spent = false;   // この写りでもう 1 回読んだ（3 回目は読まない）
        byte[] focused = focusOf(jpeg, focus);
        byte[] usualCut = usual == null ? null : YardPlateCrop.tile(jpeg, usual).orElse(null);
        if (usualCut != null) {
            best = attempt(s, channel, usualCut);
            boolean cutOff = best != null && YardPlateUsualSpot.cutOff(usual, best.box());
            if (best != null && best.seen() && !cutOff) {
                path = "usual";
                double[] box = best.box();
                synchronized (this) {
                    Cam c = s.cams.get(channel);
                    if (c != null && box != null) c.focus = YardPlateCrop.toWhole(usual, box);
                }
            } else {
                log.info("yard plate look id={} channel={} usual={}", s.id, channel, cutOff ? "cut" : "miss");
                if (cutOff) best = null;   // 途中で切れた番号を票にしない
                boolean alone;
                synchronized (this) {
                    Cam c = s.cams.get(channel);
                    alone = c == null || c.frames < 2;
                }
                // 2 枚目が来ていれば、そちらが全景を読んでいる。まだなら自分で読む
                if (alone && takeExtra(s)) {
                    spent = true;
                    best = attempt(s, channel, jpeg);
                }
            }
        } else if (focused != null) {
            path = "focus";
            best = attempt(s, channel, focused);
            if (best == null || !best.seen()) {
                path = "whole";
                synchronized (this) {
                    Cam c = s.cams.get(channel);
                    if (c != null) c.focus = null;   // 車が動いた・枠がずれた
                }
                spent = takeExtra(s);
                if (spent) best = attempt(s, channel, jpeg);
                focused = null;
            }
        } else {
            best = attempt(s, channel, jpeg);
        }
        if (focused == null && best != null && best.image() == jpeg) {
            double[] box = best.box();
            // 番号が投票の門（3 桁）に届かない写りこそ読み直しが要る（Codex 査読 #1917）。枠が在れば切る
            if (box != null) {
                synchronized (this) {
                    Cam c = s.cams.get(channel);
                    if (c != null) {
                        c.focus = box;
                        if (best.rank() >= 2 && !c.learned) {
                            c.learned = true;
                            usualSpot.learn(channel, box);
                        }
                    }
                }
                byte[] cut = best.four() ? null : focusOf(jpeg, box);
                if (cut != null && !spent && worthReading(s, channel, best, FASTEST_CUT) && takeExtra(s)) {
                    Attempt closer = attempt(s, channel, cut);
                    if (closer != null && closer.seen() && closer.rank() >= best.rank()) {
                        best = closer;
                        path = "whole+closer";
                    }
                }
            }
        }
        byte[] crop = null;
        if (best != null && best.plate()) {
            YardPlateReader.RawPlate raw = best.raw();
            crop = YardPlateCrop.crop(best.image(), raw.boxLeft(), raw.boxTop(), raw.boxRight(), raw.boxBottom()).orElse(null);
        }
        YardPlateReading reading = best == null ? null : best.reading();
        List<YardScaleRules.Detail> past = reading == null || reading.serial() == null ? null : past(s, reading.serial());
        synchronized (this) {
            s.pending--;
            if (s.finished == null && reading != null) {
                s.reads.add(new YardPlateLookRules.Read(channel, reading.serial(), reading.region(), reading.classNo(),
                        reading.kana(), best.partial()));
                if (past != null) s.history.putIfAbsent(reading.serial(), past);
                Cam c = s.cams.get(channel);
                int rank = best.rank();
                if (c != null && crop != null && rank > c.rank) {
                    show(c, crop, rank);
                }
            }
            String spot = s.finished == null && best != null && best.seen() ? spotOf(s.cams.get(channel)) : null;
            if (spot != null) {
                log.info("yard plate look id={} channel={} spot={} rank={} path={}", s.id, channel, spot,
                        best.rank(), path);
            }
            settle(s, clock.instant());
        }
    }

    private List<YardScaleRules.Detail> past(Session s, String serial) {
        synchronized (this) {
            if (s.history.containsKey(serial)) return null;
        }
        return history.details(serial, s.takenAt, s.excludeSlipId);
    }

    /** 画面に出す絵の良さ: 四要素のいくつが読めた絵か */
    private static int rank(YardPlateReading r, String partial) {
        if (r.serial() == null) return partial == null ? 0 : 1;
        int n = 2;
        for (String v : new String[]{r.region(), r.classNo(), r.kana()}) if (v != null) n++;
        return n;
    }

    private static void show(Cam c, byte[] image, int rank) {
        c.image = image;
        c.version++;
        c.rank = rank == 0 ? -1 : rank;
    }

    // ───────────────────── 決める ─────────────────────

    private Cam cam(Session s, int channel) {
        if (!s.channels.isEmpty() && !s.channels.contains(channel)) return null;
        if (!s.cams.containsKey(channel) && s.cams.size() >= MAX_CHANNELS) return null;
        return s.cams.computeIfAbsent(channel, k -> new Cam());
    }

    private void settle(Session s, Instant now) {
        if (s.finished != null) return;
        CameraRelayQueue.Command cmd = relay.status(s.id).orElse(null);
        CameraRelayQueue.Status st = cmd == null ? CameraRelayQueue.Status.TIMEOUT : cmd.status();
        if (s.channels.isEmpty() && st == CameraRelayQueue.Status.DONE) s.channels = channels(cmd.detail());
        evaluate(s);
        Duration age = Duration.between(s.startedAt, now);
        if (s.answer.enough() && primarySpoke(s)) {
            finish(s, State.FULL);
        } else if (st == CameraRelayQueue.Status.FAILED || (st == CameraRelayQueue.Status.DONE && s.channels.isEmpty())) {
            log.warn("yard plate look id={} refused by agent: {}", s.id, clip(cmd.detail()));
            finish(s, State.OFFLINE);
        } else if (st == CameraRelayQueue.Status.PENDING && age.compareTo(TAKE_WITHIN) > 0) {
            finish(s, State.OFFLINE);
        } else if (age.compareTo(QUICK) >= 0 && answerable(s)) {
            finish(s, result(s));
        } else if (!s.channels.isEmpty() && s.pending == 0
                && s.channels.stream().allMatch(ch -> s.cams.containsKey(ch) && s.cams.get(ch).ended)) {
            finish(s, result(s));
        } else if (age.compareTo(DEADLINE) > 0) {
            finish(s, result(s));
        }
    }

    /** 補助だけで揃っても、主が番号を読むか撮り終えるまでは終えない（2 台が別の車を写していることがある） */
    private static boolean primarySpoke(Session s) {
        if (s.channels.isEmpty()) return false;
        int primary = s.channels.get(0);
        Cam c = s.cams.get(primary);
        return (c != null && c.ended) || s.reads.stream().anyMatch(r -> r.channel() == primary && r.serial() != null);
    }

    /**
     * {@link #QUICK} を過ぎたら答えてよいか: 主のカメラを 2 枚読んだ、または主の 1 枚に番号（欠けも含む）が写っていた。
     * 補助だけの番号では急がない（{@link #primarySpoke} と同じ理由: 2 台が別の車を写していることがある）
     */
    private static boolean answerable(Session s) {
        if (s.channels.isEmpty()) return false;
        int primary = s.channels.get(0);
        List<YardPlateLookRules.Read> mine = s.reads.stream().filter(r -> r.channel() == primary).toList();
        return mine.size() >= 2 || mine.stream().anyMatch(r -> r.serial() != null || r.partial() != null);
    }

    private void evaluate(Session s) {
        int primary = s.channels.isEmpty()
                ? s.reads.stream().map(YardPlateLookRules.Read::channel).findFirst().orElse(0) : s.channels.get(0);
        List<YardPlateLookRules.Read> main = new ArrayList<>();
        List<YardPlateLookRules.Read> sub = new ArrayList<>();
        for (YardPlateLookRules.Read r : s.reads) (r.channel() == primary ? main : sub).add(r);
        YardPlateLookRules.Base base = YardPlateLookRules.decide(main, sub);
        s.base = base;
        String no = base.voted() == null ? null : base.voted().answer().plateNo();
        s.answer = YardPlateLookRules.answer(base, no == null ? List.of() : s.history.getOrDefault(no, List.of()));
    }

    private static State result(Session s) {
        boolean anyPicture = s.cams.values().stream().anyMatch(c -> c.frames > 0);
        if (!anyPicture) return State.OFFLINE;
        return State.valueOf(s.answer.kind().name());
    }

    private void finish(Session s, State state) {
        s.finished = state;
        log.info("yard plate look id={} state={} frames={} reads={} ms={} skipped={}", s.id, state,
                s.cams.values().stream().mapToInt(c -> c.frames).sum(), s.reads.size(),
                Duration.between(s.startedAt, clock.instant()).toMillis(), s.skipped);
        bindToScale(s);
    }

    // ───────────────────── 大秤の記録へ結ぶ（大王 2026-12-05 問答卡「读出就自动绑（推荐）」） ─────────────────────

    /** 結ぶ先（無ければ結ばない。試験では渡さないこともある） */
    private ScalePlateLookBinder binder;

    @Autowired(required = false)
    void scaleBinder(ScalePlateLookBinder b) {
        this.binder = b;
    }

    /** 黙って撮った先読みを人が初めて見た。もう読み終えていれば、人が見た答え（F8）として結び直す */
    private void markSeen(Session s) {
        if (s.seen) return;
        s.seen = true;
        if (s.finished != null) bindToScale(s);
    }

    /**
     * 読めた要素だけを、撮った時刻に秤の上にいた計量へ書く。DB は待たない（読み取りの錠の外・別の糸）。
     * 失敗しても読み取りは止めない。番号はログに書かない
     */
    private void bindToScale(Session s) {
        ScalePlateLookBinder b = binder;
        ScalePlateLookBinder.Plate plate = scalePlate(s);
        if (b == null || plate == null) return;
        UUID id = s.id;
        try {
            executor.execute(() -> {
                try {
                    int n = b.bind(plate, JstBusinessDate.now());
                    log.info("yard plate look id={} bound to scale events={} source={}", id, n, plate.source());
                } catch (RuntimeException e) {
                    log.warn("yard plate look id={} bind to scale failed type={}", id, e.getClass().getSimpleName());
                }
            });
        } catch (RuntimeException e) {
            log.warn("yard plate look id={} bind to scale not queued type={}", id, e.getClass().getSimpleName());
        }
    }

    /** カメラが読んだ要素だけ（補った地名・かなは入れない）。読めた要素が 1 つも無ければ null */
    static ScalePlateLookBinder.Plate scalePlate(Session s) {
        if (s.finished != State.FULL && s.finished != State.PART && s.finished != State.SPLIT) return null;
        YardPlateLookRules.Base base = s.base;
        if (base == null || base.voted() == null) return null;
        YardScaleRules.Voted v = base.voted();
        String state = base.kind() == Kind.SPLIT ? "AMBIGUOUS"
                : v.answer().state() == YardScaleRules.State.SOLID && v.answer().full() ? "SOLID" : "WEAK";
        int cams = (int) s.reads.stream().filter(r -> r.serial() != null || r.partial() != null)
                .map(YardPlateLookRules.Read::channel).distinct().count();
        ScalePlateLookBinder.Plate p = new ScalePlateLookBinder.Plate(state, v.answer().plateNo(), v.region(), v.classNo(),
                v.kana(), v.answer().full(), cams == 0 ? null : cams, s.seen ? "F8" : "PREFETCH", s.takenAt);
        return p.empty() ? null : p;
    }

    private Look view(Session s) {
        Answer a = s.answer;
        List<Integer> order = s.channels.isEmpty() ? new ArrayList<>(s.cams.keySet()) : s.channels;
        List<CameraView> cams = new ArrayList<>();
        for (int i = 0; i < order.size(); i++) {
            int ch = order.get(i);
            Cam c = s.cams.get(ch);
            List<String> clean = s.reads.stream().filter(r -> r.channel() == ch).map(YardPlateLookRules.Read::serial).toList();
            List<String> part = s.reads.stream().filter(r -> r.channel() == ch).map(YardPlateLookRules.Read::partial).toList();
            cams.add(new CameraView(ch, i == 0, c == null ? 0 : c.version, YardSerialVote.decide(clean, part).serial()));
        }
        return new Look(s.id, s.finished == null ? State.READING : s.finished, s.takenAt, a.plateNo(), a.region(), a.classNo(),
                a.kana(), a.other(), a.single(), a.fromHistory(), a.differs(), Collections.unmodifiableList(cams));
    }

    /**
     * 「看车牌」で撮る通道を後端から決める（大王 2026-11-30「必须后台静默操作」＝事務所 PC の設定を触らない）。
     * 形が悪ければ WARN して null（代理の CAMERA_LOOK に任せる）。代理も同じ形を独立に確かめて断る
     */
    @Value("${app.yard.look.cameras:}")
    void lookCameras(String cameras) {
        this.lookCameras = normalizeLookCameras(cameras);
        if (cameras != null && !cameras.isBlank() && this.lookCameras == null) {
            log.warn("app.yard.look.cameras ignored (bad format)");
        }
    }

    /**
     * 再起動直後に使う「いつもの所」（大王 2026-12-16）。読むうちに覚えた位置へ替わるので、ふだんは触らない。
     * {@code app.yard.look.cameras} の切り出しを変えたら割合がずれる: 外れても全景が拾うが、空にするか測り直す
     */
    @Value("${app.yard.look.usual-spots:}")
    synchronized void usualSpots(String spots) {
        if (!usualSpot.seed(spots)) log.warn("app.yard.look.usual-spots ignored (bad format)");
    }

    /** 撮る間隔（秒・app.yard.look.gap）。null＝代理の既定（0.5 秒）。旧い代理は "gap=" を知らず断るので、代理を入れ替えてから設定する */
    private String lookGap;

    @Value("${app.yard.look.gap:}")
    void lookGap(String gap) {
        this.lookGap = normalizeLookGap(gap);
        if (gap != null && !gap.isBlank() && this.lookGap == null) {
            log.warn("app.yard.look.gap ignored (0.2〜5 秒の数)");
        }
    }

    /** 0.2〜5（代理の GAP_MIN / GAP_MAX と同じ）なら "gap=0.5" の形。それ以外は null */
    static String normalizeLookGap(String gap) {
        if (gap == null || gap.isBlank()) return null;
        try {
            double v = Double.parseDouble(gap.trim());
            if (!(v >= 0.2 && v <= 5.0)) return null;
            return "gap=" + java.math.BigDecimal.valueOf(v).stripTrailingZeros().toPlainString();
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** PLATE_LOOK の引数＝通道と間隔を ";" で繋ぐ。どちらも無ければ null（代理の設定に任せる） */
    String lookArg() {
        if (lookCameras == null) return lookGap;
        return lookGap == null ? lookCameras : lookCameras + ";" + lookGap;
    }

    private static final java.util.regex.Pattern LOOK_CAMERA =
            java.util.regex.Pattern.compile("([1-8]):(\\d+(?:\\.\\d+)?(?:,\\d+(?:\\.\\d+)?){3})");

    /**
     * "2:0,0.1,1,0.9;7:0,0.25,1,0.75" の形（違う通道 1〜2 台・各 x,y,w,h＝画面に対する割合）なら空白を除いて返す。それ以外は null。
     * 範囲は代理の {@code Roi.parse()} と同じ（x,y ≥ 0・w,h ≥ 0.02・x+w, y+h ≤ 1.0001）——ここで通して代理で断られると、
     * 使える CAMERA_LOOK を上書きしたまま毎回「看车牌」が失敗する
     */
    static String normalizeLookCameras(String cameras) {
        if (cameras == null || cameras.isBlank()) return null;
        String[] parts = cameras.replace(" ", "").split(";", -1);
        if (parts.length > 2) return null;
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (String p : parts) {
            var m = LOOK_CAMERA.matcher(p);
            if (!m.matches() || !seen.add(m.group(1)) || !roiFits(m.group(2))) return null;
        }
        return String.join(";", parts);
    }

    private static boolean roiFits(String xywh) {
        String[] v = xywh.split(",");
        double x = Double.parseDouble(v[0]), y = Double.parseDouble(v[1]);
        double w = Double.parseDouble(v[2]), h = Double.parseDouble(v[3]);
        return w >= 0.02 && h >= 0.02 && x + w <= 1.0001 && y + h <= 1.0001;
    }

    private static List<Integer> channels(String detail) {
        if (detail == null || !detail.matches("[1-8](,[1-8])?")) return List.of();
        Set<Integer> out = new LinkedHashSet<>();
        for (String p : detail.split(",")) out.add(Integer.parseInt(p));
        return List.copyOf(new ArrayList<>(out));
    }

    private int readsLeft() {
        LocalDate today = JstBusinessDate.today();
        if (!today.equals(capDay)) {
            capDay = today;
            readsToday = 0;
        }
        return dailyCap - readsToday;
    }

    private void forgetOld(Instant now) {
        // 秤の上の車の先読みは、降りるまで（最長 PREFETCH_KEEP）残す
        sessions.values().removeIf(s -> Duration.between(s.startedAt, now)
                .compareTo(s.id.equals(prefetched) ? PREFETCH_KEEP : KEEP) > 0);
    }

    private static String clip(String v) {
        return v == null ? "" : v.length() <= 200 ? v : v.substring(0, 200);
    }
}
