-- ============================================================
-- V8: 税理士月次報告センター（F2）
--   毎月税理士へ送付する3つのCSV（仕入記録・売上記録・経費一覧）の
--   バージョン管理付き生成履歴と生成ファイル本体を保持する。
--   1) monthly_tax_reports       — 月次レポート（year_month × version で一意）
--        status: NOT_STARTED（行なし）→ GENERATED → SENT
--                → CHANGED_AFTER_SENT（送付後にソースデータ変化を検知）
--                → CORRECTION_GENERATED（修正版を再生成）
--        source_snapshot_hash: 対象月のソースデータ（伝票/出荷/経費/入金）の
--        決定的シリアライズに対する SHA-256。送付後の変化検知に使う
--   2) monthly_tax_report_files  — 生成ファイル本体（BYTEA）。
--        DB保存によりデプロイをまたいで再ダウンロード可能・再現可能
-- すべて冪等DDL。
-- ============================================================

CREATE TABLE IF NOT EXISTS monthly_tax_reports (
    id BIGSERIAL PRIMARY KEY,
    year_month VARCHAR(7) NOT NULL,             -- 例: '2026-06'
    version INT NOT NULL DEFAULT 1,
    status VARCHAR(30) NOT NULL DEFAULT 'GENERATED',
    generated_at TIMESTAMP,
    sent_at TIMESTAMP,
    operator_name VARCHAR(100),
    correction_reason TEXT,                     -- v2以降（送付後再生成）は必須
    check_result_json TEXT,                     -- 生成時プリフライト結果のスナップショット
    source_snapshot_hash VARCHAR(64),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_tax_report_month_version UNIQUE (year_month, version)
);
CREATE INDEX IF NOT EXISTS idx_tax_report_month ON monthly_tax_reports(year_month);

CREATE TABLE IF NOT EXISTS monthly_tax_report_files (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL,
    file_type VARCHAR(20) NOT NULL,             -- SALES/PURCHASE/EXPENSE/ZIP/PENDING_OUTBOUND/VOIDED_PURCHASE
    file_name VARCHAR(200) NOT NULL,
    content BYTEA NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tax_report_file_report ON monthly_tax_report_files(report_id);
