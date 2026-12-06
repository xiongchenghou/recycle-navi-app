package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * 顔で探す（大王 2026-11-23）。車番で見つからない方を、<b>操作員が PC で始めた時だけ</b> iPad の専用頁で探す。
 *
 * <ol>
 *   <li>PC が {@link #start} → iPad（長い poll で待っている）が自分でカメラを開く</li>
 *   <li>カメラが開いた（{@code BEGIN}・開けないときだけお客様が「はじめる」を押す。大王 2026-11-25）→ iPad が続けて 1 枚ずつ送る（{@link #frame}）</li>
 *   <li>🔴 関所（{@link FaceGate}）を続けて {@link #OK_FRAMES} 枚通った時だけ、くっきりした方の 1 枚で顔庫を探す。
 *       誰も居ない・遠い・お二人・横向き・暗い・顔が隠れている間は「どう直すか」を返すだけで、撮らない・探さない</li>
 *   <li>候補は PC に出す。iPad へは結果の種類（{@link #ONE}/{@link #MANY}/{@link #NONE}）と、
 *       <b>1 人に絞れた時だけ</b>その方の名字・前回の日・回数・車番の下 2 桁（{@link Greeting}）を返す（大王 2026-12-04 問答卡・11-23 の「iPad に名前を出さない」を改める）</li>
 *   <li>お客様が iPad で「はい、私です」（{@link #CONFIRM}）を押したら、PC がその方を伝票へ入れる。「いいえ」（{@link #DENY}）なら PC は今まで通り候補を並べる</li>
 * </ol>
 *
 * <ul>
 *   <li>🔴 お客様の「はい」が無い限り自動で客を入れない（選ぶのは PC の操作員）</li>
 *   <li>🔴 撮った 1 枚は探すためだけ: 顧客の顔として保存しない・顔庫へ預けない。PC が閉じたらすぐ、遅くとも {@link #PROBE_TTL} で捨てる</li>
 *   <li>状態は全部このプロセスの中（本番は EC2 1 台）。再起動で消える＝探している最中なら PC がもう一度押す</li>
 *   <li>🔴 ログに画像・類似度・顧客を書かない</li>
 * </ul>
 */
@Slf4j
@Service
public class CounterFaceLookupService {

    public static final String WAITING = "WAITING";
    public static final String ALIGNING = "ALIGNING";
    public static final String MATCHING = "MATCHING";
    public static final String FOUND = "FOUND";
    public static final String NOT_FOUND = "NOT_FOUND";
    public static final String ERROR = "ERROR";
    /** 有効な顔が写らないまま時間切れ（お客様が「もう一度」を押せば ALIGNING へ戻る） */
    public static final String NO_SHOT = "NO_SHOT";
    public static final String DECLINED = "DECLINED";
    public static final String STOPPED = "STOPPED";
    public static final String CAMERA_FAILED = "CAMERA_FAILED";

    /** iPad が送ってくる合図 */
    public static final String BEGIN = "BEGIN";
    public static final String DECLINE = "DECLINE";
    public static final String GIVE_UP = "GIVE_UP";
    /** 結果の頁でお客様が「はい、私です」／「いいえ、違います」 */
    public static final String CONFIRM = "CONFIRM";
    public static final String DENY = "DENY";

    /** 結果の種類（iPad へ）: 1 人に絞れた／似ている方が何人か居る・自信が低い／見つからない */
    public static final String ONE = "ONE";
    public static final String MANY = "MANY";
    public static final String NONE = "NONE";
    /** お客様の答え */
    public static final String YES = "YES";
    public static final String NO = "NO";
    /** iPad に名前を出す下限（大王 2026-12-04「只 1 人且很像才出」）。PC の候補の下限 {@link CounterFaceSearchService#SHOW_AT} より高い */
    public static final double CONFIDENT_AT = 95.0;
    /** 2 人目がこれ以上近ければ「1 人に絞れた」と言わない */
    public static final double CONFIDENT_GAP = 5.0;

    /** 関所を続けて何枚通ったら撮るか（1 枚だけだと、振り向く途中の一瞬でも撮れてしまう） */
    public static final int OK_FRAMES = 2;
    /** 1 回の探索で関所に通す枚数の上限（費用の頭打ち。1 枚 = DetectFaces 1 回） */
    public static final int MAX_FRAMES = 90;
    /** 続けて何回エンジンが失敗したら諦めるか */
    public static final int MAX_ENGINE_FAILURES = 3;
    public static final int MAX_BYTES = 600_000;
    /** 撮った 1 枚を持つ上限（大王 11-23「10 分以内に消す」） */
    public static final Duration PROBE_TTL = Duration.ofMinutes(10);
    /** 探索そのものを覚えておく上限 */
    public static final Duration KEEP = Duration.ofMinutes(15);
    /** 「ご案内」頁のまま誰も押さない時に止めるまで */
    public static final Duration INTRO_LIMIT = Duration.ofSeconds(120);
    /** iPad の時計とのずれ・最後の 1 枚の往復ぶんの猶予 */
    public static final Duration ALIGN_GRACE = Duration.ofSeconds(5);
    /** 顔庫が返ってこない時に諦めるまで */
    public static final Duration MATCH_LIMIT = Duration.ofSeconds(30);
    /** 時間切れの頁から「もう一度」を受け付ける間 */
    public static final Duration RETRY_WINDOW = Duration.ofSeconds(90);

    /**
     * PC へ。candidates は FOUND の時だけ中身がある。answer＝お客様の iPad での答え（YES/NO・まだなら null）、
     * confirmed*＝「はい」と答えた方（PC がその候補を伝票へ入れる）
     */
    public record View(UUID id, String stage, String hint, boolean ipadSeen, long ageSeconds, boolean probe,
                       List<CounterFaceSearchService.Card> candidates, LocalDateTime searchedAt,
                       String result, String answer, Long confirmedCustomerId, Long confirmedContactId) {}

    /**
     * 1 人に絞れた時に iPad へ出す分だけ。🔴 氏名の全文・住所・電話・証件・来店回数は入れない
     * （回数は「そこまで記録している」とお客様を怖がらせる・大王 2026-12-04）。
     * name＝名字（分けられない・法人そのもの＝null）／lastVisit＝前回の伝票の日（YYYY-MM-DD）／plateTail＝いちばん使う車の番号の下 2 桁
     */
    public record Greeting(String name, String lastVisit, String plateTail) {}

    /**
     * iPad へ。🔴 候補の一覧・似ている度合いは入れない。result は FOUND/NOT_FOUND の後だけ。
     * greeting は 1 人に絞れた時だけ（PC が閉じた後は「はい」と答えた後だけ残す）。
     * cameraSide＝前面カメラの縁（AUTO/LEFT/RIGHT/TOP・取景の輪をその側へ寄せる・大王 2026-11-24）
     */
    public record AgentView(boolean off, UUID id, String stage, int alignSeconds, String cameraSide,
                            String result, Greeting greeting, String answer) {
        static AgentView none(boolean off) { return new AgentView(off, null, null, 0, null, null, null, null); }

        /**
         * iPad が長い poll で「知っている」と返す印。段が同じでも、名前が引っ込んだ・答えが入ったら変わる
         * （PC が閉じても段は FOUND のまま＝段だけ比べると iPad は名前を出し続ける）
         */
        public String tag() {
            if (stage == null) return null;
            return stage + (greeting != null ? "+G" : "") + (answer != null ? ":" + answer : "");
        }
    }

    /** 1 枚の判定。verdict が null＝今は見ていない（段が進んだ・前の 1 枚を見ている最中） */
    public record FrameResult(String stage, String verdict, FaceGate.Checks checks) {}

    /** PC が始めようとしたが使えない（開関が閉じている・エンジン off） */
    public static class LookupUnavailableException extends RuntimeException {
        public LookupUnavailableException() { super("「顔で探す」は有効になっていません"); }
    }

    /** iPad の合図がいまの探索に合わない（別の端末・終わった探索・順番違い） */
    public static class LookupGoneException extends RuntimeException {
        public LookupGoneException() { super("この探索はもう終わっています"); }
    }

    private static final class Lookup {
        final UUID id = UUID.randomUUID();
        final UUID deviceId;
        final Instant startedAt;
        String stage = WAITING;
        String hint;
        FaceGate.Checks checks;
        Instant ipadSeenAt;
        Instant alignStartedAt;
        Instant endedAt;
        int frames;
        int okStreak;
        int engineFailures;
        boolean inspecting;
        /** 続けて合格している間の、いちばんくっきりした 1 枚（途切れた・終わったらすぐ捨てる） */
        byte[] best;
        double bestSharpness;
        /** 読み取りの間の数字だけ（上線後の調整用）。写真・点・顧客は入れない */
        final int[] tally = new int[FaceGate.Verdict.values().length];
        int tallied;
        double maxFace;
        byte[] probe;
        Instant probeAt;
        List<CounterFaceSearchService.Hit> hits = List.of();
        List<CounterFaceSearchService.Card> cards = List.of();
        LocalDateTime searchedAt;
        /** ONE/MANY/NONE（結果が出るまで null） */
        String result;
        Greeting greeting;
        /** greeting の方（「はい」の時に PC が入れる） */
        Long greetedCustomerId;
        Long greetedContactId;
        String answer;
        boolean closed;

        Lookup(UUID deviceId, Instant now) {
            this.deviceId = deviceId;
            this.startedAt = now;
        }

        boolean live() { return WAITING.equals(stage) || ALIGNING.equals(stage) || MATCHING.equals(stage); }
    }

    private final FaceInspector inspector;
    private final CounterFaceSearchService search;
    private final CounterFaceSearchSettings settings;
    private final Executor executor;
    private final Clock clock;
    private final FaceGate.Limits limits;

    private final Object lock = new Object();
    private final Map<UUID, Lookup> byId = new HashMap<>();
    private final Map<UUID, UUID> currentByDevice = new HashMap<>();
    private final Set<Runnable> waiters = new CopyOnWriteArraySet<>();

    @Autowired
    public CounterFaceLookupService(FaceInspector inspector, CounterFaceSearchService search, CounterFaceSearchSettings settings,
                                    @org.springframework.beans.factory.annotation.Value("${app.face.lookup.min-face-height:#{null}}") Double minFaceHeight,
                                    @org.springframework.beans.factory.annotation.Value("${app.face.lookup.max-turn-degrees:#{null}}") Double maxTurn,
                                    @org.springframework.beans.factory.annotation.Value("${app.face.lookup.max-pitch-degrees:#{null}}") Double maxPitch,
                                    @org.springframework.beans.factory.annotation.Value("${app.face.lookup.min-brightness:#{null}}") Double minBrightness) {
        this(inspector, search, settings, Executors.newFixedThreadPool(2, r -> {
            Thread t = new Thread(r, "face-lookup-search");
            t.setDaemon(true);
            return t;
        }), Clock.system(JstBusinessDate.ZONE), limitsOf(minFaceHeight, maxTurn, maxPitch, minBrightness));
    }

    /**
     * 既定値の出どころは {@link FaceGate.Limits#DEFAULT} の 1 か所だけ。設定が在る項目だけ差し替える。
     * 以前は {@code @Value} にも既定（20°）を書き写していて、DEFAULT を 30° にしても本番は 20° のままだった（2026-11-24 A の査読）
     */
    static FaceGate.Limits limitsOf(Double minFaceHeight, Double maxYaw, Double maxPitch, Double minBrightness) {
        FaceGate.Limits d = FaceGate.Limits.DEFAULT;
        return new FaceGate.Limits(minFaceHeight != null ? minFaceHeight : d.minHeight(), d.bystanderRatio(),
                maxYaw != null ? maxYaw : d.maxYaw(), maxPitch != null ? maxPitch : d.maxPitch(), minBrightness != null ? minBrightness : d.minBrightness(), d.edge());
    }

    CounterFaceLookupService(FaceInspector inspector, CounterFaceSearchService search, CounterFaceSearchSettings settings,
                             Executor executor, Clock clock, FaceGate.Limits limits) {
        this.inspector = inspector;
        this.search = search;
        this.settings = settings;
        this.executor = executor;
        this.clock = clock;
        this.limits = limits;
    }

    /** C の開関・顔庫・関所のエンジンが揃っている */
    public boolean active() {
        return inspector.isConfigured() && search.lookupActive();
    }

    // ── PC ───────────────────────────────────────────────

    /** この iPad で探し始める。その iPad で前の探索が続いていたら止めて入れ替える */
    public UUID start(UUID deviceId) {
        Objects.requireNonNull(deviceId, "deviceId");
        if (!active()) throw new LookupUnavailableException();
        Lookup l;
        synchronized (lock) {
            Instant now = clock.instant();
            Lookup prev = byId.get(currentByDevice.get(deviceId));
            if (prev != null) shut(prev, now);
            l = new Lookup(deviceId, now);
            byId.put(l.id, l);
            currentByDevice.put(deviceId, l.id);
        }
        wake();
        return l.id;
    }

    /** PC が 1 秒ごとに読む。閉じた・消えた探索は empty */
    public Optional<View> view(UUID id) {
        boolean changed;
        View v;
        synchronized (lock) {
            Lookup l = byId.get(id);
            if (l == null || l.closed) return Optional.empty();
            Instant now = clock.instant();
            changed = sweep(l, now);
            v = new View(l.id, l.stage, ALIGNING.equals(l.stage) ? l.hint : null, l.ipadSeenAt != null,
                    Duration.between(l.startedAt, now).toSeconds(), l.probe != null,
                    FOUND.equals(l.stage) ? l.cards : List.of(), l.searchedAt, l.result, l.answer,
                    YES.equals(l.answer) ? l.greetedCustomerId : null, YES.equals(l.answer) ? l.greetedContactId : null);
        }
        if (changed) wake();
        return Optional.of(v);
    }

    /** PC が止めた・候補を選んだ・閉じた。撮った 1 枚をすぐ捨てる。続いている最中なら iPad の頁も閉じる */
    public void close(UUID id) {
        synchronized (lock) {
            Lookup l = byId.get(id);
            if (l == null) return;
            shut(l, clock.instant());
        }
        wake();
    }

    /** PC の候補カードに並べる「いま撮った 1 枚」 */
    public Optional<byte[]> probePhoto(UUID id) {
        synchronized (lock) {
            Lookup l = byId.get(id);
            if (l == null || l.closed) return Optional.empty();
            sweep(l, clock.instant());
            return Optional.ofNullable(l.probe).map(byte[]::clone);
        }
    }

    /** 今メモリに持っている「撮った 1 枚」の数（試験用: 閉じた・時間が過ぎた後に 0 へ戻ることを確かめる） */
    int heldPhotos() {
        synchronized (lock) {
            return (int) byId.values().stream().filter(l -> l.probe != null || l.best != null).count();
        }
    }

    /** 候補の顔（この探索の候補に限る）。証明書から来た顔は顔の部分だけ・監査つき（{@link CounterFaceSearchService#photoOf}） */
    public Optional<byte[]> candidatePhoto(UUID id, long customerId, Long contactId, CurrentActor actor) {
        CounterFaceSearchService.Hit hit;
        synchronized (lock) {
            Lookup l = byId.get(id);
            if (l == null || l.closed || !FOUND.equals(l.stage)) return Optional.empty();
            hit = l.hits.stream().filter(h -> h.customerId() == customerId && Objects.equals(h.contactId(), contactId))
                    .findFirst().orElse(null);
        }
        return hit == null ? Optional.empty() : search.photoOf(hit, actor);
    }

    // ── iPad ─────────────────────────────────────────────

    /** いまこの iPad が出すべき探索（知らせた＝iPad に届いた、と PC に伝える） */
    public AgentView deliver(UUID deviceId) {
        boolean off = !active();
        boolean changed = false;
        AgentView v;
        synchronized (lock) {
            Lookup l = byId.get(currentByDevice.get(deviceId));
            if (l == null) return AgentView.none(off);
            Instant now = clock.instant();
            changed = sweep(l, now);
            if (l.ipadSeenAt == null && l.live()) {
                l.ipadSeenAt = now;
            }
            v = agentView(l);
        }
        if (changed) wake();
        return v;
    }

    /** iPad が知っている探索・段と、いまが違うか（違えば長い poll をすぐ返す） */
    public boolean changedFor(UUID deviceId, UUID knownId, String knownStage) {
        return changedFor(deviceId, knownId, knownStage, null);
    }

    /**
     * knownTag＝iPad が最後に受け取った {@link AgentView#tag()}。在れば段の代わりにそれで比べる
     * （名前が引っ込んだ・答えが入ったのも知らせる）。古い画面の iPad は送ってこないので段だけで比べる
     */
    public boolean changedFor(UUID deviceId, UUID knownId, String knownStage, String knownTag) {
        boolean swept;
        boolean differs;
        synchronized (lock) {
            Lookup l = byId.get(currentByDevice.get(deviceId));
            swept = l != null && sweep(l, clock.instant());
            UUID id = l == null ? null : l.id;
            String now = l == null ? null : knownTag != null ? agentView(l).tag() : l.stage;
            differs = !Objects.equals(id, knownId) || !Objects.equals(now, knownTag != null ? knownTag : knownStage);
        }
        if (swept) wake();
        return differs;
    }

    /** お客様が押した（はじめる・使わない・やめる）／カメラが開かなかった */
    public AgentView signal(UUID deviceId, UUID lookupId, String action, String detail) {
        AgentView v;
        synchronized (lock) {
            Lookup l = own(deviceId, lookupId);
            // PC が閉じた探索は、段が NO_SHOT のままでも iPad からは動かせない（閉じた後に撮り直さない・誰も受け取らない）
            if (l.closed) throw new LookupGoneException();
            Instant now = clock.instant();
            sweep(l, now);
            // 「もう一度」が通る間（撮れなかった直後・猶予のうち・枚数の頭打ち前）
            boolean retry = NO_SHOT.equals(l.stage) && l.endedAt != null
                    && !now.isAfter(l.endedAt.plus(RETRY_WINDOW)) && l.frames < MAX_FRAMES;
            switch (action == null ? "" : action) {
                case BEGIN -> {
                    if (!WAITING.equals(l.stage) && !retry) throw new LookupGoneException();
                    l.stage = ALIGNING;
                    l.alignStartedAt = now;
                    l.endedAt = null;
                    l.hint = null;
                    l.checks = null;
                    l.okStreak = 0;
                    l.engineFailures = 0;
                    dropBest(l);
                    java.util.Arrays.fill(l.tally, 0);
                    l.tallied = 0;
                    l.maxFace = 0;
                    // detail＝iPad が選んだ輪の位置と向きの角度だけ（例 LEFT.o90）。自動の判じ方が実機で合っているかを後で確かめる用
                    log.info("counter face lookup: begin (layout {})", safeDetail(detail));
                }
                case DECLINE -> {
                    if (!WAITING.equals(l.stage) && !ALIGNING.equals(l.stage) && !NO_SHOT.equals(l.stage)) throw new LookupGoneException();
                    end(l, DECLINED, now);
                }
                case GIVE_UP -> {
                    if (!ALIGNING.equals(l.stage)) throw new LookupGoneException();
                    end(l, NO_SHOT, now);
                }
                case CAMERA_FAILED -> {
                    // 「もう一度」はカメラを開いてから BEGIN を送るので、開けなかった知らせは NO_SHOT のまま届く
                    if (!WAITING.equals(l.stage) && !ALIGNING.equals(l.stage) && !retry) throw new LookupGoneException();
                    end(l, CAMERA_FAILED, now);
                    // detail は例外名だけ（NotAllowedError など）。原因を追えるようログにだけ残す
                    log.warn("counter face lookup: camera failed ({})", safeDetail(detail));
                }
                case CONFIRM, DENY -> {
                    // 名前を出した頁の答えだけ。一度答えたら変えない（二度押し・PC が閉じた後は受けない）
                    if (!FOUND.equals(l.stage) || !ONE.equals(l.result) || l.greeting == null || l.answer != null) throw new LookupGoneException();
                    l.answer = CONFIRM.equals(action) ? YES : NO;
                    // 🔴 顧客・類似度は書かない
                    log.info("counter face lookup: customer answered {}", l.answer);
                }
                default -> throw new IllegalArgumentException("不明な合図です");
            }
            v = agentView(l);
        }
        wake();
        return v;
    }

    /**
     * iPad の 1 枚。関所に通し、続けて {@link #OK_FRAMES} 枚通ったら、くっきりした方の 1 枚で探し始める。
     * AWS を呼ぶ間は lock を持たない（PC の読み取りを待たせない）
     */
    public FrameResult frame(UUID deviceId, UUID lookupId, byte[] jpeg) {
        if (jpeg == null || jpeg.length == 0) throw new IllegalArgumentException("写真が空です");
        if (jpeg.length > MAX_BYTES) throw new IllegalArgumentException("写真が大きすぎます");
        Lookup l;
        Instant window;
        boolean changed = false;
        FrameResult early = null;
        synchronized (lock) {
            l = own(deviceId, lookupId);
            Instant now = clock.instant();
            changed = sweep(l, now);
            if (l.closed || !ALIGNING.equals(l.stage)) {
                early = new FrameResult(l.stage, null, null);
            } else if (l.inspecting) {
                early = new FrameResult(l.stage, null, null);
            } else if (l.frames >= MAX_FRAMES) {
                end(l, NO_SHOT, now);
                changed = true;
                early = new FrameResult(l.stage, null, null);
            } else {
                l.inspecting = true;
                l.frames++;
            }
            window = l.alignStartedAt;
        }
        if (early != null) {
            if (changed) wake();
            return early;
        }

        FaceGate.Result gate = null;
        double face = 0, sharpness = 0;
        try {
            List<FaceInspector.SeenFace> seen = inspector.inspect(jpeg);
            gate = FaceGate.judge(seen, limits);
            if (seen != null) {
                var main = seen.stream().max(java.util.Comparator.comparingDouble(FaceInspector.SeenFace::height));
                face = main.map(FaceInspector.SeenFace::height).orElse(0d);
                sharpness = main.map(FaceInspector.SeenFace::sharpness).orElse(0d);
            }
        } catch (FaceMatcher.FaceEngineException e) {
            // 下で数える
        }

        FrameResult out;
        byte[] shot = null;
        boolean search = false;
        synchronized (lock) {
            l.inspecting = false;
            Instant now = clock.instant();
            if (!ALIGNING.equals(l.stage) || !Objects.equals(window, l.alignStartedAt)) {
                return new FrameResult(l.stage, null, null); // 見ている間に止まった・やり直した。この 1 枚は捨てる
            }
            if (gate == null) {
                l.okStreak = 0;
                dropBest(l);
                if (++l.engineFailures >= MAX_ENGINE_FAILURES) {
                    end(l, ERROR, now);
                    changed = true;
                }
                out = new FrameResult(l.stage, null, null);
            } else {
                l.engineFailures = 0;
                l.hint = gate.verdict().name();
                l.checks = gate.checks();
                l.tally[gate.verdict().ordinal()]++;
                l.tallied++;
                l.maxFace = Math.max(l.maxFace, face);
                l.okStreak = gate.ok() ? l.okStreak + 1 : 0;
                if (!gate.ok()) {
                    dropBest(l);
                } else if (l.best == null || sharpness >= l.bestSharpness) {
                    l.best = jpeg.clone();
                    l.bestSharpness = sharpness;
                }
                if (l.okStreak >= OK_FRAMES) {
                    l.probe = l.best;
                    shot = l.probe.clone();
                    dropBest(l);
                    logSummary(l, MATCHING, now);
                    l.probeAt = now;
                    l.stage = MATCHING;
                    changed = true;
                    search = true;
                }
                out = new FrameResult(l.stage, l.hint, l.checks);
            }
        }
        if (search) {
            byte[] picked = shot;
            executor.execute(() -> runSearch(l, picked));
        }
        if (changed) wake();
        return out;
    }

    private void runSearch(Lookup l, byte[] jpeg) {
        String stage;
        List<CounterFaceSearchService.Hit> hits = List.of();
        List<CounterFaceSearchService.Card> cards = List.of();
        try {
            hits = search.find(jpeg);
            cards = search.cards(hits);
            // カードにならなかった候補（探した直後に統合された等）は写真も出さない
            List<CounterFaceSearchService.Card> shown = cards;
            hits = hits.stream().filter(h -> shown.stream().anyMatch(c -> c.customerId() == h.customerId()
                    && Objects.equals(c.contactId(), h.contactId()))).toList();
            stage = cards.isEmpty() ? NOT_FOUND : FOUND;
        } catch (RuntimeException e) {
            log.warn("counter face lookup: search failed ({})", e.getClass().getSimpleName());
            stage = ERROR;
            hits = List.of();
            cards = List.of();
        }
        synchronized (lock) {
            if (!MATCHING.equals(l.stage)) return; // 探している間に PC が止めた
            Instant now = clock.instant();
            l.hits = hits;
            l.cards = cards;
            l.result = FOUND.equals(stage) ? (confident(cards) ? ONE : MANY) : NOT_FOUND.equals(stage) ? NONE : null;
            if (ONE.equals(l.result)) {
                CounterFaceSearchService.Card top = cards.get(0);
                l.greeting = greetingOf(top);
                l.greetedCustomerId = top.customerId();
                l.greetedContactId = top.contactId();
            }
            l.searchedAt = LocalDateTime.ofInstant(now, clock.getZone());
            end(l, stage, now);
        }
        wake();
    }

    // ── 長い poll の待ち手 ────────────────────────────────

    public void addWaiter(Runnable waiter) {
        waiters.add(waiter);
    }

    public void removeWaiter(Runnable waiter) {
        waiters.remove(waiter);
    }

    /** 🔴 lock の外で呼ぶ（待ち手は自分の gate を握ってからここへ読みに来る＝順序が逆だと固まる） */
    private void wake() {
        for (Runnable w : waiters) {
            try {
                w.run();
            } catch (RuntimeException e) {
                log.warn("counter face lookup: waiter failed ({})", e.getClass().getSimpleName());
            }
        }
    }

    // ── 掃除 ─────────────────────────────────────────────

    /** 時間切れを進め、古い探索と撮った 1 枚を捨てる */
    @Scheduled(fixedDelay = 20_000)
    public void purge() {
        boolean changed = false;
        synchronized (lock) {
            Instant now = clock.instant();
            List<UUID> dead = new ArrayList<>();
            for (Lookup l : byId.values()) {
                changed |= sweep(l, now);
                if (now.isAfter(l.startedAt.plus(KEEP))) dead.add(l.id);
            }
            for (UUID id : dead) {
                Lookup l = byId.remove(id);
                l.probe = null;
                dropBest(l);
                currentByDevice.remove(l.deviceId, id);
            }
        }
        if (changed) wake();
    }

    /** 段が変わったら true */
    private boolean sweep(Lookup l, Instant now) {
        if (l.probe != null && now.isAfter(l.probeAt.plus(PROBE_TTL))) l.probe = null;
        if (WAITING.equals(l.stage) && now.isAfter(l.startedAt.plus(INTRO_LIMIT))) {
            end(l, NO_SHOT, now);
            return true;
        }
        if (ALIGNING.equals(l.stage) && !l.inspecting
                && now.isAfter(l.alignStartedAt.plusSeconds(alignSeconds()).plus(ALIGN_GRACE))) {
            end(l, NO_SHOT, now);
            return true;
        }
        if (MATCHING.equals(l.stage) && now.isAfter(l.probeAt.plus(MATCH_LIMIT))) {
            end(l, ERROR, now);
            return true;
        }
        return false;
    }

    private static void dropBest(Lookup l) {
        l.best = null;
        l.bestSharpness = 0;
    }

    /** 数字だけの 1 行（枚数・判定ごとの回数・いちばん大きかった顔の高さの割合）。店で距離の線を決めるため */
    private static String summary(Lookup l) {
        StringBuilder sb = new StringBuilder("frames=").append(l.tallied);
        for (FaceGate.Verdict v : FaceGate.Verdict.values()) {
            if (l.tally[v.ordinal()] > 0) sb.append(' ').append(v).append('=').append(l.tally[v.ordinal()]);
        }
        return sb.append(" maxFace=").append(String.format(java.util.Locale.ROOT, "%.3f", l.maxFace)).toString();
    }

    /** 試験用 */
    String summaryOf(UUID id) {
        synchronized (lock) {
            return summary(byId.get(id));
        }
    }

    private void logSummary(Lookup l, String outcome, Instant now) {
        long ms = l.alignStartedAt == null ? 0 : Duration.between(l.alignStartedAt, now).toMillis();
        log.info("counter face lookup: scan end ({} {}ms {})", outcome, ms, summary(l));
    }

    private void end(Lookup l, String stage, Instant now) {
        if (ALIGNING.equals(l.stage)) logSummary(l, stage, now);
        dropBest(l);
        l.stage = stage;
        l.endedAt = now;
        l.hint = null;
        l.checks = null;
        l.okStreak = 0;
    }

    /** 続いていれば STOPPED にして、撮った 1 枚と候補を捨てる */
    private void shut(Lookup l, Instant now) {
        if (l.live()) end(l, STOPPED, now);
        l.closed = true;
        l.probe = null;
        l.hits = List.of();
        l.cards = List.of();
    }

    private Lookup own(UUID deviceId, UUID lookupId) {
        Lookup l = lookupId == null ? null : byId.get(lookupId);
        if (l == null || !l.deviceId.equals(deviceId) || !l.id.equals(currentByDevice.get(deviceId))) throw new LookupGoneException();
        return l;
    }

    private AgentView agentView(Lookup l) {
        CounterFaceSearchSettings.Value v = readSettings();
        // PC が閉じた（別の方を選んだ・止めた）後は名前を引っ込める。「はい」と答えた後の「確認できました」だけは残す
        Greeting g = l.closed && !YES.equals(l.answer) ? null : l.greeting;
        return new AgentView(false, l.id, l.stage, alignSeconds(v), cameraSide(v), l.result, g, l.answer);
    }

    // ── iPad に出す結果 ──────────────────────────────────

    /** 1 人に絞れたか: いちばん似ている方が {@link #CONFIDENT_AT} 以上で、2 人目と {@link #CONFIDENT_GAP} 以上離れている */
    static boolean confident(List<CounterFaceSearchService.Card> cards) {
        if (cards == null || cards.isEmpty()) return false;
        CounterFaceSearchService.Card top = cards.stream().max(java.util.Comparator.comparingDouble(CounterFaceSearchService.Card::similarity)).orElseThrow();
        if (top != cards.get(0) || top.similarity() < CONFIDENT_AT) return false;
        return cards.stream().filter(c -> c != top).allMatch(c -> top.similarity() - c.similarity() >= CONFIDENT_GAP);
    }

    static Greeting greetingOf(CounterFaceSearchService.Card c) {
        String full = c.contactId() != null ? first(c.contactName(), c.name()) : c.corporate() ? null : c.name();
        String plate = c.cars() == null ? null : c.cars().stream().map(com.scrapmetalrecycling.dto.PlateHistoryEntry::getPlateNo)
                .map(CounterFaceLookupService::plateTail).filter(Objects::nonNull).findFirst().orElse(null);
        return new Greeting(familyName(full), c.lastVisit(), plate);
    }

    /** 名字だけ: 空白（半角・全角）で分けた最初の語。分けられない名前は出さない（どこまでが名字か分からない） */
    static String familyName(String full) {
        if (full == null) return null;
        String[] parts = full.strip().split("[\\s\u3000]+");
        return parts.length >= 2 && !parts[0].isEmpty() ? parts[0] : null;
    }

    /** 車番の数字の下 2 桁（数字が無ければ null） */
    static String plateTail(String plateNo) {
        if (plateNo == null) return null;
        String d = java.text.Normalizer.normalize(plateNo, java.text.Normalizer.Form.NFKC).replaceAll("[^0-9]", "");
        if (d.isEmpty()) return null;
        return d.length() <= 2 ? d : d.substring(d.length() - 2);
    }

    private static String first(String a, String b) {
        return a != null && !a.isBlank() ? a : b;
    }

    /** 設定が読めなければ null（既定で続ける・探索は止めない） */
    private CounterFaceSearchSettings.Value readSettings() {
        try {
            return settings.read();
        } catch (RuntimeException e) {
            return null;
        }
    }

    private int alignSeconds() {
        return alignSeconds(readSettings());
    }

    private static int alignSeconds(CounterFaceSearchSettings.Value v) {
        if (v == null) return CounterFaceSearchSettings.ALIGN_DEFAULT;
        return Math.max(CounterFaceSearchSettings.ALIGN_MIN, Math.min(CounterFaceSearchSettings.ALIGN_MAX, v.lookupAlignSeconds()));
    }

    /** 読めない・知らない値は AUTO（iPad が向きから判じ、判じられなければ真ん中＝今までの頁） */
    private static String cameraSide(CounterFaceSearchSettings.Value v) {
        String s = v == null ? null : v.lookupCameraSide();
        return s != null && CounterFaceSearchSettings.CAMERA_SIDES.contains(s) ? s : CounterFaceSearchSettings.CAMERA_DEFAULT;
    }

    private static String safeDetail(String detail) {
        if (detail == null) return "-";
        String s = detail.replaceAll("[^A-Za-z0-9_.-]", "");
        return s.isEmpty() ? "-" : s.substring(0, Math.min(40, s.length()));
    }
}
