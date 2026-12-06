-- Web を日常主系统に切り替えた後も、Excel/VBA は应急写入通道として受け入れる。
-- 切替日は会社設定に置き、VBA 同期ログ側には「切替後に届いた」という事実を焼き付ける。

ALTER TABLE company_settings
    ADD COLUMN web_primary_since DATE;

ALTER TABLE vba_sync_logs
    ADD COLUMN emergency_after_web_primary BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE vba_write_events (
    id BIGSERIAL PRIMARY KEY,
    operation VARCHAR(32) NOT NULL,
    source VARCHAR(64) NOT NULL,
    reference_no VARCHAR(64),
    result_status VARCHAR(32) NOT NULL,
    emergency_after_web_primary BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_vba_sync_logs_emergency_after_web_primary
    ON vba_sync_logs(created_at DESC)
    WHERE emergency_after_web_primary;

CREATE INDEX idx_vba_write_events_created_at
    ON vba_write_events(created_at DESC);
CREATE INDEX idx_vba_write_events_emergency
    ON vba_write_events(created_at DESC)
    WHERE emergency_after_web_primary;

COMMENT ON COLUMN company_settings.web_primary_since IS
    'Web を日常主系统として運用開始した日。NULL は切替前。Excel/VBA の書込み可否には使わない';
COMMENT ON COLUMN vba_sync_logs.emergency_after_web_primary IS
    'Web 主系统への切替後に受け入れた Excel/VBA 同期。拒否せず、管理画面の提醒に使う';
COMMENT ON TABLE vba_write_events IS
    'Excel/VBA の全書込み経路の受入記録。Web日常運用切替後も拒否せず、緊急時書込みとして監査する';
