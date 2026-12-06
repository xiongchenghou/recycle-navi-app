-- 商品の売値（税抜）（大王 2026-10-22「买卖两套价格」・商品管理の改版 D 草稿 v3）。規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 空（NULL）を許す: 空なら販売伝票は前回の売値（過去の SALE 明細の最新単価・税抜）を出す（裁定 A）。
-- 既存の unit_price は買値のまま変えない（伝票・看板・官網の口径を動かさない）。
-- 負の売値は商品マスタでは持たない（値引きは伝票の行で表す）。
ALTER TABLE products ADD COLUMN sale_price DECIMAL(10,2);
ALTER TABLE products ADD CONSTRAINT ck_products_sale_price_non_negative
    CHECK (sale_price IS NULL OR sale_price >= 0);
