-- V26: 売鉄管理(F8)の地基 — 売掛側の回収条件・出荷税率スナップショット・入金取消列
--
-- 【背景】
-- F8 で売鉄管理（販売記録＋売掛金回収＋請求書）を稼働させる。
-- customers.closing_day / payment_day は V7 の仕入(買掛)語義 —— 「うちが相手に
-- いつ払うか」。既買既売の相手（大西工業など）は買いと売りで条件が異なるため、
-- 売掛側（相手がうちにいつ払うか）は別列にする。
--
-- 【この DDL がすること】
--   1) customers.sales_closing_day / sales_payment_day … 売掛の締日/入金日(1-31, 31=月末)
--   2) shipments.tax_rate … 出荷の税率スナップショット（V25 が自留した課題）
--   3) payments.status / voided_at / voided_by … 入金取消（purchase_payments を鏡映）
--
-- 【shipments.tax_rate の NULL の意味 — V25 と同構】
-- NULL = 「内税10%で確定済み、再計算しない」。派生元 SALE 伝票（slips.tax_rate）から
-- 転記する。slips 側が NULL の旧内税伝票・手動作成(MANUAL)行は NULL のまま。
-- ※税理士CSV の税率解決は従来どおり slips.tax_rate を参照し続ける（この列は表示用）。

-- 1) customers: 売掛側の回収条件
ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS sales_closing_day INT;
ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS sales_payment_day INT;

COMMENT ON COLUMN customers.sales_closing_day IS
    '売掛の締日(1-31, 31=月末扱い)。closing_day は仕入(買掛)語義なので別列。両方設定で入金予定日を自動計算';
COMMENT ON COLUMN customers.sales_payment_day IS
    '売掛の入金日(1-31, 31=月末扱い)。締月の翌月のこの日に入金予定';

ALTER TABLE customers
    DROP CONSTRAINT IF EXISTS ck_customers_sales_closing_day;
ALTER TABLE customers
    ADD CONSTRAINT ck_customers_sales_closing_day
    CHECK (sales_closing_day IS NULL OR (sales_closing_day BETWEEN 1 AND 31));

ALTER TABLE customers
    DROP CONSTRAINT IF EXISTS ck_customers_sales_payment_day;
ALTER TABLE customers
    ADD CONSTRAINT ck_customers_sales_payment_day
    CHECK (sales_payment_day IS NULL OR (sales_payment_day BETWEEN 1 AND 31));

-- 2) shipments: 税率スナップショット
ALTER TABLE shipments
    ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(4,2);

COMMENT ON COLUMN shipments.tax_rate IS
    '出荷時点の消費税率(%)スナップショット。派生行は slips.tax_rate の転記。NULL=旧内税10%確定/手動行(10%解釈)。再計算しない';

ALTER TABLE shipments
    DROP CONSTRAINT IF EXISTS ck_shipments_tax_rate_range;
ALTER TABLE shipments
    ADD CONSTRAINT ck_shipments_tax_rate_range
    CHECK (tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate <= 100));

-- 回填: 派生出荷(source='SLIP')は派生元 SALE 伝票の税率を写す。
-- slips.tax_rate が NULL（V25 以前の内税伝票）の派生行と MANUAL 行は NULL のまま。
UPDATE shipments s
   SET tax_rate = sl.tax_rate
  FROM slips sl
 WHERE s.slip_id = sl.id
   AND s.source = 'SLIP'
   AND s.tax_rate IS NULL
   AND sl.tax_rate IS NOT NULL;

-- 3) payments: 入金取消（F8-C の voidPayment 用。purchase_payments の ACTIVE/VOIDED を鏡映）
ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP;
ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS voided_by VARCHAR(100);

COMMENT ON COLUMN payments.status IS
    'ACTIVE=有効 / VOIDED=取消済み。取消時は消込を全逆向し出荷状態を巻き戻す';

CREATE INDEX IF NOT EXISTS idx_payment_status ON payments(status);
