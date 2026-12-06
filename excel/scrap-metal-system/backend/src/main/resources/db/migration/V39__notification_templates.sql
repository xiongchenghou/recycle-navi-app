-- ============================================================================
-- 通知本文を画面から編集できるようにする + メールを表形式へ戻す
-- ============================================================================
--
-- オーナー指摘（2026-08-07）:「送信内容はどこで編集するのか」。
-- これまで本文は NotificationService.buildSlipMessage() に**べた書き**で、
-- 画面に編集する場所が無かった。文言を1文字変えるのに開発が要る状態だった。
--
-- あわせて、メールが旧 Excel VBA から**退化していた**のも直す。
-- VBA は 8 列の HTML 表（品名/総重量/空重量/ダスト率/重量引き/正味重量/単価/金額）を
-- 送っていたが、Web 版は LINE/Slack と同じプレーンテキストを送っていた。
--
-- 【なぜ本文とレイアウトを分けるのか】
--   slip_template      … 全体の骨格。{明細} の位置に明細ブロックが入る
--   slip_item_template … 明細1行の形。行数ぶん繰り返される
-- VBA も lineDetails をループで組み立てていたので、その分け方に合わせた。
--
-- 【NULL の意味】
-- NULL / 空文字 = 「既定の書式を使う」。既定値を DDL に焼き込むと、
-- 後から既定を改良しても**既に保存済みの行は古い既定のまま固まる**。
-- 既定は Java 側（NotificationTemplateRenderer.DEFAULT_*）に持ち、
-- ここは「オーナーが上書きしたときだけ値が入る」列にしておく。
--
-- email_html_enabled は既定 true = 表形式。プレーンに戻したい時のための退路。

ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slip_template TEXT;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS slip_item_template TEXT;
ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS email_html_enabled BOOLEAN DEFAULT true;
