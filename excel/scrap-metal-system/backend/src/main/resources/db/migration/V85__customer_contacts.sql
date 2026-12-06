-- V85: 一位客户可保存多位联系人。名片 OCR 只在人工确认后写入这里，绝不覆盖客户/公司名。
CREATE TABLE customer_contacts (
    id                       BIGSERIAL PRIMARY KEY,
    customer_id              BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    name                     VARCHAR(120) NOT NULL,
    phone                    VARCHAR(50),
    is_primary               BOOLEAN NOT NULL DEFAULT FALSE,
    ocr_document_id          BIGINT REFERENCES customer_id_documents(id) ON DELETE SET NULL,
    ocr_source_text          TEXT,
    confirmed_by_operator_id BIGINT,
    confirmed_by_name        VARCHAR(100),
    confirmed_at             TIMESTAMP,
    created_at               TIMESTAMP NOT NULL,
    updated_at               TIMESTAMP NOT NULL,
    CONSTRAINT ck_customer_contacts_name CHECK (btrim(name) <> ''),
    CONSTRAINT ck_customer_contacts_ocr_confirmation CHECK (
        (confirmed_at IS NULL AND confirmed_by_operator_id IS NULL AND confirmed_by_name IS NULL)
        OR confirmed_at IS NOT NULL
    )
);
CREATE INDEX idx_customer_contacts_customer ON customer_contacts (customer_id, is_primary DESC, id);
CREATE UNIQUE INDEX uk_customer_contacts_one_primary ON customer_contacts (customer_id) WHERE is_primary;

CREATE TABLE customer_contact_audit (
    id                BIGSERIAL PRIMARY KEY,
    customer_id       BIGINT NOT NULL,
    contact_id        BIGINT,
    action            VARCHAR(24) NOT NULL,
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(100),
    actor_name        VARCHAR(100),
    actor_role        VARCHAR(20),
    before_json       JSONB,
    after_json        JSONB,
    created_at        TIMESTAMP NOT NULL,
    CONSTRAINT ck_customer_contact_audit_action CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'OCR_CONFIRM'))
);
CREATE INDEX idx_customer_contact_audit_customer ON customer_contact_audit (customer_id, created_at DESC);

COMMENT ON TABLE customer_contacts IS '客户的多名联系人。名片 OCR 结果必须人工确认后才写入；不覆盖 customers.name';
COMMENT ON COLUMN customer_contacts.ocr_source_text IS '人工确认时所依据的 OCR 原始结果（服务端保存，不接受客户端伪造）';
COMMENT ON TABLE customer_contact_audit IS '联系人增删改及 OCR 确认审计；保留操作当时的前后快照';
