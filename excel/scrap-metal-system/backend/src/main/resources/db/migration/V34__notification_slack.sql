-- ============================================================================
-- Slack 通知チャネルの追加（Incoming Webhook）
-- ============================================================================
--
-- 旧 Excel VBA の日報通知は LINE Notify → LINE Messaging API と移ってきたが、
-- 現在は Slack Incoming Webhook に一本化されている（VBA 側 SendSlackMessage）。
-- Web 側の通知設定はメール + LINE のままだったので、同じ Webhook URL を
-- そのまま使える受け口をここで用意する。
--
-- LINE は落とさない。Slack が安定してから設定画面のトグルを OFF にすれば済む話で、
-- 列を消すと戻せない。
--
-- slack_webhook_url は実質パスワード（URL を知っていれば誰でもチャンネルに投稿できる）。
-- 既存の smtp_password / line_bot_token と同じく平文保存で、API 返却時に
-- NotificationSettingsController がマスクする。

ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slack_enabled BOOLEAN DEFAULT false;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slack_webhook_url VARCHAR(500);
