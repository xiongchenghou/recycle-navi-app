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
-- V19: 売り先フラグ（伝票種別 PURCHASE/SALE の既定。伝票画面のスイッチで上書き可）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_sales_partner BOOLEAN NOT NULL DEFAULT FALSE;
-- V25: 販売時の既定消費税率(%)。NULL = 会社既定(10%)
ALTER TABLE customers ADD COLUMN IF NOT EXISTS sales_tax_rate NUMERIC(4,2);
-- V79: 履歴退避の基線。total_* = public の集計 + archived_*（recompute_customer_archived_baseline() が絶対値で書く）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_transactions INT NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_amount DECIMAL(14,0) NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_net_weight DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_first_transaction_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_last_transaction_at TIMESTAMP;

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
    default_weight_deduction DECIMAL(10,2) NOT NULL DEFAULT 0,  -- V129 商品ごとの固定控除 kg
    sale_deduction_rate DECIMAL(5,2) NOT NULL DEFAULT 0,  -- V177 売りの控除 %（10kg 単位に四捨五入・0＝控除なし）
    name_en TEXT,   -- V151 外場の多言語品名（空なら日本語名）
    name_vi TEXT,
    name_zh TEXT,
    sort_order INT DEFAULT 0,
    price_direction VARCHAR(10) DEFAULT '-'
);
CREATE INDEX IF NOT EXISTS idx_product_name ON products(name);
CREATE INDEX IF NOT EXISTS idx_product_category ON products(category);

-- 操作員マスタ
CREATE TABLE IF NOT EXISTS operators (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    login_code VARCHAR(50),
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
-- PIN 関卡（V49）
ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin_hash VARCHAR(255);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin_grace_hours INTEGER NOT NULL DEFAULT 24;  -- V51 で休眠（免除方式は廃止）
ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin_set_at TIMESTAMP;                       -- V51: PIN の寿命の起点

-- PIN の関所の方針（V51）。全社で 1 行。
CREATE TABLE IF NOT EXISTS pin_policy (
    id                 SMALLINT     PRIMARY KEY DEFAULT 1,
    protected_paths    TEXT[]       NOT NULL,
    idle_lock_seconds  INTEGER      NOT NULL DEFAULT 180,
    pin_max_age_days   INTEGER      NOT NULL DEFAULT 10,
    updated_at         TIMESTAMP    NOT NULL DEFAULT now(),
    updated_by         VARCHAR(100),
    paused_until       TIMESTAMP,                 -- V52: この時刻まで関所を停止。NULL/過去=稼働中
    paused_by          VARCHAR(100),
    paused_at          TIMESTAMP,
    CONSTRAINT ck_pin_policy_single_row CHECK (id = 1),
    CONSTRAINT ck_pin_policy_idle       CHECK (idle_lock_seconds BETWEEN 30 AND 3600),
    CONSTRAINT ck_pin_policy_age        CHECK (pin_max_age_days  BETWEEN 1 AND 365)
);

-- ログイン/PIN の失敗回数（V83）。生の試行キーは保存せず SHA-256 摘要だけを持つ。
CREATE TABLE IF NOT EXISTS auth_login_attempts (
    attempt_key_hash CHAR(64) PRIMARY KEY,
    failure_count    INTEGER   NOT NULL,
    last_attempt_at  TIMESTAMP NOT NULL,
    lock_until       TIMESTAMP,
    updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_auth_login_attempts_failure_count CHECK (failure_count >= 1),
    CONSTRAINT ck_auth_login_attempts_key_hash CHECK (attempt_key_hash ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS idx_auth_login_attempts_cleanup
    ON auth_login_attempts (last_attempt_at);

-- 伝票
CREATE TABLE IF NOT EXISTS slips (
    id BIGSERIAL PRIMARY KEY,
    slip_no INT NOT NULL UNIQUE,
    transaction_date TIMESTAMP NOT NULL,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    transaction_address VARCHAR(300),
    transaction_profile_choice TEXT,
    CONSTRAINT ck_slips_transaction_profile_choice CHECK (
        transaction_profile_choice IS NULL OR jsonb_typeof(transaction_profile_choice::jsonb) = 'object'),
    plate_no VARCHAR(20),
    region VARCHAR(50),
    operator_name VARCHAR(100),
    remarks VARCHAR(255),
    total_net_weight DECIMAL(12,2),
    total_amount DECIMAL(12,0),
    tax_amount DECIMAL(12,0)
);
-- V25: 記帳時点の消費税率(%)スナップショット。NULL=旧伝票(内税10%、再計算しない)
ALTER TABLE slips ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(4,2);
CREATE INDEX IF NOT EXISTS idx_slip_no ON slips(slip_no);
CREATE INDEX IF NOT EXISTS idx_slip_date ON slips(transaction_date);
CREATE INDEX IF NOT EXISTS idx_slip_customer ON slips(customer_name);
CREATE INDEX IF NOT EXISTS idx_slip_plate ON slips(plate_no);

-- 伝票ステータス管理カラム追加
ALTER TABLE slips ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'SAVED';
ALTER TABLE slips ADD COLUMN IF NOT EXISTS printed_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS ledger_confirmed_at TIMESTAMP;
-- V48: 売り伝票を売鉄記録・売掛金へ計上した日時。NULL = 未計上（印刷済みでも数えない）。
-- 買い側の ledger_confirmed_at と対。status は使わない — 理由は V48 の移行コメント。
ALTER TABLE slips ADD COLUMN IF NOT EXISTS sale_confirmed_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(100);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(255);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS payment_type VARCHAR(20);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS plate_region VARCHAR(10);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS plate_class VARCHAR(5);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS plate_kana VARCHAR(2);
-- 伝票タイプ（PURCHASE=仕入 / SALE=売鉄）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS slip_type VARCHAR(20) DEFAULT 'PURCHASE';
-- 取引時点の顧客区分の控え（V42ミラー。CORPORATE/SOLE_PROPRIETOR/INDIVIDUAL）
--   NULL = 当時記録していない → 読み出し側は現在のマスタから推定し、推定である旨を明示する。
--   埋め戻し禁止（推定で埋めると「当時の記録」と区別できなくなる）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS customer_category VARCHAR(20);
-- 作廃前ステータス（復元時に使用 — V3）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS previous_status VARCHAR(30);

-- V103: 情報未提供で差し引いた分の控え（扣税）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS info_provision_status VARCHAR(24);
-- V123: テストの回の伝票（BOARD #66）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
-- V123: テストの回の受付の後に作られた顧客（BOARD #66）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS not_provided_reason   VARCHAR(32);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS not_provided_note     VARCHAR(200);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS transitional_rate     INTEGER;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS deduction_amount      BIGINT;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS deduction_locked_at   TIMESTAMP;
CREATE INDEX IF NOT EXISTS idx_slip_status ON slips(status);
-- 作成時刻（V9ミラー — 税理士月次報告の異常年検出用。
--   無DEFAULT追加→バックフィル→DEFAULT設定 の3段で既存行を近似時刻にする）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;
UPDATE slips
SET created_at = COALESCE(printed_at, ledger_confirmed_at, cancelled_at, transaction_date)
WHERE created_at IS NULL;
ALTER TABLE slips ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;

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
    price_tax_mode VARCHAR(4) NOT NULL DEFAULT 'EXCL' CHECK (price_tax_mode IN ('EXCL','INCL')),
    unit VARCHAR(10),                    -- 記録時の単位スナップショット（V40。NULL = 不明 → 表示は kg）
    amount DECIMAL(12,0),
    gross_scale_source VARCHAR(8),       -- 格の大秤の出所（V203・TRUCK/COPY・NULL＝手打ち・旧い行）
    gross_scale_value DECIMAL(10,2),
    gross_scale_take_id BIGINT,
    tare_scale_source VARCHAR(8),
    tare_scale_value DECIMAL(10,2),
    tare_scale_take_id BIGINT,
    CONSTRAINT fk_slip_item_slip FOREIGN KEY (slip_id) REFERENCES slips(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_slip_item_slip ON slip_items(slip_id);
-- V204（仮番）: 売鉄記録の「うち」の行が、同じ伝票のどの行から抜いたか（裁定 258）
ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS split_of_line_no INT;

-- VBA sync logs
CREATE TABLE IF NOT EXISTS vba_sync_logs (
    id BIGSERIAL PRIMARY KEY,
    slip_no INT,
    slip_id BIGINT,
    status VARCHAR(20) NOT NULL,
    source VARCHAR(50),
    update_if_exists BOOLEAN DEFAULT FALSE,
    message VARCHAR(500),
    request_summary TEXT,
    response_summary TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_slip_no ON vba_sync_logs(slip_no);
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_created_at ON vba_sync_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_status ON vba_sync_logs(status);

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
    default_nav_order_json TEXT,
    default_mobile_nav_order_json TEXT,
    antique_dealer_license_no VARCHAR(40),      -- V120: 古物商許可番号（本人確認書の見出し）
    metal_scrap_notification_no VARCHAR(40),    -- V120: 金属くず買受業の届出番号
    counter_idle_minutes INTEGER NOT NULL DEFAULT 3,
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
    old_sale_price DECIMAL(10,2),
    new_sale_price DECIMAL(10,2),
    change_source VARCHAR(16),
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
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    product_name VARCHAR(120),          -- V24: 対象品目（旧行は NULL）
    source_name VARCHAR(80)             -- V24: 出どころ（競合店名など。旧行は NULL）
);
CREATE INDEX IF NOT EXISTS idx_price_alert_date ON price_alerts(alert_date);
CREATE INDEX IF NOT EXISTS idx_price_alert_read ON price_alerts(is_read);
CREATE UNIQUE INDEX IF NOT EXISTS uk_price_alert_daily
    ON price_alerts (alert_date, metal_type, source_name, product_name, old_price, new_price)
    WHERE product_name IS NOT NULL;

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
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    idempotency_key VARCHAR(64),  -- V140
    deleted_at TIMESTAMP,         -- V167: 消した＝隠すだけ（NULL＝生きている・戻せる）
    deleted_by VARCHAR(100),      -- V167
    delete_reason TEXT,           -- V167
    entry_kind VARCHAR(10) CHECK (entry_kind IS NULL OR entry_kind IN ('IN', 'OUT', 'EXCHANGE')), -- V168: 入れる／取り出す／両替（NULL＝旧行）
    entry_lines TEXT              -- V168: 行の JSON（面額×入出×枚数・消した行は deletedAt）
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
    version INT NOT NULL DEFAULT 0,        -- V141: 金額修正の楽観ロック
    amount_edited_at TIMESTAMP,            -- V141
    amount_edited_by VARCHAR(100),         -- V141
    CONSTRAINT fk_ledger_slip FOREIGN KEY (slip_id) REFERENCES slips(id) ON DELETE CASCADE,
    CONSTRAINT uk_ledger_slip UNIQUE (slip_id)  -- 記帳の冪等キー = slip_id（V3）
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
    opening_balance DECIMAL(14,0) DEFAULT 0,  -- 前日繰越金（V3）
    expected_total DECIMAL(12,0),
    difference DECIMAL(12,0),
    closed_by VARCHAR(100),
    closed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    notes TEXT,
    formula_version SMALLINT NOT NULL DEFAULT 1,  -- V139: 1=旧式／2=新式　V163: 3=伝票合計（印紙代は決算時に取り出す）
    opening_amount DECIMAL(12,0),                 -- V139: 結算時の組成項（新式の行だけ）
    mid_deposits DECIMAL(12,0),
    purchase_spent DECIMAL(12,0),
    stamp_total DECIMAL(12,0),                    -- V163: 決算した時の印紙代・件数・取り出した人と時刻
    stamp_count INT,
    stamp_out_by VARCHAR(100),
    stamp_out_at TIMESTAMP
);

-- 現金日結 STEP 1「印紙代を取り出しました」（V163）
CREATE TABLE IF NOT EXISTS daily_cash_stamp_outs (
    out_date DATE PRIMARY KEY,
    amount DECIMAL(12,0) NOT NULL,
    slip_count INT NOT NULL,
    taken_by VARCHAR(100),
    taken_at TIMESTAMP NOT NULL
);

-- 結算の下書き（V140）
CREATE TABLE IF NOT EXISTS cash_settlement_drafts (
    business_date DATE PRIMARY KEY,
    payload JSONB NOT NULL,
    updated_at TIMESTAMP NOT NULL,
    updated_by VARCHAR(100) NOT NULL
);

-- 現金日結: 手で決めた「今日の開始残高」（V122・Q-20260926-16）。行が無い日は前回の実測を引き継ぐ
CREATE TABLE IF NOT EXISTS daily_cash_openings (
    business_date DATE PRIMARY KEY,
    amount DECIMAL(12,0) NOT NULL CHECK (amount >= 0),
    carried_amount DECIMAL(12,0),
    carried_from DATE,
    notes VARCHAR(200),
    set_by VARCHAR(50) NOT NULL,
    set_at TIMESTAMP NOT NULL,
    has_denominations BOOLEAN NOT NULL DEFAULT FALSE,  -- V139: 面額で手填した行か
    yen_10000 INT NOT NULL DEFAULT 0,
    yen_5000 INT NOT NULL DEFAULT 0,
    yen_1000 INT NOT NULL DEFAULT 0,
    yen_500 INT NOT NULL DEFAULT 0,
    yen_100 INT NOT NULL DEFAULT 0,
    yen_50 INT NOT NULL DEFAULT 0,
    yen_10 INT NOT NULL DEFAULT 0,
    yen_5 INT NOT NULL DEFAULT 0,
    yen_1 INT NOT NULL DEFAULT 0
);

-- 法人客の社名を国税庁で点検した控え（V125・BOARD #55/#61 ④）。読むだけ —— 顧客マスタは書き換えない
CREATE TABLE IF NOT EXISTS company_name_reviews (
    customer_id BIGINT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    checked_name VARCHAR(200) NOT NULL,
    grade VARCHAR(16) NOT NULL CHECK (grade IN ('HIGH', 'MEDIUM', 'CHECK', 'NOT_FOUND', 'NOT_CORPORATE')),
    hit_step VARCHAR(16),
    official_name VARCHAR(300),
    corporate_number VARCHAR(13),
    registration_number VARCHAR(14),
    invoice_registered BOOLEAN,
    address VARCHAR(500),
    closed BOOLEAN NOT NULL,
    candidate_count INTEGER NOT NULL CHECK (candidate_count >= 0),
    reasons VARCHAR(200),
    attempts VARCHAR(500),
    nta_calls INTEGER NOT NULL CHECK (nta_calls >= 0),
    checked_at TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_company_name_reviews_grade ON company_name_reviews (grade);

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
    slip_id BIGINT,  -- SALE伝票からの自動作成時の逆参照（V3）
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_os_date ON outbound_shipments(shipment_date);
CREATE INDEX IF NOT EXISTS idx_os_no ON outbound_shipments(shipment_no);
CREATE INDEX IF NOT EXISTS idx_os_slip ON outbound_shipments(slip_id);

-- 出荷明細
CREATE TABLE IF NOT EXISTS outbound_shipment_items (
    id BIGSERIAL PRIMARY KEY,
    shipment_id BIGINT NOT NULL REFERENCES outbound_shipments(id) ON DELETE CASCADE,
    product_id BIGINT,                 -- V170: 品目マスタに無い売りの行は NULL（在庫は減らさない）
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

-- 伝票番号予約（reserve-slip-no で nextval した番号を記録。
-- 伝票作成時に消し込み、24時間超の未使用予約は次回採番で再利用 → 恒久欠番防止）
CREATE TABLE IF NOT EXISTS slip_no_reservations (
    slip_no INT PRIMARY KEY,
    reserved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_snr_reserved_at ON slip_no_reservations(reserved_at);

-- ============================================================
-- 伝票操作監査ログ（電子帳簿保存法対応）
-- ============================================================
CREATE TABLE IF NOT EXISTS slip_audit_log (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    slip_no INT NOT NULL,
    action VARCHAR(40) NOT NULL,    -- CREATE/UPDATE/PRINT/CANCEL_PRINT/LEDGER_CONFIRM/CANCEL_LEDGER/VOID/RESTORE/PERMANENT_DELETE/VBA_UPDATE/VBA_UPDATE_AFTER_LEDGER（V43 で 20→40。最長は VBA_UPDATE_AFTER_LEDGER の 23 文字）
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
-- V20: 実体にしか無かった列（Flyway だけで建てた DB で後端が起動しない問題）
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS show_frequent_category BOOLEAN DEFAULT TRUE;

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
    -- V64: 地域差・税基・下限表示・相手の更新日・単位を行ごとに識別可能にする列
    prefecture VARCHAR(16),
    tax_basis VARCHAR(16),
    price_form VARCHAR(16),
    source_updated_at DATE,
    unit VARCHAR(8) DEFAULT 'kg',
    normalized_price NUMERIC(12,2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_comp_price_code ON competitor_prices(competitor_code);
CREATE INDEX IF NOT EXISTS idx_comp_price_date ON competitor_prices(price_date);
CREATE UNIQUE INDEX IF NOT EXISTS uk_comp_price ON competitor_prices(competitor_code, product_name, price_date);

-- ============================================================
-- 競合品目 対照関係テーブル（V64）
-- 旧 CompetitorPriceScraperService.PRODUCT_MAPPING（Java静的定数）を DB へ移送。
-- 自社側は product_id（名前ではない）で持つ — 品目改名で対照が黙って切れないため。
-- ============================================================
CREATE TABLE IF NOT EXISTS competitor_product_mappings (
    id BIGSERIAL PRIMARY KEY,
    competitor_code VARCHAR(32) NOT NULL,
    competitor_product_name VARCHAR(255) NOT NULL,
    our_product_id BIGINT REFERENCES products(id),
    confirmation_status VARCHAR(16) NOT NULL DEFAULT 'UNCONFIRMED',
    confirmed_by VARCHAR(64),
    confirmed_at TIMESTAMP,
    note TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_competitor_mapping UNIQUE (competitor_code, competitor_product_name),
    CONSTRAINT ck_confirmation_status
        CHECK (confirmation_status IN ('CONFIRMED','UNCONFIRMED','NOT_APPLICABLE'))
);
CREATE INDEX IF NOT EXISTS idx_competitor_mapping_lookup
    ON competitor_product_mappings (competitor_code, competitor_product_name);

-- ============================================================
-- 競合価格日報の「最後に報告した状態」（V66）
-- 同じ顔ぶれの見直し候補を毎朝送らないための防重複。
-- signature = しきい値超過の (自社品目ID:向き) を並べ替えて連結した文字列。
-- 最新行（id 最大）と今日の signature が一致したら送らない。
-- ============================================================
CREATE TABLE IF NOT EXISTS competitor_daily_report_log (
    id BIGSERIAL PRIMARY KEY,
    report_date DATE NOT NULL,
    signature TEXT NOT NULL,
    gap_count INTEGER NOT NULL,
    created_at TIMESTAMP NOT NULL
);

-- ============================================================
-- 通知設定テーブル（シングルトン行 — メール + LINE 一元管理）
-- ============================================================
CREATE TABLE IF NOT EXISTS notification_settings (
    id BIGSERIAL PRIMARY KEY,
    -- メール設定
    email_enabled BOOLEAN DEFAULT false,
    email_to VARCHAR(500),
    tax_report_email_to VARCHAR(320),
    smtp_host VARCHAR(255) DEFAULT 'smtp.gmail.com',
    smtp_port INTEGER DEFAULT 465,
    smtp_username VARCHAR(255),
    smtp_password VARCHAR(255),
    smtp_ssl_enabled BOOLEAN DEFAULT true,
    -- LINE設定
    line_enabled BOOLEAN DEFAULT false,
    line_bot_token VARCHAR(500),
    line_group_id VARCHAR(255),
    -- Slack設定（Incoming Webhook / V34）
    slack_enabled BOOLEAN DEFAULT false,
    slack_webhook_url VARCHAR(500),
    -- 伝票カードの宛先（V158。空なら slack_webhook_url へ落とす）
    slack_purchase_webhook_url VARCHAR(500),
    slack_sale_webhook_url VARCHAR(500),
    -- 営業日報の宛先（V161。空なら Slack へ送らない・slack_webhook_url へ落とさない）
    slack_report_webhook_url VARCHAR(500),
    -- 本文テンプレート（V39。NULL = 既定の書式を使う）
    slip_template TEXT,
    slip_item_template TEXT,
    email_html_enabled BOOLEAN DEFAULT true,
    -- 売掛金リマインダ（V41。template 2 列は NULL = 既定の書式）
    receivable_reminder_enabled BOOLEAN DEFAULT false,
    receivable_template TEXT,
    receivable_item_template TEXT,
    -- 動作設定
    auto_notify_on_create BOOLEAN DEFAULT true,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 通知投递台账（V90）
-- event_key + channel で二重送信を防ぎ、失敗時は同じ本文で明示再送する。
-- 通知先・SMTP パスワード・LINE token・Slack webhook は保存しない。
-- ============================================================
CREATE TABLE IF NOT EXISTS notification_deliveries (
    id              BIGSERIAL PRIMARY KEY,
    event_key       VARCHAR(180) NOT NULL,
    event_type      VARCHAR(60)  NOT NULL,
    channel         VARCHAR(16)  NOT NULL,
    subject         TEXT,
    body            TEXT         NOT NULL,
    html_body       TEXT,
    status          VARCHAR(16)  NOT NULL DEFAULT 'IN_PROGRESS',
    attempt_count   INTEGER      NOT NULL DEFAULT 1,
    last_error      TEXT,
    last_attempt_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         TIMESTAMP,
    created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_notification_delivery_event_channel UNIQUE (event_key, channel),
    CONSTRAINT chk_notification_delivery_channel
        CHECK (channel IN ('EMAIL', 'LINE', 'SLACK')),
    CONSTRAINT chk_notification_delivery_status
        CHECK (status IN ('IN_PROGRESS', 'SENT', 'FAILED')),
    CONSTRAINT chk_notification_delivery_attempt_count CHECK (attempt_count >= 1)
);
CREATE INDEX IF NOT EXISTS idx_notification_delivery_recent
    ON notification_deliveries (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notification_delivery_failed
    ON notification_deliveries (status, last_attempt_at)
    WHERE status = 'FAILED';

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
    price_tax_mode VARCHAR(4) NOT NULL DEFAULT 'EXCL' CHECK (price_tax_mode IN ('EXCL','INCL')),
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
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- V210: PAYMENT＝通帳の入金を充てた分／FEE＝振込手数料として締めた差額（売鉄記録 261③）
    kind VARCHAR(10) NOT NULL DEFAULT 'PAYMENT' CHECK (kind IN ('PAYMENT', 'FEE'))
);
CREATE INDEX IF NOT EXISTS idx_pa_payment ON payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_pa_shipment ON payment_allocations(shipment_id);

-- ============================================================
-- 売掛金（AR）チェーン（V6ミラー）
-- ============================================================

-- shipments: SALE伝票派生 + 請求書リンク
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS slip_id BIGINT;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS source VARCHAR(20) DEFAULT 'MANUAL';
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS invoice_id BIGINT;
UPDATE shipments SET source = 'MANUAL' WHERE source IS NULL;
CREATE INDEX IF NOT EXISTS idx_shipment_slip_id ON shipments(slip_id);
CREATE INDEX IF NOT EXISTS idx_shipment_invoice_id ON shipments(invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_shipment_slip_derived
    ON shipments(slip_id) WHERE source = 'SLIP';

-- invoices: 請求書の実体化（金額・締日・支払期日・入金額）
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS issue_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS closing_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS subtotal DECIMAL(14,0) DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_amount DECIMAL(14,0) DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS total_amount DECIMAL(14,0) DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid_amount DECIMAL(14,0) DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_invoice_issue_date ON invoices(issue_date);
CREATE INDEX IF NOT EXISTS idx_invoice_due_date ON invoices(due_date);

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

-- ============================================================
-- V7: 支払方法（payment_method）と買掛金（purchase payables）基盤
-- ============================================================

-- slips: 支払方法 CASH(現金)/MONTHLY(月結)/TRANSFER(振込)
ALTER TABLE slips ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH';

-- cash_ledger_entries: 支払方法スナップショット（出納帳は全方法を記録、日次締めはCASHのみ集計）
ALTER TABLE cash_ledger_entries ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH';

-- customers: 既定支払方法と月結の締日/支払日（1-31, 31=月末扱い）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS default_payment_method VARCHAR(20);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS closing_day INT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS payment_day INT;

-- 買掛金台帳
CREATE TABLE IF NOT EXISTS purchase_payables (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    due_date DATE,
    amount DECIMAL(14,0) NOT NULL DEFAULT 0,
    paid_amount DECIMAL(14,0) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'UNPAID',   -- UNPAID/PARTIAL/PAID/CANCELLED
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- V126 後日払い: 払った時刻と担当（月結・振込では NULL）
    paid_at TIMESTAMP,
    paid_by VARCHAR(100),
    CONSTRAINT uk_payable_slip UNIQUE (slip_id)
);
CREATE INDEX IF NOT EXISTS idx_payable_status ON purchase_payables(status);
CREATE INDEX IF NOT EXISTS idx_payable_customer ON purchase_payables(customer_id);
CREATE INDEX IF NOT EXISTS idx_payable_due ON purchase_payables(due_date);

-- 買掛金支払
CREATE TABLE IF NOT EXISTS purchase_payments (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    payment_date DATE NOT NULL,
    method VARCHAR(20),
    bank_name VARCHAR(100),
    bank_branch VARCHAR(100),      -- V127 振込先
    account_type VARCHAR(10),      -- V127
    account_number VARCHAR(20),    -- V127 全桁
    account_holder VARCHAR(100),   -- V127
    amount DECIMAL(14,0) NOT NULL,
    note VARCHAR(255),
    operator_name VARCHAR(100),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',   -- ACTIVE/VOIDED
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ppayment_customer ON purchase_payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_ppayment_date ON purchase_payments(payment_date);

-- 支払配分（消込明細）
CREATE TABLE IF NOT EXISTS purchase_payment_allocations (
    id BIGSERIAL PRIMARY KEY,
    payment_id BIGINT NOT NULL,
    payable_id BIGINT NOT NULL,
    amount DECIMAL(14,0) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ppa_payment ON purchase_payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_ppa_payable ON purchase_payment_allocations(payable_id);

-- 顧客前払残高（過払いの繰越）
CREATE TABLE IF NOT EXISTS customer_prepaid_balances (
    customer_id BIGINT PRIMARY KEY,
    balance DECIMAL(14,0) NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- V8: 税理士月次報告センター（F2）
-- ============================================================

-- 月次レポート（year_month × version で一意）
CREATE TABLE IF NOT EXISTS monthly_tax_reports (
    id BIGSERIAL PRIMARY KEY,
    year_month VARCHAR(7) NOT NULL,
    version INT NOT NULL DEFAULT 1,
    status VARCHAR(30) NOT NULL DEFAULT 'GENERATED',   -- GENERATED/SENT/CHANGED_AFTER_SENT/CORRECTION_GENERATED
    generated_at TIMESTAMP,
    sent_at TIMESTAMP,
    operator_name VARCHAR(100),
    correction_reason TEXT,
    check_result_json TEXT,
    source_snapshot_hash VARCHAR(64),
    reviewed_at TIMESTAMP,
    reviewed_by VARCHAR(100),
    reviewed_zip_sha256 VARCHAR(64),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_tax_report_month_version UNIQUE (year_month, version)
);
CREATE INDEX IF NOT EXISTS idx_tax_report_month ON monthly_tax_reports(year_month);

-- 生成ファイル本体（BYTEA保存 — デプロイをまたいで再ダウンロード可能）
CREATE TABLE IF NOT EXISTS monthly_tax_report_files (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL,
    file_type VARCHAR(20) NOT NULL,   -- SALES/PURCHASE/EXPENSE/ZIP/PENDING_OUTBOUND/VOIDED_PURCHASE
    file_name VARCHAR(200) NOT NULL,
    content BYTEA NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tax_report_file_report ON monthly_tax_report_files(report_id);

-- ============================================================
-- V10: 現場運用基盤（F3）— 計量カード・一括精算・印刷スナップショット
-- ============================================================

-- 計量カード（日毎連番 T-001。分割・統合・日跨ぎ持越しに対応）
CREATE TABLE IF NOT EXISTS weighing_cards (
    id BIGSERIAL PRIMARY KEY,
    business_date DATE NOT NULL,
    temp_no INT NOT NULL,
    plate_no VARCHAR(20),
    vehicle_note VARCHAR(200),
    customer_hint VARCHAR(100),
    customer_id BIGINT,
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN',        -- OPEN/READY_TO_SETTLE/SETTLED/CANCELLED
    settlement_batch_id BIGINT,
    cancel_reason VARCHAR(200),
    merged_into_card_id BIGINT,
    created_by VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_weighing_card_day_no UNIQUE (business_date, temp_no)
);
CREATE INDEX IF NOT EXISTS idx_wcard_date ON weighing_cards(business_date);
CREATE INDEX IF NOT EXISTS idx_wcard_status ON weighing_cards(status);

-- 計量カード明細（重量は1桁小数kg。正式伝票の2桁ダスト規則は精算時に適用）
CREATE TABLE IF NOT EXISTS weighing_card_lines (
    id BIGSERIAL PRIMARY KEY,
    card_id BIGINT NOT NULL,
    line_no INT NOT NULL,
    product_id BIGINT,
    product_name VARCHAR(100) NOT NULL,
    gross_weight DECIMAL(10,1),
    tare_weight DECIMAL(10,1),
    dust_percent DECIMAL(5,2) DEFAULT 0,
    deduct_weight DECIMAL(10,1) DEFAULT 0,
    net_weight DECIMAL(10,1),
    unit_price DECIMAL(10,2),
    est_amount DECIMAL(14,0),
    weight_source VARCHAR(10) DEFAULT 'MANUAL',        -- MANUAL/SCALE
    operator_name VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wline_card ON weighing_card_lines(card_id, line_no);

-- 一括精算バッチ（B-YYYYMMDD-NNN。台帳の並行経路ではない）
CREATE TABLE IF NOT EXISTS settlement_batches (
    id BIGSERIAL PRIMARY KEY,
    batch_no VARCHAR(30) NOT NULL,
    card_id BIGINT,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    payment_method VARCHAR(20),
    slip_count INT,
    total_amount DECIMAL(14,0),
    total_net_weight DECIMAL(12,1),
    operator_name VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_settlement_batch_no UNIQUE (batch_no)
);
CREATE INDEX IF NOT EXISTS idx_sbatch_card ON settlement_batches(card_id);

ALTER TABLE slips ADD COLUMN IF NOT EXISTS settlement_batch_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_slips_settlement_batch ON slips(settlement_batch_id);

-- 印刷スナップショット（再印刷は生データを読まない）
CREATE TABLE IF NOT EXISTS slip_print_snapshots (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    slip_no INT,
    snapshot_json TEXT NOT NULL,
    company_settings_json TEXT,
    version INT NOT NULL,
    created_by VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_snapshot_slip_version UNIQUE (slip_id, version)
);
CREATE INDEX IF NOT EXISTS idx_snapshot_slip ON slip_print_snapshots(slip_id);

-- 印刷ログ
CREATE TABLE IF NOT EXISTS print_logs (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    slip_no INT,
    snapshot_id BIGINT,
    print_type VARCHAR(10),                            -- FIRST/REPRINT
    result VARCHAR(20),                                -- SUCCESS/FAILED/MANUAL_FAILED
    error_message VARCHAR(300),
    operator_name VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_plog_slip ON print_logs(slip_id);

-- 印刷タスクキュー（1伝票につき未処理タスクは1件）
CREATE TABLE IF NOT EXISTS print_tasks (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    slip_no INT,
    settlement_batch_id BIGINT,
    status VARCHAR(20) NOT NULL DEFAULT 'FAILED',      -- FAILED/COMPLETED/CLOSED
    failure_reason VARCHAR(300),
    closed_reason VARCHAR(300),
    operator_name VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ptask_status ON print_tasks(status);
CREATE INDEX IF NOT EXISTS idx_ptask_slip ON print_tasks(slip_id);

-- ============================================================
-- V11: マスタデータ・ガバナンス（F4）— 品目追跡・経費受控科目・顧客統合
-- （db/migration/V11__master_data_governance.sql のミラー。新規インストール用）
-- ============================================================

-- 品目: 自動登録の追跡（レビュー待ちの印。自動登録自体は止めない）
ALTER TABLE products ADD COLUMN IF NOT EXISTS auto_created BOOLEAN DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS created_from_slip_no INT;
CREATE INDEX IF NOT EXISTS idx_product_auto_created ON products(auto_created);

-- 経費受控科目（10大分類）
CREATE TABLE IF NOT EXISTS expense_accounts (
    id BIGSERIAL PRIMARY KEY,
    code VARCHAR(20) NOT NULL,
    major_category VARCHAR(50) NOT NULL,
    name VARCHAR(50) NOT NULL,
    sort_order INT DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    is_fallback BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_expense_account_code UNIQUE (code)
);
CREATE INDEX IF NOT EXISTS idx_expacct_major ON expense_accounts(major_category, sort_order);

-- 旧表記→科目マッピング（完全一致のみ。あいまい照合はしない）
CREATE TABLE IF NOT EXISTS expense_account_aliases (
    id BIGSERIAL PRIMARY KEY,
    alias VARCHAR(100) NOT NULL,
    normalized_alias VARCHAR(100) NOT NULL,
    account_id BIGINT NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'SEED',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_expense_alias_norm UNIQUE (normalized_alias)
);
CREATE INDEX IF NOT EXISTS idx_expalias_account ON expense_account_aliases(account_id);

-- 経費への科目付与（description / category_name の原文は不変）
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS account_id BIGINT;
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_at TIMESTAMP;
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_by VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_cashexp_account ON cash_expenses(account_id);

-- 顧客統合
ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_into_customer_id BIGINT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_at TIMESTAMP;
CREATE INDEX IF NOT EXISTS idx_customers_merged_into ON customers(merged_into_customer_id);

CREATE TABLE IF NOT EXISTS customer_merges (
    id BIGSERIAL PRIMARY KEY,
    source_customer_id BIGINT NOT NULL,
    target_customer_id BIGINT NOT NULL,
    source_snapshot_json TEXT,
    moved_counts_json TEXT,
    operator_name VARCHAR(50),
    reason VARCHAR(200) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cmerge_target ON customer_merges(target_customer_id);
CREATE INDEX IF NOT EXISTS idx_cmerge_source ON customer_merges(source_customer_id);

CREATE TABLE IF NOT EXISTS customer_former_identities (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    former_name VARCHAR(100),
    former_plate_no VARCHAR(20),
    former_region VARCHAR(50),
    source_customer_id BIGINT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cfi_customer ON customer_former_identities(customer_id);
CREATE INDEX IF NOT EXISTS idx_cfi_name ON customer_former_identities(former_name);
CREATE INDEX IF NOT EXISTS idx_cfi_plate ON customer_former_identities(former_plate_no);

-- ============================================================
-- V12: 品目カテゴリのスナップショット化 + 品目の作成日（F4 追補）
-- （db/migration/V12__slip_item_category_snapshot.sql のミラー。新規インストール用）
-- ============================================================

-- 明細のカテゴリ・スナップショット（改名しても過去実績が集計から消えないように）
ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS category VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_slipitem_category ON slip_items(category);

-- 品目の作成日（既存行は NULL のまま。既定値は新規行にのみ効かせる）
ALTER TABLE products ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;
ALTER TABLE products ADD COLUMN IF NOT EXISTS sale_price DECIMAL(10,2);  -- V171 売値（税抜・空なら前回売値）
ALTER TABLE products ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;

-- ============================================================
-- V13: 同期健全性スナップショット（F5）
-- （db/migration/V13__sync_health_snapshots.sql のミラー。新規インストール用）
-- ============================================================

CREATE TABLE IF NOT EXISTS sync_health_snapshots (
    id BIGSERIAL PRIMARY KEY,
    business_date DATE NOT NULL,
    generated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    slip_no_min INT,
    slip_no_max INT,
    scan_from INT,
    scan_to INT,
    scan_skipped BOOLEAN DEFAULT FALSE,
    gap_count INT DEFAULT 0,
    gap_numbers TEXT,
    vba_synced_count INT DEFAULT 0,
    web_created_count INT DEFAULT 0,
    vba_error_count INT DEFAULT 0,
    last_vba_sync_at TIMESTAMP,
    stale_minutes INT,
    sync_lag_minutes INT,
    status VARCHAR(20) NOT NULL DEFAULT 'OK',
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_sync_health_business_date UNIQUE (business_date)
);

-- business_date は UNIQUE 制約が索引を作るため専用索引は作らない（重複）。
-- status で絞るクエリは存在しない（未解決ALERT日数はライブ再計算）ため索引不要。
-- slips(slip_no) は V1 に UNIQUE + idx_slip_no があるため3本目は作らない。
-- vba_sync_logs は「status='ERROR' かつ created_at が当日」で引くので複合索引にする。
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_status_created_at
    ON vba_sync_logs(status, created_at);

-- ============================================================
-- V14: 同期ハザードの実効化（F5 追補）
-- （db/migration/V14__sync_hazard_hardening.sql のミラー。新規インストール用）
-- ============================================================

-- push 時点の欠番検出の記録先（NULL = 評価していない。0件ではない）
ALTER TABLE vba_sync_logs ADD COLUMN IF NOT EXISTS gap_detected_count INT;
ALTER TABLE vba_sync_logs ADD COLUMN IF NOT EXISTS gap_detected_numbers TEXT;

-- 通知の重複抑止（1営業日1行の上に「最後に通知した時刻・状態」を持たせる）
ALTER TABLE sync_health_snapshots ADD COLUMN IF NOT EXISTS notified_at TIMESTAMP;
ALTER TABLE sync_health_snapshots ADD COLUMN IF NOT EXISTS notified_status VARCHAR(20);

-- VBA 読み取り経路の生存痕跡（単一行・上書き。ポーリング対象なので行を追記しない）
CREATE TABLE IF NOT EXISTS vba_channel_heartbeat (
    id INT PRIMARY KEY,
    last_seen_at TIMESTAMP NOT NULL,
    last_endpoint VARCHAR(100),
    hit_count BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_vba_channel_heartbeat_single_row CHECK (id = 1)
);

-- ============================================================
-- V15: slip_items.category 埋め戻しの取りこぼし救済
-- （db/migration/V15__slip_item_category_backfill_rescue.sql のミラー。新規インストール用）
-- ============================================================

-- V12 の 2 段目は `product_id IS NULL` を条件にしていたため、
-- 「product_id は入っているがその ID の商品はもう存在しない」履歴行を取りこぼした。
-- まだ NULL の行に限り、失効 product_id を無視して品名一致で解決する。
UPDATE slip_items si
SET category = p.category
FROM products p
WHERE si.category IS NULL
  AND si.product_name = p.name
  AND p.category IS NOT NULL;

-- ============================================================
-- V16: 現場計量（計量カード/一括精算）の撤去 + FIELD_OPERATOR の退役（F6）
-- （db/migration/V16__remove_field_operations.sql のミラー。新規インストール用）
-- ============================================================

-- 計量カードは伝票入力画面が既に果たしている仕事を二段に分けるだけの中間層だった
-- （業主確認済み・本番実績 0 件）。印刷スナップショット系は通常印刷が使うため残す。
ALTER TABLE slips DROP COLUMN IF EXISTS settlement_batch_id;
ALTER TABLE print_tasks DROP COLUMN IF EXISTS settlement_batch_id;
DROP TABLE IF EXISTS weighing_card_lines;
DROP TABLE IF EXISTS weighing_cards;
DROP TABLE IF EXISTS settlement_batches;
UPDATE operators SET active = FALSE WHERE role = 'FIELD_OPERATOR';

-- ============================================================
-- V17: 伝票の楽観ロック（同時編集の後勝ち上書き防止）
-- （db/migration/V17__slips_optimistic_lock.sql のミラー。新規インストール用）
-- ============================================================

-- 2 人が同じ伝票を開いて保存すると、後から保存した側が相手の変更を無言で消していた。
-- @Version + OptimisticLockerInnerInterceptor で競合を 409 として検知する。
ALTER TABLE slips ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0;

-- ============================================================
-- V18: 伝票の下書き（草稿）
-- （db/migration/V18__slip_drafts.sql のミラー。新規インストール用）
-- ============================================================

-- 下書きは slips に混ぜず独立テーブルに置く。slips は集計・税理士報告・欠番監視・
-- 在庫・売掛金が参照する共通事実テーブルであり、「まだ存在しない伝票」を混ぜると
-- 全参照者に除外を覚えさせる契約になるため（かつ品目マスタ汚染・売掛金の誤生成を伴うため）。
CREATE TABLE IF NOT EXISTS slip_drafts (
    id           BIGSERIAL PRIMARY KEY,
    operator_id  BIGINT,
    operator_name VARCHAR(100),
    plate_no      VARCHAR(20),
    customer_name VARCHAR(255),
    item_count    INT NOT NULL DEFAULT 0,
    total_amount  DECIMAL(12, 0),
    payload_json  TEXT NOT NULL,
    version       INT NOT NULL DEFAULT 0,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_slip_drafts_operator ON slip_drafts(operator_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_slip_drafts_updated ON slip_drafts(updated_at);
-- V179: 「⏸ 第2回待ち」と自動の控え（db/migration/V179__slip_draft_second_weigh.sql のミラー）
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'MANUAL'
    CHECK (kind IN ('MANUAL', 'AUTO'));
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS plate_detail VARCHAR(60);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS pending_round INT CHECK (pending_round IS NULL OR pending_round BETWEEN 2 AND 99);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS pending_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS pending_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS resumed_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS resumed_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS holder_token VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS holder_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS holder_seen_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS cancelled_by_id BIGINT;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS cancelled_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS finalized_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS finalized_slip_id BIGINT;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS finalized_slip_no INT;
ALTER TABLE slip_drafts ADD COLUMN IF NOT EXISTS auto_of_draft_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_slip_drafts_pending ON slip_drafts(plate_no, pending_at)
    WHERE pending_round IS NOT NULL AND cancelled_at IS NULL AND finalized_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_slip_drafts_auto_of ON slip_drafts(auto_of_draft_id) WHERE auto_of_draft_id IS NOT NULL;
-- V184: 別収費用（ゴミ代など）（db/migration/V184__off_slip_charges.sql のミラー・規則 A の仮番）
CREATE TABLE IF NOT EXISTS off_slip_charge_types (
    id            BIGSERIAL PRIMARY KEY,
    name          VARCHAR(40)  NOT NULL,
    unit_kind     VARCHAR(8)   NOT NULL,
    unit_label    VARCHAR(8)   NOT NULL,
    default_price INTEGER      NOT NULL,
    show_on_entry BOOLEAN      NOT NULL,
    sort_order    INTEGER      NOT NULL,
    created_at    TIMESTAMP    NOT NULL,
    updated_at    TIMESTAMP    NOT NULL,
    updated_by    VARCHAR(100),
    CONSTRAINT uq_off_slip_charge_type_name UNIQUE (name),
    CONSTRAINT ck_off_slip_charge_type_unit CHECK (unit_kind IN ('KG', 'PIECE')),
    CONSTRAINT ck_off_slip_charge_type_price CHECK (default_price >= 0)
);

CREATE TABLE IF NOT EXISTS slip_off_charges (
    id             BIGSERIAL PRIMARY KEY,
    slip_id        BIGINT        NOT NULL REFERENCES slips(id) ON DELETE CASCADE,  -- 永久削除は作廃済みの伝票だけ（明細と同じ）
    charge_type_id BIGINT        REFERENCES off_slip_charge_types(id),
    name           VARCHAR(40)   NOT NULL,
    unit_kind      VARCHAR(8)    NOT NULL,
    unit_label     VARCHAR(8)    NOT NULL,
    quantity       NUMERIC(8,1)  NOT NULL,
    unit_price     INTEGER       NOT NULL,
    default_price  INTEGER,
    amount         INTEGER       NOT NULL,
    sort_order     INTEGER       NOT NULL,
    created_at     TIMESTAMP     NOT NULL,
    created_by     VARCHAR(100),
    CONSTRAINT ck_slip_off_charge_unit CHECK (unit_kind IN ('KG', 'PIECE')),
    CONSTRAINT ck_slip_off_charge_quantity CHECK (quantity > 0),
    CONSTRAINT ck_slip_off_charge_price CHECK (unit_price >= 0),
    CONSTRAINT ck_slip_off_charge_amount CHECK (amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_slip_off_charges_slip ON slip_off_charges (slip_id);

-- V187: 別収費用の行に総重量・皮重（外場のゴミ・D 草稿 3DUeBkSR 案 1）。NULL＝手打ち／既存行。入っていれば quantity = gross - tare
ALTER TABLE slip_off_charges ADD COLUMN IF NOT EXISTS gross_weight NUMERIC(8,1);
ALTER TABLE slip_off_charges ADD COLUMN IF NOT EXISTS tare_weight  NUMERIC(8,1);

-- V189: 法人の司機の収起・合併（司機管理 V12）。合併された行は消さず merged_into_contact_id で残す（写しの法定保存）
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS hidden_at              TIMESTAMP;
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS hidden_by_name         VARCHAR(100);
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS merged_into_contact_id BIGINT REFERENCES customer_contacts(id);
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS merged_at              TIMESTAMP;

-- V192〔仮番〕: 個人事業主の屋号と伝票ごとの名義（db/migration/V192__sole_proprietor_trade_name.sql のミラー）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS trade_name VARCHAR(100);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS invoice_registration_entered_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS invoice_registration_entered_by VARCHAR(100);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS invoice_registration_confirmed_number VARCHAR(14);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS invoice_registration_answer VARCHAR(20);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS invoice_registration_answered_at TIMESTAMP;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS printed_trade_name VARCHAR(100);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS invoice_number_suppressed VARCHAR(20);

-- ============================================================
-- V21: 伝票保存の冪等キー（二重発行防止）
-- （db/migration/V21__slips_client_request_key.sql のミラー。新規インストール用）
-- ============================================================

-- 瞬断・再起動で「サーバーは保存済み・ブラウザはエラー」になったとき、
-- 再送を同じキーで受けて既存伝票を返す。NULL（VBA/旧クライアント）は対象外。
ALTER TABLE slips ADD COLUMN IF NOT EXISTS client_request_key VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uk_slips_client_request_key
    ON slips(client_request_key) WHERE client_request_key IS NOT NULL;

-- ============================================================
-- V22: 入金・費用の削除監査（cash_audit_log）
-- （db/migration/V22__cash_audit_log.sql のミラー。新規インストール用）
-- ============================================================

-- 入金/費用の物理削除は、削除前スナップショットをここに書いてから行う。
-- 監査が書けなければ削除ごと失敗する（記録の残らない削除を成立させない）。
CREATE TABLE IF NOT EXISTS cash_audit_log (
    id            BIGSERIAL PRIMARY KEY,
    entity_type   VARCHAR(20) NOT NULL,
    entity_id     BIGINT NOT NULL,
    action        VARCHAR(20) NOT NULL,
    entry_date    DATE,
    amount        DECIMAL(12, 0),
    detail        TEXT,
    operator_name VARCHAR(100),
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cash_audit_entry_date ON cash_audit_log(entry_date);

-- ============================================================
-- V23: 入金の金種内訳 + 経費補充という入金種別
-- （db/migration/V23__cash_deposit_denominations.sql のミラー。新規インストール用）
-- ============================================================

-- 帯封のまま入れる運用（紙幣100枚1束・硬貨50枚1本）を後から追えるようにする。
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_10000 INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_5000  INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_2000  INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_1000  INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_500   INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_100   INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_50    INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_10    INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_5     INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_1     INT;
COMMENT ON COLUMN cash_deposits.deposit_type IS
  'OPENING=朝の準備金(仕入用) / ADDITIONAL=日中の追加補充(仕入用) / EXPENSE_FUND=経費用の補充。'
  '経費一覧の借方に載るのは EXPENSE_FUND だけ。';

-- ============================================================
-- V26: 売鉄管理(F8)の地基 — 売掛側の回収条件・出荷税率・入金取消列
-- （db/migration/V26__sales_receivable_foundation.sql のミラー。新規インストール用）
-- ============================================================

-- customers: 売掛側の回収条件（closing_day/payment_day は仕入語義なので別列）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS sales_closing_day INT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS sales_payment_day INT;
ALTER TABLE customers DROP CONSTRAINT IF EXISTS ck_customers_sales_closing_day;
ALTER TABLE customers ADD CONSTRAINT ck_customers_sales_closing_day
    CHECK (sales_closing_day IS NULL OR (sales_closing_day BETWEEN 1 AND 31));
ALTER TABLE customers DROP CONSTRAINT IF EXISTS ck_customers_sales_payment_day;
ALTER TABLE customers ADD CONSTRAINT ck_customers_sales_payment_day
    CHECK (sales_payment_day IS NULL OR (sales_payment_day BETWEEN 1 AND 31));

-- shipments: 税率スナップショット（NULL=旧内税10%確定/手動行。再計算しない）
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(4,2);
ALTER TABLE shipments DROP CONSTRAINT IF EXISTS ck_shipments_tax_rate_range;
ALTER TABLE shipments ADD CONSTRAINT ck_shipments_tax_rate_range
    CHECK (tax_rate IS NULL OR (tax_rate >= 0 AND tax_rate <= 100));
-- ※新規DBに既存行は無いため回填は不要（V7 と同じ理由）

-- payments: 入金取消（purchase_payments の ACTIVE/VOIDED を鏡映）
ALTER TABLE payments ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS voided_at TIMESTAMP;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS voided_by VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_payment_status ON payments(status);

-- ============================================================
-- V27: 売り先の索引（F8-B2）
-- （db/migration/V27__customer_sales_partner_index.sql のミラー。新規インストール用）
-- ============================================================

-- 9000件超のうち売り先は数十件。クイック選択と売り先ビューが両方この索引に載る。
CREATE INDEX IF NOT EXISTS idx_customers_sales_partner_recent
    ON customers (last_transaction_at DESC NULLS LAST, total_transactions DESC NULLS LAST)
    WHERE is_sales_partner = TRUE AND merged_into_customer_id IS NULL;

-- ============================================================
-- V41: 売掛金リマインダの防重複標記
-- （db/migration/V41__receivable_reminder.sql のミラー。新規インストール用。
--   notification_settings 側の 2 列は上の CREATE TABLE 本体に内嵌済み）
-- ============================================================

-- 「最後に通知した時点の段階」と「その時点の支払期日」。段階が上がったとき、
-- または期日が再約定で変わったときだけ再通知（同段階・同期日は二度と鳴らさない）。
-- 書き手は ShipmentMapper.markReminderNotified のみ — 整行 update に含めてはならない。
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS reminder_notified_at TIMESTAMP;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS reminder_notified_severity VARCHAR(20);
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS reminder_notified_due_date DATE;

-- ============================================================
-- V44: 官网公開価格の主源化（订单系统 = 唯一の価格主系統）
-- （db/migration/V44__public_price_source.sql のミラー。新規インストール用。
--   EntityColumnMappingTest が「実体フィールド ↔ 実在列」の比対元として読む）
-- ============================================================

-- 1. 内部商品の不変な身元と行バージョン
-- ============================================================
--
-- integration_id: 商品の一生を通じて変わらない UUID。改名しても分類を変えても不変。
--                 Excel の 1 行 1 行がこれを持って上がってくる（名前照合を禁じるため）
-- canonical_code: 人が読める安定コード。<b>名前からは作らない</b>（名前が変われば
--                 コードも変わってしまい「不変な身元」ではなくなる）。id から一度だけ導き、
--                 以後アプリは絶対に再生成しない
-- row_version   : 楽観ロック。Excel の一括取込が「編集していた版」と突き合わせるために要る

ALTER TABLE products ADD COLUMN IF NOT EXISTS integration_id UUID;
ALTER TABLE products ADD COLUMN IF NOT EXISTS canonical_code VARCHAR(64);
ALTER TABLE products ADD COLUMN IF NOT EXISTS row_version BIGINT NOT NULL DEFAULT 0;

UPDATE products SET integration_id = gen_random_uuid() WHERE integration_id IS NULL;
UPDATE products SET canonical_code = 'prod-' || lpad(id::text, 5, '0') WHERE canonical_code IS NULL;

ALTER TABLE products ALTER COLUMN integration_id SET NOT NULL;
ALTER TABLE products ALTER COLUMN canonical_code SET NOT NULL;
ALTER TABLE products ALTER COLUMN integration_id SET DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS uk_products_integration_id ON products (integration_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_products_canonical_code ON products (canonical_code);

-- 【なぜトリガーなのか】
-- 商品を作る経路は 1 本ではない: 画面の商品登録、DataInitializer の初期シード、
-- そして<b>伝票入力で未知の品名が来たときの自動作成</b>（SlipService.ensureProductExists）。
-- 最後の経路は VBA 同期からも通り、毎日 50〜90 件の開単が通っている現役の道。
-- 「新しい列を埋める」をアプリの各経路に足して回ると、必ずどれか 1 本を書き忘れる
-- （そして書き忘れたその 1 本が、本番で最も多く通る道だったりする）。
-- DB 側の 1 箇所で埋めれば、経路が今後増えても漏れない。
CREATE OR REPLACE FUNCTION products_assign_integration_identity() RETURNS trigger AS $$
BEGIN
    IF NEW.integration_id IS NULL THEN
        NEW.integration_id := gen_random_uuid();
    END IF;
    IF NEW.canonical_code IS NULL THEN
        -- 列の DEFAULT では id を参照できないのでここで組む。
        -- BEFORE INSERT の時点で serial の DEFAULT は既に評価済み（NEW.id は入っている）。
        NEW.canonical_code := 'prod-' || lpad(NEW.id::text, 5, '0');
    END IF;
    IF NEW.row_version IS NULL THEN
        NEW.row_version := 0;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_assign_integration_identity ON products;
CREATE TRIGGER trg_products_assign_integration_identity
    BEFORE INSERT ON products
    FOR EACH ROW EXECUTE FUNCTION products_assign_integration_identity();

-- 身元は<b>不変</b>。改名しても分類を変えても変わらない、というのが約束なので、
-- 変えようとしたら DB が拒む。アプリのどこかが整行 update で古い値を書き戻す事故も
-- ここで止まる（「気づかないうちに身元が入れ替わる」のが一番怖い）。
CREATE OR REPLACE FUNCTION products_reject_identity_change() RETURNS trigger AS $$
BEGIN
    IF NEW.integration_id IS DISTINCT FROM OLD.integration_id THEN
        RAISE EXCEPTION 'products.integration_id は不変です（id=%）', OLD.id;
    END IF;
    IF NEW.canonical_code IS DISTINCT FROM OLD.canonical_code THEN
        RAISE EXCEPTION 'products.canonical_code は不変です（id=%）', OLD.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_reject_identity_change ON products;
CREATE TRIGGER trg_products_reject_identity_change
    BEFORE UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION products_reject_identity_change();

-- 受控 60 の全体価格版本。Excel 取込も通常 Web 改価も、成功のたびに 1 だけ増やす。
-- grant の baseVersion はこの値を指す（CAS の基準）。
CREATE TABLE IF NOT EXISTS controlled_price_state (
    id                   SMALLINT PRIMARY KEY DEFAULT 1,
    global_price_version BIGINT NOT NULL DEFAULT 0,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_controlled_price_state_single_row CHECK (id = 1)
);
INSERT INTO controlled_price_state (id, global_price_version)
VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

-- 受控 60 の名簿。空のまま作る（MAPPING_REVIEW）。
-- products への FK は<b>意図的に張る</b> — 公開項目に紐づく商品の物理削除を
-- DB 側でも止めたいから（アプリ側のガードと二重防御）。products は 9/1 リセットの
-- KEEP なので、この FK がリセットを止めることはない。
CREATE TABLE IF NOT EXISTS controlled_products (
    product_id      BIGINT PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT,
    added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(64),
    actor_name        VARCHAR(100),
    note            TEXT
);

-- ============================================================
-- 2. 固定 18 項の身元（契約の定数）
-- ============================================================
--
-- ここは契約 catalog-items.json の写し。<b>内部の id や品名ではない</b>ので直書きしてよい
-- （開発ミラーと本番で違う値になり得るのは内部品目の話）。
-- 起動時に vendor バンドルの catalog-items.json と突き合わせ、食い違えば起動を止める。
CREATE TABLE IF NOT EXISTS public_price_items (
    public_item_id UUID PRIMARY KEY,
    slug           VARCHAR(120) NOT NULL UNIQUE,
    name_ja        VARCHAR(120) NOT NULL,
    display_mode   VARCHAR(16)  NOT NULL,
    unit           VARCHAR(8)   NOT NULL,
    sort_order     INT          NOT NULL,
    CONSTRAINT ck_public_price_items_mode CHECK (display_mode IN ('highest','reference','range','quote')),
    CONSTRAINT ck_public_price_items_unit CHECK (unit IN ('kg','t','item'))
);

INSERT INTO public_price_items (public_item_id, slug, name_ja, display_mode, unit, sort_order) VALUES
    ('8536d12a-7c89-5437-ae20-08d9eb4a9600', 'iron-scrap', '鉄', 'reference', 'kg', 1),
    ('311fdb55-e46a-588f-a887-709831be9bef', 'copper-scrap', '銅', 'highest', 'kg', 2),
    ('8a5e56d9-f584-55f2-abc9-64d63abb7748', 'copper-pipe', '銅管・被覆銅管', 'quote', 'kg', 3),
    ('73c82bce-0c21-55d2-8f73-52ea3676b6b3', 'single-core-wire', '一本線', 'reference', 'kg', 4),
    ('4ad036d5-23b5-5239-88db-45c63c04d387', 'three-core-wire', '三本線', 'quote', 'kg', 5),
    ('17fe65be-5777-508b-a4c8-042aa5860417', 'power-tools', '電動工具', 'reference', 'kg', 6),
    ('f5969b08-9c7d-5ca4-a8ae-b37e583d4c15', 'gunmetal', '砲金', 'highest', 'kg', 7),
    ('da758745-1cde-5bd1-9ff1-5e0cb57d37fb', 'brass', '真鍮', 'highest', 'kg', 8),
    ('24796a23-3b13-5ecb-8063-c6c75453d8d5', 'va-wire', 'F線', 'reference', 'kg', 9),
    ('2877f3a3-acb6-50a2-94a6-d3fd75d5d38c', 'mixed-wire', '雑線', 'reference', 'kg', 10),
    ('0fba1dc2-efd6-5f82-acb9-8781edd16cfa', 'stainless-steel', 'ステン', 'highest', 'kg', 11),
    ('b8765df8-ab78-5628-a53a-7e6ede11ec7f', 'motors', 'モーター', 'highest', 'kg', 12),
    ('45ed4dfa-6f95-58bc-ba0d-3e0800f16f56', 'aluminum-sash', 'アルミサッシ', 'reference', 'kg', 13),
    ('9521a228-bb86-5251-a0dd-a49c97b64197', 'aluminum-wheels', 'アルミホイール', 'reference', 'kg', 14),
    ('3e9dc69d-c2fe-5203-b99c-7300e82c1a0e', 'industrial-mixed-scrap', '工業雑品', 'reference', 'kg', 15),
    ('767416e8-a216-5ad3-89bd-d26aee418e8d', 'premium-mixed-scrap', '上雑品', 'reference', 'kg', 16),
    ('d4fd87ad-8ec6-53be-a6fa-cd6ee2001699', 'batteries', 'バッテリー', 'highest', 'kg', 17),
    ('ba4317b0-4a17-5302-9ef8-b8dfdc5075a6', 'water-heaters', '給湯器', 'reference', 'kg', 18)
ON CONFLICT (public_item_id) DO NOTHING;

-- 60→18 の対応。版ごとに丸ごと差し替える（部分更新はしない）。
CREATE TABLE IF NOT EXISTS public_price_mapping_versions (
    id                BIGSERIAL PRIMARY KEY,
    -- wire の mappingVersion にそのまま載る。schema の pattern ^[A-Za-z0-9._-]+$ に従う
    mapping_version   VARCHAR(120) NOT NULL UNIQUE,
    status            VARCHAR(16)  NOT NULL DEFAULT 'DRAFT',
    confirmed_at      TIMESTAMPTZ,
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(64),
    actor_name        VARCHAR(100),
    note              TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_mapping_version_status CHECK (status IN ('DRAFT','CONFIRMED','SUPERSEDED')),
    CONSTRAINT ck_mapping_version_pattern CHECK (mapping_version ~ '^[A-Za-z0-9._-]+$')
);

-- 「どの公開項目が、どの内部商品から値を取るか」。
-- 1 公開項目に複数行を許すのは displayMode=highest（組の中の最高値）を表せるようにするため。
-- ただし「固定 1 件に束ねる」か「組の最高値」かは大王の裁定待ち（Q3）なので、
-- 解釈は selection_rule 列に明示して保存する（コードに埋めない）。
CREATE TABLE IF NOT EXISTS public_price_mappings (
    id                 BIGSERIAL PRIMARY KEY,
    mapping_version_id BIGINT NOT NULL REFERENCES public_price_mapping_versions(id) ON DELETE CASCADE,
    public_item_id     UUID   NOT NULL REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    -- NO_INTERNAL_SOURCE のときだけ NULL。それ以外は必ず商品を指す
    product_id         BIGINT REFERENCES products(id) ON DELETE RESTRICT,
    -- SINGLE            = この 1 件で決まる
    -- GROUP_MAX         = 同一公開項目の行のうち最高単価を採る
    -- NO_INTERNAL_SOURCE = 内部に対応商品が無いことを<b>明示的に宣言する</b>
    --   （quote 表示の項目向け。宣言が無いと「決め忘れ」と「対応無しと決めた」を
    --     区別できず、沈黙が決定の代わりになってしまう）
    selection_rule     VARCHAR(24) NOT NULL,
    note               TEXT,
    CONSTRAINT ck_public_price_mapping_rule
        CHECK (selection_rule IN ('SINGLE','GROUP_MAX','NO_INTERNAL_SOURCE')),
    CONSTRAINT ck_public_price_mapping_product
        CHECK ((selection_rule = 'NO_INTERNAL_SOURCE' AND product_id IS NULL)
            OR (selection_rule <> 'NO_INTERNAL_SOURCE' AND product_id IS NOT NULL))
);
-- 「同じ版で同じ公開項目に同じ商品を 2 回」を禁じる。product_id が NULL の行は
-- UNIQUE では重複扱いにならないので、NO_INTERNAL_SOURCE 側は別の部分索引で 1 本に縛る。
CREATE UNIQUE INDEX IF NOT EXISTS uk_public_price_mapping
    ON public_price_mappings (mapping_version_id, public_item_id, product_id)
    WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uk_public_price_mapping_no_source
    ON public_price_mappings (mapping_version_id, public_item_id)
    WHERE product_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_public_price_mappings_version ON public_price_mappings (mapping_version_id);

-- ============================================================
-- 3. 候補（草稿 / 影子 / 回滚）
-- ============================================================
CREATE TABLE IF NOT EXISTS public_price_candidates (
    id                 UUID PRIMARY KEY,
    kind               VARCHAR(16) NOT NULL,
    -- 由来した受控 60 の全体価格版本。Excel 取込直後の草稿はこの値で追跡できる
    source_version     BIGINT NOT NULL,
    mapping_version    VARCHAR(120) NOT NULL,
    -- 同じ候補を作り直すたびに増える。preview はこれを束縛して「候補が変わった」を検出する
    candidate_version  BIGINT NOT NULL DEFAULT 1,
    checksum           VARCHAR(71) NOT NULL,
    origin             VARCHAR(24) NOT NULL,
    rollback_of_revision BIGINT,
    generated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_candidate_kind CHECK (kind IN ('DRAFT','SHADOW','ROLLBACK')),
    CONSTRAINT ck_candidate_origin CHECK (origin IN ('order_ui','excel_emergency','rollback')),
    CONSTRAINT ck_candidate_rollback CHECK (
        (origin = 'rollback' AND rollback_of_revision IS NOT NULL)
        OR (origin <> 'rollback' AND rollback_of_revision IS NULL))
);

CREATE TABLE IF NOT EXISTS public_price_candidate_items (
    id             BIGSERIAL PRIMARY KEY,
    candidate_id   UUID NOT NULL REFERENCES public_price_candidates(id) ON DELETE CASCADE,
    public_item_id UUID NOT NULL REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    slug           VARCHAR(120) NOT NULL,
    display_mode   VARCHAR(16) NOT NULL,
    price_low      INTEGER,
    price_high     INTEGER,
    unit           VARCHAR(8) NOT NULL,
    tax_included   BOOLEAN NOT NULL DEFAULT TRUE,
    effective_date DATE NOT NULL,
    valid_until    DATE NOT NULL,
    item_order     INT NOT NULL,
    -- 値の出どころ（監査用。公開載荷には絶対に載せない）
    source_product_id BIGINT,
    CONSTRAINT uk_candidate_item UNIQUE (candidate_id, public_item_id),
    -- 契約 §6: quote は両方 null、それ以外は両方正の整数
    CONSTRAINT ck_candidate_item_price CHECK (
        (display_mode = 'quote'  AND price_low IS NULL AND price_high IS NULL)
     OR (display_mode <> 'quote' AND price_low IS NOT NULL AND price_high IS NOT NULL
         AND price_low > 0 AND price_high > 0 AND price_low <= price_high)),
    CONSTRAINT ck_candidate_item_tax CHECK (tax_included = TRUE),
    CONSTRAINT ck_candidate_item_dates CHECK (valid_until >= effective_date)
);
CREATE INDEX IF NOT EXISTS idx_candidate_items_candidate ON public_price_candidate_items (candidate_id);

-- ============================================================
-- 4. 服务端二段確認（preview → confirm）
-- ============================================================
--
-- 前端の確認ダイアログは二段確認ではない。二段目は<b>服务端の持続状態</b>で強制する。
-- preview は 10 分で失効し、1 回しか消費できず、発行時と同じ actor しか confirm できない。
CREATE TABLE IF NOT EXISTS public_price_previews (
    id                 UUID PRIMARY KEY,
    candidate_id       UUID NOT NULL REFERENCES public_price_candidates(id) ON DELETE RESTRICT,
    candidate_checksum VARCHAR(71) NOT NULL,
    candidate_version  BIGINT NOT NULL,
    mapping_version    VARCHAR(120) NOT NULL,
    publisher_epoch    BIGINT NOT NULL,
    base_revision      BIGINT NOT NULL,
    base_checksum      VARCHAR(71) NOT NULL,
    -- 完全 18 項の差異の決定的ハッシュ。preview で見せた差異と confirm 時の差異が
    -- 1 項でも違えば拒否するための束縛
    diff_hash          VARCHAR(71) NOT NULL,
    -- 発行時点の権限スナップショット（operators へ FK しない）
    actor_operator_id  BIGINT NOT NULL,
    actor_login_code   VARCHAR(64) NOT NULL,
    actor_name         VARCHAR(100),
    actor_role         VARCHAR(32) NOT NULL,
    actor_capabilities TEXT NOT NULL,
    issued_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at         TIMESTAMPTZ NOT NULL,
    consumed_at        TIMESTAMPTZ,
    consumed_command_id VARCHAR(120),
    status             VARCHAR(16) NOT NULL DEFAULT 'ISSUED',
    CONSTRAINT ck_preview_status CHECK (status IN ('ISSUED','CONSUMED','EXPIRED','SUPERSEDED'))
);
CREATE INDEX IF NOT EXISTS idx_previews_candidate ON public_price_previews (candidate_id);

-- ============================================================
-- 5. revision の 2 段階予約 + 全体 single-flight
-- ============================================================
--
-- カウンタは単行。confirm の第 1 段（独立短事務）でここを行ロックして払い出し、
-- RESERVED を<b>先に確定（COMMIT）</b>させる。だから主事務が落ちても番号は戻らない。
-- 「同じ事務でロールバックした番号」を欠番と呼んではいけない、という契約の但し書きは
-- この構造で機械的に守られる。
CREATE TABLE IF NOT EXISTS publication_revision_counter (
    id            SMALLINT PRIMARY KEY DEFAULT 1,
    last_revision BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT ck_publication_revision_counter_single_row CHECK (id = 1)
);
INSERT INTO publication_revision_counter (id, last_revision) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS publication_revision_reservations (
    id                UUID PRIMARY KEY,
    revision          BIGINT NOT NULL UNIQUE,
    status            VARCHAR(16) NOT NULL,
    -- confirm の冪等キー。同じ commandId の再送で 2 本目の revision を出さないための唯一制約
    command_id        VARCHAR(120) NOT NULL UNIQUE,
    preview_id        UUID NOT NULL,
    candidate_id      UUID NOT NULL,
    base_revision     BIGINT NOT NULL,
    base_checksum     VARCHAR(71) NOT NULL,
    publisher_epoch   BIGINT NOT NULL,
    actor_operator_id BIGINT NOT NULL,
    actor_login_code  VARCHAR(64) NOT NULL,
    actor_name        VARCHAR(100),
    actor_role        VARCHAR(32) NOT NULL,
    reserved_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at       TIMESTAMPTZ,
    publication_id    UUID,
    -- ABANDONED になった理由。欠番には必ず理由が要る（後から誰も説明できない番号を残さない）
    abandon_reason    TEXT,
    CONSTRAINT ck_reservation_status CHECK (status IN ('RESERVED','CONSUMED','ABANDONED'))
);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON publication_revision_reservations (status, reserved_at);

-- 正式 publication の single-flight ヘッド。単行。
-- preview の発行と confirm の両方がここをロックして「未終結の事象が無い」ことを確かめる。
CREATE TABLE IF NOT EXISTS publication_head (
    id               SMALLINT PRIMARY KEY DEFAULT 1,
    current_event_id UUID,
    current_status   VARCHAR(32),
    current_revision BIGINT,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_publication_head_single_row CHECK (id = 1)
);
INSERT INTO publication_head (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 6. 不可変 publication と凍結された 18 項
-- ============================================================
CREATE TABLE IF NOT EXISTS public_price_publications (
    id                   UUID PRIMARY KEY,
    event_id             UUID NOT NULL UNIQUE,
    candidate_id         UUID NOT NULL,
    revision             BIGINT NOT NULL UNIQUE,
    base_revision        BIGINT NOT NULL,
    base_checksum        VARCHAR(71) NOT NULL,
    publisher_epoch      BIGINT NOT NULL,
    origin               VARCHAR(24) NOT NULL,
    rollback_of_revision BIGINT,
    mapping_version      VARCHAR(120) NOT NULL,
    effective_at         TIMESTAMPTZ NOT NULL,
    published_at         TIMESTAMPTZ NOT NULL,
    checksum             VARCHAR(71) NOT NULL,
    status               VARCHAR(32) NOT NULL,
    reason               TEXT NOT NULL,
    command_id           VARCHAR(120) NOT NULL UNIQUE,
    preview_id           UUID NOT NULL,
    reservation_id       UUID NOT NULL REFERENCES publication_revision_reservations(id) ON DELETE RESTRICT,
    actor_operator_id    BIGINT NOT NULL,
    actor_login_code     VARCHAR(64) NOT NULL,
    actor_name           VARCHAR(100),
    actor_role           VARCHAR(32) NOT NULL,
    actor_capabilities   TEXT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    status_changed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    reconciliation_note  TEXT,
    CONSTRAINT ck_publication_status CHECK (status IN (
        'APPROVED','DELIVERY_PENDING','RECEIPT_ACCEPTED','DELIVERED',
        'DELIVERY_FAILED','DEAD_LETTER','RECONCILIATION_REQUIRED','CANCELLED','ABANDONED')),
    CONSTRAINT ck_publication_origin CHECK (origin IN ('order_ui','excel_emergency','rollback')),
    -- 契約 §5: revision は base より真に大きい（跳号は許す）
    CONSTRAINT ck_publication_revision_gt_base CHECK (revision > base_revision),
    CONSTRAINT ck_publication_rollback CHECK (
        (origin = 'rollback' AND rollback_of_revision IS NOT NULL AND rollback_of_revision < revision)
        OR (origin <> 'rollback' AND rollback_of_revision IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_publications_status ON public_price_publications (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public_price_publication_items (
    id             BIGSERIAL PRIMARY KEY,
    publication_id UUID NOT NULL REFERENCES public_price_publications(id) ON DELETE RESTRICT,
    public_item_id UUID NOT NULL REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    slug           VARCHAR(120) NOT NULL,
    display_mode   VARCHAR(16) NOT NULL,
    price_low      INTEGER,
    price_high     INTEGER,
    unit           VARCHAR(8) NOT NULL,
    tax_included   BOOLEAN NOT NULL DEFAULT TRUE,
    effective_date DATE NOT NULL,
    valid_until    DATE NOT NULL,
    item_order     INT NOT NULL,
    CONSTRAINT uk_publication_item UNIQUE (publication_id, public_item_id),
    CONSTRAINT ck_publication_item_price CHECK (
        (display_mode = 'quote'  AND price_low IS NULL AND price_high IS NULL)
     OR (display_mode <> 'quote' AND price_low IS NOT NULL AND price_high IS NOT NULL
         AND price_low > 0 AND price_high > 0 AND price_low <= price_high)),
    CONSTRAINT ck_publication_item_tax CHECK (tax_included = TRUE),
    CONSTRAINT ck_publication_item_dates CHECK (valid_until >= effective_date)
);
CREATE INDEX IF NOT EXISTS idx_publication_items_publication ON public_price_publication_items (publication_id);

-- ============================================================
-- 7. Outbox / 投遞試行 / 回執
-- ============================================================
--
-- raw_body は BYTEA。TEXT にすると「符号化・改行・バイトが変わらない」ことを別途
-- 証明しないといけなくなる（契約が明示的に要求している）。最初から BYTEA なら証明が要らない。
CREATE TABLE IF NOT EXISTS price_publish_outbox (
    id               UUID PRIMARY KEY,
    publication_id   UUID REFERENCES public_price_publications(id) ON DELETE RESTRICT,
    candidate_id     UUID,
    event_id         UUID NOT NULL UNIQUE,
    endpoint         VARCHAR(24) NOT NULL,
    raw_body         BYTEA NOT NULL,
    raw_body_sha256  CHAR(64) NOT NULL,
    checksum         VARCHAR(71),
    revision         BIGINT,
    -- effectiveAt に達するまで worker は取らない（契約 §4 の門）
    available_at     TIMESTAMPTZ NOT NULL,
    status           VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    attempt_count    INT NOT NULL DEFAULT 0,
    next_attempt_at  TIMESTAMPTZ,
    locked_at        TIMESTAMPTZ,
    last_error       TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_outbox_endpoint CHECK (endpoint IN ('PUBLICATION','SHADOW','STATE')),
    -- RECEIPT_ACCEPTED = 回執の厳格検証は通ったが、官网の公開投影がまだ ready でない状態。
    --   自動では再送しない（auto-claim の対象は PENDING / FAILED のみ）。
    --   投影状態を取り直すには同じ生バイトを<b>意図して</b>再送する（契約 §6）。
    CONSTRAINT ck_outbox_status CHECK (status IN
        ('PENDING','INFLIGHT','RECEIPT_ACCEPTED','DELIVERED','FAILED','DEAD_LETTER',
         'RECONCILIATION_REQUIRED'))
);
CREATE INDEX IF NOT EXISTS idx_outbox_dispatch ON price_publish_outbox (status, available_at, next_attempt_at);

-- 送る<b>前に</b>必ず 1 行書く。最初の応答が失われても「送った事実」が残るので、
-- 2 回目に idempotent_replay=true の回執を受け取っても正当に受理できる。
-- 逆に対応する試行が 1 行も無いのに replay 回執が来たら、それは異常 200（対帳へ）。
CREATE TABLE IF NOT EXISTS price_publish_delivery_attempts (
    id                   UUID PRIMARY KEY,
    outbox_id            UUID NOT NULL REFERENCES price_publish_outbox(id) ON DELETE RESTRICT,
    event_id             UUID NOT NULL,
    attempt_no           INT NOT NULL,
    request_id           VARCHAR(128) NOT NULL,
    raw_body_sha256      CHAR(64) NOT NULL,
    signature_timestamp  BIGINT NOT NULL,
    key_id               VARCHAR(64) NOT NULL,
    sent_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at         TIMESTAMPTZ,
    http_status          INT,
    outcome              VARCHAR(32),
    error_code           VARCHAR(64),
    note                 TEXT,
    CONSTRAINT uk_delivery_attempt UNIQUE (outbox_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_delivery_attempts_event ON price_publish_delivery_attempts (event_id);

CREATE TABLE IF NOT EXISTS price_publish_receipts (
    id                      UUID PRIMARY KEY,
    publication_id          UUID NOT NULL REFERENCES public_price_publications(id) ON DELETE RESTRICT,
    attempt_id              UUID NOT NULL REFERENCES price_publish_delivery_attempts(id) ON DELETE RESTRICT,
    receipt_id              UUID NOT NULL,
    event_id                UUID NOT NULL,
    candidate_id            UUID NOT NULL,
    publisher_epoch         BIGINT NOT NULL,
    received_revision       BIGINT NOT NULL,
    applied_revision        BIGINT NOT NULL,
    applied_checksum        VARCHAR(71) NOT NULL,
    current_active_revision BIGINT NOT NULL,
    current_active_checksum VARCHAR(71) NOT NULL,
    activation              VARCHAR(24) NOT NULL,
    idempotent_replay       BOOLEAN NOT NULL,
    data_commit_status      VARCHAR(24) NOT NULL,
    projection_status       VARCHAR(24) NOT NULL,
    projection_job_id       UUID NOT NULL,
    first_received_at       TIMESTAMPTZ NOT NULL,
    responded_at            TIMESTAMPTZ NOT NULL,
    raw_receipt             BYTEA NOT NULL,
    accepted_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_publish_receipt_event UNIQUE (event_id)
);

CREATE TABLE IF NOT EXISTS price_shadow_receipts (
    id                          UUID PRIMARY KEY,
    candidate_id                UUID NOT NULL,
    attempt_id                  UUID NOT NULL REFERENCES price_publish_delivery_attempts(id) ON DELETE RESTRICT,
    receipt_id                  UUID NOT NULL,
    event_id                    UUID NOT NULL,
    shadow_epoch                UUID NOT NULL,
    source_version              BIGINT NOT NULL,
    received_checksum           VARCHAR(71) NOT NULL,
    current_active_revision     BIGINT,
    current_active_checksum     VARCHAR(71),
    current_shadow_epoch        UUID NOT NULL,
    last_accepted_source_version BIGINT NOT NULL,
    difference_count            INT NOT NULL,
    unexplained_count           INT NOT NULL,
    difference_digest           VARCHAR(71) NOT NULL,
    idempotent_replay           BOOLEAN NOT NULL,
    first_received_at           TIMESTAMPTZ NOT NULL,
    responded_at                TIMESTAMPTZ NOT NULL,
    raw_receipt                 BYTEA NOT NULL,
    accepted_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_shadow_receipt_event UNIQUE (event_id)
);

-- 影子の source_version は<b>跨リセットで持続する</b>連番（契約 §4）。
-- 官网が持つ currentShadowEpoch / lastAcceptedSourceVersion は<b>読むだけ</b>。
-- こちらで epoch を作ってはいけないので、観測した値を控えるだけの列にしてある。
CREATE TABLE IF NOT EXISTS price_shadow_state (
    id                            SMALLINT PRIMARY KEY DEFAULT 1,
    next_source_version           BIGINT NOT NULL DEFAULT 1,
    observed_shadow_epoch         UUID,
    observed_last_accepted_version BIGINT,
    observed_at                   TIMESTAMPTZ,
    CONSTRAINT ck_price_shadow_state_single_row CHECK (id = 1)
);
INSERT INTO price_shadow_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 官网 active-state の最後の観測。publicationReady=false のときは base が無いので
-- 正式 preview / confirm / publication を止める（bootstrap は<b>実装しない</b>）。
CREATE TABLE IF NOT EXISTS website_active_state_snapshots (
    id                           BIGSERIAL PRIMARY KEY,
    event_id                     UUID NOT NULL,
    source_mode                  VARCHAR(32) NOT NULL,
    publisher_epoch              BIGINT NOT NULL,
    publication_ready            BOOLEAN NOT NULL,
    current_active_revision      BIGINT,
    current_active_checksum      VARCHAR(71),
    shadow_accepted              BOOLEAN NOT NULL,
    current_shadow_epoch         UUID,
    last_accepted_source_version BIGINT,
    observed_at                  TIMESTAMPTZ NOT NULL,
    fetched_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_active_state_ready_pair CHECK (
        (publication_ready = TRUE  AND current_active_revision IS NOT NULL AND current_active_checksum IS NOT NULL)
     OR (publication_ready = FALSE AND current_active_revision IS NULL     AND current_active_checksum IS NULL)),
    CONSTRAINT ck_active_state_shadow_pair CHECK (
        (shadow_accepted = TRUE  AND current_shadow_epoch IS NOT NULL AND last_accepted_source_version IS NOT NULL)
     OR (shadow_accepted = FALSE AND current_shadow_epoch IS NULL     AND last_accepted_source_version IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_active_state_fetched ON website_active_state_snapshots (fetched_at DESC);

-- ============================================================
-- 8. Excel 紧急候選入口
-- ============================================================
--
-- モードは<b>単行・持続・自動 TTL 無し</b>。15 分は grant の話であってモードの話ではない。
-- excel_grant_epoch は订单系统ローカルの整数で、官网の publisher_epoch とは無関係。
CREATE TABLE IF NOT EXISTS excel_emergency_mode (
    id                 SMALLINT PRIMARY KEY DEFAULT 1,
    enabled            BOOLEAN NOT NULL DEFAULT FALSE,
    excel_grant_epoch  BIGINT NOT NULL DEFAULT 1,
    opened_at          TIMESTAMPTZ,
    opened_by_operator_id BIGINT,
    opened_by_login_code  VARCHAR(64),
    opened_reason      TEXT,
    closed_at          TIMESTAMPTZ,
    closed_by_operator_id BIGINT,
    closed_by_login_code  VARCHAR(64),
    last_reminder_at   TIMESTAMPTZ,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_excel_emergency_mode_single_row CHECK (id = 1)
);
INSERT INTO excel_emergency_mode (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS excel_emergency_audit (
    id                BIGSERIAL PRIMARY KEY,
    action            VARCHAR(32) NOT NULL,
    excel_grant_epoch BIGINT NOT NULL,
    detail            TEXT,
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(64),
    actor_name        VARCHAR(100),
    actor_role        VARCHAR(32),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 站内の毎時提醒。<b>プロセス内 timer を唯一の事実源にしない</b>ため表に残す。
CREATE TABLE IF NOT EXISTS excel_emergency_reminders (
    id                BIGSERIAL PRIMARY KEY,
    excel_grant_epoch BIGINT NOT NULL,
    generated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- 生成時点で active だった ADMIN の login_code をカンマ区切りで控える（可視範囲の監査）
    visible_to        TEXT NOT NULL,
    external_notify_ok BOOLEAN,
    external_notify_error TEXT,
    acknowledged_at   TIMESTAMPTZ,
    acknowledged_by   VARCHAR(64)
);
CREATE INDEX IF NOT EXISTS idx_excel_reminders_generated ON excel_emergency_reminders (generated_at DESC);

-- ephemeral: 未使用の grant。<b>リセットで消してよい</b>ので durable 側と分ける。
-- 平文 code は保存しない（hash だけ）。
CREATE TABLE IF NOT EXISTS excel_price_grants (
    id                UUID PRIMARY KEY,
    code_hash         CHAR(64) NOT NULL UNIQUE,
    purpose           VARCHAR(64) NOT NULL,
    reason            TEXT NOT NULL,
    base_version      BIGINT NOT NULL,
    template_version  VARCHAR(32) NOT NULL,
    excel_grant_epoch BIGINT NOT NULL,
    status            VARCHAR(16) NOT NULL DEFAULT 'ISSUED',
    issuer_operator_id BIGINT NOT NULL,
    issuer_login_code  VARCHAR(64) NOT NULL,
    issuer_name        VARCHAR(100),
    issued_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at        TIMESTAMPTZ NOT NULL,
    revoked_at        TIMESTAMPTZ,
    CONSTRAINT ck_excel_grant_status CHECK (status IN ('ISSUED','EXPIRED','REVOKED','CONSUMED'))
);

-- durable: 消費済み grant の最小限の再送束縛。<b>リセットで消さない</b>。
-- 応答が失われた再送に対し「元の import receipt を読むだけで返す」ために要る。
CREATE TABLE IF NOT EXISTS excel_price_grants_consumed (
    id                 UUID PRIMARY KEY,
    code_hash          CHAR(64) NOT NULL UNIQUE,
    request_id         VARCHAR(128) NOT NULL,
    payload_hash       CHAR(64) NOT NULL,
    import_batch_id    UUID NOT NULL,
    excel_grant_epoch  BIGINT NOT NULL,
    consumed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_excel_grant_consumed_binding UNIQUE (code_hash, request_id, payload_hash)
);

CREATE TABLE IF NOT EXISTS excel_import_batches (
    id                     UUID PRIMARY KEY,
    grant_id               UUID NOT NULL,
    request_id             VARCHAR(128) NOT NULL,
    payload_hash           CHAR(64) NOT NULL,
    template_version       VARCHAR(32) NOT NULL,
    base_version           BIGINT NOT NULL,
    resulting_version      BIGINT NOT NULL,
    item_count             INT NOT NULL,
    changed_count          INT NOT NULL,
    candidate_id           UUID,
    excel_grant_epoch      BIGINT NOT NULL,
    actor_operator_id      BIGINT NOT NULL,
    actor_login_code       VARCHAR(64) NOT NULL,
    actor_name             VARCHAR(100),
    actor_role             VARCHAR(32) NOT NULL,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS excel_import_batch_items (
    id              BIGSERIAL PRIMARY KEY,
    batch_id        UUID NOT NULL REFERENCES excel_import_batches(id) ON DELETE RESTRICT,
    product_id      BIGINT NOT NULL,
    integration_id  UUID NOT NULL,
    canonical_code  VARCHAR(64) NOT NULL,
    source_row_no   INT NOT NULL,
    -- 生のセル文字列。丸めや変換の前の姿を残す（後から「何が来たか」を争えるように）
    raw_cell        VARCHAR(255) NOT NULL,
    old_price       NUMERIC(12,2) NOT NULL,
    new_price       NUMERIC(12,2) NOT NULL,
    old_row_version BIGINT NOT NULL,
    new_row_version BIGINT NOT NULL,
    CONSTRAINT uk_excel_import_batch_item UNIQUE (batch_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_excel_import_items_batch ON excel_import_batch_items (batch_id);

-- ============================================================
-- 9. 権限（capability）とトークン世代
-- ============================================================
--
-- 【なぜ operator_id ではなく login_code を鍵にするのか】
-- 9/1 リセットは operators を TRUNCATE ... RESTART IDENTITY する。id は 1 から振り直され、
-- DataInitializer が rika / ryui / makoto を作り直す。ここで operator_id を鍵にすると、
-- リセット前に PRICE_PUBLISH を持っていた id=1 の権限が、リセット後の<b>別人</b>に付く。
-- login_code は人の業務上の識別子で再作成後も同じなので、これを鍵にする。
-- operator_id は「付与した時点のスナップショット」としてだけ持つ（FK は張らない）。
CREATE TABLE IF NOT EXISTS operator_capabilities (
    id                 BIGSERIAL PRIMARY KEY,
    login_code         VARCHAR(64) NOT NULL,
    capability         VARCHAR(64) NOT NULL,
    granted_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    granted_by_operator_id BIGINT,
    granted_by_login_code  VARCHAR(64),
    granted_operator_id_snapshot BIGINT,
    revoked_at         TIMESTAMPTZ,
    note               TEXT,
    CONSTRAINT uk_operator_capability UNIQUE (login_code, capability)
);
CREATE INDEX IF NOT EXISTS idx_operator_capabilities_login ON operator_capabilities (login_code) WHERE revoked_at IS NULL;

-- JWT の世代。リセット事務の中でこれを増やすと、発行済みトークンが全部通らなくなる。
-- （現状は JWT_SECRET も回さず失効機構も無いので、旧トークンの sub=1 がリセット後の
--   別人に当たる。これはその穴を塞ぐための最小の仕掛け）
CREATE TABLE IF NOT EXISTS auth_token_epoch (
    id         SMALLINT PRIMARY KEY DEFAULT 1,
    epoch      BIGINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reason     TEXT,
    CONSTRAINT ck_auth_token_epoch_single_row CHECK (id = 1)
);
INSERT INTO auth_token_epoch (id, epoch) VALUES (1, 1) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 10. dispatcher の一時停止（リセット前提条件）
-- ============================================================
--
-- 契約: リセット前に dispatcher を止め、pending/inflight が 0 であることを確かめる。
-- 止める手段が無いとその確認自体ができないので、表として置く（環境変数だと
-- 「止めたはず」を後から検証できない）。
CREATE TABLE IF NOT EXISTS price_dispatcher_state (
    id         SMALLINT PRIMARY KEY DEFAULT 1,
    paused     BOOLEAN NOT NULL DEFAULT FALSE,
    paused_at  TIMESTAMPTZ,
    paused_by  VARCHAR(64),
    reason     TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_price_dispatcher_state_single_row CHECK (id = 1)
);
INSERT INTO price_dispatcher_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- V45: Codex 復審 001 の DDL 側の手当て
-- （db/migration/V45__price_sync_review_hardening.sql のミラー。新規インストール用。
--   Flyway が唯一の事実源で、こちらは spring.sql.init.mode=never のため通常は実行されない）
-- ============================================================

ALTER TABLE website_active_state_snapshots
    ADD CONSTRAINT ck_active_state_mode_shadow_pair CHECK (
        (source_mode IN ('web_order_shadow', 'web_order_active') AND shadow_accepted = TRUE)
     OR (source_mode IN ('legacy_excel_transition', 'maintenance') AND shadow_accepted = FALSE));

CREATE TABLE IF NOT EXISTS price_publish_error_receipts (
    id                      BIGSERIAL PRIMARY KEY,
    outbox_id               UUID NOT NULL REFERENCES price_publish_outbox(id) ON DELETE RESTRICT,
    attempt_id              UUID NOT NULL REFERENCES price_publish_delivery_attempts(id) ON DELETE RESTRICT,
    http_status             INT NOT NULL,
    contract_valid          BOOLEAN NOT NULL,
    validation_problem      TEXT,
    raw_body                BYTEA NOT NULL,
    raw_body_sha256         CHAR(64) NOT NULL,
    error_id                UUID,
    request_id              VARCHAR(128),
    event_id                UUID,
    candidate_id            UUID,
    error_code              VARCHAR(64),
    retryable               BOOLEAN,
    reconciliation_required BOOLEAN,
    current_state_json      TEXT,
    responded_at            TIMESTAMPTZ,
    recorded_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_error_receipt_structured CHECK (
        contract_valid = FALSE
     OR (error_id IS NOT NULL AND request_id IS NOT NULL AND error_code IS NOT NULL
         AND retryable IS NOT NULL AND reconciliation_required IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_error_receipts_outbox ON price_publish_error_receipts (outbox_id);
CREATE INDEX IF NOT EXISTS idx_error_receipts_recorded ON price_publish_error_receipts (recorded_at DESC);

ALTER TABLE excel_price_grants
    ADD COLUMN IF NOT EXISTS code_salt   CHAR(32),
    ADD COLUMN IF NOT EXISTS code_lookup CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uk_excel_grant_lookup ON excel_price_grants (code_lookup);

ALTER TABLE excel_price_grants_consumed
    ADD COLUMN IF NOT EXISTS code_lookup CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS uk_excel_grant_consumed_lookup
    ON excel_price_grants_consumed (code_lookup, request_id, payload_hash);

ALTER TABLE excel_emergency_reminders
    ADD COLUMN IF NOT EXISTS acknowledged_by_operator_id BIGINT,
    ADD COLUMN IF NOT EXISTS acknowledged_by_name        VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_excel_reminders_unacked
    ON excel_emergency_reminders (generated_at DESC) WHERE acknowledged_at IS NULL;

ALTER TABLE excel_import_batch_items
    ADD COLUMN IF NOT EXISTS raw_cell_type VARCHAR(16);

-- ============================================================
-- V46: Outbox の attempt 所有権 / Excel セル意味 / active-state の現在行
-- （db/migration/V46__outbox_ownership_and_cell_semantics.sql のミラー）
-- ============================================================
ALTER TABLE price_publish_outbox ADD COLUMN IF NOT EXISTS current_attempt_id UUID;
ALTER TABLE price_publish_delivery_attempts ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ;

ALTER TABLE excel_import_batch_items
    ADD COLUMN IF NOT EXISTS raw_value_type      VARCHAR(8),
    ADD COLUMN IF NOT EXISTS has_formula         BOOLEAN,
    ADD COLUMN IF NOT EXISTS number_format_class VARCHAR(12);
ALTER TABLE excel_import_batch_items
    ADD CONSTRAINT ck_excel_item_value_type CHECK (
        raw_value_type IS NULL OR raw_value_type IN ('NUMBER','TEXT','BOOLEAN','BLANK','ERROR')),
    ADD CONSTRAINT ck_excel_item_format_class CHECK (
        number_format_class IS NULL OR number_format_class IN ('GENERAL','DATE_LIKE','OTHER'));

CREATE TABLE IF NOT EXISTS website_active_state_current (
    id                           SMALLINT PRIMARY KEY DEFAULT 1,
    snapshot_id                  BIGINT REFERENCES website_active_state_snapshots(id) ON DELETE RESTRICT,
    source_mode                  VARCHAR(32),
    publisher_epoch              BIGINT,
    publication_ready            BOOLEAN,
    current_active_revision      BIGINT,
    current_active_checksum      VARCHAR(71),
    shadow_accepted              BOOLEAN,
    current_shadow_epoch         UUID,
    last_accepted_source_version BIGINT,
    observed_at                  TIMESTAMPTZ,
    updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_active_state_current_single_row CHECK (id = 1)
);
INSERT INTO website_active_state_current (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- V50: 操作員の人事档案 + アカウント作成時刻
-- （db/migration/V50__operator_profile.sql のミラー。新規インストール用）
-- 写真は base64 TEXT。認証の熱路径（CurrentActorService が毎リクエスト
-- operators を selectById する）を重くしないため、operators とは別表にする。
-- ============================================================
CREATE TABLE IF NOT EXISTS operator_profiles (
    operator_id             BIGINT PRIMARY KEY,
    postal_code             VARCHAR(20),
    address                 VARCHAR(300),
    phone                   VARCHAR(50),
    email                   VARCHAR(200),
    birth_date              DATE,
    hired_on                DATE,
    retired_on              DATE,
    job_title               VARCHAR(100),
    department              VARCHAR(100),
    id_document_type        VARCHAR(50),
    id_document_no          VARCHAR(100),
    emergency_contact_name  VARCHAR(100),
    emergency_contact_phone VARCHAR(50),
    note                    TEXT,
    photo_image             TEXT,
    document_images         TEXT,
    created_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 既存行を回填しないため DEFAULT 無しで足してから DEFAULT を付ける
-- （NULL = V50 より前に作られた行。作成時刻は不明なので推測して埋めない）
ALTER TABLE operators ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;
ALTER TABLE operators ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
-- 操作員管理の改版（V222〔仮番〕）: 人ごとのトークン世代・落とした理由・検証用の札
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_epoch BIGINT NOT NULL DEFAULT 1;
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_revoked_reason VARCHAR(32);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_revoked_detail VARCHAR(200);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS token_revoked_at TIMESTAMPTZ;
ALTER TABLE operators ADD COLUMN IF NOT EXISTS is_test_account BOOLEAN NOT NULL DEFAULT FALSE;
-- V53: 官网价格中心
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
INSERT INTO website_price_center_sync_state (id, status) VALUES (1, 'RETRYING')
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

-- V54: 商品級官网価格センター（公開表示属性 + 商品級回執キャッシュ）
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS website_display_name_ja VARCHAR(240),
    ADD COLUMN IF NOT EXISTS website_category VARCHAR(120),
    ADD COLUMN IF NOT EXISTS website_sort_order INTEGER;

CREATE INDEX IF NOT EXISTS idx_products_website_public_sort
    ON products (website_public_active, website_sort_order, id);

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

-- V55: 商品関連価格（dependent = base + fixed_delta。規則だけを持つ）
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

-- V67: 展示方式 + 区間価格 + 商品級投影明細（wire v1.1）
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS website_display_mode VARCHAR(16) NOT NULL DEFAULT 'reference',
    ADD COLUMN IF NOT EXISTS website_price_low BIGINT,
    ADD COLUMN IF NOT EXISTS website_price_high BIGINT;

ALTER TABLE website_price_center_product_status
    ADD COLUMN IF NOT EXISTS display_mode VARCHAR(16),
    ADD COLUMN IF NOT EXISTS projection_state VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS mismatch_code VARCHAR(64),
    ADD COLUMN IF NOT EXISTS mismatch_summary VARCHAR(240);

-- V54 の公開表示属性トリガー（V67 で 3 列足した実行時形）
CREATE OR REPLACE FUNCTION price_center_invalidate_product_public_presentation() RETURNS trigger AS $$
BEGIN
    IF NEW.website_display_name_ja IS DISTINCT FROM OLD.website_display_name_ja
       OR NEW.website_category IS DISTINCT FROM OLD.website_category
       OR NEW.website_sort_order IS DISTINCT FROM OLD.website_sort_order
       OR NEW.website_display_mode IS DISTINCT FROM OLD.website_display_mode
       OR NEW.website_price_low IS DISTINCT FROM OLD.website_price_low
       OR NEW.website_price_high IS DISTINCT FROM OLD.website_price_high THEN
        PERFORM price_center_mark_snapshot_stale();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_price_center_invalidate_product_public_presentation ON products;
CREATE TRIGGER trg_price_center_invalidate_product_public_presentation
    AFTER UPDATE OF website_display_name_ja, website_category, website_sort_order,
                    website_display_mode, website_price_low, website_price_high ON products
    FOR EACH ROW EXECUTE FUNCTION price_center_invalidate_product_public_presentation();

-- V68: 商品の官网向け実物写真（批4。独立表 — products 本表に写真を置かない V50 原則）
CREATE TABLE IF NOT EXISTS product_website_images (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    slot SMALLINT NOT NULL,
    mime VARCHAR(32) NOT NULL,
    byte_size INTEGER NOT NULL,
    sha256 CHAR(64) NOT NULL,
    image_bytes BYTEA NOT NULL,
    push_state VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    push_attempts INTEGER NOT NULL DEFAULT 0,
    last_push_at TIMESTAMP,
    last_push_error VARCHAR(240),
    created_by_operator_id BIGINT,
    created_by_login_code VARCHAR(100),
    created_by_name VARCHAR(100),
    created_at TIMESTAMP NOT NULL,
    CONSTRAINT uk_product_website_images_slot UNIQUE (product_id, slot),
    CONSTRAINT ck_product_website_images_slot CHECK (slot BETWEEN 1 AND 3),
    CONSTRAINT ck_product_website_images_mime
        CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_product_website_images_size
        CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_product_website_images_push_state
        CHECK (push_state IN ('PENDING', 'SENT', 'FAILED'))
);
CREATE INDEX IF NOT EXISTS idx_product_website_images_push
    ON product_website_images (push_state, push_attempts);

-- V73: 伝票そのものの写真（独立表 — slips 本表に写真を置かない V50 原則）。
-- ⚠️ 原図とサムネの2種のバイトが同居する。この表に SELECT * を書かないこと。
CREATE TABLE IF NOT EXISTS slip_photos (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL REFERENCES slips(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL,
    mime VARCHAR(32) NOT NULL,
    byte_size INTEGER NOT NULL,
    sha256 CHAR(64) NOT NULL,
    image_bytes BYTEA NOT NULL,
    thumb_mime VARCHAR(32) NOT NULL,
    thumb_byte_size INTEGER NOT NULL,
    thumb_bytes BYTEA NOT NULL,
    created_by_operator_id BIGINT,
    created_by_login_code VARCHAR(100),
    created_by_name VARCHAR(100),
    created_at TIMESTAMP NOT NULL,
    CONSTRAINT uk_slip_photos_position UNIQUE (slip_id, position),
    CONSTRAINT uk_slip_photos_digest UNIQUE (slip_id, sha256),
    CONSTRAINT ck_slip_photos_position CHECK (position BETWEEN 1 AND 4),
    CONSTRAINT ck_slip_photos_mime
        CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_slip_photos_thumb_mime
        CHECK (thumb_mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_slip_photos_size
        CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_slip_photos_thumb_size
        CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);
CREATE INDEX IF NOT EXISTS idx_slip_photos_slip ON slip_photos (slip_id, position);

-- V69 で足した看板標記2列は V70 で撤去済み（設定を伴わない改価リストへ設計変更）。
-- schema.sql は「現在あるべき姿」の写しなので、列は書かない。

-- V74: 顧客の身分証（運転免許証）写しの追跡。
-- db/migration/V74__customer_id_document.sql と同期。
-- customers に置くのは「写しを持っているか」の小さなスカラーだけで、
-- 画像バイトは独立表に置く（V50/V68 と同じ原則）。
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_by VARCHAR(100);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_type      VARCHAR(30);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS address               VARCHAR(200);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date            DATE;

-- V111（便6 E-3）: 郵便番号と電話。2026-09-19 まで<b>どちらも存在しなかった</b> ——
-- iPad が毎回必須で聞いていた電話は法定台帳へ控えるだけで、主档へ一度も戻っていなかった
ALTER TABLE customers ADD COLUMN IF NOT EXISTS postal_code           VARCHAR(8);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone                 VARCHAR(20);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS occupation            VARCHAR(40);   -- V118: 職業（個人・受付の最新の答え）

CREATE TABLE IF NOT EXISTS customer_id_documents (
    id                      BIGSERIAL PRIMARY KEY,
    customer_id             BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    side                    VARCHAR(8) NOT NULL,
    doc_type                VARCHAR(30),
    mime                    VARCHAR(32) NOT NULL,
    byte_size               INTEGER NOT NULL,
    sha256                  CHAR(64) NOT NULL,
    image_bytes             BYTEA NOT NULL,
    source                  VARCHAR(16) NOT NULL,
    scan_job_id             BIGINT,
    doc_no                  VARCHAR(40),
    expires_on              DATE,
    ocr_status              VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    ocr_json                TEXT,
    ocr_error               VARCHAR(300),
    ocr_extracted_at        TIMESTAMP,
    -- V77: 人が読み取り結果を確認した印。「反映した」と「変更不要と判断した」の両方を含む。
    -- NULL = 未確認（琥珀の小札・待办一覧に出る）。これが無いと「正しくて直す所が無い顧客」が永久に琥珀のまま残る。
    ocr_reviewed_at         TIMESTAMP,
    ocr_reviewed_by         VARCHAR(100),
    created_by_operator_id  BIGINT,
    created_by_login_code   VARCHAR(100),
    created_by_name         VARCHAR(100),
    created_at              TIMESTAMP NOT NULL,
    CONSTRAINT uk_customer_id_documents_side UNIQUE (customer_id, side),
    CONSTRAINT ck_customer_id_documents_side CHECK (side IN ('FRONT', 'BACK')),
    CONSTRAINT ck_customer_id_documents_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_customer_id_documents_size CHECK (byte_size BETWEEN 1 AND 3145728),
    CONSTRAINT ck_customer_id_documents_source CHECK (source IN ('SCANNER', 'UPLOAD')),
    CONSTRAINT ck_customer_id_documents_ocr_status CHECK (ocr_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED'))
);
CREATE INDEX IF NOT EXISTS idx_customer_id_documents_ocr_pending
    ON customer_id_documents (id) WHERE ocr_status = 'PENDING';
-- V77: 待办一覧（読んだが未確認）。DONE だけが対象 —— PENDING は「まだ読んでいる」、
-- FAILED/SKIPPED は確認する中身が無い。
CREATE INDEX IF NOT EXISTS idx_customer_id_documents_unreviewed
    ON customer_id_documents (customer_id) WHERE ocr_status = 'DONE' AND ocr_reviewed_at IS NULL;

CREATE TABLE IF NOT EXISTS customer_id_scan_jobs (
    id                        BIGSERIAL PRIMARY KEY,
    -- V77: NULL = 顧客未定の受付（預かりへ入る）。現場は「証件を受け取る → まず複合機に載せる
    -- （顧客名はまだ空）」の順に動くので、顧客が決まる前のスキャンを表せる必要がある。
    customer_id               BIGINT REFERENCES customers(id) ON DELETE CASCADE,
    -- V77: 顧客名がまだ無い時点で分かっている唯一の手掛かり。紙の見出しと預かり一覧の識別に使う
    plate_no                  VARCHAR(32),
    -- V77: 顧客未定の便で、どの預かり行になったか（外部キーは張らない — この表は消える側・預かりは残る側）
    intake_id                 BIGINT,
    side                      VARCHAR(8) NOT NULL,
    print_copy                BOOLEAN NOT NULL DEFAULT TRUE,
    -- V76: 紙を出すか（print_copy）と直交する「画像を残すか」。
    -- FALSE = COPY_ONLY。/result はその依頼の画像を 409 で拒む。
    store_image               BOOLEAN NOT NULL DEFAULT TRUE,
    status                    VARCHAR(16) NOT NULL DEFAULT 'REQUESTED',
    requested_by_operator_id  BIGINT,
    requested_by_login_code   VARCHAR(100),
    requested_by_name         VARCHAR(100),
    agent_id                  VARCHAR(64),
    claimed_at                TIMESTAMP,
    document_id               BIGINT REFERENCES customer_id_documents(id) ON DELETE SET NULL,
    printed                   BOOLEAN,
    print_error               VARCHAR(300),
    error_message             VARCHAR(300),
    created_at                TIMESTAMP NOT NULL,
    updated_at                TIMESTAMP NOT NULL,
    expires_at                TIMESTAMP NOT NULL,
    CONSTRAINT ck_customer_id_scan_jobs_side CHECK (side IN ('FRONT', 'BACK')),
    CONSTRAINT ck_customer_id_scan_jobs_status CHECK (status IN ('REQUESTED', 'CLAIMED', 'SCANNING', 'DONE', 'FAILED', 'CANCELLED', 'EXPIRED')),
    -- V76: 紙も出さず画像も残さないなら複合機を動かす理由が無い（別の入口が担う）
    CONSTRAINT ck_customer_id_scan_jobs_outcome CHECK (print_copy OR store_image)
);
CREATE INDEX IF NOT EXISTS idx_customer_id_scan_jobs_claimable
    ON customer_id_scan_jobs (created_at) WHERE status = 'REQUESTED';
CREATE INDEX IF NOT EXISTS idx_customer_id_scan_jobs_active
    ON customer_id_scan_jobs (customer_id) WHERE status IN ('REQUESTED', 'CLAIMED', 'SCANNING');
-- V77: 上の部分索引は customer_id が NULL の行を含まないので、顧客横断の占用判定用に別途持つ。
CREATE INDEX IF NOT EXISTS idx_customer_id_scan_jobs_active_any
    ON customer_id_scan_jobs (created_at) WHERE status IN ('REQUESTED', 'CLAIMED', 'SCANNING');

CREATE TABLE IF NOT EXISTS customer_id_document_audit (
    id                 BIGSERIAL PRIMARY KEY,
    -- V77: NULL = 顧客が決まる前の操作（預かりへの取り込み・閲覧・削除）。intake_id が対象を指す
    customer_id        BIGINT REFERENCES customers(id) ON DELETE CASCADE,
    -- 例外: THUMB_VIEW（V144）は customer_id / intake_id / document_id の 3 つとも NULL で、対象は slip_ids が指す
    -- V77: 預かり行への参照（外部キーは張らない — V74 の作法に揃える）
    intake_id          BIGINT,
    document_id        BIGINT REFERENCES customer_id_documents(id) ON DELETE SET NULL,
    action             VARCHAR(40) NOT NULL,
    document_side      VARCHAR(8),
    actor_operator_id  BIGINT,
    actor_login_code   VARCHAR(100),
    actor_name         VARCHAR(100),
    actor_role         VARCHAR(20),
    detail             VARCHAR(300),
    created_at         TIMESTAMP NOT NULL,
    -- V144: 取引履歴の小図（THUMB_VIEW・1 頁 1 行）の対象の伝票 id。他の動作では NULL
    slip_ids           BIGINT[],
    -- V194: 顧客管理の一覧の小図（CUSTOMER_THUMB_VIEW・1 頁 1 行）の対象の顧客 id。他の動作では NULL
    customer_ids       BIGINT[],
    -- V76: PAPER_ONLY = 紙のコピーだけ出して画像は残していない（数えて区別できる形にする）
    -- V77: 顧客が決まる前の操作と、確認・訂正。既存 8 値は 1 つも落とさない
    -- （PAPER_ONLY を落とすと V76 の「紙だけ出す便」が本番で静かに書けなくなる）
    -- V97: TRANSCRIBE / V110: FORCE_ATTACH / V144: THUMB_VIEW（2026-10-10 に本番の 16 値を実測して写した上に足した）/ V180: CUSTOMER_THUMB_VIEW
    CONSTRAINT ck_customer_id_document_audit_action CHECK (action IN (
        'MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY', 'PAPER_ONLY',
        'INTAKE', 'INTAKE_VIEW', 'INTAKE_DELETE', 'ATTACH', 'CORRECT', 'REVIEW',
        'TRANSCRIBE', 'FORCE_ATTACH', 'THUMB_VIEW', 'CUSTOMER_THUMB_VIEW')),
    CONSTRAINT ck_customer_id_document_audit_thumb_target
        CHECK (action <> 'THUMB_VIEW' OR (slip_ids IS NOT NULL AND cardinality(slip_ids) > 0)),
    CONSTRAINT ck_customer_id_document_audit_customer_thumb_target
        CHECK (action <> 'CUSTOMER_THUMB_VIEW' OR (customer_ids IS NOT NULL AND cardinality(customer_ids) > 0))
);
CREATE INDEX IF NOT EXISTS idx_customer_id_document_audit_customer
    ON customer_id_document_audit (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cida_thumb_slips
    ON customer_id_document_audit USING GIN (slip_ids) WHERE action = 'THUMB_VIEW';
CREATE INDEX IF NOT EXISTS idx_cida_thumb_customers
    ON customer_id_document_audit USING GIN (customer_ids) WHERE action = 'CUSTOMER_THUMB_VIEW';

CREATE TABLE IF NOT EXISTS scanner_agent_heartbeat (
    slip_print_supported BOOLEAN NOT NULL DEFAULT FALSE, -- V128 #430
    id             INT PRIMARY KEY,
    agent_id       VARCHAR(64),
    agent_version  VARCHAR(32),
    scanner_status VARCHAR(16),
    scanner_model  VARCHAR(64),
    remote_config_supported BOOLEAN NOT NULL DEFAULT FALSE,
    applied_config_version BIGINT,
    config_error VARCHAR(200),
    last_seen_at   TIMESTAMP NOT NULL,
    poll_count     BIGINT NOT NULL DEFAULT 0,
    updated_at     TIMESTAMP NOT NULL,
    CONSTRAINT ck_scanner_agent_heartbeat_single_row CHECK (id = 1),
    CONSTRAINT ck_scanner_agent_heartbeat_status CHECK (scanner_status IS NULL OR scanner_status IN ('READY', 'BUSY', 'ERROR', 'OFFLINE'))
);

-- V84: 代理PCへ配る会社共通のスキャナー設定。接続先と共有鍵は引き続き端末ローカル。
CREATE TABLE IF NOT EXISTS scanner_agent_config (
    id                  INTEGER PRIMARY KEY,
    scan_dpi            INTEGER NOT NULL DEFAULT 300,
    print_color_mode    VARCHAR(16) NOT NULL DEFAULT 'color',
    config_version      BIGINT NOT NULL DEFAULT 1,
    updated_at          TIMESTAMP NOT NULL,
    CONSTRAINT ck_scanner_agent_config_single_row CHECK (id = 1),
    CONSTRAINT ck_scanner_agent_config_dpi CHECK (scan_dpi IN (200, 300, 600)),
    CONSTRAINT ck_scanner_agent_config_print_color CHECK (print_color_mode IN ('color', 'monochrome')),
    CONSTRAINT ck_scanner_agent_config_version CHECK (config_version >= 1)
);
INSERT INTO scanner_agent_config (id, scan_dpi, print_color_mode, config_version, updated_at)
VALUES (1, 300, 'color', 1, CURRENT_TIMESTAMP)
ON CONFLICT (id) DO NOTHING;

-- V92: 身分証 OCR エンジンの選択（単一行）。db/migration/V92__id_document_ocr_provider.sql と同期。
-- updated_at に DB DEFAULT を持たせない（本番 RDS は UTC）。NULL = 初期値のまま誰も切り替えていない。
CREATE TABLE IF NOT EXISTS id_document_ocr_provider (
    id          INTEGER      PRIMARY KEY,
    provider    VARCHAR(32)  NOT NULL DEFAULT 'anthropic',
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(64),
    CONSTRAINT ck_id_doc_ocr_provider_single CHECK (id = 1),
    CONSTRAINT ck_id_doc_ocr_provider_name   CHECK (provider IN ('anthropic', 'google')),
    CONSTRAINT ck_id_doc_ocr_provider_touch  CHECK (
        (updated_at IS NULL AND updated_by IS NULL)
     OR (updated_at IS NOT NULL AND updated_by IS NOT NULL))
);
INSERT INTO id_document_ocr_provider (id, provider, updated_at, updated_by)
VALUES (1, 'anthropic', NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- V75: 証件番号を顧客マスタへ（大王裁定 2026-09-03「画面へ全号を出す」）。
-- db/migration/V75__customer_id_document_no.sql と同期。
-- 写し側の customer_id_documents.doc_no は従来どおり API が伏せて返す（別物）。
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_no VARCHAR(40);

-- V77: 受付の順序を業務へ合わせ直す（預かり・顧客未定のスキャン・確認済み）。
-- db/migration/V77__id_document_intake_and_review.sql と同期。
-- customer_id_scan_jobs / customer_id_document_audit / customer_id_documents への変更は
-- 上の各 CREATE TABLE 本体へ直接書いてある（schema.sql は「現在あるべき姿」の写しなので）。

-- 人が明示した顧客区分。NULL = 未指定で CustomerCategoryResolver の推定を使う。
-- 値が入ったら自動では変わらない（大王裁定 2026-09-04「推定を既定にし、人が上書きできる」）。
-- 移行では埋めない —— 実測で 86.9% が消去法の「個人」に落ちるので、埋めると 8 割方が嘘の記録になる。
ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_kind VARCHAR(20);

-- 顧客がまだ決まっていない身分証の写し（預かり）。
-- customer_id_documents を NULL 可にして流用しない —— Postgres は NULL を互いに別物と見なすので、
-- NULL 可にした瞬間 ON CONFLICT (customer_id, side) が顧客未定の行に対して永久に発火しなくなる
-- （＝撮り直すたびに行が増える）。表を分けるのはそのため。
CREATE TABLE IF NOT EXISTS customer_id_document_intake (
    id                      BIGSERIAL PRIMARY KEY,
    plate_no                VARCHAR(32),
    side                    VARCHAR(8) NOT NULL,
    doc_type                VARCHAR(30),
    mime                    VARCHAR(32) NOT NULL,
    byte_size               INTEGER NOT NULL,
    sha256                  CHAR(64) NOT NULL,
    image_bytes             BYTEA NOT NULL,
    source                  VARCHAR(16) NOT NULL,
    scan_job_id             BIGINT,
    doc_no                  VARCHAR(40),
    expires_on              DATE,
    ocr_status              VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    ocr_json                TEXT,
    ocr_error               VARCHAR(300),
    ocr_extracted_at        TIMESTAMP,
    ocr_reviewed_at         TIMESTAMP,
    ocr_reviewed_by         VARCHAR(100),
    attached_customer_id    BIGINT REFERENCES customers(id) ON DELETE SET NULL,
    attached_at             TIMESTAMP,
    attached_by_name        VARCHAR(100),
    created_by_operator_id  BIGINT,
    created_by_login_code   VARCHAR(100),
    created_by_name         VARCHAR(100),
    created_at              TIMESTAMP NOT NULL,
    CONSTRAINT ck_cid_intake_side CHECK (side IN ('FRONT', 'BACK')),
    CONSTRAINT ck_cid_intake_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_cid_intake_size CHECK (byte_size BETWEEN 1 AND 3145728),
    CONSTRAINT ck_cid_intake_source CHECK (source IN ('SCANNER', 'UPLOAD')),
    CONSTRAINT ck_cid_intake_ocr_status CHECK (ocr_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    CONSTRAINT ck_cid_intake_attached_pair
        CHECK ((attached_customer_id IS NULL) = (attached_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_cid_intake_pending
    ON customer_id_document_intake (created_at) WHERE attached_customer_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_cid_intake_ocr_pending
    ON customer_id_document_intake (id) WHERE ocr_status = 'PENDING';

-- 住所が空の顧客を待办一覧で数えるための索引（古物商特例・特定金属くず特例の帳簿要件）。
CREATE INDEX IF NOT EXISTS idx_customers_address_missing
    ON customers (last_transaction_at DESC) WHERE address IS NULL OR address = '';

-- V81: independent two-wallet command receipts.
-- Two-wallet commands need durable receipts without creating retired cash-control events.
-- No FK to mutable business rows: correcting/deleting/merging them must not erase a receipt.
CREATE TABLE cash_business_command_receipts (
    id BIGSERIAL PRIMARY KEY,
    command_namespace VARCHAR(64) NOT NULL,
    idempotency_key VARCHAR(160) NOT NULL,
    actor_operator_id BIGINT NOT NULL,
    actor_login_code VARCHAR(100),
    actor_name VARCHAR(200),
    actor_role VARCHAR(30) NOT NULL,
    payload_version INTEGER NOT NULL DEFAULT 1 CHECK (payload_version > 0),
    payload_sha256 VARCHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
    result_type VARCHAR(40) NOT NULL CHECK (result_type IN ('CASH_EXPENSE', 'PURCHASE_PAYMENT')),
    result_id BIGINT NOT NULL,
    result_snapshot JSONB NOT NULL CHECK (jsonb_typeof(result_snapshot) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT uq_cash_business_command_receipt UNIQUE (command_namespace, idempotency_key)
);

CREATE FUNCTION reject_cash_business_receipt_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Cash business command receipts are immutable';
END;
$$;

CREATE TRIGGER cash_business_receipt_immutable
    BEFORE UPDATE OR DELETE ON cash_business_command_receipts
    FOR EACH ROW EXECUTE FUNCTION reject_cash_business_receipt_mutation();

-- V80: 来場車両からの顧客識別（消える 6 表・残す 4 表）。
-- db/migration/V80__yard_vehicle_entry.sql と同期。
-- ⚠️ COMMENT ON は移行側にだけ書いてある（schema.sql は列の形の写しなので運ばない）。
-- ⚠️ 突き合わせに使う鍵は CHAR ではなく VARCHAR —— CHAR は短い値を空白で埋めて返すので、
--    DB の中では正しく見えたまま Java へ出た瞬間に一致しなくなる（sha256 だけが CHAR(64)）。
-- ⚠️ 残す 4 表（vehicles / vehicle_customer_links / vehicle_exemplars / customer_portraits）は
--    消える 6 表を 1 つも参照しない。参照すると reset-for-golive.sh の向き検査で止まる。

CREATE TABLE IF NOT EXISTS yard_agent_heartbeat (
    agent_id        VARCHAR(64) PRIMARY KEY,
    agent_version   VARCHAR(32),
    camera_id       VARCHAR(32),
    zone            VARCHAR(8),
    waiting_rect    VARCHAR(40),
    camera_status   VARCHAR(16),
    camera_model    VARCHAR(64),
    detail          VARCHAR(300),
    sharpness_ratio NUMERIC(4,2),
    last_seen_at    TIMESTAMP NOT NULL,
    last_event_at   TIMESTAMP,
    event_count     BIGINT NOT NULL DEFAULT 0,
    updated_at      TIMESTAMP NOT NULL,
    CONSTRAINT ck_yard_agent_heartbeat_zone
        CHECK (zone IS NULL OR zone IN ('WORK', 'GATE', 'COUNTER')),
    CONSTRAINT ck_yard_agent_heartbeat_status
        CHECK (camera_status IS NULL OR camera_status IN ('READY', 'ERROR', 'OFFLINE'))
);

CREATE TABLE IF NOT EXISTS yard_vehicle_events (
    id                     BIGSERIAL PRIMARY KEY,
    event_key              VARCHAR(36) NOT NULL,
    -- ⚠️ ここと track_key / snapshot_key / source_event_key は **CHAR ではなく VARCHAR**。
    --    CHAR(n) は短い値を空白で埋めて返すので、36 文字ちょうどの UUID 以外が 1 度でも
    --    入ると、Java 側で読み返した文字列が送った文字列と一致しなくなる。
    --    track_key は sightings ↔ tracks の突き合わせに使い、Map の鍵にもなるので、
    --    埋められた空白は「なぜか毎回 NEW 扱いになる」という静かな壊れ方をする。
    --    SQL の比較は末尾空白を無視するので **DB の中では正しく見え、外に出た瞬間に壊れる**。
    --    sha256 だけが CHAR(64)（16 進で常に厳密に 64 文字。V73/V74 と同じ作法）。
    source                 VARCHAR(16) NOT NULL,
    agent_id               VARCHAR(64),
    camera_id              VARCHAR(32),
    zone                   VARCHAR(8),
    captured_at            TIMESTAMP,
    received_at            TIMESTAMP NOT NULL,
    low_light              BOOLEAN NOT NULL DEFAULT FALSE,
    motion_json            TEXT,
    roi_rect               VARCHAR(40),
    duplicate_of           BIGINT,
    visit_group_id         BIGINT,
    -- 読み取り（Claude が画像から拾った見た目。人物は 1 項目も持たない）
    read_status            VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    observation_json       TEXT,
    plate_no_guess         VARCHAR(4),
    plate_region_guess     VARCHAR(10),
    plate_class_guess      VARCHAR(4),
    plate_kana_guess       VARCHAR(2),
    plate_visibility       VARCHAR(8),
    vehicle_type           VARCHAR(30),
    body_type              VARCHAR(30),
    vehicle_color          VARCHAR(30),
    cab_text               VARCHAR(200),
    image_quality          VARCHAR(16),
    read_error             VARCHAR(300),
    read_at                TIMESTAMP,
    read_model             VARCHAR(64),
    -- 決着（誰だったか）
    resolution             VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    resolution_source      VARCHAR(16),
    customer_id            BIGINT,
    vehicle_id             BIGINT,
    slip_id                BIGINT,
    candidate_json         TEXT,
    resolved_by_name       VARCHAR(100),
    resolved_at            TIMESTAMP,
    -- 待機エリアからの引き継ぎ（軟らかい手掛かり。判定には使わず並び順だけ動かす）
    track_key              VARCHAR(36),
    handover_kind          VARCHAR(12),
    handover_score         NUMERIC(4,2),
    handover_state         VARCHAR(12),
    created_by_operator_id BIGINT,
    created_by_login_code  VARCHAR(100),
    created_by_name        VARCHAR(100),
    created_at             TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_vehicle_events_key UNIQUE (event_key),
    CONSTRAINT ck_yard_vehicle_events_source
        CHECK (source IN ('AGENT', 'MANUAL')),
    CONSTRAINT ck_yard_vehicle_events_zone
        CHECK (zone IS NULL OR zone IN ('WORK', 'GATE')),
    CONSTRAINT ck_yard_vehicle_events_read_status
        CHECK (read_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    CONSTRAINT ck_yard_vehicle_events_resolution
        CHECK (resolution IN ('OPEN', 'CONFIRMED_PENDING', 'LEARNED', 'AUTO', 'IGNORED', 'SUPERSEDED')),
    CONSTRAINT ck_yard_vehicle_events_resolution_source
        CHECK (resolution_source IS NULL OR resolution_source IN
               ('MANUAL', 'PLATE_MATCH', 'SLIP_WEB', 'SLIP_VBA', 'EXEMPLAR_IGNORE')),
    -- まだ誰か決まっていない事件が顧客を指していてはいけない（画面が「決まった」と読む）
    CONSTRAINT ck_yard_vehicle_events_open_has_no_customer
        CHECK (resolution <> 'OPEN' OR customer_id IS NULL),
    -- 逆に、決まった事件が誰も指していないのも成立しない
    CONSTRAINT ck_yard_vehicle_events_decided_has_customer
        CHECK (resolution NOT IN ('CONFIRMED_PENDING', 'LEARNED', 'AUTO') OR customer_id IS NOT NULL),
    CONSTRAINT ck_yard_vehicle_events_handover_kind
        CHECK (handover_kind IS NULL OR handover_kind IN ('SINGLE_DEPART', 'ATTR_MATCH')),
    CONSTRAINT ck_yard_vehicle_events_handover_state
        CHECK (handover_state IS NULL OR handover_state IN ('PROVISIONAL', 'CONFIRMED', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_events_received  ON yard_vehicle_events (received_at DESC);

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_events_open      ON yard_vehicle_events (received_at) WHERE resolution = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_events_pending   ON yard_vehicle_events (id) WHERE read_status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_events_customer  ON yard_vehicle_events (customer_id) WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_events_plate_open ON yard_vehicle_events (plate_no_guess, received_at)
    WHERE resolution IN ('OPEN', 'CONFIRMED_PENDING');

CREATE TABLE IF NOT EXISTS yard_vehicle_event_frames (
    id              BIGSERIAL PRIMARY KEY,
    event_id        BIGINT NOT NULL REFERENCES yard_vehicle_events(id) ON DELETE CASCADE,
    position        SMALLINT NOT NULL,
    mime            VARCHAR(32) NOT NULL,
    byte_size       INTEGER NOT NULL,
    sha256          CHAR(64) NOT NULL,
    image_bytes     BYTEA NOT NULL,
    thumb_mime      VARCHAR(32) NOT NULL,
    thumb_byte_size INTEGER NOT NULL,
    thumb_bytes     BYTEA NOT NULL,
    width           INTEGER,
    height          INTEGER,
    sharpness       NUMERIC(8,2),
    created_at      TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_vehicle_event_frames_position UNIQUE (event_id, position),
    CONSTRAINT ck_yard_vehicle_event_frames_position CHECK (position BETWEEN 1 AND 3),
    CONSTRAINT ck_yard_vehicle_event_frames_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_vehicle_event_frames_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_vehicle_event_frames_size CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_yard_vehicle_event_frames_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);

CREATE TABLE IF NOT EXISTS yard_waiting_snapshots (
    id              BIGSERIAL PRIMARY KEY,
    snapshot_key    VARCHAR(36) NOT NULL,
    agent_id        VARCHAR(64),
    camera_id       VARCHAR(32),
    zone            VARCHAR(8) NOT NULL,
    captured_at     TIMESTAMP,
    received_at     TIMESTAMP NOT NULL,
    trigger_kind    VARCHAR(10) NOT NULL,
    waiting_rect    VARCHAR(40),
    changed_blocks  SMALLINT,
    motion_blur     BOOLEAN NOT NULL DEFAULT FALSE,
    read_status     VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    read_error      VARCHAR(300),
    read_at         TIMESTAMP,
    read_model      VARCHAR(64),
    sighting_count  SMALLINT,
    mime            VARCHAR(32) NOT NULL,
    byte_size       INTEGER NOT NULL,
    sha256          CHAR(64) NOT NULL,
    image_bytes     BYTEA NOT NULL,
    thumb_mime      VARCHAR(32) NOT NULL,
    thumb_byte_size INTEGER NOT NULL,
    thumb_bytes     BYTEA NOT NULL,
    width           INTEGER,
    height          INTEGER,
    created_at      TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_waiting_snapshots_key UNIQUE (snapshot_key),
    CONSTRAINT ck_yard_waiting_snapshots_zone CHECK (zone IN ('WAITING', 'GATE')),
    CONSTRAINT ck_yard_waiting_snapshots_trigger
        CHECK (trigger_kind IN ('ENTER', 'CHANGE', 'ROLLCALL', 'MANUAL')),
    CONSTRAINT ck_yard_waiting_snapshots_read_status
        CHECK (read_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    CONSTRAINT ck_yard_waiting_snapshots_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_waiting_snapshots_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_yard_waiting_snapshots_size CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_yard_waiting_snapshots_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);

CREATE INDEX IF NOT EXISTS idx_yard_waiting_snapshots_camera  ON yard_waiting_snapshots (camera_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_yard_waiting_snapshots_pending ON yard_waiting_snapshots (id) WHERE read_status = 'PENDING';

CREATE TABLE IF NOT EXISTS yard_vehicle_sightings (
    id               BIGSERIAL PRIMARY KEY,
    snapshot_id      BIGINT NOT NULL REFERENCES yard_waiting_snapshots(id) ON DELETE CASCADE,
    seq              SMALLINT NOT NULL,
    bbox_x           NUMERIC(5,4),
    bbox_y           NUMERIC(5,4),
    bbox_w           NUMERIC(5,4),
    bbox_h           NUMERIC(5,4),
    in_work_roi      BOOLEAN NOT NULL DEFAULT FALSE,
    vehicle_type     VARCHAR(30),
    body_type        VARCHAR(30),
    vehicle_color    VARCHAR(30),
    cab_text         VARCHAR(200),
    plate_no_guess   VARCHAR(4),
    plate_visibility VARCHAR(8),
    distinct_marks   VARCHAR(200),
    track_key        VARCHAR(36),
    assoc_kind       VARCHAR(6),
    assoc_score      NUMERIC(4,2),
    created_at       TIMESTAMP NOT NULL,
    CONSTRAINT uk_yard_vehicle_sightings_seq UNIQUE (snapshot_id, seq),
    -- 1 枚から拾うのは最大 8 台。これ以上は画面にも並ばないし、モデルの出力も当てにならない
    CONSTRAINT ck_yard_vehicle_sightings_seq CHECK (seq BETWEEN 1 AND 8),
    CONSTRAINT ck_yard_vehicle_sightings_assoc
        CHECK (assoc_kind IS NULL OR assoc_kind IN ('IOU', 'ATTR', 'NEW'))
);

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_sightings_track ON yard_vehicle_sightings (track_key);

CREATE TABLE IF NOT EXISTS yard_vehicle_tracks (
    track_key        VARCHAR(36) PRIMARY KEY,
    agent_id         VARCHAR(64),
    camera_id        VARCHAR(32),
    zone             VARCHAR(8) NOT NULL,
    status           VARCHAR(12) NOT NULL DEFAULT 'PRESENT',
    display_no       SMALLINT,
    first_seen_at    TIMESTAMP NOT NULL,
    last_seen_at     TIMESTAMP NOT NULL,
    gone_at          TIMESTAMP,
    last_snapshot_id BIGINT,
    last_seq         SMALLINT,
    last_bbox_json   TEXT,
    signature_json   TEXT,
    candidate_json   TEXT,
    candidate_state  VARCHAR(12) NOT NULL DEFAULT 'NONE',
    sighting_count   SMALLINT NOT NULL DEFAULT 1,
    work_event_id    BIGINT,
    created_at       TIMESTAMP NOT NULL,
    updated_at       TIMESTAMP NOT NULL,
    CONSTRAINT ck_yard_vehicle_tracks_zone CHECK (zone IN ('WAITING', 'GATE')),
    CONSTRAINT ck_yard_vehicle_tracks_status
        CHECK (status IN ('PRESENT', 'GONE', 'HANDED_OVER', 'EXPIRED', 'STATIC', 'IGNORED')),
    CONSTRAINT ck_yard_vehicle_tracks_candidate_state
        CHECK (candidate_state IN ('NONE', 'LISTED', 'UNVERIFIED'))
);

CREATE INDEX IF NOT EXISTS idx_yard_vehicle_tracks_present ON yard_vehicle_tracks (zone, last_seen_at DESC) WHERE status = 'PRESENT';

CREATE TABLE IF NOT EXISTS vehicles (
    id             BIGSERIAL PRIMARY KEY,
    signature_json TEXT,
    plate_region   VARCHAR(10),
    plate_class    VARCHAR(5),
    plate_kana     VARCHAR(2),
    plate_no       VARCHAR(20),
    first_seen_at  TIMESTAMP,
    last_seen_at   TIMESTAMP,
    confirm_count  INTEGER NOT NULL DEFAULT 0,
    dismiss_count  INTEGER NOT NULL DEFAULT 0,
    quarantined    BOOLEAN NOT NULL DEFAULT FALSE,
    own_fleet      BOOLEAN NOT NULL DEFAULT FALSE,
    active         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMP NOT NULL,
    updated_at     TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vehicles_plate  ON vehicles (plate_no) WHERE plate_no IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vehicles_active ON vehicles (active) WHERE active;

CREATE TABLE IF NOT EXISTS vehicle_customer_links (
    id                BIGSERIAL PRIMARY KEY,
    vehicle_id        BIGINT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    customer_id       BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    confirm_count     INTEGER NOT NULL DEFAULT 0,
    dismiss_count     INTEGER NOT NULL DEFAULT 0,
    last_confirmed_at TIMESTAMP,
    active            BOOLEAN NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMP NOT NULL,
    updated_at        TIMESTAMP NOT NULL,
    CONSTRAINT uk_vehicle_customer_links UNIQUE (vehicle_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_vehicle_customer_links_customer ON vehicle_customer_links (customer_id);

CREATE TABLE IF NOT EXISTS vehicle_exemplars (
    id                     BIGSERIAL PRIMARY KEY,
    vehicle_id             BIGINT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    mime                   VARCHAR(32) NOT NULL,
    byte_size              INTEGER NOT NULL,
    sha256                 CHAR(64) NOT NULL,
    image_bytes            BYTEA NOT NULL,
    thumb_mime             VARCHAR(32) NOT NULL,
    thumb_byte_size        INTEGER NOT NULL,
    thumb_bytes            BYTEA NOT NULL,
    captured_at            TIMESTAMP,
    lighting               VARCHAR(8),
    load_state             VARCHAR(8),
    quality                NUMERIC(8,2),
    origin                 VARCHAR(12) NOT NULL,
    source_event_key       VARCHAR(36),
    confirmation_kind      VARCHAR(16),
    retired_at             TIMESTAMP,
    created_by_operator_id BIGINT,
    created_by_login_code  VARCHAR(100),
    created_by_name        VARCHAR(100),
    created_at             TIMESTAMP NOT NULL,
    CONSTRAINT uk_vehicle_exemplars_digest UNIQUE (vehicle_id, sha256),
    CONSTRAINT ck_vehicle_exemplars_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_vehicle_exemplars_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_vehicle_exemplars_size CHECK (byte_size BETWEEN 1 AND 307200),
    CONSTRAINT ck_vehicle_exemplars_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576),
    CONSTRAINT ck_vehicle_exemplars_lighting
        CHECK (lighting IS NULL OR lighting IN ('day', 'dusk', 'night', 'rain')),
    CONSTRAINT ck_vehicle_exemplars_load
        CHECK (load_state IS NULL OR load_state IN ('loaded', 'empty', 'unknown')),
    CONSTRAINT ck_vehicle_exemplars_origin CHECK (origin IN ('LEARNED', 'PLATE_FULL'))
);

CREATE INDEX IF NOT EXISTS idx_vehicle_exemplars_vehicle ON vehicle_exemplars (vehicle_id) WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS customer_portraits (
    id                     BIGSERIAL PRIMARY KEY,
    customer_id            BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    mime                   VARCHAR(32) NOT NULL,
    byte_size              INTEGER NOT NULL,
    sha256                 CHAR(64) NOT NULL,
    image_bytes            BYTEA NOT NULL,
    thumb_mime             VARCHAR(32) NOT NULL,
    thumb_byte_size        INTEGER NOT NULL,
    thumb_bytes            BYTEA NOT NULL,
    captured_on            DATE,
    note                   VARCHAR(50),
    created_by_operator_id BIGINT,
    created_by_login_code  VARCHAR(100),
    created_by_name        VARCHAR(100),
    created_at             TIMESTAMP NOT NULL,
    CONSTRAINT uk_customer_portraits_digest UNIQUE (customer_id, sha256),
    CONSTRAINT ck_customer_portraits_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_customer_portraits_thumb_mime CHECK (thumb_mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_customer_portraits_size CHECK (byte_size BETWEEN 1 AND 102400),
    CONSTRAINT ck_customer_portraits_thumb_size CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);

-- V86: invoice registration verification evidence.
ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS invoice_registration_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
    ADD COLUMN IF NOT EXISTS invoice_registration_verified_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS invoice_registration_verification_source VARCHAR(32);

-- V87: tax material defaults and immutable slip-item snapshots.
ALTER TABLE products
    ADD COLUMN IF NOT EXISTS tax_material_classification VARCHAR(32) NOT NULL DEFAULT 'UNCLASSIFIED';

ALTER TABLE slip_items
    ADD COLUMN IF NOT EXISTS tax_material_classification VARCHAR(32) NOT NULL DEFAULT 'UNCLASSIFIED',
    ADD COLUMN IF NOT EXISTS tax_material_classification_source VARCHAR(32) NOT NULL DEFAULT 'LEGACY_UNCLASSIFIED',
    ADD COLUMN IF NOT EXISTS tax_material_original_classification VARCHAR(32),
    ADD COLUMN IF NOT EXISTS tax_material_override_reason VARCHAR(200),
    ADD COLUMN IF NOT EXISTS tax_material_overridden_by VARCHAR(100),
    ADD COLUMN IF NOT EXISTS tax_material_overridden_at TIMESTAMP;

CREATE TABLE IF NOT EXISTS product_tax_material_audit (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    old_classification VARCHAR(32) NOT NULL,
    new_classification VARCHAR(32) NOT NULL,
    reason VARCHAR(200) NOT NULL,
    actor_name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_product_tax_material_audit_product_created
    ON product_tax_material_audit(product_id, created_at DESC, id DESC);

-- V88: Web is the daily primary system; Excel/VBA remains an audited emergency channel.
ALTER TABLE company_settings
    ADD COLUMN IF NOT EXISTS web_primary_since DATE;
ALTER TABLE vba_sync_logs
    ADD COLUMN IF NOT EXISTS emergency_after_web_primary BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS vba_write_events (
    id BIGSERIAL PRIMARY KEY,
    operation VARCHAR(32) NOT NULL,
    source VARCHAR(64) NOT NULL,
    reference_no VARCHAR(64),
    result_status VARCHAR(32) NOT NULL,
    emergency_after_web_primary BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_emergency_after_web_primary
    ON vba_sync_logs(created_at DESC) WHERE emergency_after_web_primary;
CREATE INDEX IF NOT EXISTS idx_vba_write_events_created_at
    ON vba_write_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vba_write_events_emergency
    ON vba_write_events(created_at DESC) WHERE emergency_after_web_primary;

-- V89: manual bank-statement reconciliation without mutating payment facts.
CREATE TABLE IF NOT EXISTS purchase_payment_reconciliations (
    id BIGSERIAL PRIMARY KEY,
    payment_id BIGINT NOT NULL REFERENCES purchase_payments(id) ON DELETE RESTRICT,
    system_amount DECIMAL(14,0) NOT NULL,
    statement_amount DECIMAL(14,0) NOT NULL,
    difference_amount DECIMAL(14,0) NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    note VARCHAR(255),
    reconciled_by VARCHAR(100) NOT NULL,
    reconciled_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_purchase_payment_reconciliation_amounts
        CHECK (system_amount >= 0 AND statement_amount >= 0
            AND difference_amount = statement_amount - system_amount),
    CONSTRAINT chk_purchase_payment_reconciliation_outcome
        CHECK (outcome IN ('MATCHED', 'DIFFERENCE')),
    CONSTRAINT chk_purchase_payment_reconciliation_note
        CHECK (outcome = 'MATCHED' OR NULLIF(BTRIM(note), '') IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_purchase_payment_reconciliation_latest
    ON purchase_payment_reconciliations(payment_id, reconciled_at DESC, id DESC);

-- ============================================================
-- V98: 会社しらべ（独立フロント）の端末認証と共有「ひかえ」
-- 原文（コード・令牌）は置かない。時刻列に DB DEFAULT を持たせない。
-- ============================================================
CREATE TABLE IF NOT EXISTS lookup_devices (
    id              BIGSERIAL PRIMARY KEY,
    label           VARCHAR(40)  NOT NULL,
    token_hash      VARCHAR(64)  NOT NULL UNIQUE,
    activated_at    TIMESTAMP    NOT NULL,
    activated_ip    VARCHAR(45),
    last_seen_at    TIMESTAMP,
    request_count   BIGINT       NOT NULL DEFAULT 0,
    revoked_at      TIMESTAMP,
    revoked_by      VARCHAR(50),
    -- V100: 誰が・どこから・何で（MAC アドレスはブラウザから取れない）
    activated_user_agent VARCHAR(300),
    last_seen_ip         VARCHAR(45),
    issued_by            VARCHAR(50)
);
CREATE INDEX IF NOT EXISTS idx_lookup_devices_active_token
    ON lookup_devices (token_hash) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS lookup_activation_codes (
    id              BIGSERIAL PRIMARY KEY,
    code_hash       VARCHAR(64)  NOT NULL UNIQUE,
    device_label    VARCHAR(40)  NOT NULL,
    issued_by       VARCHAR(50),
    issued_at       TIMESTAMP    NOT NULL,
    expires_at      TIMESTAMP    NOT NULL,
    used_at         TIMESTAMP,
    used_device_id  BIGINT REFERENCES lookup_devices(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS lookup_keep_items (
    id                  BIGSERIAL PRIMARY KEY,
    input_name          VARCHAR(150) NOT NULL,
    search_term         VARCHAR(150),
    verdict             VARCHAR(20)  NOT NULL,
    corporation_name    VARCHAR(200),
    corporate_number    VARCHAR(13),
    registration_number VARCHAR(14),
    address             VARCHAR(300),
    candidate_count     INTEGER,
    memo                VARCHAR(200),
    checked_at          TIMESTAMP,
    created_at          TIMESTAMP    NOT NULL,
    created_by_device   BIGINT REFERENCES lookup_devices(id) ON DELETE SET NULL,
    updated_at          TIMESTAMP    NOT NULL,
    done_at             TIMESTAMP,
    CONSTRAINT ck_lookup_keep_verdict CHECK (verdict IN (
        'REGISTERED', 'NOT_REGISTERED', 'EXPIRED', 'DISPOSED', 'AMBIGUOUS', 'NOT_FOUND', 'UNCHECKED')),
    CONSTRAINT ck_lookup_keep_corporate_number CHECK (corporate_number IS NULL OR corporate_number ~ '^[0-9]{13}$'),
    CONSTRAINT ck_lookup_keep_registration_number CHECK (registration_number IS NULL OR registration_number ~ '^T[0-9]{13}$')
);
CREATE INDEX IF NOT EXISTS idx_lookup_keep_items_open
    ON lookup_keep_items (created_at DESC) WHERE done_at IS NULL;

-- V100: 端末の履歴（端末を消しても残す）
CREATE TABLE IF NOT EXISTS lookup_device_events (
    id           BIGSERIAL PRIMARY KEY,
    device_id    BIGINT REFERENCES lookup_devices(id) ON DELETE SET NULL,
    device_label VARCHAR(40)  NOT NULL,
    kind         VARCHAR(16)  NOT NULL,
    at           TIMESTAMP    NOT NULL,
    ip           VARCHAR(45),
    detail       VARCHAR(200),
    CONSTRAINT ck_lookup_device_event_kind CHECK (kind IN (
        'ACTIVATE', 'SEARCH', 'REGISTRATION', 'REVOKE', 'RESUME', 'DELETE'))
);
CREATE INDEX IF NOT EXISTS idx_lookup_device_events_device ON lookup_device_events (device_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_lookup_device_events_at ON lookup_device_events (at DESC);

-- V93: カウンターの受付セッション。db/migration/V93__counter_session.sql と同期。
-- counter_devices は KEEP（登録簿）、counter_sessions は消える側（1 回の接客）。
-- 時刻列に DB DEFAULT を置かない（本番 RDS は UTC・アプリが JST を明示的に書く）。
-- V166: 固定端末の登録（OCR の受付端末・外場の DT3）。registered_terminals は KEEP、terminal_enroll_codes は使い捨て。
CREATE TABLE IF NOT EXISTS registered_terminals (
    id              UUID         PRIMARY KEY,
    purpose         VARCHAR(8)   NOT NULL,
    name            VARCHAR(32)  NOT NULL,
    key_lookup      CHAR(64)     NOT NULL,
    key_salt        CHAR(32)     NOT NULL,
    key_verifier    CHAR(64)     NOT NULL,
    status          VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    registered_at   TIMESTAMP    NOT NULL,
    registered_by   VARCHAR(64)  NOT NULL,
    rekeyed_at      TIMESTAMP,
    rekeyed_by      VARCHAR(64),
    last_seen_at    TIMESTAMP,
    revoked_at      TIMESTAMP,
    revoked_by      VARCHAR(64),
    revoked_reason  VARCHAR(200),
    CONSTRAINT ck_registered_terminal_purpose CHECK (purpose IN ('OCR', 'FIELD', 'STORE')),  -- STORE は V212〔仮番〕
    CONSTRAINT ck_registered_terminal_status  CHECK (status IN ('ACTIVE', 'REVOKED')),
    CONSTRAINT ck_registered_terminal_name    CHECK (length(btrim(name)) BETWEEN 1 AND 32),
    -- 作廃の 3 列は必ず揃う（片方だけだと「誰がなぜ」が永久に不明）
    CONSTRAINT ck_registered_terminal_revoke
        CHECK ((status = 'ACTIVE'  AND revoked_at IS NULL AND revoked_by IS NULL AND revoked_reason IS NULL)
            OR (status = 'REVOKED' AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revoked_reason IS NOT NULL)),
    CONSTRAINT ck_registered_terminal_rekey
        CHECK ((rekeyed_at IS NULL) = (rekeyed_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_registered_terminal_key ON registered_terminals (key_lookup);
-- 同じ用途の中で、使える端末の名前は重ならない（PC の送り先は名前で選ぶ）。作廃した名前は使い回せる。
CREATE UNIQUE INDEX IF NOT EXISTS uk_registered_terminal_active_name
    ON registered_terminals (purpose, name) WHERE status = 'ACTIVE';

COMMENT ON TABLE registered_terminals IS
    '固定端末の登録簿（OCR の受付端末・外場の DT3）。登録・作廃・鍵の作り直しは ADMIN だけ（大王 2026-10-19）';

CREATE TABLE IF NOT EXISTS terminal_enroll_codes (
    id                  UUID         PRIMARY KEY,
    purpose             VARCHAR(8)   NOT NULL,
    kind                VARCHAR(8)   NOT NULL,
    target_terminal_id  UUID         REFERENCES registered_terminals (id),
    code_lookup         CHAR(64)     NOT NULL,
    issued_at           TIMESTAMP    NOT NULL,
    issued_by           VARCHAR(64)  NOT NULL,
    issued_role         VARCHAR(16)  NOT NULL,
    expires_at          TIMESTAMP    NOT NULL,
    used_at             TIMESTAMP,
    used_terminal_id    UUID,
    cancelled_at        TIMESTAMP,
    CONSTRAINT ck_enroll_code_purpose CHECK (purpose IN ('OCR', 'FIELD', 'STORE')),  -- STORE は V212〔仮番〕
    -- 店舗アプリには「今日だけ」が無い（V212〔仮番〕）
    CONSTRAINT ck_enroll_code_store_no_today CHECK (purpose <> 'STORE' OR kind <> 'TODAY'),
    -- REGISTER = 登録してよいコード（今日だけにも使える）／TODAY = 今日だけ／REKEY = 既存端末の鍵の作り直し
    CONSTRAINT ck_enroll_code_kind    CHECK (kind IN ('REGISTER', 'TODAY', 'REKEY')),
    CONSTRAINT ck_enroll_code_target  CHECK ((kind = 'REKEY') = (target_terminal_id IS NOT NULL)),
    -- 登録と鍵の作り直しのコードは ADMIN しか出せない（後端の判定と二重に止める）
    CONSTRAINT ck_enroll_code_role
        CHECK (issued_role IN ('ADMIN', 'OPERATOR') AND (kind = 'TODAY' OR issued_role = 'ADMIN')),
    CONSTRAINT ck_enroll_code_once    CHECK (used_at IS NULL OR cancelled_at IS NULL)
);
-- まだ使える 6 桁は全用途で重ならない（端末側はどの用途のコードかを知らずに打つ）
CREATE UNIQUE INDEX IF NOT EXISTS uk_enroll_code_open
    ON terminal_enroll_codes (code_lookup) WHERE used_at IS NULL AND cancelled_at IS NULL;

COMMENT ON TABLE terminal_enroll_codes IS
    '固定端末の 6 桁コード（10 分・1 回きり）。期限切れ・使用済みは照合で弾く';

CREATE TABLE IF NOT EXISTS terminal_registration_settings (
    id                 SMALLINT     PRIMARY KEY CHECK (id = 1),
    require_registered BOOLEAN      NOT NULL,
    updated_at         TIMESTAMP,
    updated_by         VARCHAR(64)
);
-- Kept in sync with db/migration/V212__store_agent_devices.sql（〔仮番〕・店舗アプリ 第 1 期）.
CREATE TABLE IF NOT EXISTS store_agent_settings (
    terminal_id        UUID         PRIMARY KEY REFERENCES registered_terminals (id),
    -- 多店舗の予約（商業化の租戸分離は別の計画）。いまは常に NULL
    store_id           BIGINT,
    -- {"PRINT_SCAN": {"enabled": true, "settings": {"printerName": "…"}}, …}。暗証番号は入れない（③）
    modules            JSONB        NOT NULL,
    -- 設定を変えるたびに 1 増える。代理は心跳の応答でこれを見て、変わっていたら設定を取り直す
    config_revision    BIGINT       NOT NULL,
    agent_version      VARCHAR(64),
    -- 代理が心跳で報告した各モジュールの様子（{"PRINT_SCAN": {"state": "RUNNING", "message": "…"}}）
    module_status      JSONB,
    last_heartbeat_at  TIMESTAMP,
    updated_at         TIMESTAMP    NOT NULL,
    updated_by         VARCHAR(64)  NOT NULL,
    CONSTRAINT ck_store_agent_config_revision CHECK (config_revision >= 1)
);

COMMENT ON TABLE store_agent_settings IS
    '店舗アプリ 1 台ごとの設定（どのモジュールを動かすか・印刷機の名前等）。暗証番号は store_agent_secrets（大王 2026-11-11）';

-- ③ 暗証番号（相機の RTSP 等）。AES-GCM で暗号化した物だけ。鍵は環境変数 STORE_AGENT_SECRET_KEY（DB には無い）
CREATE TABLE IF NOT EXISTS store_agent_secrets (
    terminal_id    UUID         NOT NULL REFERENCES registered_terminals (id),
    module         VARCHAR(32)  NOT NULL,
    name           VARCHAR(32)  NOT NULL,
    -- "v1:" + base64(iv 12 byte || 暗号文 || tag)。AAD に 端末・モジュール・名前 を入れるので行を跨いで使い回せない
    ciphertext     TEXT         NOT NULL,
    updated_at     TIMESTAMP    NOT NULL,
    updated_by     VARCHAR(64)  NOT NULL,
    -- その端末が最後に取り出した時刻（誰が見たかの控え。画面の人は値を見られない）
    last_read_at   TIMESTAMP,
    PRIMARY KEY (terminal_id, module, name)
);

COMMENT ON TABLE store_agent_secrets IS
    '店舗アプリの暗証番号（暗号文だけ）。画面・管理 API は値を返さない。取り出せるのはその端末の鍵だけ（大王 2026-11-11 裁定①）';

-- ④ 「このモジュールはいまどの PC が動かしているか」（裁定 34 をサーバーが止める）。期限が切れれば次の PC が取れる
CREATE TABLE IF NOT EXISTS store_agent_module_leases (
    module        VARCHAR(32)  PRIMARY KEY,
    terminal_id   UUID         NOT NULL REFERENCES registered_terminals (id),
    acquired_at   TIMESTAMP    NOT NULL,
    expires_at    TIMESTAMP    NOT NULL,
    CONSTRAINT ck_store_agent_lease_window CHECK (expires_at > acquired_at)
);

COMMENT ON TABLE store_agent_module_leases IS
    '店舗アプリのモジュールごとの租約（同じモジュールを同時に動かすのは 1 台だけ・裁定 34）。消えても次の心跳で取り直す';
INSERT INTO terminal_registration_settings (id, require_registered) VALUES (1, FALSE) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS counter_devices (
    id            UUID PRIMARY KEY,
    device_name   VARCHAR(64)  NOT NULL,
    kind          VARCHAR(16)  NOT NULL DEFAULT 'PRIMARY',
    code_salt     CHAR(32)     NOT NULL,
    code_hash     CHAR(64)     NOT NULL,
    code_lookup   CHAR(64)     NOT NULL,
    status        VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE',
    issued_at     TIMESTAMP    NOT NULL,
    issued_by     VARCHAR(64)  NOT NULL,
    expires_at    TIMESTAMP,
    last_seen_at  TIMESTAMP,
    agent_note    VARCHAR(200),
    revoked_at    TIMESTAMP,
    revoked_by    VARCHAR(64),
    deleted_at    TIMESTAMP,   -- V115: 一覧から消した時刻（status=DELETED）
    deleted_by    VARCHAR(64),
    registered_terminal_id UUID REFERENCES registered_terminals (id),  -- V166: どの登録端末に出した資格か（今日だけ・旧来は NULL）
    CONSTRAINT ck_counter_device_kind   CHECK (kind IN ('PRIMARY', 'SPARE', 'DAY_PASS')),
    CONSTRAINT ck_counter_device_status CHECK (status IN ('ACTIVE', 'REVOKED', 'DELETED')),
    CONSTRAINT ck_counter_device_delete_pair
        CHECK ((deleted_at IS NULL AND deleted_by IS NULL)
            OR (deleted_at IS NOT NULL AND deleted_by IS NOT NULL)),
    CONSTRAINT ck_counter_device_deleted_needs_time
        CHECK (status <> 'DELETED' OR deleted_at IS NOT NULL),
    CONSTRAINT ck_counter_device_revoke_pair
        CHECK ((revoked_at IS NULL AND revoked_by IS NULL)
            OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)),
    CONSTRAINT ck_counter_device_revoked_needs_time
        CHECK (status <> 'REVOKED' OR revoked_at IS NOT NULL),
    CONSTRAINT ck_counter_device_day_pass_expires
        CHECK (kind <> 'DAY_PASS' OR expires_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_counter_device_lookup ON counter_devices (code_lookup);
CREATE INDEX IF NOT EXISTS idx_counter_device_active ON counter_devices (status) WHERE status = 'ACTIVE';

-- V115: 受付端末を一覧から消した記録（行ごと消した端末はここにしか残らない）。KEEP。
CREATE TABLE IF NOT EXISTS counter_device_audit (
    id                  BIGSERIAL    PRIMARY KEY,
    device_id           UUID         NOT NULL,
    device_name         VARCHAR(64)  NOT NULL,
    action              VARCHAR(16)  NOT NULL,
    sessions_count      INTEGER      NOT NULL,
    signatures_count    INTEGER      NOT NULL,
    actor               VARCHAR(64)  NOT NULL,
    at                  TIMESTAMP    NOT NULL,
    CONSTRAINT ck_cda_action CHECK (action IN ('DELETE', 'HIDE'))
);
CREATE INDEX IF NOT EXISTS idx_cda_device ON counter_device_audit (device_id);

CREATE TABLE IF NOT EXISTS counter_sessions (
    id                    UUID PRIMARY KEY,
    device_id             UUID         NOT NULL REFERENCES counter_devices (id),
    operator_id           BIGINT       NOT NULL,
    operator_name         VARCHAR(100) NOT NULL,
    pc_tab_key            VARCHAR(128),
    plate_no              VARCHAR(8),
    customer_id           BIGINT,
    slip_id               BIGINT,
    intake_id             UUID,
    step                  VARCHAR(20)  NOT NULL DEFAULT 'IDENTITY',
    status                VARCHAR(16)  NOT NULL DEFAULT 'PENDING',
    display_json          TEXT,
    submitted_json        TEXT,
    consent_version       VARCHAR(32),
    consent_agreed_version VARCHAR(32),
    consent_agreed_at     TIMESTAMP,
    cancel_reason         VARCHAR(40),
    identity_confirmed_at TIMESTAMP,
    profile_confirmed_at  TIMESTAMP,
    details_confirmed_at  TIMESTAMP,
    signed_at             TIMESTAMP,
    submitted_at          TIMESTAMP,
    collected_at          TIMESTAMP,
    created_at            TIMESTAMP    NOT NULL,
    updated_at            TIMESTAMP    NOT NULL,
    expires_at            TIMESTAMP    NOT NULL,
    CONSTRAINT ck_counter_session_step
        CHECK (step IN ('IDENTITY', 'PROFILE', 'DETAILS', 'SIGNATURE', 'DONE')),
    CONSTRAINT ck_counter_session_status
        CHECK (status IN ('PENDING', 'IN_PROGRESS', 'SUSPENDED',
                          'COMPLETED', 'CANCELLED', 'EXPIRED')),
    CONSTRAINT ck_counter_session_completed_needs_payload
        CHECK (status <> 'COMPLETED' OR (submitted_at IS NOT NULL AND submitted_json IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_counter_session_live_per_device
    ON counter_sessions (device_id) WHERE status IN ('PENDING', 'IN_PROGRESS');
CREATE INDEX IF NOT EXISTS idx_counter_session_device_status ON counter_sessions (device_id, status);
CREATE INDEX IF NOT EXISTS idx_counter_session_expiry ON counter_sessions (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_counter_session_tab ON counter_sessions (pc_tab_key) WHERE pc_tab_key IS NOT NULL;
-- V95: 客が「係員を呼ぶ」を押した時刻（裁定 B-9）。NULL = 呼ばれていない
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS help_requested_at TIMESTAMP;
CREATE INDEX IF NOT EXISTS idx_counter_session_help ON counter_sessions (help_requested_at)
    WHERE help_requested_at IS NOT NULL;

-- V94: カウンターの電子署名（筆圧つき動的署名・裁定 15）。
-- ⚠️ 残す側（KEEP）だが counter_sessions へ外部キーを張らない
--    （KEEP が消える側を参照すると reset-for-golive.sh の向き検査で止まる）。
CREATE TABLE IF NOT EXISTS counter_signatures (
    id            UUID PRIMARY KEY,
    session_id    UUID         NOT NULL,
    slip_id       BIGINT,
    customer_id   BIGINT,
    signed_total  BIGINT,
    display_json  TEXT,
    stroke_json   TEXT         NOT NULL,
    image_png     BYTEA        NOT NULL,
    image_width   INTEGER      NOT NULL,
    image_height  INTEGER      NOT NULL,
    point_count   INTEGER      NOT NULL,
    stroke_count  INTEGER      NOT NULL,
    duration_ms   INTEGER      NOT NULL,
    has_pressure  BOOLEAN      NOT NULL,
    input_kind    VARCHAR(16)  NOT NULL,
    device_id     UUID,
    operator_name VARCHAR(100),
    captured_at   TIMESTAMP    NOT NULL,
    created_at    TIMESTAMP    NOT NULL,
    CONSTRAINT ck_counter_signature_input_kind
        CHECK (input_kind IN ('PEN', 'TOUCH', 'MOUSE', 'UNKNOWN')),
    CONSTRAINT ck_counter_signature_not_empty
        CHECK (point_count > 0 AND stroke_count > 0),
    CONSTRAINT ck_counter_signature_size
        CHECK (image_width > 0 AND image_height > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_counter_signature_session ON counter_signatures (session_id);
CREATE INDEX IF NOT EXISTS idx_counter_signature_slip ON counter_signatures (slip_id) WHERE slip_id IS NOT NULL;

-- V124: 一つの受付に伝票を何枚でも結ぶ（超 7 行の続き伝票）。KEEP・外部キーなし・slip_id は UNIQUE
CREATE TABLE IF NOT EXISTS counter_session_slips (
    session_id   UUID         NOT NULL,
    slip_id      BIGINT       NOT NULL,
    seq          SMALLINT     NOT NULL,
    attached_at  TIMESTAMP    NOT NULL,
    CONSTRAINT uk_counter_session_slips_slip UNIQUE (slip_id),
    CONSTRAINT uk_counter_session_slips_seq UNIQUE (session_id, seq),
    CONSTRAINT ck_counter_session_slips_seq CHECK (seq >= 1)
);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS continuation_of_slip_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_slips_continuation_of ON slips (continuation_of_slip_id) WHERE continuation_of_slip_id IS NOT NULL;
ALTER TABLE slips ADD COLUMN IF NOT EXISTS split_group_key UUID;
CREATE INDEX IF NOT EXISTS idx_slips_split_group_key ON slips (split_group_key) WHERE split_group_key IS NOT NULL;


-- V128 #430 (temporary per rule A), additive print queue; not operator printed_at
ALTER TABLE scanner_agent_heartbeat ADD COLUMN IF NOT EXISTS slip_print_supported BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS slip_agent_print_jobs (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    root_slip_id BIGINT NOT NULL,
    slip_ids BIGINT[] NOT NULL,
    request_key VARCHAR(128) NOT NULL UNIQUE,
    details_revision VARCHAR(64), -- 原rev(JSON文字列)のSHA256。raw JSONをbtreeへ入れない。
    automatic BOOLEAN NOT NULL DEFAULT FALSE, -- 手動も確認版を記録するが、版の再検証は自動便だけ。
    slip_versions VARCHAR(2000), -- 依頼時の各伝票の id:version（手動便の古い紙を防ぐ）
    status VARCHAR(16) NOT NULL CHECK (status IN ('REQUESTED','CLAIMED','ACCEPTED','FAILED','EXPIRED')),
    target_agent_id VARCHAR(100) NOT NULL,
    agent_id VARCHAR(100),
    pdf_bytes BYTEA NOT NULL,
    requested_by VARCHAR(100),
    print_error VARCHAR(120),
    created_at TIMESTAMP NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    claimed_at TIMESTAMP,
    updated_at TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_slip_agent_print_pending ON slip_agent_print_jobs (created_at, id) WHERE status='REQUESTED';
CREATE UNIQUE INDEX IF NOT EXISTS uk_slip_agent_print_active ON slip_agent_print_jobs (root_slip_id) WHERE status IN ('REQUESTED','CLAIMED');
-- 自動便は手動便を含む全履歴で防重。明示的な手動再印は同じ版でも許す。
CREATE INDEX IF NOT EXISTS idx_slip_agent_print_revision ON slip_agent_print_jobs (root_slip_id, details_revision) WHERE details_revision IS NOT NULL;

-- 自動便だけはDB制約でも防重。手動の別keyによる明示的再印は制限しない。
CREATE UNIQUE INDEX IF NOT EXISTS uk_slip_agent_print_auto_revision ON slip_agent_print_jobs (root_slip_id, details_revision) WHERE automatic AND details_revision IS NOT NULL;

-- V131 は枝の候補番号。main 合流時に規則 A で確定する。
CREATE TABLE IF NOT EXISTS counter_visit_verifications (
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
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS reception_mode VARCHAR(24) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS verification_id UUID REFERENCES counter_visit_verifications(id);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid = 'counter_sessions'::regclass AND conname = 'ck_counter_reception_mode') THEN
        ALTER TABLE counter_sessions ADD CONSTRAINT ck_counter_reception_mode
            CHECK (reception_mode IN ('STANDARD','CORPORATE_QUICK'));
    END IF;
END $$;
-- 核验資料は長期保持。ephemeral受付や削除可能な伝票への逆向きFKを作らない。
CREATE TABLE IF NOT EXISTS slip_visit_verifications (
    slip_id BIGINT PRIMARY KEY ,
    session_id UUID NOT NULL ,
    verification_id UUID REFERENCES counter_visit_verifications(id),
    snapshot_json JSONB NOT NULL,
    recorded_at TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS slip_visit_verification_audit (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL ,
    previous_session_id UUID NOT NULL ,
    next_session_id UUID NOT NULL ,
    previous_snapshot_json JSONB NOT NULL,
    recorded_by BIGINT,
    recorded_by_name VARCHAR(100),
    recorded_at TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_counter_visit_verification_company ON counter_visit_verifications(customer_id,recorded_at);
ALTER TABLE slip_legal_ledger DROP CONSTRAINT IF EXISTS ck_sll_antique_method;
ALTER TABLE slip_legal_ledger ADD CONSTRAINT ck_sll_antique_method CHECK (antique_check_method IS NULL OR antique_check_method IN ('ID_PRESENTED','DECLARATION_AND_SIGNATURE','PC_VISIT_VERIFIED','REUSED_FRONT_SIGNATURE_ONLY','SIGNATURE_ONLY'));

-- V60: THREE-ACCOUNT CASH CLOSING
-- Kept in sync with db/migration/V60__three_account_cash_closing.sql.
-- =============================================================================
-- 郵便番号データ（V112・便4）。取り込みは PostalAddressImporter が空のときだけ行う
CREATE TABLE IF NOT EXISTS postal_addresses (
    id               BIGSERIAL    PRIMARY KEY,
    postal_code      VARCHAR(7)   NOT NULL,
    prefecture       VARCHAR(16)  NOT NULL,
    city             VARCHAR(48)  NOT NULL,
    town             VARCHAR(96)  NOT NULL DEFAULT '',
    prefecture_kana  VARCHAR(24)  NOT NULL DEFAULT '',
    city_kana        VARCHAR(72)  NOT NULL DEFAULT '',
    town_kana        VARCHAR(144) NOT NULL DEFAULT '',
    city_row         VARCHAR(3)   NOT NULL DEFAULT '他',
    town_row         VARCHAR(3)   NOT NULL DEFAULT '他',
    town_listable    BOOLEAN      NOT NULL DEFAULT TRUE
);

-- 便6 裁定 C-3: plate_no が真の車号ではない印（V113）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS plate_is_placeholder BOOLEAN NOT NULL DEFAULT FALSE;

-- 顧客の休眠（V150 仮番号）: Flyway が実行の正本。ここは実体↔列の機械検査用の鏡
ALTER TABLE customers ADD COLUMN IF NOT EXISTS dormant_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS dormant_batch_id BIGINT;
CREATE TABLE IF NOT EXISTS customer_dormancy_batches (
    id             BIGSERIAL PRIMARY KEY,
    created_at     TIMESTAMP NOT NULL,
    created_by     VARCHAR(100),
    rule           VARCHAR(500) NOT NULL,
    customer_count INT NOT NULL,
    backup_table   VARCHAR(100) NOT NULL,
    restored_at    TIMESTAMP,
    restored_by    VARCHAR(100)
);

-- 便1: 証件で引き当てた結果（V114）
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS identity_resolution TEXT;

-- V134: FIELD schema reference; Flyway remains the execution authority.
ALTER TABLE counter_shifts ADD COLUMN purpose TEXT NOT NULL DEFAULT 'OCR';
ALTER TABLE counter_shifts ADD CONSTRAINT ck_counter_shift_purpose CHECK (purpose IN ('OCR','FIELD'));
ALTER TABLE counter_shifts ADD CONSTRAINT uk_counter_shift_id_purpose UNIQUE(id,purpose);
-- uk_counter_shift_open_code stays unchanged: ACTIVE codes cannot cross purposes.
DROP INDEX uk_counter_shift_open_live;
DROP INDEX uk_counter_shift_open_test;
CREATE UNIQUE INDEX uk_counter_shift_open_live ON counter_shifts(purpose,mode) WHERE closed_at IS NULL AND mode='LIVE';
CREATE UNIQUE INDEX uk_counter_shift_open_test ON counter_shifts(purpose,opened_by_operator_id) WHERE closed_at IS NULL AND mode='TEST';

CREATE TABLE field_terminals (
 id UUID PRIMARY KEY, shift_id UUID NOT NULL, shift_purpose TEXT NOT NULL DEFAULT 'FIELD' CHECK(shift_purpose='FIELD'),
 qualification_id UUID NOT NULL UNIQUE, device_key TEXT NOT NULL UNIQUE,
 credential_revision BIGINT NOT NULL CHECK(credential_revision BETWEEN 1 AND 9007199254740991),
 credential_lookup CHAR(64) NOT NULL UNIQUE CHECK(credential_lookup::text ~ '^[0-9a-f]{64}$'),
 credential_salt BYTEA NOT NULL CHECK(octet_length(credential_salt)=32),
 credential_verifier CHAR(64) NOT NULL CHECK(credential_verifier::text ~ '^[0-9a-f]{64}$'),
 terminal_label TEXT NOT NULL CHECK(octet_length(terminal_label) BETWEEN 1 AND 64),
 status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
 issued_at_ms BIGINT NOT NULL CHECK(issued_at_ms BETWEEN 0 AND 9007199254740991),
 revoked_at_ms BIGINT, revoked_reason TEXT,
 CHECK(octet_length(device_key) BETWEEN 1 AND 128),
 CHECK((status='ACTIVE' AND revoked_at_ms IS NULL AND revoked_reason IS NULL) OR
       (status='REVOKED' AND revoked_at_ms IS NOT NULL AND revoked_at_ms BETWEEN issued_at_ms AND 9007199254740991 AND revoked_reason IS NOT NULL)),
 UNIQUE(id,device_key,shift_id), FOREIGN KEY(shift_id,shift_purpose) REFERENCES counter_shifts(id,purpose)
);

CREATE TABLE sw_principals (
 actor_kind TEXT NOT NULL CHECK(actor_kind IN ('STAFF','FIELD_TERMINAL')), actor_id_text TEXT NOT NULL,
 staff_id_snapshot BIGINT, staff_live_id BIGINT REFERENCES operators(id) ON DELETE SET NULL,
 terminal_id UUID REFERENCES field_terminals(id),
 PRIMARY KEY(actor_kind,actor_id_text),
 CHECK((actor_kind='STAFF' AND staff_id_snapshot IS NOT NULL AND actor_id_text=staff_id_snapshot::text AND terminal_id IS NULL)
    OR (actor_kind='FIELD_TERMINAL' AND staff_id_snapshot IS NULL AND staff_live_id IS NULL AND terminal_id IS NOT NULL AND actor_id_text=terminal_id::text)),
 CHECK(staff_live_id IS NULL OR (staff_id_snapshot IS NOT NULL AND staff_live_id=staff_id_snapshot))
);
CREATE TABLE sw_device_bindings (
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL,
 field_terminal_id UUID, shift_id UUID NOT NULL, shift_purpose TEXT NOT NULL DEFAULT 'FIELD' CHECK(shift_purpose='FIELD'),
 created_at_ms BIGINT NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(actor_kind,actor_id_text,device_key),
 FOREIGN KEY(actor_kind,actor_id_text) REFERENCES sw_principals(actor_kind,actor_id_text),
 FOREIGN KEY(field_terminal_id,device_key,shift_id) REFERENCES field_terminals(id,device_key,shift_id),
 FOREIGN KEY(shift_id,shift_purpose) REFERENCES counter_shifts(id,purpose),
 CHECK(octet_length(device_key) BETWEEN 1 AND 128),
 CHECK((actor_kind='FIELD_TERMINAL' AND field_terminal_id IS NOT NULL AND actor_id_text=field_terminal_id::text)
    OR (actor_kind='STAFF' AND field_terminal_id IS NULL))
);

CREATE TABLE shared_work_call_counters (
 call_date DATE PRIMARY KEY, last_number BIGINT NOT NULL CHECK(last_number BETWEEN 1 AND 9007199254740991)
);
CREATE TABLE shared_works (
 id UUID PRIMARY KEY, scope_shift_id UUID NOT NULL, shift_purpose TEXT NOT NULL DEFAULT 'FIELD' CHECK(shift_purpose='FIELD'),
 call_date DATE NOT NULL, call_number BIGINT NOT NULL CHECK(call_number BETWEEN 1 AND 9007199254740991),
 epoch BIGINT NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991), seq BIGINT NOT NULL CHECK(seq BETWEEN 1 AND 9007199254740991),
 lifecycle TEXT NOT NULL CHECK(lifecycle IN ('open','reviewing','final')),
 metadata_json_text TEXT NOT NULL CHECK(octet_length(metadata_json_text)<=262144),
 events_retained_from_seq BIGINT NOT NULL CHECK(events_retained_from_seq BETWEEN 0 AND 9007199254740991),
 producer_checkpoint_seen BOOLEAN NOT NULL DEFAULT FALSE,
 created_actor_kind TEXT NOT NULL, created_actor_id_text TEXT NOT NULL, created_device_key TEXT NOT NULL, created_request_id TEXT NOT NULL,
 created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL,
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991 AND updated_at_ms BETWEEN created_at_ms AND 9007199254740991),
 CHECK(events_retained_from_seq<=seq), UNIQUE(call_date,call_number),
 FOREIGN KEY(scope_shift_id,shift_purpose) REFERENCES counter_shifts(id,purpose),
 FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);

CREATE TABLE shared_work_lines (
 work_id UUID NOT NULL REFERENCES shared_works(id), line_id TEXT NOT NULL,
 version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991), fence BIGINT NOT NULL CHECK(fence BETWEEN 1 AND 9007199254740991),
 lease_actor_kind TEXT, lease_actor_id_text TEXT, lease_device_key TEXT, lease_holder_ref TEXT, lease_expires_at_ms BIGINT,
 created_seq BIGINT NOT NULL CHECK(created_seq BETWEEN 1 AND 9007199254740991), deleted_seq BIGINT,
 created_actor_kind TEXT NOT NULL, created_actor_id_text TEXT NOT NULL, created_device_key TEXT NOT NULL, created_request_id TEXT NOT NULL,
 created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,line_id), UNIQUE(work_id,line_id,version),
 CHECK(octet_length(line_id) BETWEEN 1 AND 128), CHECK(deleted_seq IS NULL OR deleted_seq BETWEEN created_seq AND 9007199254740991),
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991 AND updated_at_ms BETWEEN created_at_ms AND 9007199254740991),
 CHECK((lease_actor_kind IS NULL AND lease_actor_id_text IS NULL AND lease_device_key IS NULL AND lease_holder_ref IS NULL AND lease_expires_at_ms IS NULL)
    OR (lease_actor_kind IS NOT NULL AND lease_actor_id_text IS NOT NULL AND lease_device_key IS NOT NULL AND lease_holder_ref IS NOT NULL AND lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms BETWEEN 0 AND 9007199254740991)),
 FOREIGN KEY(lease_actor_kind,lease_actor_id_text,lease_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key),
 FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);
CREATE TABLE shared_work_readings (
 work_id UUID NOT NULL, reading_id TEXT NOT NULL, line_id TEXT NOT NULL,
 inputs_json_text TEXT NOT NULL CHECK(octet_length(inputs_json_text)<=262144), source TEXT NOT NULL CHECK(source IN ('small','truck')),
 recorded_value DOUBLE PRECISION, recorded_unit_code TEXT, recorded_source TEXT,
 current_source_version BIGINT, created_seq BIGINT NOT NULL, deleted_seq BIGINT,
 created_actor_kind TEXT NOT NULL, created_actor_id_text TEXT NOT NULL, created_device_key TEXT NOT NULL, created_request_id TEXT NOT NULL,
 created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,reading_id), FOREIGN KEY(work_id,line_id) REFERENCES shared_work_lines(work_id,line_id),
 CHECK(octet_length(reading_id) BETWEEN 1 AND 128), CHECK(created_seq BETWEEN 1 AND 9007199254740991),
 CHECK(deleted_seq IS NULL OR deleted_seq BETWEEN created_seq AND 9007199254740991),
 CHECK(current_source_version IS NULL OR current_source_version BETWEEN 1 AND 9007199254740991),
 CHECK((recorded_value IS NULL AND recorded_unit_code IS NULL AND recorded_source IS NULL) OR
       (recorded_value IS NOT NULL AND recorded_value>=0 AND recorded_value NOT IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8) AND recorded_unit_code IS NOT NULL AND recorded_source IS NOT NULL AND recorded_source IN ('small','truck'))),
 CHECK(recorded_unit_code IS NULL OR octet_length(recorded_unit_code) BETWEEN 1 AND 128),
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991 AND updated_at_ms BETWEEN created_at_ms AND 9007199254740991),
 FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);

CREATE TABLE shared_work_requests (
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL,
 wire_version TEXT NOT NULL CHECK(wire_version IN ('sw-wire/1','field-producer/1','field-server/1')),
 kind TEXT NOT NULL CHECK(kind IN ('createWork','line','lease','producer','adopt','review','bind','internalLeaseCleanup')),
 action TEXT NOT NULL, work_id UUID REFERENCES shared_works(id) DEFERRABLE INITIALLY DEFERRED,
 client_seq BIGINT, sequence_claimed BOOLEAN NOT NULL,
 digest_version TEXT NOT NULL CHECK(digest_version IN ('sw-digest/1','sw-digest/2','field-server-digest/1')),
 digest CHAR(64) NOT NULL CHECK(digest::text ~ '^[0-9a-f]{64}$'),
 outcome TEXT NOT NULL CHECK(outcome IN ('accepted','rejected')), reason_code TEXT,
 reply_utf8 BYTEA NOT NULL CHECK(octet_length(reply_utf8) BETWEEN 1 AND 65536),
 originating_client_session TEXT NOT NULL, created_at_ms BIGINT NOT NULL,
 PRIMARY KEY(actor_kind,actor_id_text,device_key,request_id),
 FOREIGN KEY(actor_kind,actor_id_text,device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key),
 CHECK(octet_length(request_id) BETWEEN 1 AND 128 AND octet_length(originating_client_session) BETWEEN 1 AND 128),
 CHECK(client_seq IS NULL OR client_seq BETWEEN 0 AND 9007199254740991), CHECK(NOT sequence_claimed OR (work_id IS NOT NULL AND client_seq IS NOT NULL)),
 CHECK((outcome='accepted' AND reason_code IS NULL) OR (outcome='rejected' AND reason_code IS NOT NULL)),
 -- Candidate-only increment approved by root 2026-10-03: distinct server namespace.
 CONSTRAINT sw_request_internal_cleanup CHECK(
    (wire_version='field-server/1' AND digest_version='field-server-digest/1' AND kind='internalLeaseCleanup'
     AND action='terminalLeaveRevoke' AND actor_kind='FIELD_TERMINAL' AND work_id IS NOT NULL
     AND client_seq IS NULL AND NOT sequence_claimed AND outcome='accepted' AND reason_code IS NULL
     AND originating_client_session='field-server/1')
    OR (wire_version<>'field-server/1' AND digest_version<>'field-server-digest/1' AND kind<>'internalLeaseCleanup' AND action<>'terminalLeaveRevoke')),
 CHECK(wire_version<>'field-producer/1' OR (kind='producer' AND digest_version='sw-digest/2')),
 CHECK(kind<>'producer' OR (wire_version='field-producer/1' AND digest_version='sw-digest/2' AND action IN ('completeReading','correctReading','removeReading','removeLine','markFieldPartCompleted','reopenFieldPartOnNewGoods'))),
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991)
);
CREATE UNIQUE INDEX sw_request_sequence_claim ON shared_work_requests(actor_kind,actor_id_text,device_key,work_id,client_seq) WHERE sequence_claimed;

CREATE TABLE shared_work_recorded_sources (
 work_id UUID NOT NULL, reading_id TEXT NOT NULL, source_version BIGINT NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740991),
 line_id_snapshot TEXT NOT NULL, epoch BIGINT NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991), line_version_snapshot BIGINT NOT NULL CHECK(line_version_snapshot BETWEEN 1 AND 9007199254740991),
 product_id_snapshot BIGINT NOT NULL, product_live_id BIGINT REFERENCES products(id) ON DELETE SET NULL,
 unit_code TEXT NOT NULL CHECK(octet_length(unit_code) BETWEEN 1 AND 128), master_revision CHAR(64) NOT NULL CHECK(master_revision::text ~ '^[0-9a-f]{64}$'),
 source TEXT NOT NULL CHECK(source='small'), raw_inputs_json_text TEXT NOT NULL CHECK(octet_length(raw_inputs_json_text)<=262144),
 gross NUMERIC NOT NULL CHECK(gross BETWEEN 0 AND 99999.9), deduction NUMERIC NOT NULL CHECK(deduction BETWEEN 0 AND gross),
 original_actor_kind TEXT NOT NULL, original_actor_id_text TEXT NOT NULL, original_device_key TEXT NOT NULL,
 committed_actor_kind TEXT NOT NULL, committed_actor_id_text TEXT NOT NULL, committed_device_key TEXT NOT NULL, committed_request_id TEXT NOT NULL, committed_at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,reading_id,source_version),
 FOREIGN KEY(work_id,reading_id) REFERENCES shared_work_readings(work_id,reading_id),
 FOREIGN KEY(work_id,line_id_snapshot) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(original_actor_kind,original_actor_id_text,original_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key),
 FOREIGN KEY(committed_actor_kind,committed_actor_id_text,committed_device_key,committed_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(product_live_id IS NULL OR product_live_id=product_id_snapshot), CHECK(unit_code='kg' OR deduction=0),
 CHECK(committed_at_ms BETWEEN 0 AND 9007199254740991)
);
ALTER TABLE shared_work_readings ADD CONSTRAINT sw_reading_current_source_fk FOREIGN KEY(work_id,reading_id,current_source_version) REFERENCES shared_work_recorded_sources(work_id,reading_id,source_version) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE shared_work_field_part (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id), status TEXT NOT NULL CHECK(status IN ('weighing','complete')),
 version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991), changed_epoch BIGINT NOT NULL, changed_seq BIGINT NOT NULL,
 CHECK(changed_epoch BETWEEN 1 AND 9007199254740991 AND changed_seq BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE shared_work_core_bindings (
 binding_id UUID NOT NULL, binding_version BIGINT NOT NULL CHECK(binding_version BETWEEN 1 AND 9007199254740991), work_id UUID NOT NULL REFERENCES shared_works(id),
 pc_tab_key TEXT NOT NULL CHECK(octet_length(pc_tab_key) BETWEEN 1 AND 128),
 counter_session_snapshot UUID NOT NULL, counter_session_live UUID REFERENCES counter_sessions(id) ON DELETE SET NULL,
 current_customer_snapshot BIGINT, current_customer_live BIGINT REFERENCES customers(id) ON DELETE SET NULL,
 target_customer_snapshot BIGINT, target_customer_live BIGINT REFERENCES customers(id) ON DELETE SET NULL,
 created_seq BIGINT NOT NULL CHECK(created_seq BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(binding_id,binding_version), UNIQUE(work_id,binding_id,binding_version), UNIQUE(work_id,binding_id,binding_version,counter_session_snapshot),
 CHECK(counter_session_live IS NULL OR counter_session_live=counter_session_snapshot),
 CHECK(current_customer_live IS NULL OR (current_customer_snapshot IS NOT NULL AND current_customer_live=current_customer_snapshot)),
 CHECK(target_customer_live IS NULL OR (target_customer_snapshot IS NOT NULL AND target_customer_live=target_customer_snapshot))
);
CREATE TABLE shared_work_binding_heads (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id), binding_id UUID NOT NULL, binding_version BIGINT NOT NULL, counter_session_snapshot UUID NOT NULL UNIQUE,
 FOREIGN KEY(work_id,binding_id,binding_version,counter_session_snapshot) REFERENCES shared_work_core_bindings(work_id,binding_id,binding_version,counter_session_snapshot)
);
CREATE TABLE shared_work_core_targets (
 target_id UUID PRIMARY KEY, work_id UUID NOT NULL REFERENCES shared_works(id),
 slip_id_snapshot BIGINT NOT NULL, item_id_snapshot BIGINT NOT NULL, core_version_snapshot BIGINT NOT NULL CHECK(core_version_snapshot BETWEEN 0 AND 9007199254740991),
 slip_live_id BIGINT REFERENCES slips(id) ON DELETE SET NULL, item_live_id BIGINT REFERENCES slip_items(id) ON DELETE SET NULL,
 segment_index BIGINT NOT NULL CHECK(segment_index BETWEEN 1 AND 9007199254740991),
 CHECK(slip_live_id IS NULL OR slip_live_id=slip_id_snapshot), CHECK(item_live_id IS NULL OR item_live_id=item_id_snapshot),
 UNIQUE(work_id,target_id)
);
CREATE TABLE shared_work_adoptions (
 adoption_id UUID PRIMARY KEY, work_id UUID NOT NULL REFERENCES shared_works(id), epoch BIGINT NOT NULL,
 binding_id UUID NOT NULL, binding_version BIGINT NOT NULL, source_cursor_seq BIGINT NOT NULL,
 manifest_json_text TEXT NOT NULL CHECK(octet_length(manifest_json_text)<=262144),
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL,
 retired_seq BIGINT, created_at_ms BIGINT NOT NULL,
 UNIQUE(work_id,adoption_id), FOREIGN KEY(work_id,binding_id,binding_version) REFERENCES shared_work_core_bindings(work_id,binding_id,binding_version),
 FOREIGN KEY(actor_kind,actor_id_text,device_key,request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(epoch BETWEEN 1 AND 9007199254740991 AND source_cursor_seq BETWEEN 1 AND 9007199254740991),
 CHECK(retired_seq IS NULL OR retired_seq BETWEEN source_cursor_seq AND 9007199254740991), CHECK(created_at_ms BETWEEN 0 AND 9007199254740991)
);
CREATE TABLE shared_work_adoption_sources (
 adoption_id UUID NOT NULL, work_id UUID NOT NULL, reading_id TEXT NOT NULL, source_version BIGINT NOT NULL,
 line_id_snapshot TEXT NOT NULL, target_id UUID NOT NULL, active BOOLEAN NOT NULL,
 PRIMARY KEY(adoption_id,work_id,reading_id,source_version),
 FOREIGN KEY(work_id,adoption_id) REFERENCES shared_work_adoptions(work_id,adoption_id),
 FOREIGN KEY(work_id,reading_id,source_version) REFERENCES shared_work_recorded_sources(work_id,reading_id,source_version),
 FOREIGN KEY(work_id,line_id_snapshot) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(work_id,target_id) REFERENCES shared_work_core_targets(work_id,target_id)
);
-- Active mapping cannot adopt the same reading twice under different source versions.
CREATE UNIQUE INDEX sw_active_reading_adoption ON shared_work_adoption_sources(work_id,reading_id) WHERE active;

CREATE TABLE shared_work_pending_revisions (
 pending_revision_id UUID PRIMARY KEY, work_id UUID NOT NULL, source_line_id TEXT NOT NULL,
 active_adoption_id UUID NOT NULL, binding_id UUID NOT NULL, binding_version BIGINT NOT NULL,
 pending_raw_version BIGINT NOT NULL CHECK(pending_raw_version BETWEEN 1 AND 9007199254740991),
 active_line_version BIGINT,
 base_core_slip_version BIGINT NOT NULL CHECK(base_core_slip_version BETWEEN 0 AND 9007199254740991),
 core_gate TEXT NOT NULL CHECK(core_gate IN ('EDITABLE_PENDING','CORE_LOCKED','RECONCILIATION_REQUIRED')), ended_seq BIGINT,
 FOREIGN KEY(work_id,source_line_id,active_line_version) REFERENCES shared_work_lines(work_id,line_id,version) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(work_id,active_adoption_id) REFERENCES shared_work_adoptions(work_id,adoption_id),
 FOREIGN KEY(work_id,binding_id,binding_version) REFERENCES shared_work_core_bindings(work_id,binding_id,binding_version),
 CHECK(ended_seq IS NULL OR ended_seq BETWEEN 1 AND 9007199254740991),
 CHECK((ended_seq IS NULL AND active_line_version IS NOT NULL AND active_line_version=pending_raw_version)
    OR (ended_seq IS NOT NULL AND active_line_version IS NULL))
);
CREATE UNIQUE INDEX sw_active_pending_line ON shared_work_pending_revisions(work_id,source_line_id) WHERE ended_seq IS NULL;

CREATE TABLE shared_work_mutations (
 mutation_id UUID PRIMARY KEY, work_id UUID NOT NULL REFERENCES shared_works(id), cursor_epoch BIGINT NOT NULL, cursor_seq BIGINT NOT NULL,
 action TEXT NOT NULL, reading_id TEXT, before_line_id TEXT, after_line_id TEXT,
 before_json_text TEXT NOT NULL, after_json_text TEXT NOT NULL, reason_json_text TEXT NOT NULL,
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL, at_ms BIGINT NOT NULL,
 FOREIGN KEY(work_id,reading_id) REFERENCES shared_work_readings(work_id,reading_id),
 FOREIGN KEY(work_id,before_line_id) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(work_id,after_line_id) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(actor_kind,actor_id_text,device_key,request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(cursor_epoch BETWEEN 1 AND 9007199254740991 AND cursor_seq BETWEEN 1 AND 9007199254740991 AND at_ms BETWEEN 0 AND 9007199254740991),
 CHECK(octet_length(before_json_text)<=262144 AND octet_length(after_json_text)<=262144 AND octet_length(reason_json_text)<=24578)
);
CREATE TABLE shared_work_events (
 work_id UUID NOT NULL REFERENCES shared_works(id), epoch BIGINT NOT NULL, seq BIGINT NOT NULL,
 event_type TEXT NOT NULL, line_id TEXT, line_version BIGINT, reading_id TEXT,
 payload_json_text TEXT NOT NULL CHECK(octet_length(payload_json_text)<=262144),
 field_state_patch_json_text TEXT NOT NULL CHECK(octet_length(field_state_patch_json_text)<=262144),
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL, at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,seq), UNIQUE(work_id,epoch,seq),
 FOREIGN KEY(work_id,line_id) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(work_id,reading_id) REFERENCES shared_work_readings(work_id,reading_id),
 FOREIGN KEY(actor_kind,actor_id_text,device_key,request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(epoch BETWEEN 1 AND 9007199254740991 AND seq BETWEEN 1 AND 9007199254740991 AND at_ms BETWEEN 0 AND 9007199254740991),
 CHECK(line_version IS NULL OR line_version BETWEEN 1 AND 9007199254740991)
);

ALTER TABLE shared_works ADD CONSTRAINT sw_work_origin_request_fk FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key,created_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE shared_work_lines ADD CONSTRAINT sw_line_origin_request_fk FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key,created_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE shared_work_readings ADD CONSTRAINT sw_reading_origin_request_fk FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key,created_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE shared_work_recorded_sources ADD CONSTRAINT sw_source_event_fk FOREIGN KEY(work_id,epoch,source_version) REFERENCES shared_work_events(work_id,epoch,seq) DEFERRABLE INITIALLY DEFERRED;

-- Service invariants under prescribed locks, checked again on read/replay:
-- creator/cursor/source version <= authoritative work seq; fieldPart changed cursor
-- <=snapshot cut; sourceSnapshot lineId historical, current reading lineId may move;
-- live target item actually belongs to live slip (validated holding both core locks);
-- active adoption source sets disjoint and exactly equal frozen manifest; switching
-- retires old rows and inserts complete new mapping atomically before core commit;
-- ended pending rows retain historical pending_raw_version but active_line_version=NULL;
-- events, source/history, sidecar and original final reply all commit or all roll back.

-- V169: 開単頁の外場の帯「今日は外場を使わない」を押した人と時刻（外場の営業の班ごと）
ALTER TABLE counter_shifts ADD COLUMN banner_dismissed_at TIMESTAMP;
ALTER TABLE counter_shifts ADD COLUMN banner_dismissed_by VARCHAR(64);

-- V180〔仮番〕: 外場の「品名未入力」の読取（裁定 141）。V134 の本文は一字も変えず（fieldSchemaUsesReviewedBodyAndExactClasspath）、ここで後から緩める
ALTER TABLE shared_work_recorded_sources ALTER COLUMN product_id_snapshot DROP NOT NULL;
ALTER TABLE shared_work_recorded_sources ADD CONSTRAINT sw_source_unassigned_product
  CHECK((product_id_snapshot IS NULL)=(master_revision::text=repeat('0',64)) AND (product_id_snapshot IS NOT NULL OR unit_code='kg'));
-- V196〔仮番〕: 外場のゴミの読取（0 が 63 個＋1）も品目なしで通す。V180 の CHECK を置き換える
ALTER TABLE shared_work_recorded_sources DROP CONSTRAINT sw_source_unassigned_product;
ALTER TABLE shared_work_recorded_sources ADD CONSTRAINT sw_source_unassigned_product
  CHECK((product_id_snapshot IS NULL)=(master_revision::text IN (repeat('0',64),repeat('0',63)||'1')) AND (product_id_snapshot IS NOT NULL OR unit_code='kg'));

-- V133: 一時計量票（schema reference; Flyway remains the execution authority）
CREATE SEQUENCE temp_slip_no_seq START WITH 1 INCREMENT BY 1 MINVALUE 1;

CREATE TABLE temp_weigh_slips (
    id                     BIGSERIAL PRIMARY KEY,
    -- 紙の「受付No 仮No. 0042」。独立の序列から取る（跳び番は許す。法定番号ではない）
    temp_no                INT          NOT NULL UNIQUE,
    -- 二重押し・再送で 2 枚目の番号と紙を作らない（同じ鍵の再送は元の行を返す）
    client_request_id      UUID         NOT NULL UNIQUE,
    -- 同じ鍵なのに中身が違う再送を見分ける（黙って古い紙を返さず 409）
    request_digest         VARCHAR(64)  NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
    status                 VARCHAR(12)  NOT NULL CHECK (status IN ('ISSUED', 'CONVERTED', 'VOID')),
    slip_type              VARCHAR(10)  NOT NULL CHECK (slip_type IN ('PURCHASE', 'SALE')),
    -- 打印時点の冻結内容（型付きで検証済みの項目だけ）
    payload_json           JSONB        NOT NULL,
    -- 一覧用の非正規化列（JSON を開かずに描く）
    item_summary           VARCHAR(200) NOT NULL,
    -- 正味の合計(kg)。1 行ごとの正味は 0 より大きいことをアプリが保証する
    total_weight           NUMERIC(12,2) NOT NULL CHECK (total_weight > 0),
    -- 填めなかったときは NULL（空文字にしない）
    customer_name_snapshot VARCHAR(100),
    plate_no_snapshot      VARCHAR(20),
    operator_id            BIGINT       NOT NULL,
    operator_name          VARCHAR(100) NOT NULL,
    -- 時刻列は DB DEFAULT を持たない（本番 RDS は UTC・アプリは JST。値はアプリが JST で書く）
    issued_at              TIMESTAMP    NOT NULL,
    print_count            INT          NOT NULL DEFAULT 0 CHECK (print_count >= 0),
    last_printed_at        TIMESTAMP,
    -- 正式伝票との関連。外部キーは張らない（slips は上線リセットで消える側。V80 と同じ作法）
    converted_slip_id      BIGINT UNIQUE,
    converted_at           TIMESTAMP,
    converted_by           VARCHAR(100),
    convert_source         VARCHAR(12) CHECK (convert_source IN ('AUTO_LINK', 'MANUAL')),
    voided_at              TIMESTAMP,
    voided_by              VARCHAR(100),
    void_reason            VARCHAR(200),
    -- 転記済みの 4 項目は「全部ある」か「全部無い」かのどちらか。部分的に埋まった行を作らせない
    CONSTRAINT ck_temp_weigh_converted_group CHECK (
        (converted_slip_id IS NULL) = (converted_at IS NULL)
        AND (converted_slip_id IS NULL) = (converted_by IS NULL)
        AND (converted_slip_id IS NULL) = (convert_source IS NULL)),
    CONSTRAINT ck_temp_weigh_converted_status CHECK ((status = 'CONVERTED') = (converted_slip_id IS NOT NULL)),
    CONSTRAINT ck_temp_weigh_void_group CHECK (
        (voided_at IS NULL) = (voided_by IS NULL)
        AND (voided_at IS NULL) = (void_reason IS NULL)),
    CONSTRAINT ck_temp_weigh_void_status CHECK ((status = 'VOID') = (voided_at IS NOT NULL))
);

-- 一覧: 状態で絞って新しい順
CREATE INDEX idx_temp_weigh_status_issued ON temp_weigh_slips (status, issued_at DESC);

COMMENT ON TABLE temp_weigh_slips IS '一時計量票（正式伝票ではない・正式番号を消費しない）。slips へは混ぜない（V18 と同じ設計判断）';

-- V135: 小口現金の支出の領収書日（schema reference; Flyway remains the execution authority）
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS receipt_date DATE;

-- V142: 経費一覧（税理士提出）の期首繰越の起点
CREATE TABLE IF NOT EXISTS expense_ledger_opening (
    id          BIGSERIAL PRIMARY KEY,
    as_of_date  DATE           NOT NULL,
    amount      NUMERIC(14, 0) NOT NULL,
    note        VARCHAR(200),
    set_by      VARCHAR(100),
    set_at      TIMESTAMP      NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expense_ledger_opening_asof ON expense_ledger_opening (as_of_date, id);

-- FIELD five-value schema reference; temporary V146, Flyway remains authoritative.
-- Temporary branch number: release owner assigns main max+1 at merge.
-- Do not rewrite legacy raw inputs, receipt bytes, sources or recorded net.
ALTER TABLE shared_work_recorded_sources
 ADD COLUMN tare NUMERIC NOT NULL DEFAULT 0,
 ADD COLUMN dust_rate NUMERIC NOT NULL DEFAULT 0,
 ADD COLUMN measurement_version SMALLINT NOT NULL DEFAULT 1;

-- Existing gross/deduction bounds remain valid and protect legacy version 1.
-- This stronger composite constraint applies the PC rounded dust calculation.
ALTER TABLE shared_work_recorded_sources
 ADD CONSTRAINT sw_source_measurement_version CHECK (measurement_version IN (1,2)),
 ADD CONSTRAINT sw_source_five_ranges CHECK (tare >= 0 AND dust_rate BETWEEN 0 AND 100),
 ADD CONSTRAINT sw_source_legacy_measurement CHECK (measurement_version <> 1 OR (tare=0 AND dust_rate=0)),
 ADD CONSTRAINT sw_source_five_unit CHECK (unit_code='kg' OR (tare=0 AND dust_rate=0 AND deduction=0)),
 ADD CONSTRAINT sw_source_five_total CHECK (tare + round((gross-tare)*dust_rate/100,2) + deduction <= gross AND tare <= gross);

-- FIELD discard-work schema reference; temporary V147, Flyway remains authoritative.
-- The V134 text above stays byte-for-byte (a guard compares it). V147 also extends the producer action CHECK on
-- shared_work_requests (adds 'discardWork' and 'amendPlate') by dropping and re-creating it; that constraint is not mirrored here.
ALTER TABLE shared_works ADD COLUMN discard_protocol_version SMALLINT DEFAULT 1
 CHECK(discard_protocol_version IS NULL OR discard_protocol_version=1);

CREATE TABLE shared_work_pc_tab_registrations (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id),
 actor_kind TEXT NOT NULL CHECK(actor_kind='STAFF'), actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL,
 client_session_key TEXT NOT NULL CHECK(octet_length(client_session_key) BETWEEN 1 AND 128),
 cursor_epoch BIGINT NOT NULL CHECK(cursor_epoch BETWEEN 1 AND 9007199254740991),
 cursor_seq BIGINT NOT NULL CHECK(cursor_seq BETWEEN 1 AND 9007199254740991),
 registered_at_ms BIGINT NOT NULL CHECK(registered_at_ms BETWEEN 0 AND 9007199254740991),
 FOREIGN KEY(actor_kind,actor_id_text,device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);


-- V182〔仮番〕: 外場の来場 ↔ その標签から作った 1 枚目の伝票（db/migration/V182__shared_work_slip_links.sql のミラー・裁定 144）
CREATE TABLE IF NOT EXISTS shared_work_slip_links (
    slip_id        BIGINT PRIMARY KEY REFERENCES slips(id) ON DELETE CASCADE,
    work_id        UUID NOT NULL UNIQUE REFERENCES shared_works(id),
    created_at_ms  BIGINT NOT NULL
);

-- V174（規則 A 仮番号）営業日報・月報の今月の仕入目標
CREATE TABLE IF NOT EXISTS business_monthly_targets (
    target_month     DATE PRIMARY KEY,
    purchase_amount  NUMERIC(14,0) NOT NULL,
    updated_by       VARCHAR(64) NOT NULL,
    updated_at       TIMESTAMP NOT NULL,
    CONSTRAINT ck_business_monthly_target_first_day CHECK (EXTRACT(DAY FROM target_month) = 1),
    CONSTRAINT ck_business_monthly_target_positive CHECK (purchase_amount > 0)
);

-- V175（規則 A 仮番号）売鉄記録 Excel の取込先（月報の販売額だけが読む）
CREATE TABLE IF NOT EXISTS excel_sale_ledger_imports (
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

CREATE TABLE IF NOT EXISTS excel_sale_ledger_rows (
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

CREATE INDEX IF NOT EXISTS idx_excel_sale_ledger_rows_month ON excel_sale_ledger_rows (import_id, status, transaction_date);

-- Kept in sync with db/migration/V200__shared_work_line_presence.sql（〔仮番〕）.
-- 外場 ② 同時編集（11-09 設計稿 v3 §2・A 審済）: 「いまこの行を触っている」の札を借り（lease）から外す。
-- 札は版（version）・柵（fence）・作業の番号（seq）を一切動かさず、shared_work_events にも書かない —— 25 秒ごとの更新が
-- 相手の書き込みを VERSION_CONFLICT にしないため。全部 NULL 可（旧後端・旧端末はこの列を知らなくても壊れない）。
ALTER TABLE shared_work_lines
    ADD COLUMN presence_actor_kind TEXT,
    ADD COLUMN presence_actor_id_text TEXT,
    ADD COLUMN presence_device_key TEXT,
    ADD COLUMN presence_holder_ref TEXT,
    ADD COLUMN presence_expires_at_ms BIGINT;
ALTER TABLE shared_work_lines ADD CONSTRAINT shared_work_lines_presence_all_or_none CHECK(
    (presence_actor_kind IS NULL AND presence_actor_id_text IS NULL AND presence_device_key IS NULL AND presence_holder_ref IS NULL AND presence_expires_at_ms IS NULL)
 OR (presence_actor_kind IS NOT NULL AND presence_actor_id_text IS NOT NULL AND presence_device_key IS NOT NULL AND presence_holder_ref IS NOT NULL
     AND presence_expires_at_ms BETWEEN 0 AND 9007199254740991));

-- Kept in sync with db/migration/V201__product_selector_templates.sql（〔仮番〕・裁定 201）.
CREATE TABLE product_selector_templates (
    id                 BIGSERIAL    PRIMARY KEY,
    name               VARCHAR(40)  NOT NULL DEFAULT '',
    locked             BOOLEAN      NOT NULL DEFAULT FALSE,
    deleted_at         TIMESTAMP,
    deleted_by         VARCHAR(64),
    current_version_no INTEGER      NOT NULL,
    created_at         TIMESTAMP    NOT NULL,
    created_by         VARCHAR(64)  NOT NULL,
    updated_at         TIMESTAMP    NOT NULL,
    CONSTRAINT product_selector_templates_deleted_pair CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
    CONSTRAINT product_selector_templates_version_positive CHECK (current_version_no >= 1)
);

CREATE TABLE product_selector_template_versions (
    id             BIGSERIAL    PRIMARY KEY,
    template_id    BIGINT       NOT NULL REFERENCES product_selector_templates (id),
    version_no     INTEGER      NOT NULL CHECK (version_no >= 1),
    snapshot       JSONB        NOT NULL,
    content_hash   VARCHAR(64)  NOT NULL,
    viewport_w     INTEGER,
    viewport_h     INTEGER,
    note           VARCHAR(80)  NOT NULL DEFAULT '',
    saved_by       VARCHAR(64)  NOT NULL,
    signed_name    VARCHAR(40)  NOT NULL DEFAULT '',
    saved_browser  VARCHAR(64)  NOT NULL DEFAULT '',
    created_at     TIMESTAMP    NOT NULL,
    CONSTRAINT uk_product_selector_template_versions UNIQUE (template_id, version_no)
);
CREATE INDEX idx_product_selector_template_versions_hash ON product_selector_template_versions (content_hash);

CREATE TABLE product_selector_template_events (
    id             BIGSERIAL    PRIMARY KEY,
    template_id    BIGINT       NOT NULL REFERENCES product_selector_templates (id),
    kind           VARCHAR(16)  NOT NULL CHECK (kind IN ('CREATE', 'IMPORT', 'SAVE', 'REVERT', 'RENAME', 'LOCK', 'UNLOCK', 'DELETE', 'RESTORE')),
    version_no     INTEGER,
    detail         VARCHAR(200) NOT NULL DEFAULT '',
    actor          VARCHAR(64)  NOT NULL,
    signed_name    VARCHAR(40)  NOT NULL DEFAULT '',
    saved_browser  VARCHAR(64)  NOT NULL DEFAULT '',
    created_at     TIMESTAMP    NOT NULL
);
CREATE INDEX idx_product_selector_template_events_created ON product_selector_template_events (created_at DESC, id DESC);

-- 版と記録は追記だけ。行ごとの UPDATE／DELETE と、行の trigger をすり抜ける TRUNCATE を両方止める
CREATE FUNCTION product_selector_template_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% は追記のみです（旧い版と記録は消せません・裁定 201）', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ps_template_versions_no_change BEFORE UPDATE OR DELETE ON product_selector_template_versions
    FOR EACH ROW EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_template_versions_no_truncate BEFORE TRUNCATE ON product_selector_template_versions
    FOR EACH STATEMENT EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_template_events_no_change BEFORE UPDATE OR DELETE ON product_selector_template_events
    FOR EACH ROW EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_template_events_no_truncate BEFORE TRUNCATE ON product_selector_template_events
    FOR EACH STATEMENT EXECUTE FUNCTION product_selector_template_append_only();
-- 模板そのものも消さない（回収箱＝deleted_at）。名前・錠・いまの版は変わってよい
CREATE TRIGGER trg_ps_templates_no_delete BEFORE DELETE ON product_selector_templates
    FOR EACH ROW EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_templates_no_truncate BEFORE TRUNCATE ON product_selector_templates
    FOR EACH STATEMENT EXECUTE FUNCTION product_selector_template_append_only();

-- V211: 裁定 280〔仮番〕谷歌评价引导（会社設定のリンク・顧客ごとの依頼回数と時刻・受付ごとに出した時刻）
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS google_review_url VARCHAR(500);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS google_review_full_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS google_review_last_full_at TIMESTAMP;
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS review_full_shown_at TIMESTAMP;

-- V215〔仮番〕: Excel v4 の仮番と正式番号の対応（db/migration/V215__excel_v4_provisional_no.sql のミラー）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS excel_provisional_no VARCHAR(40);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS excel_device_id VARCHAR(64);
ALTER TABLE slips ADD COLUMN IF NOT EXISTS excel_provisional_conflict BOOLEAN NOT NULL DEFAULT FALSE;

-- V223〔仮番〕価格に敏感な客の引き留め（裁定 306）
CREATE TABLE retention_watch_customers (
    customer_id      BIGINT       PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    active           BOOLEAN      NOT NULL,
    origin           VARCHAR(16)  NOT NULL,
    competitor_label VARCHAR(60),
    focus_product_ids VARCHAR(200),
    note             VARCHAR(500),
    marked_by        VARCHAR(100),
    marked_at        TIMESTAMP    NOT NULL,
    unmarked_by      VARCHAR(100),
    unmarked_at      TIMESTAMP,
    updated_at       TIMESTAMP    NOT NULL,
    CONSTRAINT ck_retention_watch_origin CHECK (origin IN ('MANUAL', 'CANDIDATE')),
    CONSTRAINT ck_retention_watch_unmark_pair CHECK (active OR unmarked_at IS NOT NULL)
);

CREATE TABLE retention_candidate_reviews (
    id           BIGSERIAL    PRIMARY KEY,
    customer_id  BIGINT       NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    decision     VARCHAR(8)   NOT NULL,
    snooze_until DATE,
    decided_by   VARCHAR(100),
    decided_at   TIMESTAMP    NOT NULL,
    undone_by    VARCHAR(100),
    undone_at    TIMESTAMP,
    CONSTRAINT ck_retention_review_decision CHECK (decision IN ('YES', 'NO', 'LATER')),
    CONSTRAINT ck_retention_review_snooze CHECK (decision <> 'LATER' OR snooze_until IS NOT NULL)
);
CREATE INDEX idx_retention_reviews_customer ON retention_candidate_reviews (customer_id, decided_at DESC);

CREATE TABLE competitor_quote_reports (
    id              BIGSERIAL     PRIMARY KEY,
    competitor_code VARCHAR(30)   NOT NULL,
    product_id      BIGINT        NOT NULL REFERENCES products(id),
    price_per_kg    NUMERIC(10,2) NOT NULL,
    quoted_on       DATE          NOT NULL,
    customer_id     BIGINT        REFERENCES customers(id) ON DELETE SET NULL,
    note            VARCHAR(500),
    recorded_by     VARCHAR(100),
    recorded_at     TIMESTAMP     NOT NULL,
    voided_by       VARCHAR(100),
    voided_at       TIMESTAMP,
    CONSTRAINT ck_competitor_quote_price CHECK (price_per_kg > 0)
);
CREATE INDEX idx_competitor_quote_product_day ON competitor_quote_reports (product_id, quoted_on DESC);

CREATE TABLE retention_contacts (
    id           BIGSERIAL    PRIMARY KEY,
    customer_id  BIGINT       NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    contacted_at TIMESTAMP    NOT NULL,
    channel      VARCHAR(16)  NOT NULL,
    result       VARCHAR(16)  NOT NULL,
    note         VARCHAR(500),
    recorded_by  VARCHAR(100),
    recorded_at  TIMESTAMP    NOT NULL,
    CONSTRAINT ck_retention_contact_channel CHECK (channel IN ('PHONE', 'LINE', 'SMS', 'IN_PERSON', 'OTHER')),
    CONSTRAINT ck_retention_contact_result CHECK (result IN ('REACHED', 'NO_ANSWER', 'WILL_COME', 'DECLINED', 'OTHER'))
);
CREATE INDEX idx_retention_contacts_customer ON retention_contacts (customer_id, contacted_at DESC);

CREATE TABLE retention_alert_log (
    alert_date DATE         PRIMARY KEY,
    sent_at    TIMESTAMP    NOT NULL,
    summary    VARCHAR(500)
);

CREATE TABLE retention_absence_episodes (
    id                BIGSERIAL  PRIMARY KEY,
    customer_id       BIGINT     NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    last_visit_before DATE       NOT NULL,
    overdue_since     DATE       NOT NULL,
    flagged_on        DATE       NOT NULL,
    flagged_at        TIMESTAMP  NOT NULL,
    CONSTRAINT uk_retention_absence_episode UNIQUE (customer_id, last_visit_before),
    CONSTRAINT ck_retention_absence_order CHECK (last_visit_before < overdue_since AND overdue_since <= flagged_on)
);
CREATE INDEX idx_retention_absence_flagged ON retention_absence_episodes (flagged_on);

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

-- V237〔仮番〕: 演示套件。会社名・許可番号の行を company_settings から読む＋デモの種まきの境目
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS legal_ledger_footer VARCHAR(200);
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS report_brand_name VARCHAR(60);
CREATE TABLE IF NOT EXISTS demo_seed_watermarks (
    table_name VARCHAR(80) PRIMARY KEY,
    max_id     BIGINT      NOT NULL,
    seeded_at  TIMESTAMP   NOT NULL
);
