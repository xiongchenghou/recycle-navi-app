-- Two-wallet commands need durable receipts without creating retired cash-control events.
-- No FK to mutable business rows: correcting/deleting/merging them must not erase a receipt.
CREATE TABLE cash_business_command_receipts (
    id BIGSERIAL PRIMARY KEY,
    command_namespace VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(160) NOT NULL,
    actor_operator_id BIGINT NOT NULL,
    actor_login_code VARCHAR(100),
    actor_name VARCHAR(200),
    actor_role VARCHAR(30) NOT NULL,
    payload_version INTEGER NOT NULL DEFAULT 1 CHECK (payload_version > 0),
    payload_sha256 VARCHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
    result_type VARCHAR(40) NOT NULL CHECK (result_type IN ('CASH_EXPENSE', 'PURCHASE_PAYMENT')),
    result_id BIGINT NOT NULL,
    result_snapshot JSONB NOT NULL CHECK (jsonb_typeof(result_snapshot) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT uq_cash_business_command_receipt UNIQUE (command_namespace, idempotency_key)
);

CREATE FUNCTION reject_cash_business_receipt_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Cash business command receipts are immutable';
END;
$$;

CREATE TRIGGER cash_business_receipt_immutable
    BEFORE UPDATE OR DELETE ON cash_business_command_receipts
    FOR EACH ROW EXECUTE FUNCTION reject_cash_business_receipt_mutation();
