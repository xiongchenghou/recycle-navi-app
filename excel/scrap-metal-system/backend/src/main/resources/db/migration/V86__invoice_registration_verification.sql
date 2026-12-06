-- V86: 登録番号の有無と「確認した事実」を分ける。
-- 番号が入っているだけでは適格請求書発行事業者と断定しない。
ALTER TABLE customers
    ADD COLUMN invoice_registration_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
    ADD COLUMN invoice_registration_verified_at TIMESTAMP,
    ADD COLUMN invoice_registration_verification_source VARCHAR(32);

ALTER TABLE customers
    ADD CONSTRAINT ck_customers_invoice_registration_status
        CHECK (invoice_registration_status IN ('UNVERIFIED', 'VERIFIED_REGISTERED', 'VERIFIED_NOT_FOUND')),
    ADD CONSTRAINT ck_customers_invoice_registration_verification
        CHECK (
            (invoice_registration_status = 'UNVERIFIED' AND invoice_registration_verified_at IS NULL)
            OR
            (invoice_registration_status <> 'UNVERIFIED'
                AND invoice_registration_verified_at IS NOT NULL
                AND invoice_registration_verification_source IN ('NTA_API', 'MANUAL'))
        );

-- 既存の番号は書式を保存しているだけで、国税庁照会の証拠が無い。推測で昇格させない。
UPDATE customers
SET invoice_registration_status = 'UNVERIFIED',
    invoice_registration_verified_at = NULL,
    invoice_registration_verification_source = CASE
        WHEN NULLIF(btrim(invoice_registration), '') IS NULL THEN NULL
        ELSE 'LEGACY_ENTRY'
    END;

COMMENT ON COLUMN customers.invoice_registration_status IS 'UNVERIFIED / VERIFIED_REGISTERED / VERIFIED_NOT_FOUND';
COMMENT ON COLUMN customers.invoice_registration_verified_at IS '国税庁APIまたは担当者が登録状況を確認したJST時刻';
COMMENT ON COLUMN customers.invoice_registration_verification_source IS 'NTA_API / MANUAL。未確認の既存・手入力は LEGACY_ENTRY / MANUAL_ENTRY';
