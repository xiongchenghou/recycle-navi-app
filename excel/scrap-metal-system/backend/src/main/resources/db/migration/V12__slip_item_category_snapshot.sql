-- ============================================================
-- V12: 品目カテゴリのスナップショット化 + 品目の作成日（F4 追補）
--   背景: カテゴリ別レポート（銅価連動チャート等）は、明細のカテゴリを
--         「slip_items.product_name = products.name」という文字列結合で
--         現在の品目マスタから引いていた。product_name は取引時点の
--         スナップショットなので、品目を改名した瞬間に現在の name と
--         一致しなくなり、その品目の過去実績が結合の相方を失う。
--         INNER JOIN では行ごと消え、LEFT JOIN + COALESCE(...,'未分類')に
--         しても '未分類' に落ちるだけで、'銅類' を問い合わせるチャートからは
--         やはり消えたままだった（レポートが '未分類' を引くことは無い）。
--         → 歴史のカテゴリを現在のマスタ経由で解決するのをやめ、
--           記録時に slip_items.category へ凍らせる。以後の改名に影響されない。
--   1) slip_items.category
--        — 取引時点のカテゴリ。既存行は現在の products から一度だけ埋め戻す
--          （それ以降は書き換えない）。SlipService が新規行に書き込む。
--   2) products.created_at
--        — 自動登録品目のレビュー画面が出す「作成日」。
--          V12 以前からある行は NULL のまま（後付けで NOW() を入れると
--          「今日作られた品目」という嘘になる）。既定値は新規行にのみ効かせる。
-- すべて冪等DDL。埋め戻しは NULL の行だけを対象にするので再実行しても安全。
-- ============================================================

-- ---------- 1) 明細のカテゴリ・スナップショット ----------
ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS category VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_slipitem_category ON slip_items(category);

-- 埋め戻し: まず product_id（曖昧さの無い参照）で。
-- 改名済みの品目もIDが残っていれば正しいカテゴリを拾える。
UPDATE slip_items si
SET category = p.category
FROM products p
WHERE si.category IS NULL
  AND si.product_id = p.id
  AND p.category IS NOT NULL;

-- 次に product_id が無い旧データを、これまでと同じ名前一致で。
-- 一致しない（改名済み・削除済み）行は NULL のまま = '未分類' 扱いになる。
UPDATE slip_items si
SET category = p.category
FROM products p
WHERE si.category IS NULL
  AND si.product_id IS NULL
  AND si.product_name = p.name
  AND p.category IS NOT NULL;

-- ---------- 2) 品目の作成日 ----------
-- 既存行を埋めないため、列追加と既定値設定を分ける
-- （ADD COLUMN ... DEFAULT は PostgreSQL 11+ で既存行にも既定値が入るため）。
ALTER TABLE products ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;
ALTER TABLE products ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
