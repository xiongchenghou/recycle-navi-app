-- 税務用材質分類: 品目既定 + 伝票明細の取引時点スナップショット。
-- 税額・価格・記帳は変えない。2026-09-01以降の特定金属くず判定に必要な根拠だけを保持する。

ALTER TABLE products
    ADD COLUMN tax_material_classification VARCHAR(32) NOT NULL DEFAULT 'UNCLASSIFIED';

ALTER TABLE products
    ADD CONSTRAINT chk_products_tax_material_classification
    CHECK (tax_material_classification IN (
        'UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE'
    ));

ALTER TABLE slip_items
    ADD COLUMN tax_material_classification VARCHAR(32) NOT NULL DEFAULT 'UNCLASSIFIED',
    ADD COLUMN tax_material_classification_source VARCHAR(32) NOT NULL DEFAULT 'LEGACY_UNCLASSIFIED',
    ADD COLUMN tax_material_original_classification VARCHAR(32),
    ADD COLUMN tax_material_override_reason VARCHAR(200),
    ADD COLUMN tax_material_overridden_by VARCHAR(100),
    ADD COLUMN tax_material_overridden_at TIMESTAMP;

ALTER TABLE slip_items
    ADD CONSTRAINT chk_slip_items_tax_material_classification
    CHECK (tax_material_classification IN (
        'UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE'
    )),
    ADD CONSTRAINT chk_slip_items_tax_material_source
    CHECK (tax_material_classification_source IN (
        'LEGACY_UNCLASSIFIED', 'PRODUCT_DEFAULT', 'MANUAL_OVERRIDE'
    )),
    ADD CONSTRAINT chk_slip_items_tax_material_original
    CHECK (tax_material_original_classification IS NULL OR tax_material_original_classification IN (
        'UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE'
    )),
    ADD CONSTRAINT chk_slip_items_tax_material_override_shape
    CHECK (
        (tax_material_classification_source = 'MANUAL_OVERRIDE'
            AND tax_material_original_classification IS NOT NULL
            AND NULLIF(BTRIM(tax_material_override_reason), '') IS NOT NULL
            AND NULLIF(BTRIM(tax_material_overridden_by), '') IS NOT NULL
            AND tax_material_overridden_at IS NOT NULL)
        OR
        (tax_material_classification_source <> 'MANUAL_OVERRIDE'
            AND tax_material_original_classification IS NULL
            AND tax_material_override_reason IS NULL
            AND tax_material_overridden_by IS NULL
            AND tax_material_overridden_at IS NULL)
    );

CREATE TABLE product_tax_material_audit (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    old_classification VARCHAR(32) NOT NULL,
    new_classification VARCHAR(32) NOT NULL,
    reason VARCHAR(200) NOT NULL,
    actor_name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_product_tax_material_audit_values CHECK (
        old_classification IN ('UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE')
        AND new_classification IN ('UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE')
        AND old_classification <> new_classification
        AND NULLIF(BTRIM(reason), '') IS NOT NULL
        AND NULLIF(BTRIM(actor_name), '') IS NOT NULL
    )
);

CREATE INDEX idx_product_tax_material_audit_product_created
    ON product_tax_material_audit(product_id, created_at DESC, id DESC);
