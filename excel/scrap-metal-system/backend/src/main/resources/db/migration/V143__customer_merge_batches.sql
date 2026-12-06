-- V143（規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す）— 重複客户工作台の実行記録（大王 2026-10-10）
--
-- 重複客户工作台（ADMIN）が 1 回の「実行」ごとに 1 行を残す。誰が・いつ・何組を承認し・何組合併/跳ばし/失敗したか、
-- 実行前の控え表の接尾辞（customers_dup_backup_<backup_suffix> ほか）を記録する。
-- 合併そのものの痕跡は従来どおり customer_merges（統合元の全行スナップショット）。ここは「バッチ」の記録だけで、
-- customers など既存表は変えない。時刻はアプリが JST で書く（DB DEFAULT を置かない）。
CREATE TABLE customer_merge_batches (
    id              BIGSERIAL PRIMARY KEY,
    operator_name   VARCHAR(100) NOT NULL,
    requested_count INT NOT NULL,
    merged_count    INT NOT NULL DEFAULT 0,
    skipped_count   INT NOT NULL DEFAULT 0,
    failed_count    INT NOT NULL DEFAULT 0,
    backup_suffix   VARCHAR(32) NOT NULL,
    note            VARCHAR(500),
    detail_json     TEXT,
    started_at      TIMESTAMP NOT NULL,
    finished_at     TIMESTAMP
);
COMMENT ON TABLE customer_merge_batches IS '重複客户工作台の実行 1 回ぶんの記録（承認数・合併/跳ばし/失敗・控え表の接尾辞）。合併の痕跡本体は customer_merges';
