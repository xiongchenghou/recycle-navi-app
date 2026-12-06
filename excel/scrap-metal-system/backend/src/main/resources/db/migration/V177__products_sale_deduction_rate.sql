-- ============================================================================
-- V177（仮番号・規則 A: main へ合流する瞬間に最大 +1 へ振り直す）
--   商品ごとの「売りの控除 %」（大王 2026-10-24 問答卡）
--
-- 売りでは買取のダスト率（鉄 5%）を当てない。代わりに この率 で
--   控除 kg = (総重量 − 空車重量) × 率 / 100 を 10kg 単位に四捨五入（7590→80・6800→70・6310→60）
-- を行の「重量引 kg」へ初期値として入れる（操作員は直せる・計算は前端 utils/productPatch.ts の 1 か所）。
-- 0 ＝ 控除なし（画面では空欄）。買い手ごとには持たない（全ての売り先で同じ）。
-- 伝票に残るのは各行の weight_deduction（スナップショット）なので、ここを後から変えても既存伝票は動かない。
--
-- 初期値: 分類「鉄類」の商品だけ 1（大王「铁填 1」）。商品名・id は直書きしない（規則・環境で名前が違う）。
-- ============================================================================

ALTER TABLE products ADD COLUMN IF NOT EXISTS sale_deduction_rate DECIMAL(5,2) NOT NULL DEFAULT 0;

ALTER TABLE products ADD CONSTRAINT ck_products_sale_deduction_rate
    CHECK (sale_deduction_rate >= 0 AND sale_deduction_rate <= 100);

UPDATE products SET sale_deduction_rate = 1
 WHERE category = '鉄類'
    OR category_id IN (SELECT id FROM product_categories WHERE name = '鉄類');
