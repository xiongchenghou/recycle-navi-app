-- 規則 A の仮番号。合流直前に main 最大 + 1 へ振り直す。
ALTER TABLE slip_items ADD COLUMN price_tax_mode VARCHAR(4) NOT NULL DEFAULT 'EXCL'
    CHECK (price_tax_mode IN ('EXCL', 'INCL'));
ALTER TABLE shipment_items ADD COLUMN price_tax_mode VARCHAR(4) NOT NULL DEFAULT 'EXCL'
    CHECK (price_tax_mode IN ('EXCL', 'INCL'));
COMMENT ON COLUMN slip_items.price_tax_mode IS '原単価の税区分（販売のみ）。旧行は EXCL';
COMMENT ON COLUMN shipment_items.price_tax_mode IS '派生販売伝票の原単価区分。手工出荷は EXCL';
