-- ============================================================
-- V11: マスタデータ・ガバナンス（F4）— 品目追跡・経費受控科目・顧客統合
--   背景: 伝票入力の「新品自動登録」が打ち間違いをそのままマスタ行にしてきたため
--         品目マスタが汚染された（category='未分類'・dustRate=0 の幽霊品目）。
--         経費は自由記述のカテゴリ名しか無く、税理士側で毎月手作業の名寄せが要る。
--         同一顧客が車号違い・表記違いで複数行に分裂し、買掛・前払が分散している。
--   1) products.auto_created / created_from_slip_no
--        — 自動登録された品目に印を付け、人間のレビュー対象にする（削除はしない）
--   2) expense_accounts / expense_account_aliases
--        — 10大分類の受控科目リストと、旧表記→科目の完全一致マッピング
--        ※ 税区分に相当する属性列は作らない（全ドキュメントで未定義のため、
--          ここで発明すると税理士側の運用と食い違う）
--   3) cash_expenses.account_id / classified_at / classified_by
--        — 分類は内部管理のみ。description・category_name（元の自由記述）は不変で、
--          税理士提出CSVの摘要は従来どおり原文をそのまま出力する（バイト不変）
--   4) customers.merged_into_customer_id / merged_at
--      customer_merges / customer_former_identities
--        — 手動ウィザードによる統合。統合先へ id 参照のみを付け替え、
--          伝票等のスナップショット列（*_name）は当時の記録として一切書き換えない。
--          取消（undo）は無し。旧名・旧車号は former_identities で検索可能に残す。
-- すべて冪等DDL。シードは ON CONFLICT DO NOTHING（本番・開発の収束用）。
-- ============================================================

-- ---------- 1) 品目: 自動登録の追跡 ----------
-- 自動登録は止めない（止めると現場の伝票入力が止まる）。代わりに印を付けて
-- 「レビュー待ち」にし、ADMIN が確認したら auto_created を落とす。
ALTER TABLE products ADD COLUMN IF NOT EXISTS auto_created BOOLEAN DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS created_from_slip_no INT;
CREATE INDEX IF NOT EXISTS idx_product_auto_created ON products(auto_created);

-- ---------- 2) 経費受控科目 ----------
CREATE TABLE IF NOT EXISTS expense_accounts (
    id BIGSERIAL PRIMARY KEY,
    code VARCHAR(20) NOT NULL,                         -- 科目コード（V01/K01…）
    major_category VARCHAR(50) NOT NULL,               -- 10大分類
    name VARCHAR(50) NOT NULL,
    sort_order INT DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    is_fallback BOOLEAN DEFAULT FALSE,                 -- 判断保留の受け皿（その他配下）
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_expense_account_code UNIQUE (code)
);
CREATE INDEX IF NOT EXISTS idx_expacct_major ON expense_accounts(major_category, sort_order);

-- 旧表記→科目の別名表。normalized_alias は決定的な正規化
-- （NFKC → 空白除去 → 長音記号統一 → ASCII小文字化 → 末尾「代」「料」の反復除去）
-- 済みキーで、照合は完全一致のみ（あいまい照合はしない — 誤分類の代償は税理士が払う）
CREATE TABLE IF NOT EXISTS expense_account_aliases (
    id BIGSERIAL PRIMARY KEY,
    alias VARCHAR(100) NOT NULL,                       -- 入力された元の表記
    normalized_alias VARCHAR(100) NOT NULL,            -- 正規化キー
    account_id BIGINT NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'SEED',        -- SEED/MANUAL
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_expense_alias_norm UNIQUE (normalized_alias)
);
CREATE INDEX IF NOT EXISTS idx_expalias_account ON expense_account_aliases(account_id);

-- 経費への科目付与。description / category_name（原文）は不変 —
-- 税理士提出CSVの摘要は原文をそのまま出力し続ける（バイト忠実性の担保）
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS account_id BIGINT;
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_at TIMESTAMP;
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS classified_by VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_cashexp_account ON cash_expenses(account_id);

-- ---------- 2b) 受控科目シード（10大分類） ----------
INSERT INTO expense_accounts (code, major_category, name, sort_order, is_active, is_fallback) VALUES
    ('V01', '車両・交通',        'ガソリン代',        110, TRUE, FALSE),
    ('V02', '車両・交通',        '高速道路代',        120, TRUE, FALSE),
    ('V03', '車両・交通',        '車両修理・整備',    130, TRUE, FALSE),
    ('V04', '車両・交通',        '車両保険',          140, TRUE, FALSE),
    ('V05', '車両・交通',        '駐車場代',          150, TRUE, FALSE),
    ('V06', '車両・交通',        '配送・運搬費',      160, TRUE, FALSE),
    ('M01', '重機・機械・工具',  '機器リース・修理',  210, TRUE, FALSE),
    ('M02', '重機・機械・工具',  '消耗品・工具',      220, TRUE, FALSE),
    ('F01', '工場用品・作業用品', '工場用品',         310, TRUE, FALSE),
    ('F02', '工場用品・作業用品', '作業用品',         320, TRUE, FALSE),
    ('O01', '事務所・事務用品',  '事務所用品',        410, TRUE, FALSE),
    ('O02', '事務所・事務用品',  '通信費',            420, TRUE, FALSE),
    ('O03', '事務所・事務用品',  '水道光熱費',        430, TRUE, FALSE),
    ('W01', '廃棄物・産業廃棄物', '産業廃棄物処理費', 510, TRUE, FALSE),
    ('B01', '飲料・福利・接待',  '飲料代',            610, TRUE, FALSE),
    ('B02', '飲料・福利・接待',  '接待・贈答',        620, TRUE, FALSE),
    ('K01', '手数料・銀行・郵送', '手数料',           710, TRUE, FALSE),
    ('K02', '手数料・銀行・郵送', '郵送費',           720, TRUE, FALSE),
    ('T01', '税金・保険・行政',  '税金',              810, TRUE, FALSE),
    ('T02', '税金・保険・行政',  '保険料',            820, TRUE, FALSE),
    ('T03', '税金・保険・行政',  '行政手数料',        830, TRUE, FALSE),
    ('C01', '現金補充・調整',    '現金補充',          910, TRUE, FALSE),
    ('C02', '現金補充・調整',    '現金調整',          920, TRUE, FALSE),
    ('Z01', 'その他',            '臨時項目',         1010, TRUE, TRUE),
    ('Z02', 'その他',            '不明項目',         1020, TRUE, TRUE),
    ('Z03', 'その他',            '税理士確認待ち',   1030, TRUE, TRUE),
    ('Z09', 'その他',            'その他',           1090, TRUE, FALSE)
ON CONFLICT (code) DO NOTHING;

-- ---------- 2c) 旧表記シード ----------
-- 実物の税理士提出CSV（202606 経費一覧）に現れた表記
-- 「工場用品／手数料／産業ゴミ／ガソリン代／事務所用品／飲料代」を必ず含む。
-- normalized 列は ExpenseAccountNormalizer と一致する必要があり、
-- V11MigrationTest がシードSQLを解析して Java 実装と突き合わせる。
INSERT INTO expense_account_aliases (alias, normalized_alias, account_id, source)
SELECT v.alias, v.norm, a.id, 'SEED'
FROM (VALUES
    ('ガソリン代',        'ガソリン',            'V01'),
    ('燃料代',            '燃',                  'V01'),
    ('軽油代',            '軽油',                'V01'),
    ('高速道路代',        '高速道路',            'V02'),
    ('高速代',            '高速',                'V02'),
    ('ETC代',             'etc',                 'V02'),
    ('車両修理・整備',    '車両修理・整備',      'V03'),
    ('車両修理',          '車両修理',            'V03'),
    ('車検代',            '車検',                'V03'),
    ('車両保険',          '車両保険',            'V04'),
    ('駐車場代',          '駐車場',              'V05'),
    ('配送・運搬費',      '配送・運搬費',        'V06'),
    ('運搬費',            '運搬費',              'V06'),
    ('機器リース・修理',  '機器リース・修理',    'M01'),
    ('機械修理',          '機械修理',            'M01'),
    ('消耗品・工具',      '消耗品・工具',        'M02'),
    ('消耗品',            '消耗品',              'M02'),
    ('工具代',            '工具',                'M02'),
    ('工場用品',          '工場用品',            'F01'),
    ('作業用品',          '作業用品',            'F02'),
    ('事務所用品',        '事務所用品',          'O01'),
    ('事務用品',          '事務用品',            'O01'),
    ('通信費',            '通信費',              'O02'),
    ('水道光熱費',        '水道光熱費',          'O03'),
    ('電気代',            '電気',                'O03'),
    ('産業廃棄物処理費',  '産業廃棄物処理費',    'W01'),
    ('産業ゴミ',          '産業ゴミ',            'W01'),
    ('産廃',              '産廃',                'W01'),
    ('ゴミ処分費',        'ゴミ処分費',          'W01'),
    ('飲料代',            '飲',                  'B01'),
    ('昼食・飲料代',      '昼食・飲',            'B01'),
    ('昼食代',            '昼食',                'B01'),
    ('接待・贈答',        '接待・贈答',          'B02'),
    ('接待費',            '接待費',              'B02'),
    ('手数料',            '手数',                'K01'),
    ('銀行手数料',        '銀行手数',            'K01'),
    ('振込手数料',        '振込手数',            'K01'),
    ('郵送費',            '郵送費',              'K02'),
    ('切手代',            '切手',                'K02'),
    ('税金',              '税金',                'T01'),
    ('保険料',            '保険',                'T02'),
    ('行政手数料',        '行政手数',            'T03'),
    ('現金補充',          '現金補充',            'C01'),
    ('現金調整',          '現金調整',            'C02'),
    ('両替',              '両替',                'C02'),
    ('臨時項目',          '臨時項目',            'Z01'),
    ('不明項目',          '不明項目',            'Z02'),
    ('税理士確認待ち',    '税理士確認待ち',      'Z03'),
    ('その他',            'その他',              'Z09'),
    ('雑費',              '雑費',                'Z09')
) AS v(alias, norm, code)
JOIN expense_accounts a ON a.code = v.code
ON CONFLICT (normalized_alias) DO NOTHING;

-- ---------- 3) 顧客統合 ----------
-- 統合済み顧客は通常の一覧・検索から除外されるが、行は消さない
-- （伝票の customer_id 参照は付け替え済みでも、監査のため source 行を保全する）
ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_into_customer_id BIGINT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS merged_at TIMESTAMP;
CREATE INDEX IF NOT EXISTS idx_customers_merged_into ON customers(merged_into_customer_id);

-- 統合ログ（取消は無い。何をどれだけ動かしたかを後から必ず言えるようにする）
CREATE TABLE IF NOT EXISTS customer_merges (
    id BIGSERIAL PRIMARY KEY,
    source_customer_id BIGINT NOT NULL,
    target_customer_id BIGINT NOT NULL,
    source_snapshot_json TEXT,                         -- 統合時点の source 行全体
    moved_counts_json TEXT,                            -- テーブル別の付け替え件数
    operator_name VARCHAR(50),
    reason VARCHAR(200) NOT NULL,                      -- 理由必須（誰がなぜ統合したか）
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cmerge_target ON customer_merges(target_customer_id);
CREATE INDEX IF NOT EXISTS idx_cmerge_source ON customer_merges(source_customer_id);

-- 旧名・旧車号（統合後も「旧: ○○」で引けるようにする本体）
CREATE TABLE IF NOT EXISTS customer_former_identities (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL,                       -- 統合先（TARGET）
    former_name VARCHAR(100),
    former_plate_no VARCHAR(20),
    former_region VARCHAR(50),
    source_customer_id BIGINT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cfi_customer ON customer_former_identities(customer_id);
CREATE INDEX IF NOT EXISTS idx_cfi_name ON customer_former_identities(former_name);
CREATE INDEX IF NOT EXISTS idx_cfi_plate ON customer_former_identities(former_plate_no);
