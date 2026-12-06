-- 大秤履歴の検索と保存期限（裁定 229〔仮番〕）。
-- 読数 → 取り入れ（scale_takes）の突き合わせは「同じ値・その読数の時間帯」。検索のたびに読数の行数ぶん引くので索引を張る。
CREATE INDEX idx_scale_takes_value ON scale_takes (source, raw_value, taken_at) WHERE discarded_at IS NULL;
CREATE INDEX idx_scale_takes_slip ON scale_takes (target_slip_id) WHERE target_slip_id IS NOT NULL;

-- 保存期限。retention_months が NULL ＝永久（既定）。1 行だけ。
CREATE TABLE scale_history_settings (
    id               SMALLINT    PRIMARY KEY CHECK (id = 1),
    retention_months INTEGER     CHECK (retention_months IS NULL OR retention_months >= 1),
    last_alert_day   DATE,
    updated_at       TIMESTAMP,
    updated_by       VARCHAR(64)
);
INSERT INTO scale_history_settings (id) VALUES (1);

-- 保存期限の変更も削除の記録に残す（events・spans は 0、note に新しい期限）
ALTER TABLE scale_history_purges DROP CONSTRAINT scale_history_purges_kind_check;
ALTER TABLE scale_history_purges ADD CONSTRAINT scale_history_purges_kind_check
    CHECK (kind IN ('MANUAL', 'RETENTION', 'SETTING'));
ALTER TABLE scale_history_purges ADD COLUMN note VARCHAR(40);
