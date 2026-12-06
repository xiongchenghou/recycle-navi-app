-- ============================================================
-- V4: VBA同期ログテーブル
-- 別ブランチ(vba sync status logging)で schema.sql にのみ追加されていた
-- テーブルを Flyway 管理下へ取り込む(既存環境は IF NOT EXISTS で安全)
-- ============================================================

CREATE TABLE IF NOT EXISTS vba_sync_logs (
    id BIGSERIAL PRIMARY KEY,
    slip_no INT,
    slip_id BIGINT,
    status VARCHAR(20) NOT NULL,
    source VARCHAR(50),
    update_if_exists BOOLEAN DEFAULT FALSE,
    message VARCHAR(500),
    request_summary TEXT,
    response_summary TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_slip_no ON vba_sync_logs(slip_no);
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_created_at ON vba_sync_logs(created_at);
