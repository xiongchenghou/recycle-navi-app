-- Slack の伝票カードを買取／販売で別のチャンネルへ送る（大王 2026-10-18 草稿 v2「#買取伝票・#販売伝票」）。
-- Incoming Webhook は 1 本につき 1 チャンネルなので宛先ごとに 1 列。空なら既定の slack_webhook_url へ落とす
-- （列を足しただけでは今の通知は何も変わらない）。
-- Webhook URL は実質パスワード: GET はマスクし、保存はマスク値なら旧値を残す（V34 と同じ扱い）。
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slack_purchase_webhook_url VARCHAR(500);
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slack_sale_webhook_url VARCHAR(500);
