-- V166（規則 A・#980 の V164・#962 の V165 が先に main へ入ったので 164→165→166）: 固定端末の登録（OCR の受付端末と外場の DT3）。
--
-- 【大王 2026-10-19 の裁定（Q 窓の問答卡・最終草稿 v2）】
--   ① 登録した端末だけがつながる。登録していない端末は全部止める。6 桁のコードは予備の入口で、テストのコードは今までどおり。
--   ③ 登録・作廃・鍵の作り直しは ADMIN だけ（後端で止める）。操作員は一覧を見て「今日だけ」のコードを出せる。
--   ④ 台数の上限なし。⑤ 長く来ない端末は放っておく（自動で消さない）。
--   原話「绝对不行…URL 一旦外漏任何人都可以登录…必须得登录」。
--
-- 【2 つの表】
--   registered_terminals  … 長く使う身分（名前と鍵）。リセットで消えると全端末が登録し直し → KEEP。
--   terminal_enroll_codes … 10 分・1 回きりの 6 桁コード。使い捨て → 消える側。
-- 当日の資格（counter_devices / field_terminals）はそのまま。「どの登録端末に出したか」を
-- 可空の registered_terminal_id で持つだけ（今日だけの端末と旧来の行は NULL）。
--
-- 【鍵の持ち方は V93 と同じ】平文は登録の応答 1 回だけ。DB には lookup（pepper）と
-- verifier（行ごとの salt + pepper）しか残さない。
--
-- 【時刻列に DEFAULT を置かない】RDS の now() は UTC。アプリが JST を明示的に書く。

CREATE TABLE registered_terminals (
    id              UUID         PRIMARY KEY,
    purpose         VARCHAR(8)   NOT NULL,
    name            VARCHAR(32)  NOT NULL,
    key_lookup      CHAR(64)     NOT NULL,
    key_salt        CHAR(32)     NOT NULL,
    key_verifier    CHAR(64)     NOT NULL,
    status          VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    registered_at   TIMESTAMP    NOT NULL,
    registered_by   VARCHAR(64)  NOT NULL,
    rekeyed_at      TIMESTAMP,
    rekeyed_by      VARCHAR(64),
    last_seen_at    TIMESTAMP,
    revoked_at      TIMESTAMP,
    revoked_by      VARCHAR(64),
    revoked_reason  VARCHAR(200),
    CONSTRAINT ck_registered_terminal_purpose CHECK (purpose IN ('OCR', 'FIELD')),
    CONSTRAINT ck_registered_terminal_status  CHECK (status IN ('ACTIVE', 'REVOKED')),
    CONSTRAINT ck_registered_terminal_name    CHECK (length(btrim(name)) BETWEEN 1 AND 32),
    -- 作廃の 3 列は必ず揃う（片方だけだと「誰がなぜ」が永久に不明）
    CONSTRAINT ck_registered_terminal_revoke
        CHECK ((status = 'ACTIVE'  AND revoked_at IS NULL AND revoked_by IS NULL AND revoked_reason IS NULL)
            OR (status = 'REVOKED' AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revoked_reason IS NOT NULL)),
    CONSTRAINT ck_registered_terminal_rekey
        CHECK ((rekeyed_at IS NULL) = (rekeyed_by IS NULL))
);
CREATE UNIQUE INDEX uk_registered_terminal_key ON registered_terminals (key_lookup);
-- 同じ用途の中で、使える端末の名前は重ならない（PC の送り先は名前で選ぶ）。作廃した名前は使い回せる。
CREATE UNIQUE INDEX uk_registered_terminal_active_name
    ON registered_terminals (purpose, name) WHERE status = 'ACTIVE';

COMMENT ON TABLE registered_terminals IS
    '固定端末の登録簿（OCR の受付端末・外場の DT3）。登録・作廃・鍵の作り直しは ADMIN だけ（大王 2026-10-19）';

CREATE TABLE terminal_enroll_codes (
    id                  UUID         PRIMARY KEY,
    purpose             VARCHAR(8)   NOT NULL,
    kind                VARCHAR(8)   NOT NULL,
    target_terminal_id  UUID         REFERENCES registered_terminals (id),
    code_lookup         CHAR(64)     NOT NULL,
    issued_at           TIMESTAMP    NOT NULL,
    issued_by           VARCHAR(64)  NOT NULL,
    issued_role         VARCHAR(16)  NOT NULL,
    expires_at          TIMESTAMP    NOT NULL,
    used_at             TIMESTAMP,
    used_terminal_id    UUID,
    cancelled_at        TIMESTAMP,
    CONSTRAINT ck_enroll_code_purpose CHECK (purpose IN ('OCR', 'FIELD')),
    -- REGISTER = 登録してよいコード（今日だけにも使える）／TODAY = 今日だけ／REKEY = 既存端末の鍵の作り直し
    CONSTRAINT ck_enroll_code_kind    CHECK (kind IN ('REGISTER', 'TODAY', 'REKEY')),
    CONSTRAINT ck_enroll_code_target  CHECK ((kind = 'REKEY') = (target_terminal_id IS NOT NULL)),
    -- 登録と鍵の作り直しのコードは ADMIN しか出せない（後端の判定と二重に止める）
    CONSTRAINT ck_enroll_code_role
        CHECK (issued_role IN ('ADMIN', 'OPERATOR') AND (kind = 'TODAY' OR issued_role = 'ADMIN')),
    CONSTRAINT ck_enroll_code_once    CHECK (used_at IS NULL OR cancelled_at IS NULL)
);
-- まだ使える 6 桁は全用途で重ならない（端末側はどの用途のコードかを知らずに打つ）
CREATE UNIQUE INDEX uk_enroll_code_open
    ON terminal_enroll_codes (code_lookup) WHERE used_at IS NULL AND cancelled_at IS NULL;

COMMENT ON TABLE terminal_enroll_codes IS
    '固定端末の 6 桁コード（10 分・1 回きり）。期限切れ・使用済みは照合で弾く';

ALTER TABLE counter_devices ADD COLUMN registered_terminal_id UUID REFERENCES registered_terminals (id);
ALTER TABLE field_terminals ADD COLUMN registered_terminal_id UUID REFERENCES registered_terminals (id);
CREATE INDEX idx_counter_device_registered ON counter_devices (registered_terminal_id)
    WHERE registered_terminal_id IS NOT NULL;

-- 二段の上線（大王 2026-10-19・総司令窓の問答卡「照你的两步走」）。
--   FALSE（既定・第 1 段）: 営業の回の 6 桁でも今までどおり入れる（登録が終わるまで営業を止めない）。
--   TRUE （第 2 段）      : 会社設定「未登録の端末を通さない」を入れた後。営業の回の 6 桁では入れず、
--                          登録の鍵・今日だけのコード・テストの回のコードだけが通る。
-- 戻すときは FALSE に戻すだけ（再配布は要らない）。
CREATE TABLE terminal_registration_settings (
    id                 SMALLINT     PRIMARY KEY CHECK (id = 1),
    require_registered BOOLEAN      NOT NULL,
    updated_at         TIMESTAMP,
    updated_by         VARCHAR(64)
);
INSERT INTO terminal_registration_settings (id, require_registered) VALUES (1, FALSE);
