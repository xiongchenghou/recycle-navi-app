-- V123 : 受付の「回」—— 今日のコードとテストの印（大王 2026-09-21 裁定・09-27 01:0x 草稿 G の 3 問・BOARD #66）
--
-- それまでは端末を<b>恒久的に</b>登録していた。本番には af / Fgf / 测试用码 のような後から意味の判らない
-- 端末が 11 件たまり、大王は「どれを開けばいいか判らない」。自宅での試験の伝票も真の伝票と混ざり、
-- 2026-09-20 には本番のテスト伝票を片付けようとして真の客の記録を消しかけた（見分ける印が無かった）。
--
-- 新しい形:
--   * 朝「営業開始」で 6 桁の今日のコード。打った iPad だけがその回で動く（名前は聞かない）
--   * 「営業終了」で回が閉じ、その回の iPad は全部止まる。忘れても 0 時に自動で閉じる（Q2）
--   * 同じコードで何台でも入れる（Q3）
--   * 「テスト開始」は押した人だけの回。その人の受付・そこで作った伝票・顧客・証件に<b>印</b>が付く
--   * 今までの恒久登録の端末（shift_id が NULL）は動かない
--
-- ⚠️ 規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す。

CREATE TABLE counter_shifts (
    id                     UUID PRIMARY KEY,
    -- LIVE = 営業 / TEST = 試験（作った物に印が付く）
    mode                   VARCHAR(8)  NOT NULL,
    -- 🔴 平文で持つ。6 桁は総当たりに対して hash が何も守らないうえ、PC の「今日の受付」画面が
    --    営業中ずっと表示し続ける必要がある。守りは「回が開いている間だけ有効」と打ち間違いの回数制限。
    code                   VARCHAR(6)  NOT NULL,
    opened_by              VARCHAR(64) NOT NULL,
    opened_by_operator_id  BIGINT      NOT NULL,
    -- 時刻はアプリが JST で書く（DB の DEFAULT は UTC になる・既知の罠）
    opened_at              TIMESTAMP   NOT NULL,
    closed_at              TIMESTAMP,
    closed_by              VARCHAR(64),
    CONSTRAINT ck_counter_shift_mode CHECK (mode IN ('LIVE', 'TEST')),
    CONSTRAINT ck_counter_shift_code CHECK (code ~ '^[0-9]{6}$'),
    CONSTRAINT ck_counter_shift_closed CHECK ((closed_at IS NULL) = (closed_by IS NULL))
);

-- 開いている回どうしでコードは重ならない
CREATE UNIQUE INDEX uk_counter_shift_open_code ON counter_shifts (code) WHERE closed_at IS NULL;
-- 営業の回は同時に 1 つ
CREATE UNIQUE INDEX uk_counter_shift_open_live ON counter_shifts (mode) WHERE closed_at IS NULL AND mode = 'LIVE';
-- テストの回は 1 人 1 つ
CREATE UNIQUE INDEX uk_counter_shift_open_test ON counter_shifts (opened_by_operator_id)
    WHERE closed_at IS NULL AND mode = 'TEST';

-- 端末がどの回に属するか。NULL = 今までの恒久登録（もう動かない）
ALTER TABLE counter_devices ADD COLUMN shift_id UUID REFERENCES counter_shifts (id);
CREATE INDEX ix_counter_devices_shift ON counter_devices (shift_id) WHERE shift_id IS NOT NULL;

-- 受付がどの回で立ったか・テストの回か
ALTER TABLE counter_sessions ADD COLUMN shift_id  UUID;
ALTER TABLE counter_sessions ADD COLUMN test_mode BOOLEAN NOT NULL DEFAULT FALSE;

-- 🔴 テストの印。既存の行は FALSE（＝本物）—— 今まで作られた物をテスト扱いにしない
ALTER TABLE slips                       ADD COLUMN is_test BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customers                   ADD COLUMN is_test BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_id_document_intake ADD COLUMN is_test BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer_id_documents       ADD COLUMN is_test BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX ix_slips_is_test     ON slips (id) WHERE is_test;
CREATE INDEX ix_customers_is_test ON customers (id) WHERE is_test;

COMMENT ON TABLE counter_shifts IS '受付の回（営業・テスト）。今日のコードを打った iPad だけがこの回で動く（V123・大王 2026-09-21 / 09-27）';
COMMENT ON COLUMN slips.is_test IS 'テストの回の受付で作った伝票。出納帳・税理士 CSV・統計から除く（大王 2026-09-27 草稿 G Q1）';
