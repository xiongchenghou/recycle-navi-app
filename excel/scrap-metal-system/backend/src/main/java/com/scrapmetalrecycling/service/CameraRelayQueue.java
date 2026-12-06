package com.scrapmetalrecycling.service;

import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.async.DeferredResult;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 管理員 → 店内の camera-agent への命令の列（大王 11-11 問答卡「自家の程序が外へ繋ぐ・全部自家の接口」）。<b>メモリだけ</b>。
 *
 * <p>NVR は店内 LAN にしか居ないので、事務所 Windows の camera-agent が長ポーリングで命令を取り（{@code SENT}）、
 * NVR の HTTP API で実行して結果を返す（{@code DONE}/{@code FAILED}）。路由器の口は開けない・第三方の遠隔ソフトは入れない。</p>
 *
 * <p>🔴 画像は<b>中継するだけで保存しない</b>（大王 11-11 問答卡「中转但不存」）: 結果の JPEG はこの列の中のメモリにだけ置き、
 * {@link #KEEP} を過ぎた命令ごと忘れる。盤・DB・S3 へ書く口はこのクラスに無い。正式な伝票の写真は従来どおり店内の盤だけ。</p>
 *
 * <p>命令は<b>白名単</b>（{@link #COMMANDS}）。NVR の設定を<b>書く</b>命令は持たない —— 読むのは {@code READ_CONFIG} の
 * {@link #CONFIG_NAMES} だけ。代理の側も同じ白名単を持つ（片方が漏れても NVR の設定は変わらない）。</p>
 */
@Component
public class CameraRelayQueue {
    /** 4K の抓拍は NVR で約 2 秒。長ポーリングの繋ぎ直しを含めても 30 秒あれば返る */
    public static final Duration ANSWER_WITHIN = Duration.ofSeconds(30);
    /** 結果（画像を含む）を覚えておく時間。過ぎたら命令ごと忘れる */
    public static final Duration KEEP = Duration.ofMinutes(5);
    public static final long AGENT_WAIT_MS = 20_000;
    /** 4K の JPEG は実測約 2.6MB。EC2 の nginx（client_max_body_size 10M・DEPLOY.md）より下の 9MB で切る —— 上だと nginx の 413 が先に出て理由が読めない */
    public static final int MAX_IMAGE_BYTES = 9 * 1024 * 1024;
    public static final int MAX_DETAIL = 4000;
    /** 要求が無くても片付ける間隔。画像は最長 {@link #KEEP} ＋ これだけ残る */
    public static final long SWEEP_MS = 10_000;

    /**
     * SNAPSHOT＝静止画を 1 枚・GOTO_PRESET＝預置点へ・READ_CONFIG＝設定を読むだけ・PING＝代理と NVR が生きているか。
     * PTZ_MOVE＝向きを短く回して必ず止める・SET_PRESET＝今の向きを預置点に保存する（大王 11-28 問答卡
     * 「2・6 号を一番読める角度に調べて固定・没车 5 分で戻す」）。代理（relay.py）も同じ白名単を独立に持つ。
     */
    public static final Set<String> COMMANDS = Set.of("SNAPSHOT", "GOTO_PRESET", "PTZ_MOVE", "SET_PRESET", "READ_CONFIG", "PING");
    /** PTZ_MOVE の arg「向き:ミリ秒」。向きは大華 ptz.cgi の code・100〜3000ms（代理 nvr.MOVE_CODES と同じ） */
    static final java.util.regex.Pattern MOVE_ARG =
            java.util.regex.Pattern.compile("(Up|Down|Left|Right|ZoomTele|ZoomWide):([1-9][0-9]{2,3})");
    /**
     * 開単の画面の「看车牌」（{@link YardPlateLookService}）。管理員の {@code /camera/relay} からは出せない（{@link #COMMANDS} に入れない）。
     * 通道は代理の設定（{@code CAMERA_LOOK}）が決める。画像はこの列を通らない（{@code /camera-agent/look-frame}）。
     */
    public static final String LOOK = "PLATE_LOOK";
    /** 抓拍の解像度を調べるための 2 表だけ（大王 11-11 卡答③「先只读查」）。書き込みは持たない */
    public static final Set<String> CONFIG_NAMES = Set.of("Snap", "Encode");

    public enum Status { PENDING, SENT, DONE, FAILED, TIMEOUT }

    /** {@code arg}: GOTO_PRESET・SET_PRESET は預置点の番号・PTZ_MOVE は「向き:ミリ秒」・READ_CONFIG は表の名前・他は null */
    public record Command(UUID id, String command, Integer channel, String arg, Instant issuedAt, String issuedBy,
                          Status status, String detail, boolean hasImage) {}

    /** 代理への応答。仕事が無ければ {@code command} は null */
    public record AgentWork(Command command) {}

    public static class BusyException extends RuntimeException {
        public BusyException() { super("BUSY"); }
    }

    private final Clock clock;
    private final Map<UUID, Command> commands = new ConcurrentHashMap<>();
    private final Map<UUID, byte[]> images = new ConcurrentHashMap<>();
    /** 出した順。同じ瞬間（同じミリ秒）に出た命令も、先に出したほうを先に渡す */
    private final Map<UUID, Long> order = new ConcurrentHashMap<>();
    private long issued;
    private final CopyOnWriteArrayList<Runnable> agentWaiters = new CopyOnWriteArrayList<>();
    private volatile Instant agentSeenAt;

    public CameraRelayQueue() {
        this(Clock.systemUTC());
    }

    CameraRelayQueue(Clock clock) {
        this.clock = clock;
    }

    /** 形の検査。通らなければ IllegalArgumentException（画面へは 400） */
    public static void validate(String command, Integer channel, String arg) {
        if (command == null || !COMMANDS.contains(command)) throw new IllegalArgumentException("command");
        boolean needsChannel = !"PING".equals(command);
        if (needsChannel && (channel == null || channel < 1 || channel > 8)) throw new IllegalArgumentException("channel");
        switch (command) {
            case "GOTO_PRESET", "SET_PRESET" -> {
                if (arg == null || !arg.matches("[1-9]|1[0-6]")) throw new IllegalArgumentException("arg");
            }
            case "PTZ_MOVE" -> {
                var m = arg == null ? null : MOVE_ARG.matcher(arg);
                if (m == null || !m.matches() || Integer.parseInt(m.group(2)) > 3000) throw new IllegalArgumentException("arg");
            }
            case "READ_CONFIG" -> {
                if (arg == null || !CONFIG_NAMES.contains(arg)) throw new IllegalArgumentException("arg");
            }
            default -> {
                if (arg != null) throw new IllegalArgumentException("arg");
            }
        }
    }

    /** 同時に 1 本だけ（前の答えが出るか期限が切れるまで次は受けない） */
    public synchronized Command issue(String command, Integer channel, String arg, String issuedBy) {
        validate(command, channel, arg);
        Instant now = clock.instant();
        retireOld(now);
        boolean busy = commands.values().stream().filter(c -> !LOOK.equals(c.command()))
                .anyMatch(c -> c.status() == Status.PENDING || c.status() == Status.SENT);
        if (busy) throw new BusyException();
        return put(new Command(UUID.randomUUID(), command, "PING".equals(command) ? null : channel, arg, now, issuedBy,
                Status.PENDING, null, false));
    }

    /** 「看车牌」を 1 回出す。管理員の命令とは互いに止めない。まだ取られていない前の「看车牌」は取り消す（古い絵を撮らせない） */
    public synchronized Command issueLook(String issuedBy) {
        return issueLook(issuedBy, null);
    }

    /** @param cameras 撮る通道（{@code app.yard.look.cameras}）。null＝代理の CAMERA_LOOK に任せる */
    public synchronized Command issueLook(String issuedBy, String cameras) {
        Instant now = clock.instant();
        retireOld(now);
        commands.replaceAll((id, c) -> LOOK.equals(c.command()) && c.status() == Status.PENDING
                ? with(c, Status.TIMEOUT, null, false) : c);
        return put(new Command(UUID.randomUUID(), LOOK, null, cameras, now, issuedBy, Status.PENDING, null, false));
    }

    private Command put(Command c) {
        commands.put(c.id(), c);
        order.put(c.id(), ++issued);
        for (Runnable w : agentWaiters) w.run();
        return c;
    }

    public synchronized Optional<Command> status(UUID id) {
        retireOld(clock.instant());
        return Optional.ofNullable(commands.get(id));
    }

    /** 画像は {@code DONE} の SNAPSHOT にだけ在る */
    public synchronized Optional<byte[]> image(UUID id) {
        retireOld(clock.instant());
        Command c = commands.get(id);
        if (c == null || c.status() != Status.DONE) return Optional.empty();
        return Optional.ofNullable(images.get(id));
    }

    /**
     * 代理が結果を返す。もう {@code TIMEOUT} にした命令の結果は捨てる。
     * {@code image} は SNAPSHOT の成功のときだけ受け取り、JPEG の頭でなければ失敗として扱う。
     */
    public synchronized boolean complete(UUID id, boolean ok, String detail, byte[] image) {
        retireOld(clock.instant());
        Command c = commands.get(id);
        if (c == null || c.status() != Status.SENT) return false;
        if (image != null) {
            if (!ok || !"SNAPSHOT".equals(c.command())) return false;
            if (image.length > MAX_IMAGE_BYTES || !isJpeg(image)) {
                commands.put(id, with(c, Status.FAILED, "JPEG ではない／大きすぎる画像を受け取りました", false));
                return true;
            }
            images.put(id, image);
            commands.put(id, with(c, Status.DONE, detail, true));
            return true;
        }
        if (ok && "SNAPSHOT".equals(c.command())) {
            // 画像なしの成功は成功ではない（画面に「撮れた」と言わせない）
            commands.put(id, with(c, Status.FAILED, "画像が届きませんでした", false));
            return true;
        }
        commands.put(id, with(c, ok ? Status.DONE : Status.FAILED, detail, false));
        return true;
    }

    /** 代理の長ポーリング。PENDING を 1 本 SENT にして渡す */
    public DeferredResult<ResponseEntity<AgentWork>> awaitWork() {
        agentSeenAt = clock.instant();
        DeferredResult<ResponseEntity<AgentWork>> deferred =
                new DeferredResult<>(AGENT_WAIT_MS, ResponseEntity.ok(new AgentWork(null)));
        Runnable waiter = () -> {
            if (deferred.isSetOrExpired()) return;
            take().ifPresent(c -> deferred.setResult(ResponseEntity.ok(new AgentWork(c))));
        };
        deferred.onCompletion(() -> agentWaiters.remove(waiter));
        agentWaiters.add(waiter);
        waiter.run();
        return deferred;
    }

    /** 代理が最後に取りに来た時刻（一度も来ていなければ null） */
    public Instant agentSeenAt() {
        return agentSeenAt;
    }

    /**
     * 要求が来なくても期限で忘れる（代理が画像を返した後に止まり、管理員も見に来ない場合でも 5 分＋この間隔で消える）。
     * 片付けを要求の流れだけに頼ると、最後の画像が後端の再起動まで残る。
     */
    @Scheduled(fixedDelay = SWEEP_MS, initialDelay = SWEEP_MS)
    public synchronized void sweep() {
        retireOld(clock.instant());
    }

    /** 試験用: いまメモリに在る画像の枚数（{@link #image} は読むたびに片付けるので、それでは見えない） */
    synchronized int heldImages() {
        return images.size();
    }

    synchronized Optional<Command> take() {
        retireOld(clock.instant());
        Optional<Command> next = commands.values().stream()
                .filter(c -> c.status() == Status.PENDING)
                .min(java.util.Comparator.comparing(Command::issuedAt).thenComparing(c -> order.getOrDefault(c.id(), Long.MAX_VALUE)));
        next.ifPresent(c -> commands.put(c.id(), with(c, Status.SENT, null, false)));
        return next.map(c -> commands.get(c.id()));
    }

    private void retireOld(Instant now) {
        commands.replaceAll((id, c) -> (c.status() == Status.PENDING || c.status() == Status.SENT)
                && Duration.between(c.issuedAt(), now).compareTo(ANSWER_WITHIN) > 0 ? with(c, Status.TIMEOUT, null, false) : c);
        commands.values().removeIf(c -> Duration.between(c.issuedAt(), now).compareTo(KEEP) > 0);
        images.keySet().retainAll(commands.keySet());
        order.keySet().retainAll(commands.keySet());
    }

    static boolean isJpeg(byte[] b) {
        return b.length >= 3 && (b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8 && (b[2] & 0xff) == 0xff;
    }

    private static Command with(Command c, Status s, String detail, boolean hasImage) {
        String d = detail == null ? c.detail() : (detail.length() <= MAX_DETAIL ? detail : detail.substring(0, MAX_DETAIL));
        return new Command(c.id(), c.command(), c.channel(), c.arg(), c.issuedAt(), c.issuedBy(), s, d, hasImage);
    }
}
