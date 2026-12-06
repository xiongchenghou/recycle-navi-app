-- 通知を「送ったつもり」にしないための共通投递台账。
-- 本文は再送に必要なので保存するが、SMTP 密码、LINE token、Slack webhook URL は保存しない。
CREATE TABLE notification_deliveries (
    id              BIGSERIAL PRIMARY KEY,
    event_key       VARCHAR(180) NOT NULL,
    event_type      VARCHAR(60)  NOT NULL,
    channel         VARCHAR(16)  NOT NULL,
    subject         TEXT,
    body            TEXT         NOT NULL,
    html_body       TEXT,
    status          VARCHAR(16)  NOT NULL DEFAULT 'IN_PROGRESS',
    attempt_count   INTEGER      NOT NULL DEFAULT 1,
    last_error      TEXT,
    last_attempt_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         TIMESTAMP,
    created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_notification_delivery_event_channel UNIQUE (event_key, channel),
    CONSTRAINT chk_notification_delivery_channel
        CHECK (channel IN ('EMAIL', 'LINE', 'SLACK')),
    CONSTRAINT chk_notification_delivery_status
        CHECK (status IN ('IN_PROGRESS', 'SENT', 'FAILED')),
    CONSTRAINT chk_notification_delivery_attempt_count CHECK (attempt_count >= 1)
);

CREATE INDEX idx_notification_delivery_recent
    ON notification_deliveries (created_at DESC, id DESC);

CREATE INDEX idx_notification_delivery_failed
    ON notification_deliveries (status, last_attempt_at)
    WHERE status = 'FAILED';

COMMENT ON TABLE notification_deliveries IS
    'Automatic notification delivery ledger. Unique event_key + channel prevents duplicate sends after a confirmed success.';
COMMENT ON COLUMN notification_deliveries.last_error IS
    'Sanitized operational reason only; credentials and provider URLs must never be stored.';
