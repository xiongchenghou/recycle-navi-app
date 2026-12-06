-- 営業日報の Slack 宛先（#経営日報・大王 2026-10-18 草稿 v2「日结关账后立刻发，没关账 19:00 照发并标未締め」）。
-- Incoming Webhook は 1 本につき 1 チャンネルなので 1 列足す。空なら営業日報は Slack へ送らない（メールだけ）。
-- 既定の slack_webhook_url（公開チャンネル）へは落とさない。列を足しただけでは今の伝票通知は何も変わらない。
-- Webhook URL は実質パスワード: GET はマスクし、保存はマスク値なら旧値を残す（V34・V158 と同じ扱い）。
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slack_report_webhook_url VARCHAR(500);
