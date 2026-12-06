-- ============================================================
-- V10: 現場運用基盤（F3）— 計量カード・一括精算・印刷スナップショット
--   背景: ヤード現場では顧客・単価が決まる前にトラックを計量するため、
--         仮の計量カード（日毎連番 T-001）に明細を積み上げ（大台秤・小台秤の
--         交互入力、分割・統合、日跨ぎ持越し）、精算時に 1..N 枚の正式仕入伝票
--         （1枚最大7行・伝票番号は連番）へ変換して SettlementBatch に束ねる。
--         印刷は必ずスナップショットから行い（再印刷は生データを読まない）、
--         印刷ごとにログを記録し、失敗しても受付を止めない印刷タスクキューを持つ。
--   1) weighing_cards / weighing_card_lines — 計量カード（UNIQUE(business_date, temp_no)）
--   2) settlement_batches / slips.settlement_batch_id — 一括精算バッチ（B-YYYYMMDD-NNN）
--   3) slip_print_snapshots / print_logs / print_tasks — 印刷スナップショット・ログ・タスク
-- すべて冪等DDL。
-- ============================================================

-- ---------- 1) 計量カード ----------
CREATE TABLE IF NOT EXISTS weighing_cards (
    id BIGSERIAL PRIMARY KEY,
    business_date DATE NOT NULL,
    temp_no INT NOT NULL,                              -- 日毎連番。表示は "T-001"
    plate_no VARCHAR(20),
    vehicle_note VARCHAR(200),
    customer_hint VARCHAR(100),                        -- 顧客ヒント（文字メモ。早期binding用のcustomer_idと併存）
    customer_id BIGINT,
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN',        -- OPEN/READY_TO_SETTLE/SETTLED/CANCELLED
    settlement_batch_id BIGINT,
    cancel_reason VARCHAR(200),
    merged_into_card_id BIGINT,                        -- 統合で消込まれた場合の統合先カード
    created_by VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_weighing_card_day_no UNIQUE (business_date, temp_no)
);
CREATE INDEX IF NOT EXISTS idx_wcard_date ON weighing_cards(business_date);
CREATE INDEX IF NOT EXISTS idx_wcard_status ON weighing_cards(status);

-- 計量カード明細（重量は現場計量の1桁小数kg。正式伝票の2桁ダスト規則は精算時に適用）
CREATE TABLE IF NOT EXISTS weighing_card_lines (
    id BIGSERIAL PRIMARY KEY,
    card_id BIGINT NOT NULL,
    line_no INT NOT NULL,
    product_id BIGINT,
    product_name VARCHAR(100) NOT NULL,
    gross_weight DECIMAL(10,1),                        -- 総重量（小台秤は正味をここに入れ tare は NULL）
    tare_weight DECIMAL(10,1),
    dust_percent DECIMAL(5,2) DEFAULT 0,
    deduct_weight DECIMAL(10,1) DEFAULT 0,             -- 重量引
    net_weight DECIMAL(10,1),                          -- サーバー計算（負値は警告のみで許容）
    unit_price DECIMAL(10,2),                          -- 暫算単価（未定なら NULL）
    est_amount DECIMAL(14,0),                          -- floor(net×price)。単価未定なら NULL
    weight_source VARCHAR(10) DEFAULT 'MANUAL',        -- MANUAL/SCALE
    operator_name VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wline_card ON weighing_card_lines(card_id, line_no);

-- ---------- 2) 一括精算バッチ ----------
CREATE TABLE IF NOT EXISTS settlement_batches (
    id BIGSERIAL PRIMARY KEY,
    batch_no VARCHAR(30) NOT NULL,                     -- B-YYYYMMDD-NNN（日毎連番）
    card_id BIGINT,
    customer_id BIGINT,
    customer_name VARCHAR(100),
    payment_method VARCHAR(20),                        -- CASH/MONTHLY/TRANSFER
    slip_count INT,
    total_amount DECIMAL(14,0),
    total_net_weight DECIMAL(12,1),
    operator_name VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_settlement_batch_no UNIQUE (batch_no)
);
CREATE INDEX IF NOT EXISTS idx_sbatch_card ON settlement_batches(card_id);

-- slips: 精算バッチへの帰属（バッチは台帳の並行経路ではない —
-- 各伝票は従来どおり個別に印刷・記帳される）
ALTER TABLE slips ADD COLUMN IF NOT EXISTS settlement_batch_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_slips_settlement_batch ON slips(settlement_batch_id);

-- ---------- 3) 印刷スナップショット（再印刷は生データを読まない） ----------
CREATE TABLE IF NOT EXISTS slip_print_snapshots (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL,
    slip_no INT,
    snapshot_json TEXT NOT NULL,                       -- SlipPrintDTO シリアライズ
    company_settings_json TEXT,                        -- 会社設定スナップショット
    version INT NOT NULL,                              -- 伝票ごとに増分
    created_by VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_snapshot_slip_version UNIQUE (slip_id, version)
);
CREATE INDEX IF NOT EXISTS idx_snapshot_slip ON slip_print_snapshots(slip_id);

-- 印刷ログ（1印刷=1行。初回/再印刷・成否を記録）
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

-- 印刷タスクキュー（失敗しても受付を止めない。1伝票につき未処理タスクは1件）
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
