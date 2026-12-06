-- 受付の顔照合（大王 2026-11-13・隠形版 v5・D 稿 B8v9eEGsPB6ywo4DZoDmjF）
-- iPad の前面カメラで目の前の方を 1 枚撮り、PC で選ばれたお客様の「署名時の顔」と照合する。
-- 結果は PC の「写真を見て・同じ方です」の横に出すだけ（自動で人を替えない）。
-- 時刻列は全部アプリが JST で書く（DEFAULT を置かない・CLAUDE.md「時刻列」節）。

-- 開関（単一行）。🔴 告示を貼った日時が無いと開けられない（大王 11-13「做好就开」・告示は最低線）
CREATE TABLE counter_face_settings (
    id               SMALLINT PRIMARY KEY CHECK (id = 1),
    enabled          BOOLEAN NOT NULL DEFAULT FALSE,
    notice_posted_at TIMESTAMP,
    updated_by       VARCHAR(64),
    updated_at       TIMESTAMP,
    CONSTRAINT ck_counter_face_enabled_needs_notice CHECK (NOT enabled OR notice_posted_at IS NOT NULL)
);
INSERT INTO counter_face_settings (id) VALUES (1);

-- お客様 1 人につき「署名時の最新の顔」1 枚だけ。最後に見えてから 1 年で消す
CREATE TABLE customer_faces (
    customer_id       BIGINT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    photo_jpeg        BYTEA NOT NULL,
    captured_at       TIMESTAMP NOT NULL,
    last_seen_at      TIMESTAMP NOT NULL,
    source_session_id UUID
);
CREATE INDEX idx_customer_faces_last_seen ON customer_faces (last_seen_at);

-- 照合の停止（お客様の申し出）。行が在る間は撮らない・比べない・保存しない
CREATE TABLE customer_face_opt_outs (
    customer_id   BIGINT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    opted_out_at  TIMESTAMP NOT NULL,
    opted_out_by  VARCHAR(64)
);

-- 照合の結果（受付 1 件につき最新 1 行）。画像は持たない。24 時間で消す
CREATE TABLE counter_face_checks (
    session_id            UUID PRIMARY KEY,
    customer_id           BIGINT,
    result                VARCHAR(16) NOT NULL CHECK (result IN ('MATCH', 'MISMATCH', 'UNCHECKED')),
    reason                VARCHAR(32),
    similarity            NUMERIC(5, 2),
    suggested_customer_id BIGINT,
    suggested_similarity  NUMERIC(5, 2),
    checked_at            TIMESTAMP NOT NULL
);
CREATE INDEX idx_counter_face_checks_checked_at ON counter_face_checks (checked_at);
