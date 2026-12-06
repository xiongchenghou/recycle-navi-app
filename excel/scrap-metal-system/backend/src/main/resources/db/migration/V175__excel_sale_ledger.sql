-- 売鉄記録 Excel（大王の手書き台帳）の取込先。月報の販売額だけが読む（裁定 111〔仮番〕追加 ④⑤・大王 2026-10-23「最新の Excel をそのまま系統へ」）。
-- 規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 画面は作らない。一度きりの取込で、データは規則（util/ExcelSaleLedgerRules）から生成した SQL を発布担当が流す（git には載せない）。
-- Web の伝票（slips）・出納帳・日報とは繋がない独立の表。取り消すときは imports の 1 行を消せば rows も消える。
-- 同じファイル（sha256）は 2 度入らない。月報は最も新しい取込（id 最大）の COUNTED 行だけを足す。
-- ⚠️ DB DEFAULT で時刻を置かない（RDS は UTC）。取込の SQL が JST を明示して書く。
CREATE TABLE excel_sale_ledger_imports (
    id              BIGSERIAL PRIMARY KEY,
    file_name       VARCHAR(255) NOT NULL,
    file_sha256     CHAR(64) NOT NULL,
    counted_rows    INTEGER NOT NULL,
    excluded_rows   INTEGER NOT NULL,
    review_rows     INTEGER NOT NULL,
    month_from      DATE,
    month_to        DATE,
    counted_amount  NUMERIC(14,0) NOT NULL,
    imported_by     VARCHAR(64) NOT NULL,
    imported_at     TIMESTAMP NOT NULL,
    CONSTRAINT uq_excel_sale_ledger_imports_sha UNIQUE (file_sha256)
);

CREATE TABLE excel_sale_ledger_rows (
    id                 BIGSERIAL PRIMARY KEY,
    import_id          BIGINT NOT NULL REFERENCES excel_sale_ledger_imports(id) ON DELETE CASCADE,
    sheet_name         VARCHAR(100) NOT NULL,
    excel_row          INTEGER NOT NULL,
    transaction_date   DATE,
    original_date      DATE,
    product_name       VARCHAR(200),
    company_name       VARCHAR(200),
    empty_weight       NUMERIC(12,2),
    gross_weight       NUMERIC(12,2),
    dust_weight        NUMERIC(12,2),
    net_weight         NUMERIC(12,2),
    unit_price_ex_tax  NUMERIC(12,2),
    unit_price_in_tax  NUMERIC(12,2),
    amount             NUMERIC(14,0),
    status             VARCHAR(20) NOT NULL,
    reason             VARCHAR(200),
    year_corrected     BOOLEAN NOT NULL,
    CONSTRAINT ck_excel_sale_ledger_rows_status CHECK (status IN ('COUNTED','EXCLUDED','NEEDS_REVIEW')),
    CONSTRAINT ck_excel_sale_ledger_rows_counted CHECK (status <> 'COUNTED'
        OR (transaction_date IS NOT NULL AND net_weight > 0 AND amount > 0)),
    CONSTRAINT uq_excel_sale_ledger_rows_cell UNIQUE (import_id, sheet_name, excel_row)
);

CREATE INDEX idx_excel_sale_ledger_rows_month ON excel_sale_ledger_rows (import_id, status, transaction_date);
