-- V83: ログイン/PIN の失敗回数をサービス再起動後も保持する。
-- 生の IP・ログインコード・操作員 ID は保存せず、アプリ側の SHA-256 摘要だけを主キーにする。
CREATE TABLE auth_login_attempts (
    attempt_key_hash CHAR(64) PRIMARY KEY,
    failure_count    INTEGER   NOT NULL,
    last_attempt_at  TIMESTAMP NOT NULL,
    lock_until       TIMESTAMP,
    updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_auth_login_attempts_failure_count CHECK (failure_count >= 1),
    CONSTRAINT ck_auth_login_attempts_key_hash CHECK (attempt_key_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX idx_auth_login_attempts_cleanup
    ON auth_login_attempts (last_attempt_at);
