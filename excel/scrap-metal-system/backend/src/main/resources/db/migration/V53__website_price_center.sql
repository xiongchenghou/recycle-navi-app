-- V53: 官网价格中心。公开开关与内部营业 is_active 完全独立。
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS website_public_active BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS website_price_center_sync_state (
    id SMALLINT PRIMARY KEY,
    status VARCHAR(16) NOT NULL DEFAULT 'RETRYING',
    requested_generation BIGINT NOT NULL DEFAULT 0,
    last_attempt_at TIMESTAMP,
    last_confirmed_at TIMESTAMP,
    last_error_code VARCHAR(64),
    last_error_summary VARCHAR(240),
    actor_operator_id BIGINT,
    actor_login_code VARCHAR(100),
    actor_name VARCHAR(100),
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_website_price_center_sync_state_single_row CHECK (id = 1),
    CONSTRAINT ck_website_price_center_sync_status
        CHECK (status IN ('SYNCING','CONFIRMED','RETRYING'))
);

INSERT INTO website_price_center_sync_state (id, status)
VALUES (1, 'RETRYING')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS website_price_center_audit (
    id BIGSERIAL PRIMARY KEY,
    action VARCHAR(32) NOT NULL,
    public_item_id UUID,
    product_id BIGINT,
    old_price DECIMAL(10,2),
    new_price DECIMAL(10,2),
    old_website_public_active BOOLEAN,
    new_website_public_active BOOLEAN,
    website_flag_applied BOOLEAN NOT NULL DEFAULT FALSE,
    outcome_code VARCHAR(64) NOT NULL,
    actor_operator_id BIGINT NOT NULL,
    actor_login_code VARCHAR(100) NOT NULL,
    actor_name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_website_price_center_audit_created
    ON website_price_center_audit (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_website_price_center_audit_product
    ON website_price_center_audit (product_id, created_at DESC);

-- 官网状态的必要最小缓存。完整响应、sources、签名头与凭据均不保存。
CREATE TABLE IF NOT EXISTS website_price_center_item_status (
    public_item_id UUID PRIMARY KEY REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    website_item_id VARCHAR(100),
    price_low DECIMAL(10,2),
    price_high DECIMAL(10,2),
    active BOOLEAN NOT NULL,
    order_requested_active BOOLEAN NOT NULL,
    reason_code VARCHAR(32) NOT NULL,
    image_url TEXT,
    image_status VARCHAR(16) NOT NULL,
    admin_url TEXT NOT NULL,
    synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_website_price_center_item_reason CHECK
        (reason_code IN ('active','requested_inactive','missing_source','inactive_source','duplicate_source')),
    CONSTRAINT ck_website_price_center_item_image_status CHECK
        (image_status IN ('ready','missing'))
);

-- 官网完整快照的数据库级失效协议。旁路写入也必须和最终 CONFIRMED CAS 争用同一状态行。
CREATE OR REPLACE FUNCTION price_center_mark_snapshot_stale() RETURNS void AS $$
BEGIN
    UPDATE website_price_center_sync_state
    SET requested_generation = requested_generation + 1,
        status = 'SYNCING',
        last_error_code = NULL,
        last_error_summary = NULL,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = 1;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION price_center_invalidate_product_snapshot() RETURNS trigger AS $$
BEGIN
    IF NEW.unit_price IS DISTINCT FROM OLD.unit_price
       OR NEW.unit IS DISTINCT FROM OLD.unit
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.website_public_active IS DISTINCT FROM OLD.website_public_active THEN
        PERFORM price_center_mark_snapshot_stale();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_price_center_invalidate_products ON products;
CREATE TRIGGER trg_price_center_invalidate_products
    AFTER UPDATE OF unit_price, unit, is_active, website_public_active ON products
    FOR EACH ROW EXECUTE FUNCTION price_center_invalidate_product_snapshot();

CREATE OR REPLACE FUNCTION price_center_invalidate_mapping_rows() RETURNS trigger AS $$
DECLARE
    old_version_id BIGINT;
    new_version_id BIGINT;
    current_version_id BIGINT;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        old_version_id := OLD.mapping_version_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
        new_version_id := NEW.mapping_version_id;
    END IF;

    SELECT id INTO current_version_id
    FROM public_price_mapping_versions
    WHERE status = 'CONFIRMED'
    ORDER BY confirmed_at DESC NULLS LAST, id DESC
    LIMIT 1;

    IF current_version_id IS NOT NULL
       AND (current_version_id = old_version_id OR current_version_id = new_version_id) THEN
        PERFORM price_center_mark_snapshot_stale();
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_price_center_invalidate_mapping_rows ON public_price_mappings;
CREATE TRIGGER trg_price_center_invalidate_mapping_rows
    AFTER INSERT OR UPDATE OR DELETE ON public_price_mappings
    FOR EACH ROW EXECUTE FUNCTION price_center_invalidate_mapping_rows();

CREATE OR REPLACE FUNCTION price_center_invalidate_mapping_versions() RETURNS trigger AS $$
DECLARE
    should_invalidate BOOLEAN := FALSE;
    current_version_id BIGINT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT id INTO current_version_id
        FROM public_price_mapping_versions
        WHERE status = 'CONFIRMED'
        ORDER BY confirmed_at DESC NULLS LAST, id DESC
        LIMIT 1;
        should_invalidate := NEW.status = 'CONFIRMED' AND NEW.id = current_version_id;
    ELSIF TG_OP = 'DELETE' THEN
        should_invalidate := OLD.status = 'CONFIRMED';
    ELSE
        should_invalidate := (OLD.status = 'CONFIRMED' OR NEW.status = 'CONFIRMED')
            AND (OLD.status IS DISTINCT FROM NEW.status
                 OR OLD.mapping_version IS DISTINCT FROM NEW.mapping_version
                 OR OLD.confirmed_at IS DISTINCT FROM NEW.confirmed_at);
    END IF;

    IF should_invalidate THEN
        PERFORM price_center_mark_snapshot_stale();
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_price_center_invalidate_mapping_versions ON public_price_mapping_versions;
CREATE TRIGGER trg_price_center_invalidate_mapping_versions
    AFTER INSERT OR UPDATE OR DELETE ON public_price_mapping_versions
    FOR EACH ROW EXECUTE FUNCTION price_center_invalidate_mapping_versions();
