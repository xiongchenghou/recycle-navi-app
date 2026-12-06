package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.LoginAttemptRecord;
import com.scrapmetalrecycling.mapper.LoginAttemptMapper;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.concurrent.ConcurrentHashMap;

/**
 * ログイン試行制限サービス — ブルートフォース攻撃防止
 * IPアドレス + オペレータIDの組み合わせで試行回数を管理。
 * 本番は DB に永続化して再起動・複数インスタンスを跨ぐ。引数の生値は保存しない。
 */
@Service
@Slf4j
public class LoginAttemptService {

    private static final int MAX_ATTEMPTS = 5;
    private static final long LOCK_DURATION_MINUTES = 15;
    private static final long ATTEMPT_RETENTION_HOURS = 1;

    private final LoginAttemptMapper mapper;
    private final ConcurrentHashMap<String, AttemptInfo> attempts = new ConcurrentHashMap<>();

    /** Spring 本番経路。 */
    @Autowired
    public LoginAttemptService(LoginAttemptMapper mapper) {
        this.mapper = mapper;
    }

    /** 純粋な単体テスト用。実アプリは必ず Mapper 付きコンストラクタを使う。 */
    public LoginAttemptService() {
        this.mapper = null;
    }

    @Data
    @AllArgsConstructor
    static class AttemptInfo {
        private int count;
        private LocalDateTime lastAttempt;
        private LocalDateTime lockUntil;
    }

    /**
     * 指定キーがロック中かどうか
     */
    public boolean isBlocked(String key) {
        if (mapper != null) {
            String keyHash = hashKey(key);
            LoginAttemptRecord info = mapper.findByKeyHash(keyHash);
            if (info == null || info.getLockUntil() == null) return false;
            LocalDateTime now = LocalDateTime.now();
            if (now.isBefore(info.getLockUntil())) return true;
            // 条件つき DELETE。期限確認後に別リクエストが新しい失敗を記録しても消さない。
            mapper.deleteExpiredLock(keyHash, now);
            return false;
        }
        AttemptInfo info = attempts.get(key);
        if (info == null) return false;
        if (info.getLockUntil() != null) {
            if (LocalDateTime.now().isBefore(info.getLockUntil())) {
                return true;
            }
            // ロック期間終了 → リセット
            attempts.remove(key);
        }
        return false;
    }

    /**
     * ロック解除までの残り分数を返す（ロックされていない場合は0）
     */
    public long getRemainingLockMinutes(String key) {
        if (mapper != null) {
            LoginAttemptRecord info = mapper.findByKeyHash(hashKey(key));
            if (info == null || info.getLockUntil() == null) return 0;
            long minutes = Duration.between(LocalDateTime.now(), info.getLockUntil()).toMinutes();
            return Math.max(0, minutes + 1);
        }
        AttemptInfo info = attempts.get(key);
        if (info == null || info.getLockUntil() == null) return 0;
        long minutes = java.time.Duration.between(LocalDateTime.now(), info.getLockUntil()).toMinutes();
        return Math.max(0, minutes + 1);
    }

    /**
     * ログイン失敗を記録
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordFailure(String key) {
        if (mapper != null) {
            LocalDateTime now = LocalDateTime.now();
            String keyHash = hashKey(key);
            mapper.recordFailure(keyHash, now, now.minusHours(ATTEMPT_RETENTION_HOURS),
                    now.plusMinutes(LOCK_DURATION_MINUTES), MAX_ATTEMPTS);
            LoginAttemptRecord updated = mapper.findByKeyHash(keyHash);
            if (updated != null && updated.getLockUntil() != null
                    && now.isBefore(updated.getLockUntil())) {
                log.warn("アカウントロック: keyHash={}..., {}分間", keyHash.substring(0, 12),
                        LOCK_DURATION_MINUTES);
            }
            return;
        }
        attempts.compute(key, (k, info) -> {
            if (info == null) {
                info = new AttemptInfo(0, LocalDateTime.now(), null);
            }
            info.setCount(info.getCount() + 1);
            info.setLastAttempt(LocalDateTime.now());
            if (info.getCount() >= MAX_ATTEMPTS) {
                info.setLockUntil(LocalDateTime.now().plusMinutes(LOCK_DURATION_MINUTES));
                log.warn("アカウントロック: keyHash={}..., {}分間", hashKey(key).substring(0, 12),
                        LOCK_DURATION_MINUTES);
            }
            return info;
        });
    }

    /**
     * ログイン成功時にカウンターをリセット
     */
    public void recordSuccess(String key) {
        if (mapper != null) {
            mapper.deleteByKeyHash(hashKey(key));
            return;
        }
        attempts.remove(key);
    }

    /**
     * 期限切れエントリーを定期的にクリーンアップ（1時間ごと）
     */
    @Scheduled(fixedRate = 3600000)
    public void cleanupExpired() {
        LocalDateTime now = LocalDateTime.now();
        if (mapper != null) {
            mapper.deleteExpired(now.minusHours(ATTEMPT_RETENTION_HOURS), now);
            return;
        }
        attempts.entrySet().removeIf(entry -> {
            AttemptInfo info = entry.getValue();
            // 最後の試行から1時間以上経過 && ロック解除済み
            return info.getLastAttempt().plusHours(1).isBefore(now)
                    && (info.getLockUntil() == null || info.getLockUntil().isBefore(now));
        });
    }

    static String hashKey(String key) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(key.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 が利用できません", e);
        }
    }
}
