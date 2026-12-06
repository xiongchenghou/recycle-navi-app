-- ============================================================
-- V6: 売掛金（AR）チェーン構築
--   1) shipments — SALE伝票からの自動派生出荷（正式AR台帳）
--      - slip_id: 派生元の仕入伝票（SALE）への逆参照
--      - source:  'MANUAL'（手動作成）| 'SLIP'（SALE伝票から自動派生）
--      - invoice_id: 請求書への紐付け（月末一括請求）
--      - 部分ユニーク: 1つのSALE伝票からは派生出荷1件のみ（冪等防護）
--   2) invoices — 請求書の実体化（金額・締日・支払期日・入金額）
--      ステータス: DRAFT → ISSUED → PARTIAL → PAID（+ CANCELLED）
--      ※ 既存行の 'ACTIVE'（発票号マスタ用途）はそのまま共存
-- ============================================================

-- ---------- 1) shipments: SALE伝票派生 + 請求書リンク ----------
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS slip_id BIGINT;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS source VARCHAR(20) DEFAULT 'MANUAL';
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS invoice_id BIGINT;

UPDATE shipments SET source = 'MANUAL' WHERE source IS NULL;

CREATE INDEX IF NOT EXISTS idx_shipment_slip_id ON shipments(slip_id);
CREATE INDEX IF NOT EXISTS idx_shipment_invoice_id ON shipments(invoice_id);
-- SALE伝票1件につき派生出荷は1件のみ（部分ユニークインデックス）
CREATE UNIQUE INDEX IF NOT EXISTS uk_shipment_slip_derived
    ON shipments(slip_id) WHERE source = 'SLIP';

-- ---------- 2) invoices: 請求書の実体化 ----------
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS issue_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS closing_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS subtotal DECIMAL(14,0) DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_amount DECIMAL(14,0) DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS total_amount DECIMAL(14,0) DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid_amount DECIMAL(14,0) DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_invoice_issue_date ON invoices(issue_date);
CREATE INDEX IF NOT EXISTS idx_invoice_due_date ON invoices(due_date);
