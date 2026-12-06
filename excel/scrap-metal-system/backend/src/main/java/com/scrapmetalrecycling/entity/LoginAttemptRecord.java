package com.scrapmetalrecycling.entity;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * ログイン/PIN の失敗回数と一時ロック。
 *
 * <p>主キーは生の IP・ログインコード・操作員 ID ではなく SHA-256 の摘要だけを持つ。
 * 認証サービスを再起動しても総当たり防止を失わないための短期状態であり、
 * 成功時または期限切れ後に削除される。</p>
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class LoginAttemptRecord {
    private String attemptKeyHash;
    private Integer failureCount;
    private LocalDateTime lastAttemptAt;
    private LocalDateTime lockUntil;
    private LocalDateTime updatedAt;
}
