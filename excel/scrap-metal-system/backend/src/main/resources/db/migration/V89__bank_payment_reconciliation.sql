-- 銀行APIを導入せず、システム上の振込支払と銀行明細を人が照合した事実を残す。
-- 元の purchase_payments は変更しない。再照合も旧記録を上書きせず追記する。
CREATE TABLE purchase_payment_reconciliations (
    id BIGSERIAL PRIMARY KEY,
    payment_id BIGINT NOT NULL REFERENCES purchase_payments(id) ON DELETE RESTRICT,
    system_amount DECIMAL(14,0) NOT NULL,
    statement_amount DECIMAL(14,0) NOT NULL,
    difference_amount DECIMAL(14,0) NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    note VARCHAR(255),
    reconciled_by VARCHAR(100) NOT NULL,
    reconciled_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_purchase_payment_reconciliation_amounts
        CHECK (system_amount >= 0 AND statement_amount >= 0
            AND difference_amount = statement_amount - system_amount),
    CONSTRAINT chk_purchase_payment_reconciliation_outcome
        CHECK (outcome IN ('MATCHED', 'DIFFERENCE')),
    CONSTRAINT chk_purchase_payment_reconciliation_note
        CHECK (outcome = 'MATCHED' OR NULLIF(BTRIM(note), '') IS NOT NULL)
);

CREATE INDEX idx_purchase_payment_reconciliation_latest
    ON purchase_payment_reconciliations(payment_id, reconciled_at DESC, id DESC);

COMMENT ON TABLE purchase_payment_reconciliations IS
    '振込支払と銀行明細の追加式照合監査。元の支払事実は更新しない';
