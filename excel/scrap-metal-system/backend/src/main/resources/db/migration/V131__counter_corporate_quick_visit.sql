-- V131 は枝の仮番号。main 合流時に規則 A で確定する。
CREATE TABLE counter_visit_verifications (
    id UUID PRIMARY KEY,
    customer_id BIGINT NOT NULL REFERENCES customers(id),
    pc_tab_key VARCHAR(80) NOT NULL,
    plate_no VARCHAR(8) NOT NULL,
    facts_json JSONB NOT NULL,
    -- 1回の本次核验は1受付だけ。短期受付の削除で再利用可能に戻さないためFKを張らない。
    claimed_session_id UUID UNIQUE,
    recorded_at TIMESTAMP NOT NULL,
    recorded_by BIGINT NOT NULL,
    recorded_by_name VARCHAR(100) NOT NULL
);
ALTER TABLE counter_sessions ADD COLUMN reception_mode VARCHAR(24) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE counter_sessions ADD COLUMN verification_id UUID REFERENCES counter_visit_verifications(id);
ALTER TABLE counter_sessions ADD CONSTRAINT ck_counter_reception_mode CHECK (reception_mode IN ('STANDARD','CORPORATE_QUICK'));
-- 核验資料は長期保持。ephemeral受付や削除可能な伝票への逆向きFKを作らない。
CREATE TABLE slip_visit_verifications (
    slip_id BIGINT PRIMARY KEY ,
    session_id UUID NOT NULL ,
    verification_id UUID REFERENCES counter_visit_verifications(id),
    snapshot_json JSONB NOT NULL,
    recorded_at TIMESTAMP NOT NULL
);
CREATE TABLE slip_visit_verification_audit (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL ,
    previous_session_id UUID NOT NULL ,
    next_session_id UUID NOT NULL ,
    previous_snapshot_json JSONB NOT NULL,
    recorded_by BIGINT,
    recorded_by_name VARCHAR(100),
    recorded_at TIMESTAMP NOT NULL
);
CREATE INDEX idx_counter_visit_verification_company ON counter_visit_verifications(customer_id,recorded_at);
ALTER TABLE slip_legal_ledger DROP CONSTRAINT ck_sll_antique_method;
ALTER TABLE slip_legal_ledger ADD CONSTRAINT ck_sll_antique_method CHECK (antique_check_method IS NULL OR antique_check_method IN ('ID_PRESENTED','DECLARATION_AND_SIGNATURE','PC_VISIT_VERIFIED'));
