-- V25: 販売(SALE)の消費税を外税方式にする
--
-- 【背景】
-- 仕入(PURCHASE)の単価は内税（税込）で、消費税 = round(合計 × 10/110) で逆算する。
-- これは VBA 時代からの口径で、一文字も変えない。
--
-- 一方、販売は「鉄 ¥49/kg（税抜）」のように税抜で値決めし、買い手はその上に
-- 消費税を乗せて払う。ところが現状のコードは slip_type を見ておらず、販売にも
-- 内税の逆算を当てていた。¥49/kg で 1000kg 売ると ¥49,000 のうち ¥4,455 が
-- 消費税ということになり、本来受け取るべき ¥4,900 との差が毎回出る。
--
-- 【この DDL がすること】
-- 伝票に「その時の税率」を焼き付ける列を足すだけ。計算そのものはアプリ側。
--
--   slips.tax_rate            … その伝票に適用した税率(%)。NULL = 旧伝票
--   customers.sales_tax_rate  … その客に既定で使う税率(%)。NULL = 会社既定(10%)
--
-- 【NULL の意味 — 再計算しないための印】
-- 既存の伝票は tax_rate が NULL のまま残る。NULL は「内税10%で記録済み」を意味し、
-- アプリは NULL の伝票を絶対に再計算しない。将来 既定税率を変えても、過去の伝票の
-- 金額は動かない（slip_items.category を記録時スナップショットにしたのと同じ考え方）。
--
-- 税率は「%」で入れる（10.00 = 10%）。0.10 のような小数比では入れない。

ALTER TABLE slips
    ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(4,2);

COMMENT ON COLUMN slips.tax_rate IS
    '記帳時点の消費税率(%)のスナップショット。NULL=旧伝票(内税10%で記録済み、再計算しない)。SALEは外税、PURCHASEは内税10%固定';

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS sales_tax_rate NUMERIC(4,2);

COMMENT ON COLUMN customers.sales_tax_rate IS
    '販売時に既定で使う消費税率(%)。NULL=会社既定(10%)。伝票側で個別に上書き可能';

-- 税率の妥当域を DB でも縛る（軽減税率 8% / 標準 10% を含む 0〜100 の範囲）。
-- アプリ側の検証を抜けた値が入ると、過去に遡って請求額が狂うため。
ALTER TABLE slips
    DROP CONSTRAINT IF EXISTS ck_slips_tax_rate_range;
ALTER TABLE slips
    ADD CONSTRAINT ck_slips_tax_rate_range
    CHECK (tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate <= 100));

ALTER TABLE customers
    DROP CONSTRAINT IF EXISTS ck_customers_sales_tax_rate_range;
ALTER TABLE customers
    ADD CONSTRAINT ck_customers_sales_tax_rate_range
    CHECK (sales_tax_rate IS NULL OR (sales_tax_rate >= 0 AND sales_tax_rate <= 100));
