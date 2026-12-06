-- ============================================================
-- V3: 出納帳・伝票状態・現金日次の整合性強化
--   1) cash_ledger_entries.slip_id の重複排除 + UNIQUE制約（記帳の冪等キー = slip_id）
--   2) slips.previous_status（作廃前ステータスの記録 → 復元時に使用）
--   3) daily_cash_counts.opening_balance（前日繰越金）
--   付随) slip_type / outbound_shipments.slip_id — Entityで使用済みだが
--         V1ベースラインに含まれていなかったカラムの追補（環境により手動追加済みのため IF NOT EXISTS）
-- ============================================================

-- ---------- 付随: slips.slip_type（PURCHASE/SALE 区分。統計の仕入/売上分離に必須） ----------
ALTER TABLE slips ADD COLUMN IF NOT EXISTS slip_type VARCHAR(20) DEFAULT 'PURCHASE';

-- ---------- 付随: outbound_shipments.slip_id（SALE伝票→出荷の逆参照。void時のロールバックに必須） ----------
ALTER TABLE outbound_shipments ADD COLUMN IF NOT EXISTS slip_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_os_slip ON outbound_shipments(slip_id);

-- ---------- Fix 2: slips.previous_status ----------
ALTER TABLE slips ADD COLUMN IF NOT EXISTS previous_status VARCHAR(30);

-- ---------- Fix 1: cash_ledger_entries slip_id 一意化 ----------
-- 二重記帳された行があれば最古の id を残して削除（金額整合のため先に掃除）
DELETE FROM cash_ledger_entries a
USING cash_ledger_entries b
WHERE a.slip_id = b.slip_id
  AND a.id > b.id;

-- UNIQUE制約（既に存在する環境では何もしない）
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uk_ledger_slip'
          AND conrelid = 'cash_ledger_entries'::regclass
    ) THEN
        ALTER TABLE cash_ledger_entries
            ADD CONSTRAINT uk_ledger_slip UNIQUE (slip_id);
    END IF;
END $$;

-- ---------- Fix 5: daily_cash_counts.opening_balance（前日繰越） ----------
ALTER TABLE daily_cash_counts ADD COLUMN IF NOT EXISTS opening_balance DECIMAL(14,0) DEFAULT 0;
