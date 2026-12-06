-- ============================================================================
-- 売掛金リマインダ: 自動催收通知の設定列と防重複標記
-- ============================================================================
--
-- オーナー決定（2026-08-08）: 売掛金ワークベンチ二期。期日接近・超過の売掛を
-- 毎朝まとめて通知する。手で画面を開かないと欠款に気づけない状態を終わらせる。
--
-- 【なぜ既定 false なのか】
-- デプロイした瞬間に通知が鳴り始めるのは事故（設定画面で意図して ON にする）。
-- 通知チャネル（メール/LINE/Slack）の ON/OFF は既存列を共用し、新チャネル列は作らない。
--
-- 【NULL の意味】
-- receivable_template / receivable_item_template: NULL/空白 = Java 側の既定書式
-- （NotificationTemplateRenderer.DEFAULT_RECEIVABLE_*）を使う。
-- 既定を DDL に焼くと、既定を改良したとき保存済み行が旧書式で固化するため（V39 と同じ契約）。
-- 骨格（receivable_template）と買主 1 社ぶんのブロック（receivable_item_template）の
-- 2 列に分けるのも V39（slip_template / slip_item_template）と同じ構造。
--
-- 【防重複標記（shipments 側 3 列）】
-- sync_health_snapshots.notified_at/notified_status と同構（V14）。
-- reminder_notified_severity は「最後に通知した時点の段階」— 現在の段階とは別物。
-- 段階が上がった（UPCOMING→DUE_TODAY→WARN→ALERT→SEVERE）ときだけ再通知し、
-- 同じ段階では二度と鳴らさない。書き手は ShipmentMapper.markReminderNotified のみ
-- （通知送信に成功した直後に呼ぶ。整行 update 経路にこの 3 列を含めてはならない）。
--
-- 【なぜ期日のスナップショット（reminder_notified_due_date）も刻むのか】
-- 段階比較だけだと「督促の結果、支払期日を再約定して延ばす」という現実の操作で
-- 通知が永久に沈黙する: SEVERE 通知済みの欠款の期日を延ばしても標記は SEVERE のままで、
-- 新期日の接近・当日・超過（rank が全て SEVERE 以下）は二度と鳴らない。
-- 「どの期日について通知したか」を併記し、期日が変わっていたら未通知として扱う。
-- 期日変更の経路（PATCH due-date / PUT shipment / 将来の経路）を列挙してクリアするより、
-- 判定側で不一致を見るほうが経路が増えても漏れない。

ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS receivable_reminder_enabled BOOLEAN DEFAULT false;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS receivable_template TEXT;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS receivable_item_template TEXT;

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS reminder_notified_at TIMESTAMP;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS reminder_notified_severity VARCHAR(20);
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS reminder_notified_due_date DATE;
