-- ============================================================================
-- V115 : 使えなくなった受付端末を<b>一覧から消せる</b>ようにする
--        （大王 2026-09-26 11:4x「没用的这些你得让我删除」・0 窓経由・当窓 1.1）
--
-- <h2>何が困っていたか</h2>
-- 設定→受付端末の一覧に、無効化・期限切れの端末（試験で作った名前の分からない物）が
-- 溜まる一方で、消す口が無かった。V93 は「無効化」しか持たない。
--
-- <h2>消し方は 2 通り（どちらを取るかはサービスが決める）</h2>
--   ・受付（counter_sessions）にも署名（counter_signatures）にも使われていない端末
--       → <b>行ごと消す</b>。残す理由が無い
--   ・使われたことのある端末
--       → <b>status = 'DELETED' にして一覧から隠す</b>。行は残す ——
--         counter_sessions.device_id は NOT NULL の外部キーで、過去の受付・署名から
--         「どの端末で受けたか」を引けなくなるのは困る（法定台帳の材料）
--   ・<b>まだ使える端末（ACTIVE で期限内）は消させない</b>。先に無効化させる
--
-- ⚠️ DELETED は ACTIVE に戻れない（照合は status = 'ACTIVE' しか通さないので、
--    消した端末が裏で生きている、という形にはならない）。
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC）。値はアプリが JST で書く。
-- ⚠️ 監査表はリセット時 KEEP（counter_devices と同じ側）。scripts/reset-for-golive.sh へ同便で足す。
-- ============================================================================

ALTER TABLE counter_devices DROP CONSTRAINT ck_counter_device_status;
ALTER TABLE counter_devices ADD CONSTRAINT ck_counter_device_status
    CHECK (status IN ('ACTIVE', 'REVOKED', 'DELETED'));

ALTER TABLE counter_devices
    ADD COLUMN deleted_at TIMESTAMP,
    ADD COLUMN deleted_by VARCHAR(64);

-- 「誰が消したか」が永久に不明、を作らない（revoked_* と同じ作法）
ALTER TABLE counter_devices ADD CONSTRAINT ck_counter_device_delete_pair
    CHECK ((deleted_at IS NULL AND deleted_by IS NULL)
        OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL));
ALTER TABLE counter_devices ADD CONSTRAINT ck_counter_device_deleted_needs_time
    CHECK (status <> 'DELETED' OR deleted_at IS NOT NULL);

COMMENT ON COLUMN counter_devices.deleted_at IS
    '一覧から消した時刻（status=DELETED）。受付・署名に使われた端末は行を残して隠す（V115）';

-- ----------------------------------------------------------------------------
-- 消した記録。行ごと消した端末は counter_devices に何も残らないので、ここにだけ残る。
-- device_id に外部キーを張らない（消した行を指すため）。
-- ----------------------------------------------------------------------------
CREATE TABLE counter_device_audit (
    id                  BIGSERIAL    PRIMARY KEY,
    device_id           UUID         NOT NULL,
    device_name         VARCHAR(64)  NOT NULL,
    action              VARCHAR(16)  NOT NULL
                        CONSTRAINT ck_cda_action CHECK (action IN ('DELETE', 'HIDE')),
    sessions_count      INTEGER      NOT NULL,   -- 消した時点でこの端末を使っていた受付の数
    signatures_count    INTEGER      NOT NULL,   -- 同じく署名の数
    actor               VARCHAR(64)  NOT NULL,
    at                  TIMESTAMP    NOT NULL
);
CREATE INDEX idx_cda_device ON counter_device_audit (device_id);

COMMENT ON TABLE counter_device_audit IS
    '受付端末を一覧から消した記録（V115）。DELETE=行ごと消した / HIDE=使用実績があるので隠した';
