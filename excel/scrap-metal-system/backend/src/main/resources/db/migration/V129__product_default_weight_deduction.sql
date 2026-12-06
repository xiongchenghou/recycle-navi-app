-- ============================================================================
-- V129（仮番号・規則 A: main へ合流する瞬間に最大 +1 へ振り直す）
--   商品ごとの「固定控除 kg」（大王 2026-09-29 問答卡「%和kg可同时设」）
--
-- 例: タンクは 1 本ごとに 10kg 引く。これまで商品に持てたのはダスト率(%)だけで、
-- 伝票の各行にある「重量控除 kg」（slip_items.weight_deduction）を毎回手で打っていた。
-- 商品を選んだとき、その行の重量控除へこの値を初期値として入れる（行ごとに直せる）。
--
-- 計算の口径は変えない: 正味 = 総重量 − 風袋 − ダスト引(総重量−風袋 の %) − 重量控除。
-- 伝票に残るのは各行の weight_deduction（スナップショット）なので、ここを後から変えても
-- 既存の伝票・再印刷は動かない。
-- ============================================================================

ALTER TABLE products ADD COLUMN IF NOT EXISTS default_weight_deduction DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE products ADD CONSTRAINT ck_products_default_weight_deduction
    CHECK (default_weight_deduction >= 0 AND default_weight_deduction <= 99999);
