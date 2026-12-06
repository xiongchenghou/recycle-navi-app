-- V71: apply three-account cash closing after production V70.
DO $cash_v71$
BEGIN
    IF to_regclass('public.cash_accounts') IS NOT NULL THEN
        RETURN;
    END IF;
    EXECUTE $cash_v71_sql$
-- V60: three-account cash closing fact model.
--
-- The legacy daily_cash_counts table remains the source for existing reports.  Its four
-- signed-off totals are copied byte-for-byte before the obsolete ¥2,000 detail is removed.
-- Legacy rows are deliberately NOT converted into cash_events: historical data cannot prove
-- which physical account held the money.

-- -----------------------------------------------------------------------------
-- 1. Freeze legacy totals before removing obsolete denomination detail.
-- -----------------------------------------------------------------------------

CREATE TEMP TABLE v60_legacy_cash_originals AS
SELECT id,
       count_date,
       counted_total::NUMERIC(14,0) AS original_counted_total,
       (COALESCE(yen_10000, 0) * 10000
        + COALESCE(yen_5000, 0) * 5000
        + COALESCE(yen_2000, 0) * 2000
        + COALESCE(yen_1000, 0) * 1000
        + COALESCE(yen_500, 0) * 500
        + COALESCE(yen_100, 0) * 100
        + COALESCE(yen_50, 0) * 50
        + COALESCE(yen_10, 0) * 10
        + COALESCE(yen_5, 0) * 5
        + COALESCE(yen_1, 0))::NUMERIC(14,0) AS materialized_counted_total,
       opening_balance::NUMERIC(14,0) AS opening_balance,
       expected_total::NUMERIC(14,0) AS expected_total,
       difference::NUMERIC(14,0) AS difference
FROM daily_cash_counts;

CREATE TABLE cash_legacy_total_repairs (
    id                         BIGSERIAL PRIMARY KEY,
    legacy_daily_cash_count_id BIGINT NOT NULL UNIQUE REFERENCES daily_cash_counts(id),
    original_counted_total     NUMERIC(14,0),
    materialized_counted_total NUMERIC(14,0) NOT NULL CHECK (materialized_counted_total >= 0),
    repair_reason              VARCHAR(96) NOT NULL,
    repaired_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_legacy_repair_original_null CHECK (original_counted_total IS NULL),
    CONSTRAINT ck_cash_legacy_repair_reason CHECK (
        repair_reason = 'V57_COUNTED_TOTAL_NULL_MATERIALIZED_FROM_TEN_DENOMINATIONS'
    )
);

-- Audit the true original NULL before the one-time materialization UPDATE.
INSERT INTO cash_legacy_total_repairs (
    legacy_daily_cash_count_id, original_counted_total,
    materialized_counted_total, repair_reason
)
SELECT id, original_counted_total, materialized_counted_total,
       'V57_COUNTED_TOTAL_NULL_MATERIALIZED_FROM_TEN_DENOMINATIONS'
FROM v60_legacy_cash_originals
WHERE original_counted_total IS NULL
ORDER BY id;

UPDATE daily_cash_counts live
SET counted_total = repair.materialized_counted_total
FROM cash_legacy_total_repairs repair
WHERE repair.legacy_daily_cash_count_id=live.id;

CREATE TEMP TABLE v60_legacy_cash_totals AS
SELECT id,
       count_date,
       counted_total::NUMERIC(14,0) AS counted_total,
       opening_balance::NUMERIC(14,0) AS opening_balance,
       expected_total::NUMERIC(14,0) AS expected_total,
       difference::NUMERIC(14,0) AS difference
FROM daily_cash_counts;

CREATE TABLE cash_legacy_close_snapshots (
    id                         BIGSERIAL PRIMARY KEY,
    legacy_daily_cash_count_id BIGINT NOT NULL UNIQUE REFERENCES daily_cash_counts(id),
    count_date                 DATE NOT NULL UNIQUE,
    counted_total              NUMERIC(14,0) NOT NULL,
    opening_balance            NUMERIC(14,0),
    expected_total             NUMERIC(14,0),
    difference                 NUMERIC(14,0),
    import_state               VARCHAR(32) NOT NULL DEFAULT 'LEGACY_IMPORTED',
    imported_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_legacy_import_state CHECK (import_state = 'LEGACY_IMPORTED')
);

INSERT INTO cash_legacy_close_snapshots (
    legacy_daily_cash_count_id, count_date, counted_total,
    opening_balance, expected_total, difference
)
SELECT id, count_date, counted_total, opening_balance, expected_total, difference
FROM v60_legacy_cash_totals
ORDER BY id;

CREATE TABLE cash_schema_migration_audit (
    migration_version SMALLINT PRIMARY KEY,
    legacy_row_count  BIGINT NOT NULL CHECK (legacy_row_count >= 0),
    totals_hash       VARCHAR(32) NOT NULL,
    migrated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_schema_migration_version CHECK (migration_version = 60)
);

INSERT INTO cash_schema_migration_audit (migration_version, legacy_row_count, totals_hash)
SELECT 60,
       count(*),
       md5(COALESCE(string_agg(
           concat_ws('|', id, count_date, counted_total, opening_balance, expected_total, difference),
           E'\n' ORDER BY id
       ), ''))
FROM v60_legacy_cash_totals;

ALTER TABLE daily_cash_counts DROP COLUMN yen_2000;
ALTER TABLE cash_deposits DROP COLUMN yen_2000;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM v60_legacy_cash_originals original
        FULL JOIN daily_cash_counts live USING (id)
        WHERE original.id IS NULL OR live.id IS NULL
           OR original.count_date IS DISTINCT FROM live.count_date
           OR (original.original_counted_total IS NOT NULL
               AND original.original_counted_total IS DISTINCT FROM live.counted_total)
           OR (original.original_counted_total IS NULL
               AND original.materialized_counted_total IS DISTINCT FROM live.counted_total)
           OR original.opening_balance IS DISTINCT FROM live.opening_balance
           OR original.expected_total IS DISTINCT FROM live.expected_total
           OR original.difference IS DISTINCT FROM live.difference
    ) OR EXISTS (
        SELECT 1
        FROM v60_legacy_cash_totals frozen
        FULL JOIN daily_cash_counts live USING (id)
        WHERE frozen.id IS NULL OR live.id IS NULL
           OR frozen.count_date IS DISTINCT FROM live.count_date
           OR frozen.counted_total IS DISTINCT FROM live.counted_total
           OR frozen.opening_balance IS DISTINCT FROM live.opening_balance
           OR frozen.expected_total IS DISTINCT FROM live.expected_total
           OR frozen.difference IS DISTINCT FROM live.difference
    ) OR EXISTS (
        SELECT 1
        FROM v60_legacy_cash_totals frozen
        FULL JOIN cash_legacy_close_snapshots snapshot
          ON snapshot.legacy_daily_cash_count_id = frozen.id
        WHERE frozen.id IS NULL OR snapshot.id IS NULL
           OR frozen.count_date IS DISTINCT FROM snapshot.count_date
           OR frozen.counted_total IS DISTINCT FROM snapshot.counted_total
           OR frozen.opening_balance IS DISTINCT FROM snapshot.opening_balance
           OR frozen.expected_total IS DISTINCT FROM snapshot.expected_total
           OR frozen.difference IS DISTINCT FROM snapshot.difference
    ) THEN
        RAISE EXCEPTION 'V60 aborted: legacy opening/expected/counted/difference totals changed';
    END IF;
END $$;

DROP TABLE v60_legacy_cash_totals;
DROP TABLE v60_legacy_cash_originals;

-- -----------------------------------------------------------------------------
-- 2. Exactly three operational accounts and their lock rows.
-- -----------------------------------------------------------------------------

CREATE TABLE cash_accounts (
    account_code  VARCHAR(32) PRIMARY KEY,
    display_name  VARCHAR(100) NOT NULL,
    close_cadence VARCHAR(16) NOT NULL,
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_account_code CHECK (
        account_code IN ('SAFE_RESERVE', 'PURCHASE_DRAWER', 'PETTY_CASH')
    ),
    CONSTRAINT ck_cash_account_cadence CHECK (
        (account_code = 'SAFE_RESERVE' AND close_cadence = 'MONTHLY') OR
        (account_code IN ('PURCHASE_DRAWER', 'PETTY_CASH') AND close_cadence = 'DAILY')
    )
);

INSERT INTO cash_accounts (account_code, display_name, close_cadence) VALUES
    ('SAFE_RESERVE', '保険庫予備金', 'MONTHLY'),
    ('PURCHASE_DRAWER', '仕入支払金庫', 'DAILY'),
    ('PETTY_CASH', '小口現金', 'DAILY');

CREATE TABLE cash_account_states (
    account_code                 VARCHAR(32) PRIMARY KEY REFERENCES cash_accounts(account_code),
    last_event_seq               BIGINT NOT NULL DEFAULT 0 CHECK (last_event_seq >= 0),
    version                      BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    current_custodian_operator_id BIGINT REFERENCES operators(id),
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO cash_account_states (account_code)
SELECT account_code FROM cash_accounts;

CREATE TABLE cash_restricted_custody_state (
    singleton_id     BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton_id),
    last_custody_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_custody_seq >= 0)
);
INSERT INTO cash_restricted_custody_state(singleton_id) VALUES (TRUE);

-- -----------------------------------------------------------------------------
-- 3. Immutable event ledger, postings, transfers and nine-denomination detail.
-- -----------------------------------------------------------------------------

CREATE TABLE cash_transfers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_account      VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    to_account        VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    amount            NUMERIC(14,0) NOT NULL CHECK (amount > 0),
    business_date     DATE NOT NULL,
    occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_operator_id BIGINT NOT NULL REFERENCES operators(id),
    idempotency_key   VARCHAR(160) NOT NULL UNIQUE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_transfer_route CHECK (
        from_account = 'SAFE_RESERVE' AND to_account IN ('PURCHASE_DRAWER', 'PETTY_CASH')
    ),
    CONSTRAINT ck_cash_transfer_accounts_differ CHECK (from_account <> to_account)
);

CREATE TABLE cash_events (
    id                         BIGSERIAL PRIMARY KEY,
    event_type                 VARCHAR(48) NOT NULL,
    business_date              DATE NOT NULL,
    occurred_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    amount                     NUMERIC(14,0) NOT NULL CHECK (amount > 0),
    source_type                VARCHAR(48) NOT NULL,
    source_id                  VARCHAR(160) NOT NULL,
    source_version             BIGINT NOT NULL DEFAULT 1 CHECK (source_version > 0),
    transfer_id                UUID REFERENCES cash_transfers(id),
    variance_case_id           BIGINT,
    envelope_id                BIGINT,
    reversal_of_event_id       BIGINT UNIQUE REFERENCES cash_events(id),
    idempotency_key            VARCHAR(160) NOT NULL UNIQUE,
    actor_operator_id          BIGINT NOT NULL REFERENCES operators(id),
    reason                     TEXT,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_event_type CHECK (event_type IN (
        'BANK_TO_SAFE_IN', 'SAFE_EXTERNAL_OUT', 'INTERNAL_TRANSFER',
        'CASH_ORDER_PAID_OUT', 'CASH_ORDER_RETURN_IN',
        'PETTY_EXPENSE_PAID_OUT', 'PETTY_EXPENSE_RETURN_IN',
        'PAYABLE_CASH_PAID_OUT', 'PAYABLE_CASH_RETURN_IN',
        'SHORTAGE_TOPUP_IN', 'OVERAGE_SEAL',
        'SEALED_RELEASE_TO_SAFE_IN', 'VARIANCE_PROVIDER_REFUND_OUT',
        'REVERSAL'
    )),
    CONSTRAINT ck_cash_event_reversal_reference CHECK (
        (event_type = 'REVERSAL') = (reversal_of_event_id IS NOT NULL)
    ),
    CONSTRAINT ck_cash_event_transfer_reference CHECK (
        (event_type = 'INTERNAL_TRANSFER') = (transfer_id IS NOT NULL)
    ),
    CONSTRAINT ck_cash_event_variance_reference CHECK (
        (event_type IN ('SHORTAGE_TOPUP_IN', 'OVERAGE_SEAL', 'VARIANCE_PROVIDER_REFUND_OUT'))
            = (variance_case_id IS NOT NULL)
    ),
    CONSTRAINT ck_cash_event_envelope_reference CHECK (
        (event_type IN ('OVERAGE_SEAL', 'SEALED_RELEASE_TO_SAFE_IN'))
            = (envelope_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX uk_cash_event_business_source
ON cash_events (source_type, source_id, source_version, event_type)
WHERE reversal_of_event_id IS NULL;
CREATE INDEX idx_cash_events_business_date ON cash_events (business_date, occurred_at, id);
CREATE UNIQUE INDEX uk_cash_event_transfer ON cash_events (transfer_id) WHERE transfer_id IS NOT NULL;
CREATE INDEX idx_cash_events_variance ON cash_events (variance_case_id) WHERE variance_case_id IS NOT NULL;

CREATE TABLE cash_postings (
    id                         BIGSERIAL PRIMARY KEY,
    event_id                   BIGINT NOT NULL REFERENCES cash_events(id),
    account_code               VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    account_seq                BIGINT NOT NULL,
    signed_amount              NUMERIC(14,0) NOT NULL CHECK (signed_amount <> 0),
    affects_operating_expected BOOLEAN NOT NULL,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_cash_posting_event_account UNIQUE (event_id, account_code),
    CONSTRAINT uk_cash_posting_account_seq UNIQUE (account_code, account_seq),
    CONSTRAINT ck_cash_posting_seq_positive CHECK (account_seq > 0)
);
CREATE INDEX idx_cash_postings_account_event ON cash_postings (account_code, account_seq);

CREATE TABLE cash_event_denomination_lines (
    id                 BIGSERIAL PRIMARY KEY,
    event_id           BIGINT NOT NULL REFERENCES cash_events(id),
    denomination_value INTEGER NOT NULL,
    quantity           INTEGER NOT NULL CHECK (quantity >= 0),
    line_amount        NUMERIC(14,0) GENERATED ALWAYS AS (denomination_value::NUMERIC * quantity) STORED,
    CONSTRAINT uk_cash_event_denomination UNIQUE (event_id, denomination_value),
    CONSTRAINT ck_cash_event_denomination_value CHECK (
        denomination_value IN (10000, 5000, 1000, 500, 100, 50, 10, 5, 1)
    )
);

-- -----------------------------------------------------------------------------
-- 4. Per-account periods, custody facts, and blind count attempts.
-- -----------------------------------------------------------------------------

CREATE TABLE cash_control_periods (
    id                         BIGSERIAL PRIMARY KEY,
    account_code               VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    period_start               DATE NOT NULL,
    period_end                 DATE NOT NULL,
    cadence                    VARCHAR(16) NOT NULL,
    state                      VARCHAR(40) NOT NULL,
    version                    BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    active_close_version_id    BIGINT,
    opened_from_close_version_id BIGINT,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_cash_period_account_start UNIQUE (account_code, period_start),
    CONSTRAINT ck_cash_period_dates CHECK (period_end >= period_start),
    CONSTRAINT ck_cash_period_state CHECK (state IN (
        'BASELINE_REQUIRED', 'OPEN', 'COUNTING', 'VARIANCE_PENDING',
        'CLOSED_OK', 'CLOSED_VARIANCE_SETTLED', 'CLOSED_WITH_OPEN_VARIANCE',
        'BASELINE_CLOSED', 'REOPENED'
    )),
    CONSTRAINT ck_cash_period_cadence CHECK (
        (account_code = 'SAFE_RESERVE'
            AND cadence = 'MONTHLY'
            AND period_start = date_trunc('month', period_start)::date
            AND period_end = (date_trunc('month', period_start) + interval '1 month - 1 day')::date)
        OR
        (account_code IN ('PURCHASE_DRAWER', 'PETTY_CASH')
            AND cadence = 'DAILY'
            AND period_start = period_end)
    )
);

CREATE UNIQUE INDEX uk_cash_period_one_active_per_account
ON cash_control_periods (account_code)
WHERE state IN ('BASELINE_REQUIRED', 'OPEN', 'COUNTING', 'VARIANCE_PENDING', 'REOPENED');
CREATE INDEX idx_cash_period_account_dates ON cash_control_periods (account_code, period_start, period_end);

CREATE TABLE cash_custody_handovers (
    id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_code                  VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    outgoing_operator_id          BIGINT NOT NULL REFERENCES operators(id),
    proposed_incoming_operator_id BIGINT NOT NULL REFERENCES operators(id),
    initiated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    reason                        TEXT,
    idempotency_key               VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT ck_cash_custody_distinct_people CHECK (
        outgoing_operator_id <> proposed_incoming_operator_id
    )
);

CREATE TABLE cash_custody_handover_actions (
    id                BIGSERIAL PRIMARY KEY,
    handover_id       UUID NOT NULL REFERENCES cash_custody_handovers(id),
    action_type       VARCHAR(32) NOT NULL,
    actor_operator_id BIGINT NOT NULL REFERENCES operators(id),
    approval_id       BIGINT,
    reason            TEXT,
    acted_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key   VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_cash_custody_action UNIQUE (handover_id),
    CONSTRAINT ck_cash_custody_action_type CHECK (
        action_type IN ('CONFIRMED', 'CANCELLED', 'EMERGENCY_TAKEOVER')
    ),
    CONSTRAINT ck_cash_custody_action_evidence CHECK (
        (action_type = 'CONFIRMED' AND approval_id IS NULL)
        OR (action_type = 'CANCELLED' AND approval_id IS NULL
            AND reason IS NOT NULL AND length(btrim(reason)) > 0)
        OR (action_type = 'EMERGENCY_TAKEOVER' AND approval_id IS NOT NULL
            AND reason IS NOT NULL AND length(btrim(reason)) > 0)
    )
);

ALTER TABLE cash_account_states
ADD COLUMN pending_custody_handover_id UUID UNIQUE REFERENCES cash_custody_handovers(id);

CREATE TABLE cash_count_sessions (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    period_id                BIGINT NOT NULL REFERENCES cash_control_periods(id),
    session_token            UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    status                   VARCHAR(24) NOT NULL DEFAULT 'OPEN',
    frozen_event_seq         BIGINT NOT NULL CHECK (frozen_event_seq >= 0),
    frozen_expected_total    NUMERIC(14,0) CHECK (frozen_expected_total >= 0),
    frozen_custody_seq       BIGINT CHECK (frozen_custody_seq >= 0),
    period_version_at_open   BIGINT NOT NULL CHECK (period_version_at_open >= 0),
    opened_by_operator_id    BIGINT NOT NULL REFERENCES operators(id),
    opened_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key          VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT ck_cash_count_session_status CHECK (
        status = 'OPEN'
    )
);

CREATE TABLE cash_count_attempts (
    id                     BIGSERIAL PRIMARY KEY,
    session_id             UUID NOT NULL REFERENCES cash_count_sessions(id),
    attempt_no             SMALLINT NOT NULL CHECK (attempt_no BETWEEN 1 AND 3),
    status                 VARCHAR(24) NOT NULL DEFAULT 'SUBMITTED',
    counted_total          NUMERIC(14,0) NOT NULL CHECK (counted_total >= 0),
    denomination_vector_hash VARCHAR(64),
    counted_by_operator_id BIGINT NOT NULL REFERENCES operators(id),
    counted_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key        VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_cash_count_attempt_no UNIQUE (session_id, attempt_no),
    CONSTRAINT ck_cash_count_attempt_initial_only CHECK (status = 'SUBMITTED'),
    CONSTRAINT ck_cash_count_attempt_hash_server_derived CHECK (denomination_vector_hash IS NULL)
);

CREATE TABLE cash_count_denomination_lines (
    id                 BIGSERIAL PRIMARY KEY,
    attempt_id         BIGINT NOT NULL REFERENCES cash_count_attempts(id),
    denomination_value INTEGER NOT NULL,
    quantity           INTEGER NOT NULL CHECK (quantity >= 0),
    line_amount        NUMERIC(14,0) GENERATED ALWAYS AS (denomination_value::NUMERIC * quantity) STORED,
    CONSTRAINT uk_cash_count_denomination UNIQUE (attempt_id, denomination_value),
    CONSTRAINT ck_cash_count_denomination_value CHECK (
        denomination_value IN (10000, 5000, 1000, 500, 100, 50, 10, 5, 1)
    )
);

CREATE TABLE cash_count_session_actions (
    id                BIGSERIAL PRIMARY KEY,
    session_id        UUID NOT NULL REFERENCES cash_count_sessions(id),
    action_type       VARCHAR(24) NOT NULL,
    selected_attempt_id BIGINT REFERENCES cash_count_attempts(id),
    approval_id       BIGINT,
    actor_operator_id BIGINT NOT NULL REFERENCES operators(id),
    reason            TEXT,
    acted_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key   VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_cash_count_session_terminal UNIQUE (session_id),
    CONSTRAINT ck_cash_count_session_action_type CHECK (
        action_type IN ('COMPLETED', 'ADJUDICATED', 'CANCELLED')
    ),
    CONSTRAINT ck_cash_count_session_action_selection CHECK (
        (action_type='COMPLETED' AND selected_attempt_id IS NOT NULL AND approval_id IS NULL)
        OR (action_type='ADJUDICATED' AND selected_attempt_id IS NOT NULL
            AND approval_id IS NOT NULL AND reason IS NOT NULL AND length(btrim(reason)) > 0)
        OR (action_type='CANCELLED' AND selected_attempt_id IS NULL AND approval_id IS NULL
            AND reason IS NOT NULL AND length(btrim(reason)) > 0)
    )
);

CREATE VIEW cash_count_session_current_state AS
SELECT s.*,
       COALESCE(a.action_type, 'OPEN') AS current_state,
       a.acted_at AS transitioned_at
FROM cash_count_sessions s
LEFT JOIN cash_count_session_actions a ON a.session_id=s.id;

-- -----------------------------------------------------------------------------
-- 5. Immutable close versions, variance facts, restricted envelopes, approvals.
-- -----------------------------------------------------------------------------

CREATE TABLE cash_close_versions (
    id                         BIGSERIAL PRIMARY KEY,
    period_id                  BIGINT NOT NULL REFERENCES cash_control_periods(id),
    revision                   INTEGER NOT NULL CHECK (revision > 0),
    previous_close_version_id  BIGINT REFERENCES cash_close_versions(id),
    count_session_id           UUID NOT NULL REFERENCES cash_count_sessions(id),
    selected_attempt_id        BIGINT NOT NULL REFERENCES cash_count_attempts(id),
    state                      VARCHAR(40) NOT NULL,
    opening_total              NUMERIC(14,0) NOT NULL CHECK (opening_total >= 0),
    frozen_event_seq           BIGINT NOT NULL CHECK (frozen_event_seq >= 0),
    final_event_seq            BIGINT NOT NULL CHECK (final_event_seq >= 0),
    frozen_custody_seq         BIGINT CHECK (frozen_custody_seq >= 0),
    frozen_expected_total      NUMERIC(14,0),
    initial_actual_total       NUMERIC(14,0) NOT NULL CHECK (initial_actual_total >= 0),
    original_variance          NUMERIC(14,0),
    settlement_total           NUMERIC(14,0) NOT NULL DEFAULT 0 CHECK (settlement_total >= 0),
    final_actual_total         NUMERIC(14,0) NOT NULL CHECK (final_actual_total >= 0),
    final_difference           NUMERIC(14,0),
    next_opening_total         NUMERIC(14,0) NOT NULL CHECK (next_opening_total >= 0),
    loose_cash_total           NUMERIC(14,0) CHECK (loose_cash_total >= 0),
    sealed_verified_total      NUMERIC(14,0) CHECK (sealed_verified_total >= 0),
    counted_by_operator_id     BIGINT NOT NULL REFERENCES operators(id),
    closed_by_operator_id      BIGINT NOT NULL REFERENCES operators(id),
    approved_by_operator_id    BIGINT REFERENCES operators(id),
    counted_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key            VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_cash_close_period_revision UNIQUE (period_id, revision),
    CONSTRAINT ck_cash_close_state CHECK (state IN (
        'BASELINE_CLOSED', 'CLOSED_OK', 'CLOSED_VARIANCE_SETTLED', 'CLOSED_WITH_OPEN_VARIANCE'
    )),
    CONSTRAINT ck_cash_close_event_seq CHECK (
        final_event_seq >= frozen_event_seq
    ),
    CONSTRAINT ck_cash_close_variance_formula CHECK (
        frozen_expected_total IS NULL OR
        (original_variance IS NOT NULL
            AND original_variance = initial_actual_total - frozen_expected_total)
    ),
    CONSTRAINT ck_cash_close_final_difference CHECK (
        frozen_expected_total IS NULL OR
        (final_difference IS NOT NULL
            AND final_difference = final_actual_total - frozen_expected_total)
    ),
    CONSTRAINT ck_cash_close_state_amounts CHECK (
        (state = 'BASELINE_CLOSED'
            AND frozen_expected_total IS NULL
            AND original_variance IS NULL
            AND final_difference IS NULL
            AND settlement_total = 0
            AND final_actual_total = initial_actual_total
            AND next_opening_total = initial_actual_total)
        OR
        (state = 'CLOSED_OK'
            AND frozen_expected_total IS NOT NULL
            AND original_variance IS NOT NULL
            AND original_variance = 0
            AND settlement_total = 0
            AND final_actual_total = initial_actual_total
            AND final_actual_total = frozen_expected_total
            AND final_difference IS NOT NULL
            AND final_difference = 0)
        OR
        (state = 'CLOSED_VARIANCE_SETTLED'
            AND frozen_expected_total IS NOT NULL
            AND original_variance IS NOT NULL
            AND original_variance <> 0
            AND settlement_total = abs(original_variance)
            AND final_actual_total = frozen_expected_total
            AND final_difference IS NOT NULL
            AND final_difference = 0)
        OR
        (state = 'CLOSED_WITH_OPEN_VARIANCE'
            AND frozen_expected_total IS NOT NULL
            AND original_variance IS NOT NULL
            AND original_variance <> 0
            AND settlement_total = 0
            AND final_actual_total = initial_actual_total
            AND final_difference IS NOT NULL
            AND next_opening_total = initial_actual_total)
    )
);

ALTER TABLE cash_control_periods
    ADD CONSTRAINT fk_cash_period_active_close
    FOREIGN KEY (active_close_version_id) REFERENCES cash_close_versions(id),
    ADD CONSTRAINT fk_cash_period_opened_from_close
    FOREIGN KEY (opened_from_close_version_id) REFERENCES cash_close_versions(id);

CREATE TABLE cash_variance_cases (
    id                         BIGSERIAL PRIMARY KEY,
    account_code               VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    period_id                  BIGINT NOT NULL REFERENCES cash_control_periods(id),
    close_version_id           BIGINT NOT NULL UNIQUE REFERENCES cash_close_versions(id),
    kind                       VARCHAR(16) NOT NULL,
    original_expected          NUMERIC(14,0) NOT NULL CHECK (original_expected >= 0),
    initial_actual             NUMERIC(14,0) NOT NULL CHECK (initial_actual >= 0),
    original_variance          NUMERIC(14,0) NOT NULL CHECK (original_variance <> 0),
    status                     VARCHAR(24) NOT NULL DEFAULT 'OPEN',
    cause_code                 VARCHAR(48),
    next_review_at             TIMESTAMPTZ,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_variance_kind CHECK (kind IN ('SHORTAGE', 'OVERAGE')),
    CONSTRAINT ck_cash_variance_status CHECK (status = 'OPEN'),
    CONSTRAINT ck_cash_variance_formula CHECK (
        original_variance = initial_actual - original_expected
    ),
    CONSTRAINT ck_cash_variance_kind_sign CHECK (
        (kind = 'SHORTAGE' AND original_variance < 0) OR
        (kind = 'OVERAGE' AND original_variance > 0)
    )
);
CREATE INDEX idx_cash_variance_open ON cash_variance_cases (account_code, status, next_review_at)
WHERE status <> 'RESOLVED';

CREATE TABLE cash_variance_case_actions (
    id                BIGSERIAL PRIMARY KEY,
    variance_case_id  BIGINT NOT NULL REFERENCES cash_variance_cases(id),
    action_type       VARCHAR(32) NOT NULL,
    approval_id       BIGINT,
    liability_decision VARCHAR(20),
    liable_operator_id BIGINT REFERENCES operators(id),
    resolution_code   VARCHAR(48),
    actor_operator_id BIGINT NOT NULL REFERENCES operators(id),
    reason            TEXT NOT NULL,
    acted_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key   VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_cash_variance_case_action UNIQUE (variance_case_id, action_type),
    CONSTRAINT ck_cash_variance_case_action_type CHECK (
        action_type IN ('TEMP_SETTLED', 'LIABILITY_DECIDED', 'RESOLVED')
    ),
    CONSTRAINT ck_cash_variance_case_action_reason CHECK (length(btrim(reason)) > 0),
    CONSTRAINT ck_cash_variance_case_action_evidence CHECK (
        (action_type='TEMP_SETTLED'
            AND approval_id IS NOT NULL
            AND liability_decision IS NULL AND liable_operator_id IS NULL AND resolution_code IS NULL)
        OR (action_type='LIABILITY_DECIDED'
            AND approval_id IS NOT NULL AND resolution_code IS NULL
            AND liability_decision IS NOT NULL
            AND ((liability_decision='NOT_LIABLE' AND liable_operator_id IS NULL)
              OR (liability_decision='DECIDED' AND liable_operator_id IS NOT NULL)))
        OR (action_type='RESOLVED'
            AND approval_id IS NOT NULL
            AND liability_decision IS NULL AND liable_operator_id IS NULL
            AND resolution_code IS NOT NULL
            AND length(btrim(resolution_code)) > 0)
    )
);

CREATE VIEW cash_variance_case_current_state AS
SELECT vc.*,
       CASE WHEN resolved.id IS NOT NULL THEN 'RESOLVED'
            WHEN temporary.id IS NOT NULL THEN 'TEMP_SETTLED'
            ELSE 'OPEN' END AS current_state,
       liability.liability_decision,
       liability.liable_operator_id AS decided_liable_operator_id,
       liability.actor_operator_id AS liability_decided_by_operator_id,
       resolved.resolution_code,
       resolved.actor_operator_id AS resolved_by_operator_id
FROM cash_variance_cases vc
LEFT JOIN cash_variance_case_actions temporary
  ON temporary.variance_case_id=vc.id AND temporary.action_type='TEMP_SETTLED'
LEFT JOIN cash_variance_case_actions liability
  ON liability.variance_case_id=vc.id AND liability.action_type='LIABILITY_DECIDED'
LEFT JOIN cash_variance_case_actions resolved
  ON resolved.variance_case_id=vc.id AND resolved.action_type='RESOLVED';

CREATE TABLE restricted_cash_envelopes (
    id                       BIGSERIAL PRIMARY KEY,
    seal_no                  VARCHAR(80) NOT NULL UNIQUE,
    variance_case_id         BIGINT NOT NULL UNIQUE REFERENCES cash_variance_cases(id),
    amount                   NUMERIC(14,0) NOT NULL CHECK (amount > 0),
    storage_account          VARCHAR(32) NOT NULL DEFAULT 'SAFE_RESERVE',
    state                    VARCHAR(20) NOT NULL DEFAULT 'SEALED',
    sealed_by_operator_id    BIGINT NOT NULL REFERENCES operators(id),
    received_by_operator_id  BIGINT NOT NULL REFERENCES operators(id),
    sealed_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at              TIMESTAMPTZ,
    seal_event_id            BIGINT UNIQUE REFERENCES cash_events(id) DEFERRABLE INITIALLY DEFERRED,
    seal_custody_seq         BIGINT NOT NULL UNIQUE CHECK (seal_custody_seq > 0),
    release_event_id         BIGINT UNIQUE REFERENCES cash_events(id),
    CONSTRAINT ck_restricted_envelope_storage CHECK (storage_account = 'SAFE_RESERVE'),
    CONSTRAINT ck_restricted_envelope_state CHECK (state = 'SEALED'),
    CONSTRAINT ck_restricted_envelope_release CHECK (
        released_at IS NULL AND release_event_id IS NULL
    )
);
CREATE INDEX idx_restricted_envelopes_sealed ON restricted_cash_envelopes (state, sealed_at)
WHERE state = 'SEALED';

CREATE TABLE restricted_cash_envelope_actions (
    id                BIGSERIAL PRIMARY KEY,
    envelope_id       BIGINT NOT NULL REFERENCES restricted_cash_envelopes(id),
    action_type       VARCHAR(32) NOT NULL,
    amount            NUMERIC(14,0) NOT NULL CHECK (amount > 0),
    event_id          BIGINT NOT NULL UNIQUE REFERENCES cash_events(id),
    custody_seq       BIGINT NOT NULL UNIQUE CHECK (custody_seq > 0),
    actor_operator_id BIGINT NOT NULL REFERENCES operators(id),
    approved_by_operator_id BIGINT NOT NULL REFERENCES operators(id),
    reason            TEXT NOT NULL,
    acted_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key   VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_restricted_envelope_effective_action UNIQUE (envelope_id),
    CONSTRAINT ck_restricted_envelope_action_type CHECK (action_type = 'RELEASED_TO_AVAILABLE'),
    CONSTRAINT ck_restricted_envelope_action_reason CHECK (length(btrim(reason)) > 0)
);

CREATE VIEW restricted_cash_envelope_current_state AS
SELECT e.*,
       CASE WHEN a.id IS NULL THEN 'SEALED' ELSE 'RELEASED' END AS current_state,
       a.event_id AS effective_event_id,
       a.acted_at AS transitioned_at
FROM restricted_cash_envelopes e
LEFT JOIN restricted_cash_envelope_actions a ON a.envelope_id=e.id;

CREATE TABLE cash_close_envelope_verifications (
    id                      BIGSERIAL PRIMARY KEY,
    close_version_id        BIGINT NOT NULL REFERENCES cash_close_versions(id),
    envelope_id             BIGINT NOT NULL REFERENCES restricted_cash_envelopes(id),
    verified_amount         NUMERIC(14,0) NOT NULL CHECK (verified_amount > 0),
    verified_by_operator_id BIGINT NOT NULL REFERENCES operators(id),
    verified_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_cash_close_envelope_verification UNIQUE (close_version_id, envelope_id)
);

ALTER TABLE cash_events
    ADD CONSTRAINT fk_cash_event_variance_case
    FOREIGN KEY (variance_case_id) REFERENCES cash_variance_cases(id),
    ADD CONSTRAINT fk_cash_event_envelope
    FOREIGN KEY (envelope_id) REFERENCES restricted_cash_envelopes(id);

CREATE TABLE cash_variance_settlements (
    id                         BIGSERIAL PRIMARY KEY,
    variance_case_id           BIGINT NOT NULL REFERENCES cash_variance_cases(id),
    settlement_type            VARCHAR(32) NOT NULL,
    amount                     NUMERIC(14,0) NOT NULL CHECK (amount > 0),
    event_id                   BIGINT NOT NULL UNIQUE REFERENCES cash_events(id),
    case_action_id             BIGINT NOT NULL UNIQUE REFERENCES cash_variance_case_actions(id)
                               DEFERRABLE INITIALLY DEFERRED,
    envelope_id                BIGINT UNIQUE REFERENCES restricted_cash_envelopes(id),
    funds_provider_operator_id BIGINT REFERENCES operators(id),
    funds_provider_name        VARCHAR(100),
    cash_handler_operator_id   BIGINT NOT NULL REFERENCES operators(id),
    approved_by_operator_id    BIGINT NOT NULL REFERENCES operators(id),
    reason                     TEXT NOT NULL,
    settled_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    idempotency_key            VARCHAR(160) NOT NULL UNIQUE,
    CONSTRAINT uk_cash_variance_effective_settlement UNIQUE (variance_case_id, settlement_type),
    CONSTRAINT ck_cash_variance_settlement_type CHECK (settlement_type IN (
        'SHORTAGE_TOPUP', 'OVERAGE_SEALED', 'PROVIDER_REFUND'
    )),
    CONSTRAINT ck_cash_variance_settlement_reference CHECK (
        (settlement_type = 'OVERAGE_SEALED' AND envelope_id IS NOT NULL) OR
        (settlement_type <> 'OVERAGE_SEALED' AND envelope_id IS NULL)
    ),
    CONSTRAINT ck_cash_variance_settlement_provider CHECK (
        settlement_type NOT IN ('SHORTAGE_TOPUP','PROVIDER_REFUND')
        OR funds_provider_operator_id IS NOT NULL
        OR COALESCE(length(btrim(funds_provider_name)), 0) > 0
    ),
    CONSTRAINT ck_cash_variance_settlement_reason CHECK (length(btrim(reason)) > 0)
);
CREATE UNIQUE INDEX uk_cash_provider_refund_business_action
ON cash_events (variance_case_id)
WHERE event_type='VARIANCE_PROVIDER_REFUND_OUT';

CREATE TABLE cash_action_approvals (
    id                    BIGSERIAL PRIMARY KEY,
    action_type           VARCHAR(48) NOT NULL,
    aggregate_type        VARCHAR(48) NOT NULL,
    aggregate_id          VARCHAR(160) NOT NULL,
    decision              VARCHAR(16) NOT NULL,
    actor_operator_id     BIGINT NOT NULL REFERENCES operators(id),
    approver_operator_id  BIGINT NOT NULL REFERENCES operators(id),
    reason                TEXT NOT NULL,
    idempotency_key       VARCHAR(160) NOT NULL UNIQUE,
    decided_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_cash_action_approval_type CHECK (action_type IN (
        'FUND_MANAGEMENT', 'VARIANCE_SETTLEMENT', 'MANUAL_COUNT_ADJUDICATION',
        'VARIANCE_LIABILITY', 'VARIANCE_RESOLUTION',
        'EMERGENCY_CUSTODY_TAKEOVER', 'REOPEN', 'ENVELOPE_RELEASE'
    )),
    CONSTRAINT ck_cash_action_approval_decision CHECK (decision IN ('APPROVED', 'REJECTED')),
    CONSTRAINT ck_cash_action_approval_reason CHECK (length(btrim(reason)) > 0)
);
CREATE INDEX idx_cash_approvals_aggregate
ON cash_action_approvals (aggregate_type, aggregate_id, decided_at);

ALTER TABLE cash_count_session_actions
ADD CONSTRAINT fk_cash_count_session_adjudication_approval
FOREIGN KEY (approval_id) REFERENCES cash_action_approvals(id)
DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE cash_custody_handover_actions
ADD CONSTRAINT fk_cash_custody_emergency_approval
FOREIGN KEY (approval_id) REFERENCES cash_action_approvals(id)
DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE cash_variance_case_actions
    ADD CONSTRAINT fk_cash_variance_action_approval
        FOREIGN KEY (approval_id) REFERENCES cash_action_approvals(id)
        DEFERRABLE INITIALLY DEFERRED;

-- -----------------------------------------------------------------------------
-- 6. Database functions: account sequence, immutable facts, and commit checks.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION cash_assign_restricted_custody_seq()
RETURNS TRIGGER AS $$
DECLARE
    next_seq BIGINT;
BEGIN
    UPDATE cash_restricted_custody_state
    SET last_custody_seq=last_custody_seq+1
    WHERE singleton_id
    RETURNING last_custody_seq INTO next_seq;
    IF TG_TABLE_NAME='restricted_cash_envelopes' THEN
        NEW.seal_custody_seq := next_seq;
    ELSE
        NEW.custody_seq := next_seq;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_restricted_envelope_assign_custody_seq
BEFORE INSERT ON restricted_cash_envelopes
FOR EACH ROW EXECUTE FUNCTION cash_assign_restricted_custody_seq();
CREATE TRIGGER trg_restricted_envelope_action_assign_custody_seq
BEFORE INSERT ON restricted_cash_envelope_actions
FOR EACH ROW EXECUTE FUNCTION cash_assign_restricted_custody_seq();

CREATE OR REPLACE FUNCTION cash_freeze_count_custody_horizon()
RETURNS TRIGGER AS $$
BEGIN
    IF (SELECT account_code FROM cash_control_periods WHERE id=NEW.period_id)='SAFE_RESERVE' THEN
        SELECT last_custody_seq INTO NEW.frozen_custody_seq
        FROM cash_restricted_custody_state WHERE singleton_id;
    ELSE
        NEW.frozen_custody_seq := NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_count_session_freeze_custody
BEFORE INSERT ON cash_count_sessions
FOR EACH ROW EXECUTE FUNCTION cash_freeze_count_custody_horizon();

CREATE OR REPLACE FUNCTION cash_reject_attempt_after_terminal()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM id FROM cash_count_sessions WHERE id=NEW.session_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Count attempt must reference an existing count session';
    END IF;
    IF EXISTS (SELECT 1 FROM cash_count_session_actions WHERE session_id=NEW.session_id) THEN
        RAISE EXCEPTION 'Count session % is terminal; no later attempt may be appended', NEW.session_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_count_attempt_after_terminal
BEFORE INSERT ON cash_count_attempts
FOR EACH ROW EXECUTE FUNCTION cash_reject_attempt_after_terminal();

CREATE OR REPLACE FUNCTION cash_lock_count_session_for_terminal()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM id FROM cash_count_sessions WHERE id=NEW.session_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Count terminal action must reference an existing count session';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_count_action_session_lock
BEFORE INSERT ON cash_count_session_actions
FOR EACH ROW EXECUTE FUNCTION cash_lock_count_session_for_terminal();

CREATE OR REPLACE FUNCTION cash_assign_account_seq()
RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM cash_account_states
        WHERE account_code=NEW.account_code
          AND pending_custody_handover_id IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Cash posting is blocked while account % has a pending custody handover', NEW.account_code;
    END IF;
    UPDATE cash_account_states
    SET last_event_seq = last_event_seq + 1,
        version = version + 1,
        updated_at = now()
    WHERE account_code = NEW.account_code
    RETURNING last_event_seq INTO NEW.account_seq;

    IF NEW.account_seq IS NULL THEN
        RAISE EXCEPTION 'Unknown cash account: %', NEW.account_code;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_posting_assign_seq
BEFORE INSERT ON cash_postings
FOR EACH ROW EXECUTE FUNCTION cash_assign_account_seq();

CREATE OR REPLACE FUNCTION cash_reject_fact_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION '% is append-only; create a new fact instead', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_guard_control_period_update()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.account_code IS DISTINCT FROM OLD.account_code
       OR NEW.period_start IS DISTINCT FROM OLD.period_start
       OR NEW.period_end IS DISTINCT FROM OLD.period_end
       OR NEW.cadence IS DISTINCT FROM OLD.cadence
       OR NEW.opened_from_close_version_id IS DISTINCT FROM OLD.opened_from_close_version_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Cash control period identity fields are immutable';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_control_period_identity_guard
BEFORE UPDATE ON cash_control_periods
FOR EACH ROW EXECUTE FUNCTION cash_guard_control_period_update();

CREATE TRIGGER trg_cash_accounts_immutable BEFORE UPDATE OR DELETE ON cash_accounts
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_transfers_immutable BEFORE UPDATE OR DELETE ON cash_transfers
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_events_immutable BEFORE UPDATE OR DELETE ON cash_events
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_postings_immutable BEFORE UPDATE OR DELETE ON cash_postings
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_event_denominations_immutable BEFORE UPDATE OR DELETE ON cash_event_denomination_lines
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_custody_handovers_immutable BEFORE UPDATE OR DELETE ON cash_custody_handovers
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_custody_actions_immutable BEFORE UPDATE OR DELETE ON cash_custody_handover_actions
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_count_attempts_immutable BEFORE UPDATE OR DELETE ON cash_count_attempts
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_count_sessions_immutable BEFORE UPDATE OR DELETE ON cash_count_sessions
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_count_session_actions_immutable BEFORE UPDATE OR DELETE ON cash_count_session_actions
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_count_lines_immutable BEFORE UPDATE OR DELETE ON cash_count_denomination_lines
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_close_versions_immutable BEFORE UPDATE OR DELETE ON cash_close_versions
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_close_envelope_verifications_immutable BEFORE UPDATE OR DELETE ON cash_close_envelope_verifications
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_variance_cases_immutable BEFORE UPDATE OR DELETE ON cash_variance_cases
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_variance_case_actions_immutable BEFORE UPDATE OR DELETE ON cash_variance_case_actions
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_restricted_cash_envelopes_immutable BEFORE UPDATE OR DELETE ON restricted_cash_envelopes
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_restricted_cash_envelope_actions_immutable BEFORE UPDATE OR DELETE ON restricted_cash_envelope_actions
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_variance_settlements_immutable BEFORE UPDATE OR DELETE ON cash_variance_settlements
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_action_approvals_immutable BEFORE UPDATE OR DELETE ON cash_action_approvals
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_legacy_snapshots_immutable BEFORE UPDATE OR DELETE ON cash_legacy_close_snapshots
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_legacy_repairs_immutable BEFORE UPDATE OR DELETE ON cash_legacy_total_repairs
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();
CREATE TRIGGER trg_cash_migration_audit_immutable BEFORE UPDATE OR DELETE ON cash_schema_migration_audit
FOR EACH ROW EXECUTE FUNCTION cash_reject_fact_mutation();

CREATE OR REPLACE FUNCTION cash_assert_event_contract(p_event_id BIGINT)
RETURNS VOID AS $$
DECLARE
    e cash_events%ROWTYPE;
    posting_count INTEGER;
    posting_sum NUMERIC(14,0);
    matching_count INTEGER;
BEGIN
    SELECT * INTO e FROM cash_events WHERE id = p_event_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT count(*), COALESCE(sum(signed_amount), 0)
    INTO posting_count, posting_sum
    FROM cash_postings WHERE event_id = p_event_id;

    IF e.event_type = 'INTERNAL_TRANSFER' THEN
        IF NOT EXISTS (
            SELECT 1 FROM cash_transfers t
            WHERE t.id=e.transfer_id
              AND t.amount=e.amount
              AND t.actor_operator_id=e.actor_operator_id
              AND t.business_date=e.business_date
        ) THEN
            RAISE EXCEPTION 'INTERNAL_TRANSFER % must match transfer actor, business date and amount', e.id;
        END IF;

        SELECT count(*) INTO matching_count
        FROM cash_postings p
        JOIN cash_transfers t ON t.id = e.transfer_id
        WHERE p.event_id = e.id
          AND ((p.account_code = t.from_account AND p.signed_amount = -t.amount)
            OR (p.account_code = t.to_account AND p.signed_amount = t.amount))
          AND p.affects_operating_expected;
        IF posting_count <> 2 OR posting_sum <> 0 OR matching_count <> 2
           THEN
            RAISE EXCEPTION 'INTERNAL_TRANSFER % must have balanced, account-safe postings', e.id;
        END IF;
    ELSIF e.event_type = 'REVERSAL' THEN
        IF e.amount <> (SELECT amount FROM cash_events WHERE id=e.reversal_of_event_id)
           OR posting_count <> (SELECT count(*) FROM cash_postings WHERE event_id=e.reversal_of_event_id)
           OR EXISTS (
                SELECT account_code, signed_amount, affects_operating_expected
                FROM cash_postings WHERE event_id=e.id
                EXCEPT
                SELECT account_code, -signed_amount, affects_operating_expected
                FROM cash_postings WHERE event_id=e.reversal_of_event_id
           ) THEN
            RAISE EXCEPTION 'REVERSAL % must exactly reverse the original event', e.id;
        END IF;
    ELSE
        IF posting_count <> 1 THEN
            RAISE EXCEPTION 'Cash event % must have exactly one posting', e.id;
        END IF;

        SELECT count(*) INTO matching_count
        FROM cash_postings p
        WHERE p.event_id=e.id AND (
            (e.event_type='BANK_TO_SAFE_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='SAFE_EXTERNAL_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='CASH_ORDER_PAID_OUT' AND p.account_code='PURCHASE_DRAWER'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='CASH_ORDER_RETURN_IN' AND p.account_code='PURCHASE_DRAWER'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='PETTY_EXPENSE_PAID_OUT' AND p.account_code='PETTY_CASH'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='PETTY_EXPENSE_RETURN_IN' AND p.account_code='PETTY_CASH'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='PAYABLE_CASH_PAID_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='PAYABLE_CASH_RETURN_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='SHORTAGE_TOPUP_IN' AND p.account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                AND p.signed_amount=e.amount AND NOT p.affects_operating_expected
                AND e.variance_case_id IS NOT NULL) OR
            (e.event_type='OVERAGE_SEAL' AND p.account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                AND p.signed_amount=-e.amount AND NOT p.affects_operating_expected
                AND e.variance_case_id IS NOT NULL AND e.envelope_id IS NOT NULL) OR
            (e.event_type='SEALED_RELEASE_TO_SAFE_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected
                AND e.envelope_id IS NOT NULL) OR
            (e.event_type='VARIANCE_PROVIDER_REFUND_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected
                AND e.variance_case_id IS NOT NULL)
        );
        IF matching_count <> 1 THEN
            RAISE EXCEPTION 'Cash event % has an invalid account, direction, or expected-balance flag', e.id;
        END IF;
    END IF;

    IF e.event_type = 'INTERNAL_TRANSFER' THEN
        IF (SELECT count(*) FROM cash_event_denomination_lines WHERE event_id=e.id) <> 9
           OR (SELECT COALESCE(sum(line_amount),0) FROM cash_event_denomination_lines WHERE event_id=e.id) <> e.amount THEN
            RAISE EXCEPTION 'Transfer event % must have nine denomination lines whose total matches amount', e.id;
        END IF;
    ELSIF EXISTS (SELECT 1 FROM cash_event_denomination_lines WHERE event_id=e.id AND quantity=0) THEN
        RAISE EXCEPTION 'Non-transfer cash event % denomination quantities must be positive', e.id;
    ELSIF EXISTS (SELECT 1 FROM cash_event_denomination_lines WHERE event_id=e.id)
      AND (SELECT sum(line_amount) FROM cash_event_denomination_lines WHERE event_id=e.id) <> e.amount THEN
        RAISE EXCEPTION 'Cash event % denomination total does not match amount', e.id;
    END IF;

    IF e.event_type='OVERAGE_SEAL' AND NOT EXISTS (
        SELECT 1 FROM cash_variance_settlements s
        WHERE s.event_id=e.id AND s.envelope_id=e.envelope_id
          AND s.variance_case_id=e.variance_case_id
          AND s.settlement_type='OVERAGE_SEALED' AND s.amount=e.amount
    ) THEN
        RAISE EXCEPTION 'OVERAGE_SEAL % must have one exact envelope settlement', e.id;
    END IF;
    IF e.event_type='SEALED_RELEASE_TO_SAFE_IN' AND NOT EXISTS (
        SELECT 1 FROM restricted_cash_envelope_actions a
        WHERE a.event_id=e.id AND a.envelope_id=e.envelope_id
          AND a.action_type='RELEASED_TO_AVAILABLE' AND a.amount=e.amount
    ) THEN
        RAISE EXCEPTION 'SEALED_RELEASE_TO_SAFE_IN % must have one exact envelope action', e.id;
    END IF;
    IF e.event_type='VARIANCE_PROVIDER_REFUND_OUT' AND NOT EXISTS (
        SELECT 1 FROM cash_variance_settlements settlement
        WHERE settlement.event_id=e.id
          AND settlement.variance_case_id=e.variance_case_id
          AND settlement.settlement_type='PROVIDER_REFUND'
          AND settlement.amount=e.amount
    ) THEN
        RAISE EXCEPTION 'VARIANCE_PROVIDER_REFUND_OUT % must have one exact provider-refund settlement', e.id;
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_validate_event_from_event()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM cash_assert_event_contract(NEW.id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_validate_event_from_child()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM cash_assert_event_contract(NEW.event_id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_event_contract
AFTER INSERT ON cash_events DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_event_from_event();
CREATE CONSTRAINT TRIGGER trg_cash_posting_event_contract
AFTER INSERT ON cash_postings DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_event_from_child();
CREATE CONSTRAINT TRIGGER trg_cash_event_denomination_contract
AFTER INSERT ON cash_event_denomination_lines DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_event_from_child();

CREATE OR REPLACE FUNCTION cash_validate_transfer_contract()
RETURNS TRIGGER AS $$
BEGIN
    IF (SELECT count(*) FROM cash_events WHERE transfer_id=NEW.id AND event_type='INTERNAL_TRANSFER') <> 1 THEN
        RAISE EXCEPTION 'Cash transfer % must own exactly one INTERNAL_TRANSFER event', NEW.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_transfer_contract
AFTER INSERT ON cash_transfers DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_transfer_contract();

CREATE OR REPLACE FUNCTION cash_lock_custody_account()
RETURNS TRIGGER AS $$
DECLARE
    target_account VARCHAR(32);
BEGIN
    IF TG_TABLE_NAME='cash_custody_handovers' THEN
        target_account := NEW.account_code;
    ELSE
        SELECT account_code INTO target_account
        FROM cash_custody_handovers WHERE id=NEW.handover_id;
    END IF;
    PERFORM 1 FROM cash_account_states WHERE account_code=target_account FOR UPDATE;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_custody_handover_lock
BEFORE INSERT ON cash_custody_handovers
FOR EACH ROW EXECUTE FUNCTION cash_lock_custody_account();
CREATE TRIGGER trg_cash_custody_action_lock
BEFORE INSERT ON cash_custody_handover_actions
FOR EACH ROW EXECUTE FUNCTION cash_lock_custody_account();

CREATE OR REPLACE FUNCTION cash_assert_all_custody_pointers()
RETURNS VOID AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM cash_account_states state
        LEFT JOIN LATERAL (
            SELECT count(*) AS open_count, min(handover.id::TEXT)::UUID AS open_id
            FROM cash_custody_handovers handover
            WHERE handover.account_code=state.account_code
              AND NOT EXISTS (
                  SELECT 1 FROM cash_custody_handover_actions action
                  WHERE action.handover_id=handover.id
              )
        ) open_handover ON TRUE
        WHERE open_handover.open_count<>CASE WHEN state.pending_custody_handover_id IS NULL THEN 0 ELSE 1 END
           OR (open_handover.open_count=1 AND open_handover.open_id<>state.pending_custody_handover_id)
           OR (state.pending_custody_handover_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM cash_custody_handovers handover
                WHERE handover.id=state.pending_custody_handover_id
                  AND handover.account_code=state.account_code
                  AND handover.outgoing_operator_id=state.current_custodian_operator_id
           ))
    ) THEN
        RAISE EXCEPTION 'Cash custody pending pointer must exactly match the account unique unterminated handover';
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_validate_custody_contract()
RETURNS TRIGGER AS $$
DECLARE
    target_handover UUID;
    handover cash_custody_handovers%ROWTYPE;
    action cash_custody_handover_actions%ROWTYPE;
    state cash_account_states%ROWTYPE;
BEGIN
    target_handover := COALESCE(
        (to_jsonb(NEW)->>'handover_id')::UUID,
        (to_jsonb(NEW)->>'id')::UUID
    );
    SELECT * INTO handover FROM cash_custody_handovers WHERE id=target_handover;
    SELECT * INTO action FROM cash_custody_handover_actions WHERE handover_id=target_handover;
    SELECT * INTO state FROM cash_account_states WHERE account_code=handover.account_code;
    PERFORM cash_assert_all_custody_pointers();
    IF action.id IS NULL THEN
        RETURN NEW;
    END IF;
    IF state.pending_custody_handover_id IS NOT NULL THEN
        RAISE EXCEPTION 'Terminal custody handover must clear the account pending pointer';
    END IF;
    IF action.action_type IN ('CANCELLED','EMERGENCY_TAKEOVER')
       AND (action.reason IS NULL OR length(btrim(action.reason))=0) THEN
        RAISE EXCEPTION '% custody handover requires a nonblank reason', action.action_type;
    END IF;
    IF action.action_type='CONFIRMED'
       AND (action.actor_operator_id<>handover.proposed_incoming_operator_id
            OR state.current_custodian_operator_id<>handover.proposed_incoming_operator_id) THEN
        RAISE EXCEPTION 'CONFIRMED custody actor must be the proposed incoming operator';
    ELSIF action.action_type='CANCELLED'
       AND (action.actor_operator_id<>handover.outgoing_operator_id
            OR state.current_custodian_operator_id<>handover.outgoing_operator_id) THEN
        RAISE EXCEPTION 'CANCELLED custody actor must be the outgoing operator';
    ELSIF action.action_type='EMERGENCY_TAKEOVER' THEN
        IF state.current_custodian_operator_id<>action.actor_operator_id OR NOT EXISTS (
            SELECT 1 FROM cash_action_approvals approval
            WHERE approval.id=action.approval_id
              AND approval.action_type='EMERGENCY_CUSTODY_TAKEOVER'
              AND approval.aggregate_type='CASH_CUSTODY_HANDOVER'
              AND approval.aggregate_id=handover.id::TEXT
              AND approval.decision='APPROVED'
              AND approval.actor_operator_id=action.actor_operator_id
        ) THEN
            RAISE EXCEPTION 'EMERGENCY custody takeover requires its exact approved action approval';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_custody_handover_contract
AFTER INSERT ON cash_custody_handovers DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_custody_contract();
CREATE CONSTRAINT TRIGGER trg_cash_custody_action_contract
AFTER INSERT ON cash_custody_handover_actions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_custody_contract();
CREATE OR REPLACE FUNCTION cash_validate_custody_pointer_side()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM cash_assert_all_custody_pointers();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER trg_cash_custody_pointer_contract
AFTER INSERT OR UPDATE OF current_custodian_operator_id, pending_custody_handover_id
ON cash_account_states DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_custody_pointer_side();

CREATE OR REPLACE FUNCTION cash_count_vector_identity(p_attempt_id BIGINT)
RETURNS TEXT AS $$
    SELECT array_agg(quantity ORDER BY denomination_value DESC)::TEXT
    FROM cash_count_denomination_lines
    WHERE attempt_id=p_attempt_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION cash_assert_count_session_terminal_policy(p_session_id UUID)
RETURNS VOID AS $$
DECLARE
    terminal_action cash_count_session_actions%ROWTYPE;
    frozen_expected NUMERIC(14,0);
    attempt_count INTEGER;
    first_id BIGINT;
    second_id BIGINT;
    third_id BIGINT;
    first_total NUMERIC(14,0);
    first_vector TEXT;
    second_vector TEXT;
    third_vector TEXT;
    selected_vector TEXT;
BEGIN
    SELECT * INTO terminal_action
    FROM cash_count_session_actions WHERE session_id=p_session_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF terminal_action.selected_attempt_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM cash_count_attempts attempt
        WHERE attempt.id=terminal_action.selected_attempt_id
          AND attempt.session_id=p_session_id
    ) THEN
        RAISE EXCEPTION 'Count session action selected attempt must belong to the same session';
    END IF;
    IF terminal_action.action_type='CANCELLED' THEN
        IF terminal_action.reason IS NULL OR length(btrim(terminal_action.reason))=0 THEN
            RAISE EXCEPTION 'CANCELLED count session action requires a nonblank reason';
        END IF;
        RETURN;
    END IF;
    IF terminal_action.action_type='ADJUDICATED'
       AND (terminal_action.reason IS NULL OR length(btrim(terminal_action.reason))=0) THEN
        RAISE EXCEPTION 'ADJUDICATED count session action requires a nonblank reason';
    END IF;
    SELECT frozen_expected_total INTO frozen_expected
    FROM cash_count_sessions WHERE id=p_session_id;
    SELECT count(*),
           max(id) FILTER (WHERE attempt_no=1),
           max(id) FILTER (WHERE attempt_no=2),
           max(id) FILTER (WHERE attempt_no=3),
           max(counted_total) FILTER (WHERE attempt_no=1)
    INTO attempt_count, first_id, second_id, third_id, first_total
    FROM cash_count_attempts WHERE session_id=p_session_id;
    first_vector := cash_count_vector_identity(first_id);
    second_vector := cash_count_vector_identity(second_id);
    third_vector := cash_count_vector_identity(third_id);
    selected_vector := cash_count_vector_identity(terminal_action.selected_attempt_id);

    IF terminal_action.action_type='COMPLETED' THEN
        IF attempt_count=1 AND frozen_expected IS NOT NULL AND first_total=frozen_expected
           AND terminal_action.selected_attempt_id=first_id THEN
            RETURN;
        ELSIF attempt_count=2 AND first_vector=second_vector AND selected_vector=first_vector THEN
            RETURN;
        ELSIF attempt_count=3 AND first_vector<>second_vector
          AND (third_vector=first_vector OR third_vector=second_vector)
          AND selected_vector=third_vector THEN
            RETURN;
        ELSIF attempt_count=2 AND first_vector<>second_vector THEN
            RAISE EXCEPTION 'Count session % requires a third attempt because the first two vectors differ', p_session_id;
        ELSE
            RAISE EXCEPTION 'COMPLETED count session % must select a database-matching denomination vector under the blind-count policy', p_session_id;
        END IF;
    END IF;

    IF attempt_count<>3 OR first_vector=second_vector OR first_vector=third_vector OR second_vector=third_vector THEN
        RAISE EXCEPTION 'ADJUDICATED count session % requires exactly three pairwise-distinct denomination vectors', p_session_id;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM cash_action_approvals approval
        WHERE approval.id=terminal_action.approval_id
          AND approval.action_type='MANUAL_COUNT_ADJUDICATION'
          AND approval.aggregate_type='CASH_COUNT_SESSION'
          AND approval.aggregate_id=p_session_id::TEXT
          AND approval.decision='APPROVED'
    ) THEN
        RAISE EXCEPTION 'ADJUDICATED count session action requires its approved manual-count approval';
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_validate_count_attempt_total()
RETURNS TRIGGER AS $$
DECLARE
    target_attempt_id BIGINT;
    target_session_id UUID;
    expected_total NUMERIC(14,0);
    line_count INTEGER;
    line_total NUMERIC(14,0);
    attempt_count INTEGER;
    minimum_attempt SMALLINT;
    maximum_attempt SMALLINT;
BEGIN
    target_attempt_id := COALESCE(
        (to_jsonb(NEW)->>'attempt_id')::BIGINT,
        (to_jsonb(NEW)->>'id')::BIGINT
    );
    SELECT counted_total, session_id INTO expected_total, target_session_id
    FROM cash_count_attempts WHERE id=target_attempt_id;
    SELECT count(*), COALESCE(sum(line_amount),0)
    INTO line_count, line_total
    FROM cash_count_denomination_lines
    WHERE attempt_id=target_attempt_id;
    IF expected_total IS NOT NULL AND (line_count <> 9 OR line_total <> expected_total) THEN
        RAISE EXCEPTION 'Count attempt % must have exactly nine denominations matching counted_total',
            target_attempt_id;
    END IF;
    SELECT count(*), min(attempt_no), max(attempt_no)
    INTO attempt_count, minimum_attempt, maximum_attempt
    FROM cash_count_attempts WHERE session_id=target_session_id;
    IF attempt_count > 0 AND (minimum_attempt <> 1 OR maximum_attempt <> attempt_count) THEN
        RAISE EXCEPTION 'Count attempts for session % must use contiguous attempt numbers from 1', target_session_id;
    END IF;
    PERFORM cash_assert_count_session_terminal_policy(target_session_id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_count_attempt_total
AFTER INSERT ON cash_count_attempts DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_count_attempt_total();
CREATE CONSTRAINT TRIGGER trg_cash_count_line_total
AFTER INSERT ON cash_count_denomination_lines DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_count_attempt_total();

CREATE OR REPLACE FUNCTION cash_validate_one_open_count_session()
RETURNS TRIGGER AS $$
DECLARE
    target_period_id BIGINT;
    open_count INTEGER;
BEGIN
    target_period_id := (to_jsonb(NEW)->>'period_id')::BIGINT;
    IF target_period_id IS NULL THEN
        SELECT period_id INTO target_period_id
        FROM cash_count_sessions
        WHERE id=(to_jsonb(NEW)->>'session_id')::UUID;
    END IF;
    PERFORM pg_advisory_xact_lock(580058000000 + target_period_id);
    SELECT count(*) INTO open_count
    FROM cash_count_sessions session
    WHERE session.period_id=target_period_id
      AND NOT EXISTS (
          SELECT 1 FROM cash_count_session_actions action
          WHERE action.session_id=session.id
      );
    IF open_count > 1 THEN
        RAISE EXCEPTION 'Cash period % cannot have more than one session without a terminal action', target_period_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_count_session_one_open
AFTER INSERT ON cash_count_sessions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_one_open_count_session();
CREATE CONSTRAINT TRIGGER trg_cash_count_action_one_open
AFTER INSERT ON cash_count_session_actions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_one_open_count_session();

CREATE OR REPLACE FUNCTION cash_validate_count_session_action_contract()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM cash_assert_count_session_terminal_policy(NEW.session_id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_count_session_action_contract
AFTER INSERT ON cash_count_session_actions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_count_session_action_contract();

CREATE OR REPLACE FUNCTION cash_assert_close_envelope_contract(p_close_id BIGINT)
RETURNS VOID AS $$
DECLARE
    close_fact cash_close_versions%ROWTYPE;
    account VARCHAR(32);
    session_horizon BIGINT;
    verified_total NUMERIC(14,0);
BEGIN
    SELECT * INTO close_fact FROM cash_close_versions WHERE id=p_close_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    SELECT account_code INTO account FROM cash_control_periods WHERE id=close_fact.period_id;
    IF account<>'SAFE_RESERVE' THEN
        IF close_fact.frozen_custody_seq IS NOT NULL
           OR EXISTS (SELECT 1 FROM cash_close_envelope_verifications WHERE close_version_id=p_close_id) THEN
            RAISE EXCEPTION 'Daily cash close % cannot contain restricted envelope verifications', p_close_id;
        END IF;
        RETURN;
    END IF;

    SELECT frozen_custody_seq INTO session_horizon
    FROM cash_count_sessions WHERE id=close_fact.count_session_id;
    IF session_horizon IS NULL OR close_fact.frozen_custody_seq IS DISTINCT FROM session_horizon THEN
        RAISE EXCEPTION 'SAFE close % must copy its count session restricted-custody horizon', p_close_id;
    END IF;
    IF (SELECT last_custody_seq FROM cash_restricted_custody_state WHERE singleton_id)<>session_horizon THEN
        RAISE EXCEPTION 'SAFE close % custody changed after the blind count started', p_close_id;
    END IF;
    IF EXISTS (
        SELECT 1
        FROM cash_close_envelope_verifications verification
        JOIN restricted_cash_envelopes envelope ON envelope.id=verification.envelope_id
        WHERE verification.close_version_id=p_close_id
          AND (verification.verified_amount<>envelope.amount
               OR envelope.seal_custody_seq>session_horizon
               OR EXISTS (
                    SELECT 1 FROM restricted_cash_envelope_actions release
                    WHERE release.envelope_id=envelope.id
                      AND release.custody_seq<=session_horizon
               ))
    ) THEN
        RAISE EXCEPTION 'SAFE close % envelope verification has an ineligible or wrong-amount bag', p_close_id;
    END IF;
    IF EXISTS (
        (SELECT envelope.id
         FROM restricted_cash_envelopes envelope
         WHERE envelope.seal_custody_seq<=session_horizon
           AND NOT EXISTS (
                SELECT 1 FROM restricted_cash_envelope_actions release
                WHERE release.envelope_id=envelope.id AND release.custody_seq<=session_horizon
           )
         EXCEPT
         SELECT verification.envelope_id
         FROM cash_close_envelope_verifications verification
         WHERE verification.close_version_id=p_close_id)
        UNION ALL
        (SELECT verification.envelope_id
         FROM cash_close_envelope_verifications verification
         WHERE verification.close_version_id=p_close_id
         EXCEPT
         SELECT envelope.id
         FROM restricted_cash_envelopes envelope
         WHERE envelope.seal_custody_seq<=session_horizon
           AND NOT EXISTS (
                SELECT 1 FROM restricted_cash_envelope_actions release
                WHERE release.envelope_id=envelope.id AND release.custody_seq<=session_horizon
           ))
    ) THEN
        RAISE EXCEPTION 'SAFE close % must verify the exact eligible SEALED envelope set', p_close_id;
    END IF;
    SELECT COALESCE(sum(verified_amount),0) INTO verified_total
    FROM cash_close_envelope_verifications WHERE close_version_id=p_close_id;
    IF close_fact.sealed_verified_total IS NULL OR close_fact.sealed_verified_total<>verified_total THEN
        RAISE EXCEPTION 'SAFE close % sealed total must equal its envelope verification facts', p_close_id;
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_validate_close_account_contract()
RETURNS TRIGGER AS $$
DECLARE
    account VARCHAR(32);
    matching_cases INTEGER;
BEGIN
    SELECT account_code INTO account FROM cash_control_periods WHERE id=NEW.period_id;
    IF NOT EXISTS (
        SELECT 1
        FROM cash_count_sessions s
        JOIN cash_count_attempts a ON a.id=NEW.selected_attempt_id AND a.session_id=s.id
        JOIN cash_count_session_actions action
          ON action.session_id=s.id
         AND action.selected_attempt_id=a.id
         AND action.action_type IN ('COMPLETED','ADJUDICATED')
        WHERE s.id=NEW.count_session_id
          AND s.period_id=NEW.period_id
          AND s.frozen_event_seq=NEW.frozen_event_seq
          AND s.frozen_expected_total IS NOT DISTINCT FROM NEW.frozen_expected_total
          AND s.frozen_custody_seq IS NOT DISTINCT FROM NEW.frozen_custody_seq
          AND a.counted_total=NEW.initial_actual_total
          AND (SELECT count(*) FROM cash_count_denomination_lines l WHERE l.attempt_id=a.id)=9
          AND (SELECT COALESCE(sum(line_amount),0) FROM cash_count_denomination_lines l WHERE l.attempt_id=a.id)=a.counted_total
    ) THEN
        RAISE EXCEPTION 'Cash close % terminal count action and selected attempt must match period, frozen sequence and initial actual total', NEW.id;
    END IF;

    IF (NEW.revision=1 AND NEW.previous_close_version_id IS NOT NULL)
       OR (NEW.revision>1 AND NOT EXISTS (
            SELECT 1 FROM cash_close_versions previous
            WHERE previous.id=NEW.previous_close_version_id
              AND previous.period_id=NEW.period_id
              AND previous.revision=NEW.revision-1
       )) THEN
        RAISE EXCEPTION 'Cash close % revisions must form a contiguous same-period chain', NEW.id;
    END IF;

    SELECT count(*) INTO matching_cases
    FROM cash_variance_cases vc
    WHERE vc.close_version_id=NEW.id
      AND vc.period_id=NEW.period_id
      AND vc.account_code=account
      AND vc.original_expected=NEW.frozen_expected_total
      AND vc.initial_actual=NEW.initial_actual_total
      AND vc.original_variance=NEW.original_variance;
    IF NEW.state IN ('CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE') THEN
        IF matching_cases <> 1 THEN
            RAISE EXCEPTION 'Variance close % must have exactly one matching variance case', NEW.id;
        END IF;
    ELSIF EXISTS (SELECT 1 FROM cash_variance_cases vc WHERE vc.close_version_id=NEW.id) THEN
        RAISE EXCEPTION 'Non-variance close % cannot have a variance case', NEW.id;
    END IF;

    IF account <> 'SAFE_RESERVE' AND NEW.state='CLOSED_VARIANCE_SETTLED'
       AND (SELECT count(*)
            FROM cash_variance_cases vc
            JOIN cash_variance_settlements settlement ON settlement.variance_case_id=vc.id
            JOIN cash_variance_case_actions temporary
              ON temporary.id=settlement.case_action_id
             AND temporary.variance_case_id=vc.id
             AND temporary.action_type='TEMP_SETTLED'
            WHERE vc.close_version_id=NEW.id
              AND settlement.amount=abs(vc.original_variance)
              AND settlement.amount=NEW.settlement_total) <> 1 THEN
        RAISE EXCEPTION 'Daily settled variance close % must have one exact settlement and TEMP_SETTLED action', NEW.id;
    END IF;

    PERFORM cash_assert_close_envelope_contract(NEW.id);

    IF account='SAFE_RESERVE' THEN
        IF NEW.state='CLOSED_VARIANCE_SETTLED' THEN
            RAISE EXCEPTION 'SAFE_RESERVE cannot use CLOSED_VARIANCE_SETTLED';
        END IF;
        IF NEW.next_opening_total <> NEW.initial_actual_total THEN
            RAISE EXCEPTION 'SAFE_RESERVE next opening must be the actual count';
        END IF;
        IF NEW.loose_cash_total IS NULL OR NEW.loose_cash_total <> NEW.initial_actual_total THEN
            RAISE EXCEPTION 'SAFE_RESERVE initial actual must equal available loose cash';
        END IF;
        IF NEW.sealed_verified_total IS NULL THEN
            RAISE EXCEPTION 'SAFE_RESERVE sealed restricted custody must be verified separately';
        END IF;
    ELSE
        IF NEW.state='CLOSED_WITH_OPEN_VARIANCE' THEN
            RAISE EXCEPTION 'Daily cash accounts cannot close with an unsettled variance';
        END IF;
        IF NEW.next_opening_total <> NEW.final_actual_total THEN
            RAISE EXCEPTION 'Daily cash account next opening must equal final actual';
        END IF;
        IF NEW.loose_cash_total IS NOT NULL OR NEW.sealed_verified_total IS NOT NULL THEN
            RAISE EXCEPTION 'Daily cash account close cannot contain SAFE custody totals';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_close_account_contract
AFTER INSERT ON cash_close_versions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_close_account_contract();

CREATE OR REPLACE FUNCTION cash_validate_close_envelope_from_verification()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM cash_assert_close_envelope_contract(NEW.close_version_id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_close_envelope_verification_contract
AFTER INSERT ON cash_close_envelope_verifications DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_close_envelope_from_verification();

CREATE OR REPLACE FUNCTION cash_lock_close_period()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM id FROM cash_control_periods WHERE id=NEW.period_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cash close must reference an existing control period';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_close_period_lock
BEFORE INSERT ON cash_close_versions
FOR EACH ROW EXECUTE FUNCTION cash_lock_close_period();

CREATE OR REPLACE FUNCTION cash_lock_opened_from_source_period()
RETURNS TRIGGER AS $$
DECLARE
    source_period_id BIGINT;
BEGIN
    IF NEW.opened_from_close_version_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT period_id INTO source_period_id
    FROM cash_close_versions WHERE id=NEW.opened_from_close_version_id;
    IF source_period_id IS NULL THEN
        RAISE EXCEPTION 'Cash period opened-from close must exist';
    END IF;
    PERFORM id FROM cash_control_periods WHERE id=source_period_id FOR UPDATE;
    IF NOT EXISTS (
        SELECT 1
        FROM cash_close_versions source_close
        JOIN cash_control_periods source_period ON source_period.id=source_close.period_id
        WHERE source_close.id=NEW.opened_from_close_version_id
          AND source_period.id=source_period_id
          AND source_period.account_code=NEW.account_code
          AND source_period.period_end<NEW.period_start
          AND source_period.active_close_version_id=source_close.id
          AND source_period.state IN (
              'BASELINE_CLOSED','CLOSED_OK','CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
          AND NOT EXISTS (
              SELECT 1 FROM cash_close_versions later
              WHERE later.period_id=source_period.id AND later.revision>source_close.revision
          )
    ) THEN
        RAISE EXCEPTION 'Cash period opened-from close must be the active latest terminal close of an earlier same-account period';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cash_period_opened_from_source_lock
BEFORE INSERT OR UPDATE ON cash_control_periods
FOR EACH ROW EXECUTE FUNCTION cash_lock_opened_from_source_period();

CREATE OR REPLACE FUNCTION cash_assert_all_period_close_pointers()
RETURNS VOID AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM cash_control_periods period
        LEFT JOIN LATERAL (
            SELECT id, state FROM cash_close_versions
            WHERE period_id=period.id ORDER BY revision DESC LIMIT 1
        ) latest ON TRUE
        LEFT JOIN cash_close_versions active ON active.id=period.active_close_version_id
        WHERE (latest.id IS NULL AND period.active_close_version_id IS NOT NULL)
           OR (latest.id IS NOT NULL AND period.active_close_version_id IS DISTINCT FROM latest.id)
           OR (period.state IN ('BASELINE_CLOSED','CLOSED_OK','CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
               AND (active.id IS NULL OR active.state<>period.state))
           OR (period.state IN ('BASELINE_REQUIRED','OPEN')
               AND latest.id IS NOT NULL)
           OR (period.state='REOPENED' AND latest.id IS NULL)
    ) THEN
        RAISE EXCEPTION 'Every cash period close must atomically maintain its active latest close and matching period state';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM cash_control_periods dependent
        LEFT JOIN cash_close_versions source_close
          ON source_close.id=dependent.opened_from_close_version_id
        LEFT JOIN cash_control_periods source_period
          ON source_period.id=source_close.period_id
        WHERE dependent.opened_from_close_version_id IS NOT NULL
          AND (source_close.id IS NULL
               OR source_period.account_code<>dependent.account_code
               OR source_period.period_end>=dependent.period_start
               OR source_period.active_close_version_id<>source_close.id
               OR source_period.state NOT IN ('BASELINE_CLOSED','CLOSED_OK','CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
               OR EXISTS (
                    SELECT 1 FROM cash_close_versions later
                    WHERE later.period_id=source_period.id AND later.revision>source_close.revision
               ))
    ) THEN
        RAISE EXCEPTION 'Cash period opened-from close must be the active latest terminal close of an earlier same-account period';
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION cash_validate_all_period_close_pointers()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM cash_assert_all_period_close_pointers();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_period_close_pointers
AFTER INSERT OR UPDATE ON cash_control_periods DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_all_period_close_pointers();
CREATE CONSTRAINT TRIGGER trg_cash_close_period_pointer
AFTER INSERT ON cash_close_versions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_all_period_close_pointers();

CREATE OR REPLACE FUNCTION cash_validate_variance_case_contract()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM cash_close_versions cv
        JOIN cash_control_periods p ON p.id=cv.period_id
        WHERE cv.id=NEW.close_version_id
          AND p.id=NEW.period_id
          AND p.account_code=NEW.account_code
          AND cv.original_variance=NEW.original_variance
          AND cv.frozen_expected_total=NEW.original_expected
          AND cv.initial_actual_total=NEW.initial_actual
    ) THEN
        RAISE EXCEPTION 'Variance case does not match its immutable close version';
    END IF;
    IF NEW.account_code='SAFE_RESERVE' AND NEW.next_review_at IS NULL THEN
        RAISE EXCEPTION 'SAFE variance case requires next_review_at while it remains open';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_variance_case_contract
AFTER INSERT ON cash_variance_cases DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_variance_case_contract();

CREATE OR REPLACE FUNCTION cash_validate_variance_case_action_contract()
RETURNS TRIGGER AS $$
DECLARE
    case_account VARCHAR(32);
    expected_approval_type VARCHAR(48);
BEGIN
    SELECT account_code INTO case_account
    FROM cash_variance_cases WHERE id=NEW.variance_case_id;
    IF NEW.action_type='LIABILITY_DECIDED'
       AND NEW.liability_decision IS NULL THEN
        RAISE EXCEPTION 'LIABILITY_DECIDED variance action liability decision must be NOT_LIABLE or DECIDED';
    END IF;
    IF NEW.action_type='RESOLVED'
       AND (NEW.resolution_code IS NULL OR length(btrim(NEW.resolution_code))=0) THEN
        RAISE EXCEPTION 'RESOLVED variance action resolution code must be nonblank';
    END IF;
    expected_approval_type := CASE NEW.action_type
        WHEN 'TEMP_SETTLED' THEN 'VARIANCE_SETTLEMENT'
        WHEN 'LIABILITY_DECIDED' THEN 'VARIANCE_LIABILITY'
        ELSE 'VARIANCE_RESOLUTION'
    END;
    IF NOT EXISTS (
        SELECT 1 FROM cash_action_approvals approval
        WHERE approval.id=NEW.approval_id
          AND approval.action_type=expected_approval_type
          AND approval.aggregate_type='CASH_VARIANCE_CASE'
          AND approval.aggregate_id=NEW.variance_case_id::TEXT
          AND approval.decision='APPROVED'
          AND approval.actor_operator_id=NEW.actor_operator_id
    ) THEN
        RAISE EXCEPTION 'Variance case action % requires its exact approved action approval', NEW.id;
    END IF;

    IF NEW.action_type='TEMP_SETTLED' THEN
        IF case_account='SAFE_RESERVE' THEN
            RAISE EXCEPTION 'SAFE variance case cannot use TEMP_SETTLED';
        END IF;
        IF (SELECT count(*) FROM cash_variance_settlements settlement
            JOIN cash_action_approvals approval ON approval.id=NEW.approval_id
            WHERE settlement.case_action_id=NEW.id
              AND settlement.variance_case_id=NEW.variance_case_id
              AND settlement.settlement_type IN ('SHORTAGE_TOPUP','OVERAGE_SEALED')
              AND settlement.approved_by_operator_id=approval.approver_operator_id)<>1 THEN
            RAISE EXCEPTION 'TEMP_SETTLED variance action must own one exact same-case temporary settlement';
        END IF;
    ELSIF NEW.action_type='LIABILITY_DECIDED' THEN
        IF case_account<>'SAFE_RESERVE' AND NOT EXISTS (
            SELECT 1 FROM cash_variance_case_actions temporary
            WHERE temporary.variance_case_id=NEW.variance_case_id
              AND temporary.action_type='TEMP_SETTLED'
              AND temporary.id<NEW.id
        ) THEN
            RAISE EXCEPTION 'Daily liability decision requires an earlier TEMP_SETTLED action';
        END IF;
    ELSIF NEW.action_type='RESOLVED' THEN
        IF case_account<>'SAFE_RESERVE' AND NOT EXISTS (
            SELECT 1 FROM cash_variance_case_actions temporary
            WHERE temporary.variance_case_id=NEW.variance_case_id
              AND temporary.action_type='TEMP_SETTLED'
              AND temporary.id<NEW.id
        ) THEN
            RAISE EXCEPTION 'Daily variance case must transition through TEMP_SETTLED before RESOLVED';
        END IF;
        IF case_account='SAFE_RESERVE' AND EXISTS (
            SELECT 1 FROM cash_variance_case_actions temporary
            WHERE temporary.variance_case_id=NEW.variance_case_id
              AND temporary.action_type='TEMP_SETTLED'
        ) THEN
            RAISE EXCEPTION 'SAFE variance case resolves directly and cannot use TEMP_SETTLED';
        END IF;
        IF NEW.resolution_code='PROVIDER_REFUNDED' AND (
            NOT EXISTS (
                SELECT 1 FROM cash_variance_case_actions liability
                WHERE liability.variance_case_id=NEW.variance_case_id
                  AND liability.action_type='LIABILITY_DECIDED'
                  AND liability.liability_decision='NOT_LIABLE'
                  AND liability.id<NEW.id
            )
            OR (SELECT count(*) FROM cash_variance_settlements refund
                WHERE refund.case_action_id=NEW.id
                  AND refund.variance_case_id=NEW.variance_case_id
                  AND refund.settlement_type='PROVIDER_REFUND')<>1
        ) THEN
            RAISE EXCEPTION 'PROVIDER_REFUNDED resolution requires NOT_LIABLE evidence and one exact refund settlement';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_variance_case_action_contract
AFTER INSERT ON cash_variance_case_actions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_variance_case_action_contract();

CREATE OR REPLACE FUNCTION cash_validate_variance_settlement_contract()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.settlement_type='OVERAGE_SEALED' THEN
        IF NOT EXISTS (
            SELECT 1
            FROM cash_variance_cases vc
            JOIN cash_variance_case_actions action
              ON action.id=NEW.case_action_id
             AND action.variance_case_id=vc.id
             AND action.action_type='TEMP_SETTLED'
            JOIN restricted_cash_envelopes envelope ON envelope.id=NEW.envelope_id
            JOIN cash_events event ON event.id=NEW.event_id
            JOIN cash_postings posting ON posting.event_id=event.id
            WHERE vc.id=NEW.variance_case_id
              AND vc.kind='OVERAGE'
              AND NEW.amount=vc.original_variance
              AND envelope.variance_case_id=vc.id
              AND envelope.amount=NEW.amount
              AND envelope.seal_event_id=event.id
              AND event.event_type='OVERAGE_SEAL'
              AND event.variance_case_id=vc.id
              AND event.envelope_id=envelope.id
              AND event.amount=NEW.amount
              AND posting.account_code=vc.account_code
              AND posting.signed_amount=-NEW.amount
              AND NOT posting.affects_operating_expected
        ) THEN
            RAISE EXCEPTION 'OVERAGE_SEALED settlement must exactly match case, amount, drawer OUT event and envelope';
        END IF;
    ELSIF NEW.settlement_type='SHORTAGE_TOPUP' THEN
        IF NOT EXISTS (
            SELECT 1 FROM cash_variance_cases vc
            JOIN cash_variance_case_actions action
              ON action.id=NEW.case_action_id
             AND action.variance_case_id=vc.id
             AND action.action_type='TEMP_SETTLED'
            JOIN cash_events event ON event.id=NEW.event_id
            JOIN cash_postings posting ON posting.event_id=event.id
            WHERE vc.id=NEW.variance_case_id AND vc.kind='SHORTAGE'
              AND NEW.amount=-vc.original_variance
              AND event.event_type='SHORTAGE_TOPUP_IN'
              AND event.variance_case_id=vc.id AND event.amount=NEW.amount
              AND posting.account_code=vc.account_code
              AND posting.signed_amount=NEW.amount
              AND NOT posting.affects_operating_expected
        ) THEN
            RAISE EXCEPTION 'SHORTAGE_TOPUP settlement must exactly match case, amount, account and event';
        END IF;
    ELSIF NEW.settlement_type='PROVIDER_REFUND' THEN
        IF NOT EXISTS (
            SELECT 1 FROM cash_variance_cases vc
            JOIN cash_control_periods period ON period.id=vc.period_id
            JOIN cash_variance_settlements topup
              ON topup.variance_case_id=vc.id
             AND topup.settlement_type='SHORTAGE_TOPUP'
             AND topup.id<NEW.id
            JOIN cash_variance_case_actions liability
              ON liability.variance_case_id=vc.id
             AND liability.action_type='LIABILITY_DECIDED'
             AND liability.liability_decision='NOT_LIABLE'
            JOIN cash_variance_case_actions resolution
              ON resolution.id=NEW.case_action_id
             AND resolution.variance_case_id=vc.id
             AND resolution.action_type='RESOLVED'
             AND resolution.resolution_code='PROVIDER_REFUNDED'
            JOIN cash_action_approvals resolution_approval
              ON resolution_approval.id=resolution.approval_id
            JOIN cash_events event ON event.id=NEW.event_id
            JOIN cash_postings posting ON posting.event_id=event.id
            WHERE vc.id=NEW.variance_case_id
              AND vc.kind='SHORTAGE'
              AND vc.account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
              AND period.cadence='DAILY'
              AND NEW.amount=-vc.original_variance
              AND topup.amount=NEW.amount
              AND NEW.funds_provider_operator_id IS NOT DISTINCT FROM topup.funds_provider_operator_id
              AND NEW.funds_provider_name IS NOT DISTINCT FROM topup.funds_provider_name
              AND NEW.approved_by_operator_id=resolution_approval.approver_operator_id
              AND event.event_type='VARIANCE_PROVIDER_REFUND_OUT'
              AND event.variance_case_id=vc.id AND event.amount=NEW.amount
              AND posting.account_code='SAFE_RESERVE'
              AND posting.signed_amount=-NEW.amount
              AND posting.affects_operating_expected
        ) THEN
            RAISE EXCEPTION 'PROVIDER_REFUND requires a daily SHORTAGE, earlier exact top-up, same provider, NOT_LIABLE resolution and SAFE OUT event';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_cash_variance_settlement_contract
AFTER INSERT ON cash_variance_settlements DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_variance_settlement_contract();

CREATE OR REPLACE FUNCTION cash_validate_envelope_contract()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM cash_variance_cases vc
        WHERE vc.id=NEW.variance_case_id
          AND vc.kind='OVERAGE'
          AND vc.original_variance=NEW.amount
          AND NEW.seal_event_id IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM cash_variance_settlements s
              WHERE s.variance_case_id=vc.id
                AND s.envelope_id=NEW.id
                AND s.event_id=NEW.seal_event_id
                AND s.settlement_type='OVERAGE_SEALED'
                AND s.amount=NEW.amount
          )
    ) THEN
        RAISE EXCEPTION 'Restricted envelope must match one OVERAGE variance';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_restricted_envelope_contract
AFTER INSERT ON restricted_cash_envelopes DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_envelope_contract();

CREATE OR REPLACE FUNCTION cash_validate_envelope_action_contract()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM restricted_cash_envelopes envelope
        JOIN cash_events event ON event.id=NEW.event_id
        JOIN cash_postings posting ON posting.event_id=event.id
        WHERE envelope.id=NEW.envelope_id
          AND NEW.amount=envelope.amount
          AND event.event_type='SEALED_RELEASE_TO_SAFE_IN'
          AND event.envelope_id=envelope.id
          AND event.amount=NEW.amount
          AND posting.account_code='SAFE_RESERVE'
          AND posting.signed_amount=NEW.amount
          AND posting.affects_operating_expected
    ) THEN
        RAISE EXCEPTION 'Envelope release must exactly match envelope amount and SAFE available IN event';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_restricted_envelope_action_contract
AFTER INSERT ON restricted_cash_envelope_actions DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION cash_validate_envelope_action_contract();

COMMENT ON TABLE cash_accounts IS 'Exactly three spendable operational cash accounts; restricted envelopes are not accounts';
COMMENT ON TABLE cash_events IS 'Append-only authenticated cash event headers; legacy rows are never backfilled here';
COMMENT ON TABLE cash_postings IS 'Append-only signed per-account postings with monotonic account sequence';
COMMENT ON TABLE cash_close_versions IS 'Immutable close revisions preserving E, A0, V, settlement, Af and next opening';
COMMENT ON TABLE restricted_cash_envelopes IS 'Restricted overage custody sub-ledger stored in SAFE_RESERVE, never a fourth spendable account';

$cash_v71_sql$;

END

$cash_v71$;
