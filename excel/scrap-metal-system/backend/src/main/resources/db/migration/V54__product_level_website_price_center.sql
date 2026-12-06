-- V54: 订单系统商品级官网价格中心。
--
-- V53 的固定 18 项映射和审计表保留，供历史记录和可回退的旧发送端读取；日常
-- 公开不再依赖它。每个 products 行独立保存官网公开偏好、官网显示名/分类和全站排序。

ALTER TABLE products
    ADD COLUMN IF NOT EXISTS website_display_name_ja VARCHAR(240),
    ADD COLUMN IF NOT EXISTS website_category VARCHAR(120),
    ADD COLUMN IF NOT EXISTS website_sort_order INTEGER;

CREATE INDEX IF NOT EXISTS idx_products_website_public_sort
    ON products (website_public_active, website_sort_order, id);

-- 商品级官网回执缓存。这里没有外键指向旧 public_price_items，避免又把新机制
-- 锁回 18 项。完整响应、签名和凭据仍不落库。
CREATE TABLE IF NOT EXISTS website_price_center_product_status (
    product_id BIGINT PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT,
    website_item_id VARCHAR(100),
    source_product_id VARCHAR(120) NOT NULL,
    price_low DECIMAL(10,2),
    price_high DECIMAL(10,2),
    active BOOLEAN NOT NULL,
    order_requested_active BOOLEAN NOT NULL,
    reason_code VARCHAR(32) NOT NULL,
    image_url TEXT,
    image_status VARCHAR(16) NOT NULL,
    admin_url TEXT NOT NULL,
    synced_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_website_price_center_product_status_source UNIQUE (source_product_id),
    CONSTRAINT ck_website_price_center_product_reason CHECK
        (reason_code IN ('active','requested_inactive','inactive_source','invalid_price')),
    CONSTRAINT ck_website_price_center_product_image_status CHECK
        (image_status IN ('ready','missing'))
);

-- Public presentation attributes must invalidate the same snapshot generation
-- as a price change. Otherwise a sync that started just before a rename could
-- confirm a stale display name/order after the local edit committed.
CREATE OR REPLACE FUNCTION price_center_invalidate_product_public_presentation() RETURNS trigger AS $$
BEGIN
    IF NEW.website_display_name_ja IS DISTINCT FROM OLD.website_display_name_ja
       OR NEW.website_category IS DISTINCT FROM OLD.website_category
       OR NEW.website_sort_order IS DISTINCT FROM OLD.website_sort_order THEN
        PERFORM price_center_mark_snapshot_stale();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_price_center_invalidate_product_public_presentation ON products;
CREATE TRIGGER trg_price_center_invalidate_product_public_presentation
    AFTER UPDATE OF website_display_name_ja, website_category, website_sort_order ON products
    FOR EACH ROW EXECUTE FUNCTION price_center_invalidate_product_public_presentation();
