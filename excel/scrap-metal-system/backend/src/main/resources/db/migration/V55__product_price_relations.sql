-- 商品关联价格：dependent = base + fixed_delta。只存规则，不自动写入价格。
CREATE TABLE IF NOT EXISTS product_price_relations (
    dependent_product_id BIGINT PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT,
    base_product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    fixed_delta DECIMAL(10,2) NOT NULL,
    updated_by_operator_id BIGINT NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
    updated_by_name VARCHAR(100) NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_product_price_relation_distinct CHECK (dependent_product_id <> base_product_id),
    CONSTRAINT ck_product_price_relation_delta CHECK (fixed_delta BETWEEN -99999999 AND 99999999)
);

CREATE INDEX IF NOT EXISTS idx_product_price_relations_base ON product_price_relations(base_product_id);

CREATE TABLE IF NOT EXISTS product_price_relation_audit (
    id BIGSERIAL PRIMARY KEY,
    dependent_product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    base_product_id BIGINT,
    fixed_delta DECIMAL(10,2),
    action VARCHAR(16) NOT NULL CHECK (action IN ('UPSERT','DELETE')),
    actor_operator_id BIGINT NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
    actor_name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
