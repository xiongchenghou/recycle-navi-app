package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.entity.LoginAttemptRecord;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;

@Mapper
public interface LoginAttemptMapper {

    @Select("SELECT attempt_key_hash, failure_count, last_attempt_at, lock_until, updated_at "
            + "FROM auth_login_attempts WHERE attempt_key_hash = #{keyHash}")
    LoginAttemptRecord findByKeyHash(@Param("keyHash") String keyHash);

    /**
     * 1 回の SQL で加算する。複数リクエスト/複数インスタンスが同時に失敗しても
     * read-modify-write の取りこぼしを起こさない。
     */
    @Insert("""
            INSERT INTO auth_login_attempts
                (attempt_key_hash, failure_count, last_attempt_at, lock_until, updated_at)
            VALUES
                (#{keyHash}, 1, #{now}, NULL, #{now})
            ON CONFLICT (attempt_key_hash) DO UPDATE SET
                failure_count = CASE
                    WHEN (auth_login_attempts.lock_until IS NOT NULL
                          AND auth_login_attempts.lock_until <= #{now})
                         OR auth_login_attempts.last_attempt_at < #{staleCutoff}
                    THEN 1
                    ELSE auth_login_attempts.failure_count + 1
                END,
                last_attempt_at = #{now},
                lock_until = CASE
                    WHEN auth_login_attempts.lock_until IS NOT NULL
                         AND auth_login_attempts.lock_until > #{now}
                    THEN auth_login_attempts.lock_until
                    WHEN (CASE
                        WHEN (auth_login_attempts.lock_until IS NOT NULL
                              AND auth_login_attempts.lock_until <= #{now})
                             OR auth_login_attempts.last_attempt_at < #{staleCutoff}
                        THEN 1
                        ELSE auth_login_attempts.failure_count + 1
                    END) >= #{maxAttempts}
                    THEN #{lockUntil}
                    ELSE NULL
                END,
                updated_at = #{now}
            """)
    int recordFailure(@Param("keyHash") String keyHash,
                      @Param("now") LocalDateTime now,
                      @Param("staleCutoff") LocalDateTime staleCutoff,
                      @Param("lockUntil") LocalDateTime lockUntil,
                      @Param("maxAttempts") int maxAttempts);

    @Delete("DELETE FROM auth_login_attempts WHERE attempt_key_hash = #{keyHash}")
    int deleteByKeyHash(@Param("keyHash") String keyHash);

    /**
     * 世代の行を 1 つ進める（ログインの管理者解除・{@code LoginLockService.unlock}）。
     * 行が無い＝世代 1 なので、初回は 2 で入れる。lock_until は持たない
     * （1 時間触られなければ {@link #deleteExpired} が消し、世代は 1 に戻る —— その頃には
     * 古い世代の端末ロック（15 分）はとうに切れている）。
     */
    @Insert("""
            INSERT INTO auth_login_attempts
                (attempt_key_hash, failure_count, last_attempt_at, lock_until, updated_at)
            VALUES
                (#{keyHash}, 2, #{now}, NULL, #{now})
            ON CONFLICT (attempt_key_hash) DO UPDATE SET
                failure_count = auth_login_attempts.failure_count + 1,
                last_attempt_at = #{now},
                lock_until = NULL,
                updated_at = #{now}
            """)
    int bumpGeneration(@Param("keyHash") String keyHash,
                       @Param("now") LocalDateTime now);

    /**
     * 「この ID はどこかの端末で締め出されている」という目印を立てる（管理画面に出すため）。
     * 端末の鍵は端末ごとに別なので、ID から逆に引けない —— ここに一番遅い解除時刻を残す。
     */
    @Insert("""
            INSERT INTO auth_login_attempts
                (attempt_key_hash, failure_count, last_attempt_at, lock_until, updated_at)
            VALUES
                (#{keyHash}, 1, #{now}, #{lockUntil}, #{now})
            ON CONFLICT (attempt_key_hash) DO UPDATE SET
                last_attempt_at = #{now},
                lock_until = GREATEST(COALESCE(auth_login_attempts.lock_until, #{lockUntil}), #{lockUntil}),
                updated_at = #{now}
            """)
    int raiseLockFlag(@Param("keyHash") String keyHash,
                      @Param("now") LocalDateTime now,
                      @Param("lockUntil") LocalDateTime lockUntil);

    @Delete("DELETE FROM auth_login_attempts "
            + "WHERE attempt_key_hash = #{keyHash} "
            + "AND lock_until IS NOT NULL AND lock_until <= #{now}")
    int deleteExpiredLock(@Param("keyHash") String keyHash,
                          @Param("now") LocalDateTime now);

    @Delete("DELETE FROM auth_login_attempts "
            + "WHERE last_attempt_at < #{staleCutoff} "
            + "AND (lock_until IS NULL OR lock_until <= #{now})")
    int deleteExpired(@Param("staleCutoff") LocalDateTime staleCutoff,
                      @Param("now") LocalDateTime now);
}
