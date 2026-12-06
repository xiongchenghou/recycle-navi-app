-- 受付の無操作タイムアウト（分）—— 大王 2026-09-26 00:2x 問答卡（仓库根 CLAUDE.md 裁定表）
--   「10分钟太久了，默认3分钟，后台可调节」＋「没人碰 3 分钟才过期」
--   客が操作するたびにこの分だけ延長する（ポーリングでは延長しない）。これまでの固定 10 分
--   （app.counter.session-expires-minutes）を置き換える。値は受付端末の画面（ADMIN）で変える。
-- ⚠️ 既存行は DEFAULT で 3 が入る。範囲は 1〜60 分（0 や負は受付が即死、長すぎると放置の受付が iPad を塞ぐ）
ALTER TABLE company_settings ADD COLUMN counter_idle_minutes INTEGER NOT NULL DEFAULT 3;
ALTER TABLE company_settings ADD CONSTRAINT ck_company_settings_counter_idle_minutes
    CHECK (counter_idle_minutes BETWEEN 1 AND 60);
COMMENT ON COLUMN company_settings.counter_idle_minutes IS
    '受付の無操作タイムアウト（分・1〜60・既定 3）。客の操作のたびにこの分だけ延長（大王 2026-09-26）';
