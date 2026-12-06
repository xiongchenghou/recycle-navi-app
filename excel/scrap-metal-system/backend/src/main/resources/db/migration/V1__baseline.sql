-- ============================================================
-- schema.sql - PostgreSQL DDL
-- MyBatis Plus 不自动建表，通过 Spring Boot 的 schema.sql 初始化
-- ============================================================

-- 顧客マスタ
CREATE TABLE IF NOT EXISTS customers (
    id BIGSERIAL PRIMARY KEY,
    region VARCHAR(50),
    plate_no VARCHAR(20),
    name VARCHAR(100) NOT NULL,
    features VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_transaction_at TIMESTAMP,
    pinyin VARCHAR(200),
    pinyin_initial VARCHAR(50),
    tags TEXT[],
    total_transactions INT DEFAULT 0,
    total_amount DECIMAL(14,0) DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_customer_plate ON customers(plate_no);
CREATE INDEX IF NOT EXISTS idx_customer_name ON customers(name);
CREATE INDEX IF NOT EXISTS idx_customer_region ON customers(region);

-- 既存テーブルへのカラム追加（ADD COLUMN IF NOT EXISTSでべき等性確保）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_transaction_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS pinyin VARCHAR(200);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS pinyin_initial VARCHAR(50);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS tags TEXT[];
ALTER TABLE customers ADD COLUMN IF NOT EXISTS total_transactions INT DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS total_amount DECIMAL(14,0) DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS photo TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS plate_region VARCHAR(10);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS plate_class VARCHAR(5);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS plate_kana VARCHAR(2);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS name_kana VARCHAR(200);

-- 旧唯一制約を削除
ALTER TABLE customers DROP CONSTRAINT IF EXISTS uk_customer_plate_name;
DROP INDEX IF EXISTS uk_customer_plate_full;

-- ============================================================
-- 請求書番号マスタ（発票号管理）
-- ============================================================
CREATE TABLE IF NOT EXISTS invoices (
    id BIGSERIAL PRIMARY KEY,
    invoice_no VARCHAR(50) NOT NULL,
    customer_id BIGINT NOT NULL,
    customer_name VARCHAR(100),
    status VARCHAR(20) DEFAULT 'ACTIVE',
    notes VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_invoice_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_invoice_no ON invoices(invoice_no);
CREATE INDEX IF NOT EXISTS idx_invoice_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoice_status ON invoices(status);

-- ============================================================
-- 顧客特殊開票ルール
-- ============================================================
CREATE TABLE IF NOT EXISTS customer_billing_rules (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    condition_type VARCHAR(30) NOT NULL,
    condition_operator VARCHAR(10) NOT NULL DEFAULT 'GTE',
    condition_value DECIMAL(12,2),
    action_description VARCHAR(255) NOT NULL,
    priority INT DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_billing_rule_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_billing_rule_customer ON customer_billing_rules(customer_id);

-- カラム追加後にインデックス作成
CREATE INDEX IF NOT EXISTS idx_customer_pinyin ON customers(pinyin);
CREATE INDEX IF NOT EXISTS idx_customer_pinyin_initial ON customers(pinyin_initial);
CREATE INDEX IF NOT EXISTS idx_customer_last_tx ON customers(last_transaction_at);
CREATE INDEX IF NOT EXISTS idx_customer_created ON customers(created_at);

-- 商品マスタ
CREATE TABLE IF NOT EXISTS products (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    unit_price DECIMAL(10,2) NOT NULL,
    category VARCHAR(50),
    dust_rate DECIMAL(5,2) DEFAULT 0,
    sort_order INT DEFAULT 0,
    price_direction VARCHAR(10) DEFAULT '-'
);
CREATE INDEX IF NOT EXISTS idx_product_name ON products(name);
CREATE INDEX IF NOT EXISTS idx_product_category ON products(category);

-- 操作員マスタ
CREATE TABLE IF NOT EXISTS operators (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    password_hash VARCHAR(128),
    role VARCHAR(20) DEFAULT 'OPERATOR',
    active BOOLEAN DEFAULT TRUE,
    last_login_at TIMESTAMP
);

-- 既存 operators テーブルへの認証カラム追加
ALTER TABLE operators ADD COLUMN IF NOT EXISTS password_hash VARCHAR(128);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS role VARCHAR(20) DEFAULT 'OPERATOR';
ALTER TABLE operators ADD COLUMN IF NOT EXISTS active BOOLEAN DEFAULT TRUE;
ALTER TABLE operators ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP;
ALTER TABLE operators ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT TRUE;
-- BCryptハッシュは最大60文字、既存128で十分だが念のためpassword_hashの型を拡張
ALTER TABLE operators ALTER COLUMN password_hash TYPE VARCHAR(255);

-- 伝票
CREATE TABLE IF NOT EXISTS slips (
    id BIGSERIAL PRIMARY KEY,
    slip_no INT NOT NULL UNIQUE,
    transaction_date TIMESTAMP NOT NULL,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    plate_no VARCHAR(20),
    region VARCHAR(50),
    operator_name VARCHAR(100),
    remarks VARCHAR(255),
    total_net_weight DECIMAL(12,2),
    total_amount DECIMAL(12,0),
    tax_amount DECIMAL(12,0)
);
CREATE INDEX IF NOT EXISTS idx_slip_no ON slips(slip_no);
CREATE INDEX IF NOT EXISTS idx_slip_date ON slips(transaction_date);
CREATE INDEX IF NOT EXISTS idx_slip_customer ON slips(customer_name);
CREATE INDEX IF NOT EXISTS idx_slip_plate ON slips(plate_no);

-- 伝票ステータス管理カラム追加
ALTER TABLE slips ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'SAVED';
ALTER TABLE slips ADD COLUMN IF NOT EXISTS printed_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS ledger_confirmed_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(100);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(255);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS payment_type VARCHAR(20);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS plate_region VARCHAR(10);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS plate_class VARCHAR(5);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS plate_kana VARCHAR(2);
CREATE INDEX IF NOT EXISTS idx_slip_status ON slips(status);

-- 伝票明細
CREATE TABLE IF NOT EXISTS slip_items (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    line_no INT,
    product_id BIGINT,
    product_name VARCHAR(100),
    gross_weight DECIMAL(10,2),
    empty_weight DECIMAL(10,2),
    dust_rate DECIMAL(5,2),
    dust_deduction DECIMAL(10,2),
    weight_deduction DECIMAL(10,2),
    net_weight DECIMAL(10,2),
    unit_price DECIMAL(10,2),
    amount DECIMAL(12,0),
    CONSTRAINT fk_slip_item_slip FOREIGN KEY (slip_id) REFERENCES slips(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_slip_item_slip ON slip_items(slip_id);

-- 日別統計
CREATE TABLE IF NOT EXISTS daily_stats (
    id BIGSERIAL PRIMARY KEY,
    "date" DATE NOT NULL,
    product_name VARCHAR(100),
    total_weight DECIMAL(12,2),
    total_amount DECIMAL(12,0),
    transaction_count INT,
    CONSTRAINT uk_stats_date_product UNIQUE ("date", product_name)
);
CREATE INDEX IF NOT EXISTS idx_stats_date ON daily_stats("date");
CREATE INDEX IF NOT EXISTS idx_stats_product ON daily_stats(product_name);

-- お気に入り商品
CREATE TABLE IF NOT EXISTS favorite_products (
    id BIGSERIAL PRIMARY KEY,
    operator_id BIGINT NOT NULL,
    product_id BIGINT NOT NULL,
    use_count INT DEFAULT 0,
    last_used TIMESTAMP,
    is_favorited BOOLEAN DEFAULT FALSE,
    CONSTRAINT uk_fav_operator_product UNIQUE (operator_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_fav_operator ON favorite_products(operator_id);

-- 銅価格履歴
CREATE TABLE IF NOT EXISTS copper_prices (
    id BIGSERIAL PRIMARY KEY,
    price_date DATE NOT NULL UNIQUE,
    price DECIMAL(10,2) NOT NULL,
    source VARCHAR(100) DEFAULT 'JX金属'
);
CREATE INDEX IF NOT EXISTS idx_copper_date ON copper_prices(price_date);

-- 備考常用項
CREATE TABLE IF NOT EXISTS common_remarks (
    id BIGSERIAL PRIMARY KEY,
    text VARCHAR(255) NOT NULL,
    use_count INT DEFAULT 0,
    last_used TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_remark_use ON common_remarks(use_count DESC);

-- pg_trgm 拡張（あいまい検索高速化）
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_customer_name_trgm ON customers USING GIN(name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_customer_tags ON customers USING GIN(tags);

-- slips テーブルに customer_id インデックス追加（顧客取引履歴クエリ高速化）
CREATE INDEX IF NOT EXISTS idx_slip_customer_id ON slips(customer_id);

-- 会社設定（1行のみ。伝票印刷に使用）
CREATE TABLE IF NOT EXISTS company_settings (
    id BIGSERIAL PRIMARY KEY,
    company_name VARCHAR(200),
    logo_image TEXT,
    slogan_text VARCHAR(200) DEFAULT 'リサイクル管理システム',
    postal_code VARCHAR(20),
    address VARCHAR(300),
    phone VARCHAR(50),
    fax VARCHAR(50),
    business_hours VARCHAR(200),
    stamp_image TEXT,
    footer_note1 TEXT,
    footer_note2 TEXT,
    invoice_title VARCHAR(100) DEFAULT '仕入伝票',
    weight_ticket_title VARCHAR(100) DEFAULT '計量票',
    copy1_label VARCHAR(50) DEFAULT '仕入伝票(控)',
    copy2_label VARCHAR(50) DEFAULT '仕入伝票',
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 顧客イベントテーブル（メモ・電話・訪問等の統合記録）
CREATE TABLE IF NOT EXISTS customer_events (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    event_type VARCHAR(50) NOT NULL,
    event_content TEXT,
    operator_name VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_event_customer FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_event_customer ON customer_events(customer_id);
CREATE INDEX IF NOT EXISTS idx_event_type ON customer_events(event_type);
CREATE INDEX IF NOT EXISTS idx_event_created ON customer_events(created_at);

-- ============================================================
-- 商品カテゴリマスタ（独立管理、ハードコード解消）
-- ============================================================
CREATE TABLE IF NOT EXISTS product_categories (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    display_order INT DEFAULT 0,
    color VARCHAR(7) DEFAULT '#64748b',
    icon VARCHAR(10) DEFAULT '',
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_category_order ON product_categories(display_order);

-- products テーブル拡張カラム
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit VARCHAR(10) DEFAULT 'kg';
ALTER TABLE products ADD COLUMN IF NOT EXISTS market_metal_type VARCHAR(30);
ALTER TABLE products ADD COLUMN IF NOT EXISTS recovery_rate DECIMAL(5,2);
ALTER TABLE products ADD COLUMN IF NOT EXISTS processing_fee DECIMAL(10,2) DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_product_active ON products(is_active);
CREATE INDEX IF NOT EXISTS idx_product_category_id ON products(category_id);

-- ============================================================
-- 価格変更履歴
-- ============================================================
CREATE TABLE IF NOT EXISTS price_history (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL,
    product_name VARCHAR(100) NOT NULL,
    old_price DECIMAL(10,2),
    new_price DECIMAL(10,2),
    old_dust_rate DECIMAL(5,2),
    new_dust_rate DECIMAL(5,2),
    change_type VARCHAR(20) NOT NULL,
    change_reason VARCHAR(255),
    operator_name VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_ph_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ph_product ON price_history(product_id);
CREATE INDEX IF NOT EXISTS idx_ph_created ON price_history(created_at);

-- ============================================================
-- 市場参考価格（銅建値・LME・為替レート等）
-- ============================================================
CREATE TABLE IF NOT EXISTS market_prices (
    id BIGSERIAL PRIMARY KEY,
    price_date DATE NOT NULL,
    metal_type VARCHAR(30) NOT NULL,
    lme_price_usd DECIMAL(12,2),
    exchange_rate DECIMAL(8,2),
    domestic_price DECIMAL(12,2),
    premium DECIMAL(10,2) DEFAULT 0,
    source VARCHAR(100),
    operator_name VARCHAR(100),
    notes VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_market_date_metal UNIQUE (price_date, metal_type)
);
CREATE INDEX IF NOT EXISTS idx_market_date ON market_prices(price_date);
CREATE INDEX IF NOT EXISTS idx_market_type ON market_prices(metal_type);

-- 価格アラート設定（金属別の変動閾値）
CREATE TABLE IF NOT EXISTS price_alert_configs (
    id BIGSERIAL PRIMARY KEY,
    metal_type VARCHAR(30) NOT NULL UNIQUE,
    threshold_type VARCHAR(20) NOT NULL DEFAULT 'AMOUNT',
    threshold_value DECIMAL(10,2) NOT NULL DEFAULT 10,
    is_enabled BOOLEAN DEFAULT TRUE,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 価格アラート履歴
CREATE TABLE IF NOT EXISTS price_alerts (
    id BIGSERIAL PRIMARY KEY,
    metal_type VARCHAR(30) NOT NULL,
    old_price DECIMAL(12,2),
    new_price DECIMAL(12,2),
    change_amount DECIMAL(12,2),
    change_percent DECIMAL(8,2),
    alert_date DATE NOT NULL,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_price_alert_date ON price_alerts(alert_date);
CREATE INDEX IF NOT EXISTS idx_price_alert_read ON price_alerts(is_read);

-- デフォルト閾値設定
INSERT INTO price_alert_configs (metal_type, threshold_type, threshold_value) VALUES
    ('COPPER', 'AMOUNT', 10),
    ('ALUMINUM', 'PERCENT', 3),
    ('NICKEL', 'PERCENT', 3),
    ('ZINC', 'PERCENT', 3)
ON CONFLICT (metal_type) DO NOTHING;

-- ============================================================
-- 現金管理・出納帳システム
-- ============================================================

-- 入金記録（朝入金・追加入金）
CREATE TABLE IF NOT EXISTS cash_deposits (
    id BIGSERIAL PRIMARY KEY,
    deposit_date DATE NOT NULL,
    deposit_time TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    amount DECIMAL(12,0) NOT NULL,
    deposit_type VARCHAR(20) NOT NULL,
    operator_name VARCHAR(100),
    notes VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cd_date ON cash_deposits(deposit_date);

-- 出納帳（確認済み伝票支出）
CREATE TABLE IF NOT EXISTS cash_ledger_entries (
    id BIGSERIAL PRIMARY KEY,
    entry_date DATE NOT NULL,
    slip_id BIGINT NOT NULL,
    slip_no INT NOT NULL,
    customer_name VARCHAR(100),
    plate_no VARCHAR(20),
    amount DECIMAL(12,0) NOT NULL,
    operator_name VARCHAR(100),
    confirmed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_ledger_slip FOREIGN KEY (slip_id) REFERENCES slips(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_cle_date ON cash_ledger_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_cle_slip ON cash_ledger_entries(slip_id);

-- 費用カテゴリ
CREATE TABLE IF NOT EXISTS expense_categories (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    icon VARCHAR(10) DEFAULT '',
    sort_order INT DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_excat_order ON expense_categories(sort_order);

-- その他費用
CREATE TABLE IF NOT EXISTS cash_expenses (
    id BIGSERIAL PRIMARY KEY,
    expense_date DATE NOT NULL,
    expense_time TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    category_id BIGINT,
    category_name VARCHAR(100) NOT NULL,
    amount DECIMAL(12,0) NOT NULL,
    description VARCHAR(255),
    operator_name VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_expense_cat FOREIGN KEY (category_id) REFERENCES expense_categories(id)
);
CREATE INDEX IF NOT EXISTS idx_ce_date ON cash_expenses(expense_date);

-- 金種計算（日次閉め）
CREATE TABLE IF NOT EXISTS daily_cash_counts (
    id BIGSERIAL PRIMARY KEY,
    count_date DATE NOT NULL UNIQUE,
    yen_10000 INT DEFAULT 0,
    yen_5000 INT DEFAULT 0,
    yen_2000 INT DEFAULT 0,
    yen_1000 INT DEFAULT 0,
    yen_500 INT DEFAULT 0,
    yen_100 INT DEFAULT 0,
    yen_50 INT DEFAULT 0,
    yen_10 INT DEFAULT 0,
    yen_5 INT DEFAULT 0,
    yen_1 INT DEFAULT 0,
    counted_total DECIMAL(12,0) NOT NULL,
    expected_total DECIMAL(12,0),
    difference DECIMAL(12,0),
    closed_by VARCHAR(100),
    closed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    notes TEXT
);

-- ============================================================
-- 在庫管理システム
-- ============================================================

-- 在庫トランザクション（入庫・出庫・調整の統合ログ）
CREATE TABLE IF NOT EXISTS inventory_transactions (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL,
    product_name VARCHAR(100) NOT NULL,
    transaction_type VARCHAR(20) NOT NULL,
    weight DECIMAL(12,2) NOT NULL,
    ledger_entry_id BIGINT,
    slip_id BIGINT,
    slip_item_id BIGINT,
    outbound_shipment_id BIGINT,
    snapshot_id BIGINT,
    operator_name VARCHAR(50),
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_invtx_product ON inventory_transactions(product_id);
CREATE INDEX IF NOT EXISTS idx_invtx_type ON inventory_transactions(transaction_type);
CREATE INDEX IF NOT EXISTS idx_invtx_created ON inventory_transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_invtx_ledger ON inventory_transactions(ledger_entry_id);
CREATE INDEX IF NOT EXISTS idx_invtx_shipment ON inventory_transactions(outbound_shipment_id);

-- 出荷管理
CREATE TABLE IF NOT EXISTS outbound_shipments (
    id BIGSERIAL PRIMARY KEY,
    shipment_no VARCHAR(30) NOT NULL,
    shipment_date DATE NOT NULL,
    buyer_name VARCHAR(100) NOT NULL,
    operator_name VARCHAR(50),
    notes TEXT,
    total_weight DECIMAL(12,2),
    total_amount DECIMAL(12,2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_os_date ON outbound_shipments(shipment_date);
CREATE INDEX IF NOT EXISTS idx_os_no ON outbound_shipments(shipment_no);

-- 出荷明細
CREATE TABLE IF NOT EXISTS outbound_shipment_items (
    id BIGSERIAL PRIMARY KEY,
    shipment_id BIGINT NOT NULL REFERENCES outbound_shipments(id) ON DELETE CASCADE,
    product_id BIGINT NOT NULL,
    product_name VARCHAR(100) NOT NULL,
    weight DECIMAL(12,2) NOT NULL,
    unit_price DECIMAL(12,2),
    amount DECIMAL(12,2)
);
CREATE INDEX IF NOT EXISTS idx_osi_shipment ON outbound_shipment_items(shipment_id);

-- 棚卸スナップショット
CREATE TABLE IF NOT EXISTS inventory_snapshots (
    id BIGSERIAL PRIMARY KEY,
    snapshot_date DATE NOT NULL,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    status VARCHAR(20) DEFAULT 'DRAFT',
    operator_name VARCHAR(50),
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    confirmed_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_is_date ON inventory_snapshots(snapshot_date);

-- 棚卸スナップショット明細
CREATE TABLE IF NOT EXISTS inventory_snapshot_items (
    id BIGSERIAL PRIMARY KEY,
    snapshot_id BIGINT NOT NULL REFERENCES inventory_snapshots(id) ON DELETE CASCADE,
    product_id BIGINT NOT NULL,
    product_name VARCHAR(100) NOT NULL,
    system_weight DECIMAL(12,2) NOT NULL,
    actual_weight DECIMAL(12,2),
    difference DECIMAL(12,2)
);
CREATE INDEX IF NOT EXISTS idx_isi_snapshot ON inventory_snapshot_items(snapshot_id);

-- ============================================================
-- 伝票番号シーケンス（並行安全）
-- ============================================================
CREATE SEQUENCE IF NOT EXISTS slip_no_seq START WITH 38850;
SELECT setval('slip_no_seq', GREATEST(COALESCE((SELECT MAX(slip_no) FROM slips), 38849), (SELECT last_value FROM slip_no_seq)));

-- ============================================================
-- 伝票操作監査ログ（電子帳簿保存法対応）
-- ============================================================
CREATE TABLE IF NOT EXISTS slip_audit_log (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    slip_no INT NOT NULL,
    action VARCHAR(20) NOT NULL,    -- CREATE, UPDATE, PRINT, VOID, CONFIRM
    old_data TEXT,
    new_data TEXT,
    operator_id BIGINT,
    operator_name VARCHAR(100),
    ip_address VARCHAR(45),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_slip ON slip_audit_log(slip_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON slip_audit_log(created_at);

-- ============================================================
-- インボイス制度対応（適格請求書発行事業者登録番号）
-- ============================================================
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS registration_number VARCHAR(20);

-- ============================================================
-- 監査ログ JSONB → TEXT マイグレーション（冪等: TEXTへの再変換は無害）
-- ============================================================
ALTER TABLE slip_audit_log ALTER COLUMN old_data TYPE TEXT;
ALTER TABLE slip_audit_log ALTER COLUMN new_data TYPE TEXT;

-- ============================================================
-- company_settings: ロゴ画像 + スローガン
-- ============================================================
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS logo_image TEXT;
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS slogan_text VARCHAR(200) DEFAULT 'リサイクル管理システム';

-- ============================================================
-- 競合他社価格テーブル
-- ============================================================
CREATE TABLE IF NOT EXISTS competitor_prices (
    id BIGSERIAL PRIMARY KEY,
    competitor_code VARCHAR(20) NOT NULL,
    product_name VARCHAR(100) NOT NULL,
    mapped_product_name VARCHAR(100),
    price DECIMAL(12,2) NOT NULL,
    previous_price DECIMAL(12,2),
    price_date DATE NOT NULL DEFAULT CURRENT_DATE,
    source_url VARCHAR(500),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_comp_price_code ON competitor_prices(competitor_code);
CREATE INDEX IF NOT EXISTS idx_comp_price_date ON competitor_prices(price_date);
CREATE UNIQUE INDEX IF NOT EXISTS uk_comp_price ON competitor_prices(competitor_code, product_name, price_date);

-- ============================================================
-- 通知設定テーブル（シングルトン行 — メール + LINE 一元管理）
-- ============================================================
CREATE TABLE IF NOT EXISTS notification_settings (
    id BIGSERIAL PRIMARY KEY,
    -- メール設定
    email_enabled BOOLEAN DEFAULT false,
    email_to VARCHAR(500),
    smtp_host VARCHAR(255) DEFAULT 'smtp.gmail.com',
    smtp_port INTEGER DEFAULT 465,
    smtp_username VARCHAR(255),
    smtp_password VARCHAR(255),
    smtp_ssl_enabled BOOLEAN DEFAULT true,
    -- LINE設定
    line_enabled BOOLEAN DEFAULT false,
    line_bot_token VARCHAR(500),
    line_group_id VARCHAR(255),
    -- 動作設定
    auto_notify_on_create BOOLEAN DEFAULT true,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 顧客拡張フィールド（出荷・請求管理用）
-- ============================================================
ALTER TABLE customers ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(100);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS credit_limit DECIMAL(14,0) DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS credit_rating VARCHAR(1) DEFAULT 'B';
ALTER TABLE customers ADD COLUMN IF NOT EXISTS invoice_registration VARCHAR(20);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS quality_requirements TEXT;

-- ============================================================
-- 出荷管理（売鉄・買取先向け出荷伝票）
-- ============================================================
CREATE TABLE IF NOT EXISTS shipments (
    id BIGSERIAL PRIMARY KEY,
    shipment_no VARCHAR(20) NOT NULL UNIQUE,
    shipment_date TIMESTAMP NOT NULL,
    customer_id BIGINT,
    customer_name VARCHAR(100) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'draft',
    our_total_weight DECIMAL(12,2),
    their_total_weight DECIMAL(12,2),
    subtotal_excl_tax DECIMAL(14,0),
    tax_amount DECIMAL(14,0),
    total_incl_tax DECIMAL(14,0),
    final_amount DECIMAL(14,0),
    payment_due_date DATE,
    vehicle_plate VARCHAR(20),
    driver_info VARCHAR(100),
    transport_type VARCHAR(20),
    freight_bearer VARCHAR(20),
    freight_amount DECIMAL(12,0) DEFAULT 0,
    operator_name VARCHAR(100),
    notes TEXT,
    tags TEXT[],
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    confirmed_at TIMESTAMP,
    voided_at TIMESTAMP,
    voided_by VARCHAR(100),
    void_reason VARCHAR(255)
);
CREATE INDEX IF NOT EXISTS idx_shipment_no ON shipments(shipment_no);
CREATE INDEX IF NOT EXISTS idx_shipment_date ON shipments(shipment_date);
CREATE INDEX IF NOT EXISTS idx_shipment_customer ON shipments(customer_name);
CREATE INDEX IF NOT EXISTS idx_shipment_status ON shipments(status);
CREATE INDEX IF NOT EXISTS idx_shipment_customer_id ON shipments(customer_id);
CREATE INDEX IF NOT EXISTS idx_shipment_due_date ON shipments(payment_due_date);

-- 出荷明細
CREATE TABLE IF NOT EXISTS shipment_items (
    id BIGSERIAL PRIMARY KEY,
    shipment_id BIGINT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    line_no INT NOT NULL,
    product_id BIGINT,
    product_name VARCHAR(100) NOT NULL,
    agreed_unit_price DECIMAL(12,2) NOT NULL,
    final_unit_price DECIMAL(12,2),
    our_weight DECIMAL(12,2) NOT NULL,
    their_weight DECIMAL(12,2),
    tare_weight DECIMAL(12,2) DEFAULT 0,
    gross_weight DECIMAL(12,2),
    net_weight DECIMAL(12,2) NOT NULL,
    final_weight DECIMAL(12,2),
    line_amount DECIMAL(14,0) NOT NULL,
    quality_notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipment_item_shipment ON shipment_items(shipment_id);

-- 出荷調整記録
CREATE TABLE IF NOT EXISTS shipment_adjustments (
    id BIGSERIAL PRIMARY KEY,
    shipment_id BIGINT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    line_id BIGINT REFERENCES shipment_items(id) ON DELETE SET NULL,
    adjustment_type VARCHAR(30) NOT NULL,
    original_value DECIMAL(14,2),
    adjusted_value DECIMAL(14,2),
    reason TEXT,
    operator_name VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_shipment_adj_shipment ON shipment_adjustments(shipment_id);

-- 出荷写真
CREATE TABLE IF NOT EXISTS shipment_photos (
    id BIGSERIAL PRIMARY KEY,
    shipment_id BIGINT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    photo_type VARCHAR(30) NOT NULL,
    image_data TEXT NOT NULL,
    file_name VARCHAR(255),
    taken_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_shipment_photo_shipment ON shipment_photos(shipment_id);

-- ============================================================
-- 入金管理（売掛金管理 Phase 2）
-- ============================================================

-- 入金記録
CREATE TABLE IF NOT EXISTS payments (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    amount DECIMAL(14,0) NOT NULL,
    payment_date DATE NOT NULL,
    payment_method VARCHAR(30) DEFAULT 'BANK_TRANSFER',
    evidence_file TEXT,
    notes TEXT,
    operator_name VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payment_customer ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payment_date ON payments(payment_date);

-- 入金消込（入金→出荷伝票への配分）
CREATE TABLE IF NOT EXISTS payment_allocations (
    id BIGSERIAL PRIMARY KEY,
    payment_id BIGINT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
    shipment_id BIGINT NOT NULL REFERENCES shipments(id),
    allocated_amount DECIMAL(14,0) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pa_payment ON payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_pa_shipment ON payment_allocations(shipment_id);

-- 督促履歴
CREATE TABLE IF NOT EXISTS collection_logs (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    shipment_id BIGINT,
    action_date DATE NOT NULL,
    method VARCHAR(30) NOT NULL,
    content TEXT,
    response TEXT,
    next_action TEXT,
    operator_name VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cl_customer ON collection_logs(customer_id);
CREATE INDEX IF NOT EXISTS idx_cl_date ON collection_logs(action_date);
