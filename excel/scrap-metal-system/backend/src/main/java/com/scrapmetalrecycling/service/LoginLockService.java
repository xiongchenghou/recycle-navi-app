package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.LoginAttemptRecord;
import com.scrapmetalrecycling.mapper.LoginAttemptMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * ログイン（ID＋パスワード）の締め出し（大王 2026-11-16 問答卡「全按推荐」・登録頁改版草稿②）。
 *
 * <ul>
 *   <li><b>端末ごと</b>: 同じ端末で同じ ID を 5 回まちがえたら、<b>その端末だけ</b> 15 分止める。
 *       別の端末の本人は止めない（以前は ID ごと止めていたので、誰かが別の所で 5 回打てば
 *       店の本人まで締め出された）。</li>
 *   <li><b>ID ごと</b>: 端末を替えながら試されても、同じ ID が全体で 20 回まちがえたら
 *       ID ごと 15 分止める（端末の目印は利用者側が作るので、作り直せば数え直せてしまう）。</li>
 *   <li><b>管理者の解除</b>: 操作員管理から 1 手で両方を解く（{@link #unlock}）。</li>
 * </ul>
 *
 * <p>表は既存の {@code auth_login_attempts}（V83）をそのまま使う。生の ID も端末の目印も保存せず、
 * 鍵は SHA-256 の摘要だけ（{@link LoginAttemptService#hashKey}）。端末の鍵は ID から逆に引けないので、
 * 次の 4 種の行を置く:</p>
 * <pre>
 *   login-acct:{id}                     … ID 全体の失敗回数（20 回で錠）
 *   login-dev:{世代}:{id}:{端末}         … 端末ごとの失敗回数（5 回で錠）
 *   login-gen:{id}                      … 世代。管理者が解除するたびに 1 つ進み、古い世代の端末の行は数えなくなる
 *   login-flag:{id}                     … 「どこかの端末で締め出されている」目印（管理画面の表示用）
 * </pre>
 *
 * <p>どの行も 1 時間触られなければ {@link LoginAttemptService#cleanupExpired} が消す（既存のまま）。
 * 世代の行が消えると世代は 1 に戻るが、その頃には古い世代の端末ロック（15 分）は切れている。</p>
 */
@Service
@Slf4j
public class LoginLockService {

    public static final int DEVICE_MAX_ATTEMPTS = 5;
    public static final int ACCOUNT_MAX_ATTEMPTS = 20;
    public static final long LOCK_MINUTES = 15;
    private static final long RETENTION_HOURS = 1;

    /** 前端が作る端末の目印（crypto.randomUUID 等）。形が合わなければ使わず IP へ落とす */
    private static final Pattern DEVICE_ID = Pattern.compile("^[A-Za-z0-9_-]{8,64}$");

    public enum Scope { DEVICE, ACCOUNT }

    /** 止まっているか。止まっていなければ {@code scope == null} */
    public record Gate(Scope scope, long retryAfterSeconds) {
        public boolean blocked() {
            return scope != null;
        }
    }

    /** 失敗を数えた結果。{@code lockedNow} ならこの失敗で錠が下りた */
    public record Failure(boolean lockedNow, Scope scope, long retryAfterSeconds, int remainingOnDevice) {
    }

    private final LoginAttemptMapper mapper;
    private final Clock clock;

    @Autowired
    public LoginLockService(LoginAttemptMapper mapper) {
        this(mapper, Clock.systemDefaultZone());
    }

    public LoginLockService(LoginAttemptMapper mapper, Clock clock) {
        this.mapper = mapper;
        this.clock = clock;
    }

    /**
     * 端末の目印。前端が送る {@code deviceId} を優先し、無い（旧い画面）・形が違うときは接続元 IP。
     * 店の中は全端末が同じ出口 IP なので、IP だけでは端末を分けられない —— だから目印を送らせる。
     */
    public static String deviceKeyOf(String deviceId, String clientIp) {
        if (deviceId != null && DEVICE_ID.matcher(deviceId).matches()) return "d:" + deviceId;
        return "ip:" + (clientIp == null ? "" : clientIp);
    }

    public Gate check(String loginCode, String deviceKey) {
        LocalDateTime now = LocalDateTime.now(clock);
        long account = remainingSeconds(mapper.findByKeyHash(hash(accountKey(loginCode))), now);
        if (account > 0) return new Gate(Scope.ACCOUNT, account);
        long device = remainingSeconds(mapper.findByKeyHash(hash(deviceKey(loginCode, deviceKey))), now);
        if (device > 0) return new Gate(Scope.DEVICE, device);
        return new Gate(null, 0);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Failure recordFailure(String loginCode, String deviceKey) {
        LocalDateTime now = LocalDateTime.now(clock);
        LocalDateTime stale = now.minusHours(RETENTION_HOURS);
        LocalDateTime lockUntil = now.plusMinutes(LOCK_MINUTES);

        String accountHash = hash(accountKey(loginCode));
        mapper.recordFailure(accountHash, now, stale, lockUntil, ACCOUNT_MAX_ATTEMPTS);
        String deviceHash = hash(deviceKey(loginCode, deviceKey));
        mapper.recordFailure(deviceHash, now, stale, lockUntil, DEVICE_MAX_ATTEMPTS);

        long account = remainingSeconds(mapper.findByKeyHash(accountHash), now);
        LoginAttemptRecord dev = mapper.findByKeyHash(deviceHash);
        long device = remainingSeconds(dev, now);
        if (account > 0 || device > 0) {
            mapper.raiseLockFlag(hash(flagKey(loginCode)), now, now.plusSeconds(Math.max(account, device)));
            Scope scope = account > 0 ? Scope.ACCOUNT : Scope.DEVICE;
            log.warn("ログイン締め出し: scope={} key={}..., {}分間", scope,
                    (scope == Scope.ACCOUNT ? accountHash : deviceHash).substring(0, 12), LOCK_MINUTES);
            return new Failure(true, scope, Math.max(account, device), 0);
        }
        int used = dev == null || dev.getFailureCount() == null ? 1 : dev.getFailureCount();
        return new Failure(false, null, 0, Math.max(0, DEVICE_MAX_ATTEMPTS - used));
    }

    /** 成功したら<b>その端末の</b>回数だけ消す。ID 全体の回数は 1 時間で自然に消える（本人の成功で攻撃者の枠を戻さない） */
    public void recordSuccess(String loginCode, String deviceKey) {
        mapper.deleteByKeyHash(hash(deviceKey(loginCode, deviceKey)));
    }

    /** 管理画面用: この ID がどこかで止まっているなら、一番遅い解除時刻 */
    public Optional<LocalDateTime> lockedUntil(String loginCode) {
        LocalDateTime now = LocalDateTime.now(clock);
        LocalDateTime latest = null;
        for (String key : new String[]{accountKey(loginCode), flagKey(loginCode)}) {
            LoginAttemptRecord r = mapper.findByKeyHash(hash(key));
            if (r != null && r.getLockUntil() != null && now.isBefore(r.getLockUntil())
                    && (latest == null || r.getLockUntil().isAfter(latest))) {
                latest = r.getLockUntil();
            }
        }
        return Optional.ofNullable(latest);
    }

    /**
     * 管理者の解除。ID 全体の錠と目印を消し、世代を進めて<b>全端末の</b>回数を無効にする。
     * 止まっていなかったら false（画面で「止まっていませんでした」と言う）。
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean unlock(String loginCode) {
        boolean wasLocked = lockedUntil(loginCode).isPresent();
        LocalDateTime now = LocalDateTime.now(clock);
        mapper.deleteByKeyHash(hash(accountKey(loginCode)));
        mapper.deleteByKeyHash(hash(flagKey(loginCode)));
        mapper.bumpGeneration(hash(generationKey(loginCode)), now);
        return wasLocked;
    }

    private long generation(String loginCode) {
        LoginAttemptRecord r = mapper.findByKeyHash(hash(generationKey(loginCode)));
        return r == null || r.getFailureCount() == null ? 1 : r.getFailureCount();
    }

    private static long remainingSeconds(LoginAttemptRecord r, LocalDateTime now) {
        if (r == null || r.getLockUntil() == null || !now.isBefore(r.getLockUntil())) return 0;
        return Math.max(1, Duration.between(now, r.getLockUntil()).toSeconds());
    }

    private static String accountKey(String loginCode) {
        return "login-acct:" + loginCode;
    }

    private String deviceKey(String loginCode, String deviceKey) {
        return "login-dev:" + generation(loginCode) + ":" + loginCode + ":" + deviceKey;
    }

    private static String generationKey(String loginCode) {
        return "login-gen:" + loginCode;
    }

    private static String flagKey(String loginCode) {
        return "login-flag:" + loginCode;
    }

    private static String hash(String raw) {
        return LoginAttemptService.hashKey(raw);
    }
}
