-- ============================================================
-- V219〔仮番・合流時に main の最大＋1 へ〕緊急ロック（大王 2026-11-20 問答卡）
--
-- 密码泄露・事務所に関係者以外が入った等のとき、専用の特別アカウントが 1 回押すと:
--   ① 発行済みのログイン（JWT）を全部無効にする（auth_token_epoch を +1）
--   ② ロック中は特別アカウント以外ログインできない
--   ③ 受付 iPad・外場・照会端末の画面も止める（印刷・スキャナ・秤・カメラの常駐代理は止めない）
-- 解除は特別アカウントがパスワードを打ち直して 1 回押す。各自は元のパスワードでログインできる。
--
-- 特別アカウントの印は operator_capabilities の EMERGENCY_LOCK（V51 の PIN_RESET と同じ作り・
-- 画面からは付与できない）。付与は大王がアカウントを作った後の移行で login_code を指して行う。
-- 特別アカウントがパスワードを忘れたときは紙の回復コード（大王卡答「另打一张纸质恢复码」）。
-- 平文は発行の瞬間に画面へ 1 回出すだけで、ここには BCrypt の hash だけ置く。1 回使うと消える。
-- 時刻列は応用側で書く（DEFAULT は DB の時区＝本番 UTC）。
-- ============================================================

CREATE TABLE IF NOT EXISTS emergency_lockdown (
    id                    SMALLINT PRIMARY KEY DEFAULT 1,
    locked                BOOLEAN NOT NULL DEFAULT FALSE,
    locked_at             TIMESTAMPTZ,
    locked_by_login_code  VARCHAR(64),
    updated_at            TIMESTAMPTZ,
    CONSTRAINT ck_emergency_lockdown_single_row CHECK (id = 1)
);
INSERT INTO emergency_lockdown (id, locked) VALUES (1, FALSE) ON CONFLICT (id) DO NOTHING;

-- 押した記録。消さない（誰が・いつ・どこから）
CREATE TABLE IF NOT EXISTS emergency_lockdown_events (
    id                 BIGSERIAL PRIMARY KEY,
    action             VARCHAR(16) NOT NULL,
    occurred_at        TIMESTAMPTZ NOT NULL,
    operator_id        BIGINT,
    login_code         VARCHAR(64),
    client_ip          VARCHAR(64),
    token_epoch_after  BIGINT,
    CONSTRAINT ck_emergency_lockdown_events_action CHECK (action IN ('LOCK', 'UNLOCK', 'RECOVERY_ISSUE', 'RECOVER'))
);
CREATE INDEX IF NOT EXISTS idx_emergency_lockdown_events_at ON emergency_lockdown_events (occurred_at DESC);

-- 紙の回復コード（特別アカウントごとに 1 枚・再発行で上書き＝前の紙は無効・使うと行ごと消す）。
-- 鍵は login_code（operators は上線リセットで id が振り直されるので operator_capabilities と同じ鍵）
CREATE TABLE IF NOT EXISTS emergency_recovery_codes (
    login_code             VARCHAR(64) PRIMARY KEY,
    code_hash              VARCHAR(100) NOT NULL,
    issued_at              TIMESTAMPTZ NOT NULL,
    issued_by_operator_id  BIGINT
);
