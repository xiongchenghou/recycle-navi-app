-- ============================================================
-- V46: Codex 復審 002 の DDL 側の手当て
-- ============================================================
--   P1-04  Outbox の attempt 所有権（迟到 attempt が終態を降格させる経路を塞ぐ）
--   P1-06  Excel セルの<b>意味</b>（値型・数式の有無・書式クラス）
--   P2-01  官网 active-state の「現在の基線」を到着順ではなく observedAt で持つ

-- ------------------------------------------------------------
-- 1. P1-04: どの attempt が今この Outbox を持っているか
-- ------------------------------------------------------------
-- lease 回収で B が引き継いだ後に A（超過した古い attempt）の応答が届くと、
-- A が DELIVERED を FAILED に、あるいは RECEIPT_ACCEPTED に<b>巻き戻せた</b>。
-- 「今の持ち主」を行に持たせ、全ての結果反映をこの token との CAS にする。
ALTER TABLE price_publish_outbox
    ADD COLUMN IF NOT EXISTS current_attempt_id UUID;

-- 迟到した attempt の結末を残すため（Outbox は動かさないが、起きたことは記録する）
ALTER TABLE price_publish_delivery_attempts
    ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ;

-- ------------------------------------------------------------
-- 2. P1-06: セルの意味を分けて持つ
-- ------------------------------------------------------------
-- 復審の裁定:
--   値型は NUMBER | TEXT | BOOLEAN | BLANK | ERROR の 5 つだけ。
--   formula は「値型」ではないので独立の真偽値。
--   Excel の日付は「数値 + 表示書式」なので、書式クラスを別に持つ。
-- 現場の .xlsm を取得・検証するまでは NUMBER かつ非数式かつ非日付書式だけを受け入れる。
ALTER TABLE excel_import_batch_items
    ADD COLUMN IF NOT EXISTS raw_value_type      VARCHAR(8),
    ADD COLUMN IF NOT EXISTS has_formula         BOOLEAN,
    ADD COLUMN IF NOT EXISTS number_format_class VARCHAR(12);

-- 旧 raw_cell_type（V45 で足した単一列）は<b>使わない</b>。
-- 値型・数式・書式を 1 つの列に混ぜていたのが誤りだったので、意味を分けた列へ移す。
-- 本番未適用なので実データは無い。列は歴史として残す（削除は別の移行で）。
COMMENT ON COLUMN excel_import_batch_items.raw_cell_type IS
    '非推奨（V46）。値型/数式/書式を混ぜていた。raw_value_type + has_formula + number_format_class を使う';

ALTER TABLE excel_import_batch_items
    ADD CONSTRAINT ck_excel_item_value_type CHECK (
        raw_value_type IS NULL
     OR raw_value_type IN ('NUMBER','TEXT','BOOLEAN','BLANK','ERROR')),
    ADD CONSTRAINT ck_excel_item_format_class CHECK (
        number_format_class IS NULL
     OR number_format_class IN ('GENERAL','DATE_LIKE','OTHER'));

-- ------------------------------------------------------------
-- 3. P2-01: 「現在の基線」を到着順で決めない
-- ------------------------------------------------------------
-- 観測履歴（website_active_state_snapshots）は全部残す。そのうえで
-- 「正式発布の基線として使う 1 行」を別に持ち、observedAt が新しいときだけ進める。
-- 以前は fetched_at DESC（＝こちらに<b>届いた</b>順）で選んでいたので、
-- 並行 query で古い応答が後から着くと、それが基線になりえた。
CREATE TABLE IF NOT EXISTS website_active_state_current (
    id                           SMALLINT PRIMARY KEY DEFAULT 1,
    snapshot_id                  BIGINT REFERENCES website_active_state_snapshots(id) ON DELETE RESTRICT,
    source_mode                  VARCHAR(32),
    publisher_epoch              BIGINT,
    publication_ready            BOOLEAN,
    current_active_revision      BIGINT,
    current_active_checksum      VARCHAR(71),
    shadow_accepted              BOOLEAN,
    current_shadow_epoch         UUID,
    last_accepted_source_version BIGINT,
    observed_at                  TIMESTAMPTZ,
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_active_state_current_single_row CHECK (id = 1)
);
INSERT INTO website_active_state_current (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
