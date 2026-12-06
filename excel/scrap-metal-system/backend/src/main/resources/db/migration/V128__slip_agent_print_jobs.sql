-- #430。V128 は 2026-09-29 main 合流時に確定（規則A: 当時の main 最大 V127 +1）。
-- ACK はプリンタ受理だけ。printed_at・帳簿・署名へは書かない。
ALTER TABLE scanner_agent_heartbeat ADD COLUMN slip_print_supported BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE slip_agent_print_jobs (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    root_slip_id BIGINT NOT NULL,
    slip_ids BIGINT[] NOT NULL,
    request_key VARCHAR(128) NOT NULL UNIQUE,
    details_revision VARCHAR(64), -- 原rev(JSON文字列)のSHA256。raw JSONをbtreeへ入れない。
    automatic BOOLEAN NOT NULL DEFAULT FALSE, -- 手動も確認版を記録するが、版の再検証は自動便だけ。
    slip_versions VARCHAR(2000), -- 依頼時の各伝票の id:version。手動便は取りに来た時に比べ、保存し直されていれば刷らない（Claude 審査 B3）。
    status VARCHAR(16) NOT NULL CHECK (status IN ('REQUESTED','CLAIMED','ACCEPTED','FAILED','EXPIRED')),
    target_agent_id VARCHAR(100) NOT NULL,
    agent_id VARCHAR(100),
    pdf_bytes BYTEA NOT NULL,
    requested_by VARCHAR(100),
    print_error VARCHAR(120),
    created_at TIMESTAMP NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    claimed_at TIMESTAMP,
    updated_at TIMESTAMP NOT NULL
);
CREATE INDEX idx_slip_agent_print_pending ON slip_agent_print_jobs (created_at, id) WHERE status='REQUESTED';
CREATE UNIQUE INDEX uk_slip_agent_print_active ON slip_agent_print_jobs (root_slip_id) WHERE status IN ('REQUESTED','CLAIMED');
-- 自動便は手動便を含む全履歴で防重。明示的な手動再印は同じ版でも許す。
CREATE INDEX idx_slip_agent_print_revision ON slip_agent_print_jobs (root_slip_id, details_revision) WHERE details_revision IS NOT NULL;

-- 自動便だけはDB制約でも防重。手動の別keyによる明示的再印は制限しない。
CREATE UNIQUE INDEX uk_slip_agent_print_auto_revision ON slip_agent_print_jobs (root_slip_id, details_revision) WHERE automatic AND details_revision IS NOT NULL;
