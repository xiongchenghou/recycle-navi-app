-- V58: Frozen tax-report ZIP review confirmation.
-- Nullable by design: every newly generated version starts unreviewed.
ALTER TABLE monthly_tax_reports
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(100),
    ADD COLUMN IF NOT EXISTS reviewed_zip_sha256 VARCHAR(64);
