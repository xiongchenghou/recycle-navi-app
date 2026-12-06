-- V98: 会社しらべ（kaisha.recycle-navi.co.jp・独立フロント）の端末認証と、端末をまたいで共有する「ひかえ」
--
-- 背景: 国税庁 Web-API の中継（/nta/*）は JWT を持つ操作員しか使えない。老板娘が使う独立アプリは
-- 「ログインせず、登録した端末だけが使える」形（大王裁定 2026-09-16）なので、端末そのものを
-- 認証の単位にする。MAC アドレスはブラウザから読めないため、一次性の登録コードを端末の長期令牌に
-- 交換し、その令牌のハッシュだけをここに置く。
--
-- ★ 原文は一切保存しない: 登録コードも端末令牌も SHA-256 のハッシュ列だけ。DB ダンプが漏れても
--   そのまま端末になりすませない（PIN の pin_hash・公開価格 grant の code_lookup と同じ規律）。
-- ★ 時刻列に DB DEFAULT を持たせない: RDS は UTC・アプリは JST で、DEFAULT CURRENT_TIMESTAMP は
--   同じ表に 9 時間ずれた値を混ぜる（V68/V73/V74 と同じ）。アプリが必ず明示的に書く。
-- ★ この 3 表は取引履歴ではなく設定・台帳なので reset-for-golive.sh の KEEP に載せる
--   （消すと全端末が再登録になり、ひかえ も消える）。
-- ★ 法人番号は CHAR(13) にしない —— CHAR は回読で末尾空白が付き、Java 側の照合が黙って外れる。

-- 端末（登録コードと交換した長期令牌の持ち主）
CREATE TABLE IF NOT EXISTS lookup_devices (
    id              BIGSERIAL PRIMARY KEY,
    label           VARCHAR(40)  NOT NULL,
    token_hash      VARCHAR(64)  NOT NULL UNIQUE,
    activated_at    TIMESTAMP    NOT NULL,
    activated_ip    VARCHAR(45),
    last_seen_at    TIMESTAMP,
    request_count   BIGINT       NOT NULL DEFAULT 0,
    revoked_at      TIMESTAMP,
    revoked_by      VARCHAR(50)
);

-- 有効な令牌の照合は毎リクエスト走る。吊销済みは索引に入れない
CREATE INDEX IF NOT EXISTS idx_lookup_devices_active_token
    ON lookup_devices (token_hash) WHERE revoked_at IS NULL;

-- 登録コード（ADMIN が注文システムの設定画面で発行。15 分・1 回限り）
CREATE TABLE IF NOT EXISTS lookup_activation_codes (
    id              BIGSERIAL PRIMARY KEY,
    code_hash       VARCHAR(64)  NOT NULL UNIQUE,
    device_label    VARCHAR(40)  NOT NULL,
    issued_by       VARCHAR(50),
    issued_at       TIMESTAMP    NOT NULL,
    expires_at      TIMESTAMP    NOT NULL,
    used_at         TIMESTAMP,
    used_device_id  BIGINT REFERENCES lookup_devices(id) ON DELETE SET NULL
);

-- ひかえ（「後で客に聞く」ために攒めておく行）。端末をまたいで 1 つの帳面（大王裁定 2026-09-16 同期する）
-- created_by_device は「どの端末から入れたか」の記録であって所有権ではない —— 端末を止めても行は残る
CREATE TABLE IF NOT EXISTS lookup_keep_items (
    id                  BIGSERIAL PRIMARY KEY,
    input_name          VARCHAR(150) NOT NULL,
    search_term         VARCHAR(150),
    verdict             VARCHAR(20)  NOT NULL,
    corporation_name    VARCHAR(200),
    corporate_number    VARCHAR(13),
    registration_number VARCHAR(14),
    address             VARCHAR(300),
    candidate_count     INTEGER,
    memo                VARCHAR(200),
    checked_at          TIMESTAMP,
    created_at          TIMESTAMP    NOT NULL,
    created_by_device   BIGINT REFERENCES lookup_devices(id) ON DELETE SET NULL,
    updated_at          TIMESTAMP    NOT NULL,
    done_at             TIMESTAMP,
    CONSTRAINT ck_lookup_keep_verdict CHECK (verdict IN (
        'REGISTERED', 'NOT_REGISTERED', 'EXPIRED', 'DISPOSED', 'AMBIGUOUS', 'NOT_FOUND', 'UNCHECKED')),
    CONSTRAINT ck_lookup_keep_corporate_number CHECK (corporate_number IS NULL OR corporate_number ~ '^[0-9]{13}$'),
    CONSTRAINT ck_lookup_keep_registration_number CHECK (registration_number IS NULL OR registration_number ~ '^T[0-9]{13}$')
);

CREATE INDEX IF NOT EXISTS idx_lookup_keep_items_open
    ON lookup_keep_items (created_at DESC) WHERE done_at IS NULL;

COMMENT ON TABLE lookup_devices IS '会社しらべアプリの登録端末。令牌はハッシュのみ。revoked_at が入ると即座に使えなくなる';
COMMENT ON TABLE lookup_activation_codes IS '端末登録用の一次性コード（15分・1回限り）。ハッシュのみ保存';
COMMENT ON TABLE lookup_keep_items IS '会社しらべの「ひかえ」。全端末で共有する 1 つの帳面。verdict は画面の語彙（rowVerdict）と 1 対 1';
