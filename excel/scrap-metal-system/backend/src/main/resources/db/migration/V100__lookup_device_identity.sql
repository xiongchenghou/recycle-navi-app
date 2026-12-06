-- ============================================================
-- V100: 会社しらべの端末を「誰が・どこから・何で」まで見えるようにする
-- ============================================================
-- 🔴 大王の裁定 2026-09-16（本番の管理画面を手機で見て）:
--   「発行したら終わりで、こっちが何も出来ないのはおかしい。誰が繋いだのか、誰に許可を出したのか、
--    IP も端末の情報も分からないと駄目だ」
--
-- 既に持っていた activated_ip は<b>画面に出していなかった</b>（作り漏れ）。これを出すのと併せて、
-- 3 つ足す。どれも NULL 可・既定値なし —— 既にある 2 台は「分からない」のまま残す（推測して埋めない）。
--
-- ⚠️ ブラウザから MAC アドレスは取れない（OS が渡さない。2026-09-16 に大王へ説明済み）。
--    端末を名指しできる材料は「登録のときの IP」「User-Agent」「最後に使った IP」の 3 つが上限。
ALTER TABLE lookup_devices ADD COLUMN IF NOT EXISTS activated_user_agent VARCHAR(300);
ALTER TABLE lookup_devices ADD COLUMN IF NOT EXISTS last_seen_ip        VARCHAR(45);
ALTER TABLE lookup_devices ADD COLUMN IF NOT EXISTS issued_by           VARCHAR(50);

COMMENT ON COLUMN lookup_devices.activated_user_agent IS '登録したときの User-Agent（機種とブラウザの手がかり。MAC アドレスは取れない）';
COMMENT ON COLUMN lookup_devices.last_seen_ip IS '最後に使ったときの IP。触れるのは 1 分に 1 回まで（activated_ip とは別）';
COMMENT ON COLUMN lookup_devices.issued_by IS 'この端末を登録するのに使ったコードを発行した人（lookup_activation_codes.issued_by の写し）';

-- ── 履歴（大王「連れてきた履歴、そういうのは要らないのか」2026-09-16）──
-- 「いつ・どの端末が・どこから・何を調べたか」。1 日の上限が 300 回なので量は増えない。
-- ⚠️ 端末を削除しても履歴は残す（失くした端末が何を見ていたかは、消えたら二度と分からない）。
--    そのため device_id は ON DELETE SET NULL、名前は控えを持つ。
CREATE TABLE IF NOT EXISTS lookup_device_events (
    id           BIGSERIAL PRIMARY KEY,
    device_id    BIGINT REFERENCES lookup_devices(id) ON DELETE SET NULL,
    device_label VARCHAR(40)  NOT NULL,
    kind         VARCHAR(16)  NOT NULL,
    at           TIMESTAMP    NOT NULL,
    ip           VARCHAR(45),
    detail       VARCHAR(200),
    CONSTRAINT ck_lookup_device_event_kind CHECK (kind IN (
        'ACTIVATE', 'SEARCH', 'REGISTRATION', 'REVOKE', 'RESUME', 'DELETE'))
);
CREATE INDEX IF NOT EXISTS idx_lookup_device_events_device ON lookup_device_events (device_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_lookup_device_events_at ON lookup_device_events (at DESC);

COMMENT ON TABLE lookup_device_events IS '会社しらべの端末の履歴。端末を消しても残る（device_id は SET NULL・名前は控え）';
