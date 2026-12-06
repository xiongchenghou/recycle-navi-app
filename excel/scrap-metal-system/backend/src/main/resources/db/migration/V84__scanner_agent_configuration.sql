-- C05: スキャナー設定を代理PCの .env だけでなく、会社共通設定として配布する。
-- 既定値は現行運用（300dpi・カラー印刷）と同じ。旧代理は version=1 の間だけ従来どおり動ける。
CREATE TABLE scanner_agent_config (
    id                  INTEGER PRIMARY KEY,
    scan_dpi            INTEGER NOT NULL DEFAULT 300,
    print_color_mode    VARCHAR(16) NOT NULL DEFAULT 'color',
    config_version      BIGINT NOT NULL DEFAULT 1,
    updated_at          TIMESTAMP NOT NULL,
    CONSTRAINT ck_scanner_agent_config_single_row CHECK (id = 1),
    CONSTRAINT ck_scanner_agent_config_dpi CHECK (scan_dpi IN (200, 300, 600)),
    CONSTRAINT ck_scanner_agent_config_print_color CHECK (print_color_mode IN ('color', 'monochrome')),
    CONSTRAINT ck_scanner_agent_config_version CHECK (config_version >= 1)
);

INSERT INTO scanner_agent_config (id, scan_dpi, print_color_mode, config_version, updated_at)
VALUES (1, 300, 'color', 1, CURRENT_TIMESTAMP);

ALTER TABLE scanner_agent_heartbeat
    ADD COLUMN remote_config_supported BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN applied_config_version BIGINT,
    ADD COLUMN config_error VARCHAR(200);

COMMENT ON TABLE scanner_agent_config IS '単一行のスキャナー共通設定。config_version が変わるまで代理は同じ設定を再構築しない';
COMMENT ON COLUMN scanner_agent_heartbeat.config_error IS '個人情報を含まない設定適用エラー。解消するまで新規ジョブを配らない';
