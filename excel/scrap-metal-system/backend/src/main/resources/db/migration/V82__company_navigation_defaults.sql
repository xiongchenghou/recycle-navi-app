-- C06: 全社で共有するナビ順。個人の端末設定が在る場合はそちらを優先する。
-- JSON 配列を TEXT で持つのは、画面ルートの増減を DB 制約へ二重管理しないため。
ALTER TABLE company_settings
    ADD COLUMN IF NOT EXISTS default_nav_order_json TEXT,
    ADD COLUMN IF NOT EXISTS default_mobile_nav_order_json TEXT;
