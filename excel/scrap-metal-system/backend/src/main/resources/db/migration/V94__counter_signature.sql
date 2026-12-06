-- ============================================================================
-- V94 : カウンターの電子署名（筆圧つき動的署名）
--
-- 裁定 15（2026-09-15）:「署名を『筆圧動的署名』へ格上げする。PNG だけでなく
-- 一筆ごとの座標＋時刻＋筆圧曲線を記録する。三連票に刷るのは署名の見た目のまま。
-- 🔴 いま変えるなら費用はほぼ零。稼働後に変えると過去の全データを作り直すことになる」
--
-- <h2>なぜ「見た目」だけでは足りないか</h2>
-- 偽造者は形をなぞれるが、書く<b>速さと筆圧の波</b>はなぞれない。机上に機器を
-- 1 台も足さずに、比較可能な生体特徴が採れる唯一の道（指紋は裁定 14 で保留）。
--
-- <h2>🔴 残す側（KEEP）だが、消える側を参照しない</h2>
-- 署名は法定の証拠なので `reset-for-golive.sh` の KEEP 側。一方 `counter_sessions`
-- は消える側。**KEEP が ephemeral を参照すると向き検査で止まる**ので、
-- `session_id` に外部キーを張らない（V74 の `scan_job_id`・V80 の
-- `source_event_key` と同じ作法）。
--
-- ⚠️ `captured_at` / `created_at` に DB DEFAULT を置かない。本番 RDS は UTC・
-- ローカル PG は JST で、DB 既定に任せると同じ表に 9 時間ずれた値が同居する。
-- 値はアプリが JST で明示的に書く。
-- ============================================================================

CREATE TABLE counter_signatures (
    id            UUID PRIMARY KEY,

    -- 消える側への手掛かり。**外部キーは張らない**（上の注意書き）
    session_id    UUID         NOT NULL,

    -- 伝票が保存される前に署名が済むので、確定は後追い（NULL 可）
    slip_id       BIGINT,
    customer_id   BIGINT,

    -- 何に対して署名したか。伝票の内容は署名後も直せる（新裁定 2）ので、
    -- 「客が見ていた金額」を凍結しておかないと後から再現できない
    signed_total  BIGINT,
    display_json  TEXT,

    -- 🔴 一筆ごとの [x, y, t(ms), p(0..1)]。これが本体
    stroke_json   TEXT         NOT NULL,

    -- 三連票の「ごサイン」欄へ刷る見た目。stroke から再描画もできるが、
    -- 紙に出たものと同じバイトを残しておくほうが証拠として強い
    image_png     BYTEA        NOT NULL,
    image_width   INTEGER      NOT NULL,
    image_height  INTEGER      NOT NULL,

    -- 品質の申告。**指で書くと筆圧を報さない端末が在る**ので、
    -- 「筆圧が全部同じ＝Apple Pencil ではなかった」を後から見分けられるようにする
    point_count   INTEGER      NOT NULL,
    stroke_count  INTEGER      NOT NULL,
    duration_ms   INTEGER      NOT NULL,
    has_pressure  BOOLEAN      NOT NULL,
    input_kind    VARCHAR(16)  NOT NULL,

    device_id     UUID,
    operator_name VARCHAR(100),
    captured_at   TIMESTAMP    NOT NULL,
    created_at    TIMESTAMP    NOT NULL,

    CONSTRAINT ck_counter_signature_input_kind
        CHECK (input_kind IN ('PEN', 'TOUCH', 'MOUSE', 'UNKNOWN')),
    -- 空の署名を残さない（「署名した」という記録だけが在る状態を作らない）
    CONSTRAINT ck_counter_signature_not_empty
        CHECK (point_count > 0 AND stroke_count > 0),
    CONSTRAINT ck_counter_signature_size
        CHECK (image_width > 0 AND image_height > 0)
);

-- 1 回の接客に 1 枚。客が書き直したら**行を差し替える**（履歴を積まない ——
-- 積むと「どれが紙に出たものか」が判らなくなる）
CREATE UNIQUE INDEX uk_counter_signature_session ON counter_signatures (session_id);

-- 伝票から引く（三連票の印刷・台帳の署名別冊）
CREATE INDEX idx_counter_signature_slip ON counter_signatures (slip_id)
    WHERE slip_id IS NOT NULL;

COMMENT ON TABLE counter_signatures IS
    'カウンターでお客様が iPad に書いた署名（裁定 15: 筆圧つき動的署名）。残す側 = 法定の証拠';
COMMENT ON COLUMN counter_signatures.session_id IS
    '消える側 counter_sessions への手掛かり。**外部キーは張らない**（KEEP は ephemeral を参照しない）';
COMMENT ON COLUMN counter_signatures.stroke_json IS
    '一筆ごとの [x, y, t(ms), p(0..1)] の配列。偽造者は形をなぞれても速さと筆圧はなぞれない';
COMMENT ON COLUMN counter_signatures.has_pressure IS
    'その端末が実際に筆圧を報したか。指で書くと一定値になるので、後から「Apple Pencil ではなかった」を見分けられる';
COMMENT ON COLUMN counter_signatures.signed_total IS
    '署名した時点で客が見ていた税込合計。伝票は署名後も直せる（新裁定 2）ので凍結しておく';
