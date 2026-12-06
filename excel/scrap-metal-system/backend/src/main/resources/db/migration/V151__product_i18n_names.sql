-- 外場の多言語品名（大王 2026-10-12）: 品目に英・ベトナム・中国語の名前を持たせる。空なら外場は日本語名を出す。
-- 🔴 翻訳そのものはここへ書かない（迁移に品名を直書きしない）。取り込みは商品管理の ADMIN 限定の一括取込。
-- 番号は規則 A の仮番号（合流の瞬間に main の最大 +1 へ振り直す）。
ALTER TABLE products ADD COLUMN name_en TEXT;
ALTER TABLE products ADD COLUMN name_vi TEXT;
ALTER TABLE products ADD COLUMN name_zh TEXT;
