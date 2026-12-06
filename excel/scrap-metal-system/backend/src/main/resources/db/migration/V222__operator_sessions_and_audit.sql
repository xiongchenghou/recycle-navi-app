-- ============================================================
-- V222〔仮番・規則 A で合流時に main の最大＋1〕: 操作員管理の改版（裁定 305〔仮番〕）
-- ============================================================
-- 大王 2026-11-21 問答卡 4 問とも推荐・D 稿 TggEWVfEboQ9VBBKzqMU51「照这版做」。
--
-- ① 人ごとのトークン世代 token_epoch。停止・役割の変更・パスワード再設定・強制ログアウトで +1、
--    JwtAuthFilter が毎リクエスト比べる（それまでは次の朝 4:00 まで旧い権限のまま使えた）。
--    既存行は 1。JWT に人ごとの世代（oe）が無い旧トークンは 1 とみなすので、上線で誰も落ちない。
--    token_revoked_* は「なぜ落としたか」を相手の画面に出すための 1 行（最後の 1 回だけ）。
-- ② is_test_account（検証用の札）。管理者が手で付け外しする。名前で自動に立てない。
-- ③ operator_login_events: ログインの記録（成功も失敗も）。1 年で自動に消す（アプリの定時処理）。
--    打たれた ID は平文で置かない（パスワードを ID 欄に打つ人が居る）—— HMAC の値だけ。
-- ④ operator_change_events: 管理者が操作員を変えた記録。消さない。
-- ⑤ operator_former_names: 名前を変える前の名前。伝票は担当者を名前の文字列で持つので、
--    実績・削除の門は旧い名前も一緒に数える。
--
-- 時刻列はアプリが JST で明示的に書く（DEFAULT は保険だけ・CLAUDE.md「時刻列」）。
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_epoch BIGINT NOT NULL DEFAULT 1;
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_revoked_reason VARCHAR(32);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_revoked_detail VARCHAR(200);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_revoked_at TIMESTAMPTZ;
ALTER TABLE operators ADD COLUMN IF NOT EXISTS is_test_account BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE operators DROP CONSTRAINT IF EXISTS ck_operators_token_revoked_reason;
ALTER TABLE operators ADD CONSTRAINT ck_operators_token_revoked_reason CHECK (
    token_revoked_reason IS NULL OR token_revoked_reason IN (
        'DEACTIVATED', 'ROLE_CHANGED', 'PASSWORD_RESET', 'LOGGED_OUT_BY_ADMIN', 'LOGGED_OUT_BY_SELF'));

CREATE TABLE IF NOT EXISTS operator_login_events (
    id               BIGSERIAL    PRIMARY KEY,
    occurred_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    operator_id      BIGINT,
    operator_name    VARCHAR(100),
    login_code_hash  VARCHAR(64),
    result           VARCHAR(20)  NOT NULL,
    attempt_no       INTEGER,
    device_id        VARCHAR(100),
    client_ip        VARCHAR(64),
    user_agent       VARCHAR(400),
    browser_label    VARCHAR(80),
    new_device       BOOLEAN      NOT NULL DEFAULT FALSE,
    slack_notified   BOOLEAN      NOT NULL DEFAULT FALSE,
    actor_login_code VARCHAR(50),
    actor_name       VARCHAR(100),
    CONSTRAINT ck_operator_login_events_result CHECK (result IN (
        'SUCCESS', 'BAD_PASSWORD', 'UNKNOWN_ID', 'INACTIVE', 'LOCKED', 'LOCKDOWN', 'FORCED_LOGOUT'))
);
CREATE INDEX IF NOT EXISTS idx_operator_login_events_at ON operator_login_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_operator_login_events_operator ON operator_login_events (operator_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_operator_login_events_device
    ON operator_login_events (operator_id, device_id) WHERE result = 'SUCCESS';

CREATE TABLE IF NOT EXISTS operator_change_events (
    id                BIGSERIAL    PRIMARY KEY,
    occurred_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    actor_id          BIGINT,
    actor_login_code  VARCHAR(50),
    actor_name        VARCHAR(100),
    target_id         BIGINT,
    target_login_code VARCHAR(50),
    target_name       VARCHAR(100),
    action            VARCHAR(32)  NOT NULL,
    before_value      JSONB,
    after_value       JSONB
);
CREATE INDEX IF NOT EXISTS idx_operator_change_events_at ON operator_change_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_operator_change_events_target ON operator_change_events (target_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS operator_former_names (
    id                     BIGSERIAL    PRIMARY KEY,
    operator_id            BIGINT       NOT NULL,
    former_name            VARCHAR(100) NOT NULL,
    changed_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),
    changed_by_login_code  VARCHAR(50)
);
CREATE INDEX IF NOT EXISTS idx_operator_former_names_operator ON operator_former_names (operator_id);
