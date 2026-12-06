package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.CounterScreenRepository;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 受付 OCR 端末の画面を PC へ映す（大王 2026-10-16）。端末が rrweb の束を書き、PC が読んで再生する。
 *
 * <p>生中継と録画の回放は同じ行を読む。保存は {@link #RETENTION_HOURS} 時間（大王裁定）で、毎時消す。
 * 画面には証件の氏名・住所が映るので、回放は ADMIN だけ（Controller の {@code @RequireRole}）。</p>
 *
 * <p>録画には開関と容量の予約がある（大王 2026-10-16）。🔴 <b>開関が止めるのは録画だけで、生中継は止めない</b>
 * （大王裁定 2026-10-16「关掉录像时实时画面照常，只停录像」）。管理者が止めたときも満杯のときも同じ扱いで、
 * 束を live_only で置き、使用量にも回放にも数えず {@link #LIVE_ONLY_KEEP_SECONDS} 秒で消す。営業は止めない。
 * 開け直す・削除で空けば自然に録画へ戻る。</p>
 */
@Slf4j
@Service
public class CounterScreenService {

    /** 大王裁定 2026-10-16「録画は 48 時間」（当初の 7 日から短縮） */
    public static final int RETENTION_HOURS = 48;
    /** この割合で PC に「過去の録画を削除して」と出す（大王裁定 90%） */
    static final int WARN_PERCENT = 90;
    /** 容量の上限に置ける範囲（100MB〜100GB）。移行の CHECK と同じ */
    static final long MIN_QUOTA_BYTES = 100L * 1024 * 1024;
    static final long MAX_QUOTA_BYTES = 100L * 1024 * 1024 * 1024;
    /** 一括削除でも残す直近の幅。生中継が絵を出すのに要る最後の全体スナップショット（2 分ごと）を残すため */
    static final int PURGE_KEEP_RECENT_SECONDS = 180;
    /** 使用量の SUM を毎束で走らせない。この間は受け取った分を足し込む */
    static final long USAGE_CACHE_MILLIS = 30_000;
    /** 録っていない間の生中継用の束を置いておく長さ（途中から観る人の全体スナップショット 2 分ごと＋余裕） */
    static final int LIVE_ONLY_KEEP_SECONDS = 300;
    private long lastLiveOnlySweepMillis;
    /** 1 束の上限（gzip 後）。全体スナップショットでも通常は 100KB 前後 */
    static final int MAX_PAYLOAD_BYTES = 3 * 1024 * 1024;
    /** これより前に届いた端末は「映っていない」 */
    static final int ACTIVE_SECONDS = 90;
    static final int LIVE_BATCH_LIMIT = 300;
    static final long MAX_REPLAY_WINDOW_MS = 2 * 60 * 60 * 1000L;
    static final int REPLAY_BATCH_LIMIT = 10_000;

    private final CounterScreenRepository repo;
    private final Clock clock;
    private long cachedUsedBytes = -1;
    private long cachedAtMillis;
    /** 生中継を長ポーリングで待っている PC（端末ごと）。束が届いたら起こす（大王 2026-10-18 提速） */
    private final ConcurrentHashMap<UUID, Set<Runnable>> liveWaiters = new ConcurrentHashMap<>();

    // 構築子が 2 つあるので Spring に使う方を明示する（無いと起動時に No default constructor found）
    @Autowired
    public CounterScreenService(CounterScreenRepository repo) {
        this(repo, Clock.system(JstBusinessDate.ZONE));
    }

    CounterScreenService(CounterScreenRepository repo, Clock clock) {
        this.repo = repo;
        this.clock = clock;
    }

    public record ChunkIn(UUID pageId, Integer seq, Boolean hasFullSnapshot, Long firstTs, Long lastTs,
                          String encoding, String payload) { }

    /** PC へ返す形。payload は保存したままの gzip を base64 にしたもの */
    public record ChunkOut(long id, UUID pageId, int seq, boolean hasFullSnapshot, long firstTs, long lastTs,
                           String encoding, String payload) { }

    public record LiveOut(List<ChunkOut> chunks, LocalDateTime lastReceivedAt) { }

    /** 録画の状態。RECORDING＝録っている／DISABLED＝管理者が録画を止めた（生中継は続く）／FULL＝容量の上限で止まった（同） */
    public enum State { RECORDING, DISABLED, FULL }

    /**
     * 端末へ返す答え。record=false なら端末は録るのも送るのもやめ、しばらくして config を聞き直す。
     * 生中継は止めない裁定なので、今は常に true（後端が古い端末へ「止めよ」と言える口は残す）
     */
    public record AgentDirective(boolean record, State state) { }

    /** PC の横幅と設定画面へ返す形。warn は 90% 以上 */
    public record StatusOut(State state, boolean enabled, long usedBytes, long quotaBytes, int percent, boolean warn,
                            int retentionHours, LocalDateTime lastPurgedAt, String lastPurgedBy, Long lastPurgedBytes) { }

    public record SettingsIn(Boolean enabled, Long quotaBytes) { }

    public record PurgeOut(long deletedBytes, StatusOut status) { }

    /** 端末が録り始める前・止まっている間に聞く。止めた・満杯でも生中継のために送らせる（record=true） */
    public AgentDirective directive() {
        return new AgentDirective(true, state(repo.settings(), usedBytes()));
    }

    /** 録っていない間（止めた・満杯）だけ 1 分に 1 回、生中継用の古い束を消す */
    private void sweepLiveOnly() {
        long t = clock.millis();
        synchronized (this) {
            if (t - lastLiveOnlySweepMillis < 60_000) {
                return;
            }
            lastLiveOnlySweepMillis = t;
        }
        repo.deleteLiveOnlyBefore(now().minusSeconds(LIVE_ONLY_KEEP_SECONDS));
    }

    public AgentDirective append(UUID deviceId, String deviceName, ChunkIn in) {
        if (in == null || in.pageId() == null || in.seq() == null || in.seq() < 0 || in.payload() == null
                || in.firstTs() == null || in.lastTs() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "画面の束が不完全です");
        }
        String encoding = in.encoding() == null ? "identity" : in.encoding();
        if (!encoding.equals("gzip") && !encoding.equals("identity")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "encoding が不正です");
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(in.payload());
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "payload が base64 ではありません");
        }
        if (bytes.length == 0 || bytes.length > MAX_PAYLOAD_BYTES) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "画面の束が大きすぎます");
        }
        CounterScreenRepository.Settings settings = repo.settings();
        State st = state(settings, usedBytes());
        // 止めた・満杯 → 生中継のためだけに置く（使用量にも回放にも数えない）
        boolean liveOnly = st != State.RECORDING;
        int n = repo.insert(deviceId, deviceName, in.pageId(), in.seq(), Boolean.TRUE.equals(in.hasFullSnapshot()),
                in.firstTs(), in.lastTs(), encoding, bytes, liveOnly, now());
        if (liveOnly) {
            sweepLiveOnly();
        } else if (n > 0) {
            addUsage(bytes.length);
        }
        // 録画を止めていても生中継は続く（大王裁定 2026-10-16）ので、live_only の束でも起こす。
        // insert は自動 commit（このメソッドは @Transactional ではない）なので、起きた側の SELECT に見える
        if (n > 0) notifyLiveWaiters(deviceId);
        return new AgentDirective(true, st);
    }

    public StatusOut status() {
        return statusOf(repo.settings(), usedBytes());
    }

    /** 管理者が開関と容量を変える。{@code by} は requireAdmin で引き直した今の操作員の login_code */
    public StatusOut updateSettings(SettingsIn in, String by) {
        if (in == null || in.enabled() == null || in.quotaBytes() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "録画の設定が不完全です");
        }
        if (in.quotaBytes() < MIN_QUOTA_BYTES || in.quotaBytes() > MAX_QUOTA_BYTES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "容量は 0.1GB〜100GB の範囲で指定してください");
        }
        repo.updateSettings(in.enabled(), in.quotaBytes(), by, now());
        return status();
    }

    /**
     * 管理者の一押しで過去の録画を消す。直近 {@link #PURGE_KEEP_RECENT_SECONDS} 秒だけは残す
     * （いま映っている端末の生中継が絵を失わないように）。回放の控えは消さない。
     */
    @Transactional
    public PurgeOut purgeNow(String by) {
        long deleted = repo.deleteReceivedBeforeReturningBytes(now().minusSeconds(PURGE_KEEP_RECENT_SECONDS));
        repo.recordPurge(by, now(), deleted);
        invalidateUsage();
        log.info("counter screen manual purge by {}: {} bytes", by, deleted);
        return new PurgeOut(deleted, status());
    }

    public List<CounterScreenRepository.ActiveDevice> activeDevices() {
        return repo.activeSince(now().minusSeconds(ACTIVE_SECONDS));
    }

    /**
     * 生中継。{@code afterId} が null なら最新の頁の最後の全体スナップショットから（途中から観ても絵が出る）、
     * あればそれより後の束だけ。頁が変わった束も返す —— PC 側は pageId が変わったら再生を作り直す。
     */
    public LiveOut live(UUID deviceId, Long afterId) {
        List<CounterScreenRepository.Chunk> rows;
        if (afterId == null) {
            rows = repo.latestFullSnapshotId(deviceId)
                    .map(id -> repo.fromId(deviceId, id, LIVE_BATCH_LIMIT))
                    .orElse(List.of());
        } else {
            rows = repo.fromId(deviceId, afterId + 1, LIVE_BATCH_LIMIT);
        }
        LocalDateTime last = rows.isEmpty() ? null : rows.get(rows.size() - 1).receivedAt();
        return new LiveOut(rows.stream().map(CounterScreenService::out).toList(), last);
    }

    /** 生中継の待ち手を登録する。登録と除去は compute の中で行い、空集合を消す瞬間の登録を取りこぼさない */
    public void addLiveWaiter(UUID deviceId, Runnable waiter) {
        liveWaiters.compute(deviceId, (k, set) -> {
            Set<Runnable> s = set == null ? ConcurrentHashMap.newKeySet() : set;
            s.add(waiter);
            return s;
        });
    }

    public void removeLiveWaiter(UUID deviceId, Runnable waiter) {
        liveWaiters.computeIfPresent(deviceId, (k, set) -> {
            set.remove(waiter);
            return set.isEmpty() ? null : set;
        });
    }

    /** 束を受けた端末を観ている PC を起こす。待ち手の失敗は端末の送信を落とさない（画面中継は業務ではない） */
    private void notifyLiveWaiters(UUID deviceId) {
        Set<Runnable> set = liveWaiters.get(deviceId);
        if (set == null) return;
        for (Runnable w : List.copyOf(set)) {
            try {
                w.run();
            } catch (RuntimeException e) {
                log.debug("counter screen live waiter failed: {}", e.toString());
            }
        }
    }

    public List<CounterScreenRepository.PageSummary> recordings(LocalDate date) {
        LocalDateTime from = date.atStartOfDay();
        return repo.pagesBetween(from, from.plusDays(1));
    }

    /**
     * 録画の回放。証件の内容を見る行為なので、<b>先に控えを DB へ書き、書けなければ返さない</b>。
     * {@code viewer} は Controller が {@code requireAdmin} で引き直した<b>今の</b>操作員（JWT の役割の写しではない）。
     */
    @Transactional
    public List<ChunkOut> recording(UUID pageId, long fromTs, long toTs, CurrentActor viewer) {
        if (viewer == null) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "回放には有効な管理者の認証が必要です");
        }
        if (toTs < fromTs || toTs - fromTs > MAX_REPLAY_WINDOW_MS) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "回放の範囲は 2 時間までです");
        }
        repo.insertReplayAudit(pageId, fromTs, toTs, viewer.operatorId(), viewer.loginCode(), viewer.name(), now());
        return repo.pageWindow(pageId, fromTs, toTs, REPLAY_BATCH_LIMIT).stream().map(CounterScreenService::out).toList();
    }

    /** 毎時 20 分（JST）に 48 時間を過ぎた束を消す。毎晩だと最長 72 時間近く残ってしまう */
    @Scheduled(cron = "0 20 * * * *", zone = "Asia/Tokyo")
    public void purgeExpired() {
        repo.deleteLiveOnlyBefore(now().minusSeconds(LIVE_ONLY_KEEP_SECONDS));
        int n = repo.deleteReceivedBefore(now().minusHours(RETENTION_HOURS));
        if (n > 0) {
            invalidateUsage();
            log.info("counter screen purge: deleted {} chunks older than {} hours", n, RETENTION_HOURS);
        }
    }

    static State state(CounterScreenRepository.Settings s, long used) {
        if (!s.enabled()) {
            return State.DISABLED;
        }
        return used >= s.quotaBytes() ? State.FULL : State.RECORDING;
    }

    private StatusOut statusOf(CounterScreenRepository.Settings s, long used) {
        int percent = s.quotaBytes() <= 0 ? 100 : (int) Math.min(100, used * 100 / s.quotaBytes());
        return new StatusOut(state(s, used), s.enabled(), used, s.quotaBytes(), percent, percent >= WARN_PERCENT,
                RETENTION_HOURS, s.lastPurgedAt(), s.lastPurgedBy(), s.lastPurgedBytes());
    }

    private synchronized long usedBytes() {
        long t = clock.millis();
        if (cachedUsedBytes < 0 || t - cachedAtMillis >= USAGE_CACHE_MILLIS) {
            cachedUsedBytes = repo.usedBytes();
            cachedAtMillis = t;
        }
        return cachedUsedBytes;
    }

    private synchronized void addUsage(long bytes) {
        if (cachedUsedBytes >= 0) {
            cachedUsedBytes += bytes;
        }
    }

    private synchronized void invalidateUsage() {
        cachedUsedBytes = -1;
    }

    private LocalDateTime now() {
        return LocalDateTime.now(clock);
    }

    private static ChunkOut out(CounterScreenRepository.Chunk c) {
        return new ChunkOut(c.id(), c.pageId(), c.seq(), c.hasFullSnapshot(), c.firstTs(), c.lastTs(),
                c.encoding(), Base64.getEncoder().encodeToString(c.payload()));
    }
}
