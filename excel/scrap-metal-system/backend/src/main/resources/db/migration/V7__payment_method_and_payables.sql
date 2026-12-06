-- ============================================================
-- V7: 支払方法（payment_method）と買掛金（purchase payables）基盤
--   背景: 月間仕入の約19.1%（月結・振込）が現金扱いで記帳され、
--         日次締めの理論残高が最大2,100万円ズレる問題への対応。
--   1) slips.payment_method            — CASH(現金)/MONTHLY(月結)/TRANSFER(振込)
--   2) cash_ledger_entries.payment_method — 出納帳は全支払方法を記録し、
--        日次締め（理論残高）はCASHのみ集計する
--   3) customers.default_payment_method/closing_day/payment_day
--        — 顧客既定の支払方法と月結の締日/支払日(1-31, 31=月末扱い)
--   4) purchase_payables / purchase_payments / purchase_payment_allocations
--        / customer_prepaid_balances — 買掛金台帳・支払・消込・前払残高
-- すべて冪等DDL。
-- ============================================================

-- ---------- 1) slips: 支払方法 ----------
ALTER TABLE slips ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH';

-- ---------- 1b) 旧 payment_type からのバックフィル ----------
-- 移行前の伝票は印刷ダイアログの支払区分 payment_type（CASH/TRANSFER）しか持たず、
-- 上の ADD COLUMN で全行が既定値 CASH になる。TRANSFER（振込）だった伝票が
-- 現金扱いに化けないよう、権威フィールド payment_method へ引き継ぐ。
-- ※ cash_ledger_entries はバックフィルしない: 過去の日次締めは当時の口径で
--    照合・確定済みであり、遡って書き換えると確定済みの理論残高が変わるため。
-- ※ schema.sql（新規インストール用）にバックフィルは不要: 新規DBには行が存在しない。
UPDATE slips SET payment_method = 'TRANSFER'
 WHERE payment_type = 'TRANSFER' AND payment_method = 'CASH';

-- ---------- 2) cash_ledger_entries: 支払方法（記帳スナップショット） ----------
ALTER TABLE cash_ledger_entries ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH';

-- ---------- 3) customers: 既定支払方法と締日/支払日 ----------
ALTER TABLE customers ADD COLUMN IF NOT EXISTS default_payment_method VARCHAR(20);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS closing_day INT;   -- 締日 1-31（31=月末扱い）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS payment_day INT;   -- 支払日 1-31（31=月末扱い）

-- ---------- 4) 買掛金台帳 ----------
CREATE TABLE IF NOT EXISTS purchase_payables (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    due_date DATE,
    amount DECIMAL(14,0) NOT NULL DEFAULT 0,
    paid_amount DECIMAL(14,0) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'UNPAID',   -- UNPAID/PARTIAL/PAID/CANCELLED
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_payable_slip UNIQUE (slip_id)     -- 1伝票につき買掛1件（冪等キー）
);
CREATE INDEX IF NOT EXISTS idx_payable_status ON purchase_payables(status);
CREATE INDEX IF NOT EXISTS idx_payable_customer ON purchase_payables(customer_id);
CREATE INDEX IF NOT EXISTS idx_payable_due ON purchase_payables(due_date);

-- ---------- 5) 買掛金支払 ----------
CREATE TABLE IF NOT EXISTS purchase_payments (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    payment_date DATE NOT NULL,
    method VARCHAR(20),
    bank_name VARCHAR(100),
    amount DECIMAL(14,0) NOT NULL,
    note VARCHAR(255),
    operator_name VARCHAR(100),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',   -- ACTIVE/VOIDED
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ppayment_customer ON purchase_payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_ppayment_date ON purchase_payments(payment_date);

-- ---------- 6) 支払配分（消込明細） ----------
CREATE TABLE IF NOT EXISTS purchase_payment_allocations (
    id BIGSERIAL PRIMARY KEY,
    payment_id BIGINT NOT NULL,
    payable_id BIGINT NOT NULL,
    amount DECIMAL(14,0) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ppa_payment ON purchase_payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_ppa_payable ON purchase_payment_allocations(payable_id);

-- ---------- 7) 顧客前払残高（過払いの繰越） ----------
CREATE TABLE IF NOT EXISTS customer_prepaid_balances (
    customer_id BIGINT PRIMARY KEY,
    balance DECIMAL(14,0) NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
