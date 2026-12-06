-- ============================================================
-- V9: slips.created_at 追加（税理士月次報告センター F2 — 異常年検出の判定基盤）
--   プリフライト検査2（ANOMALOUS_DATE）は「対象月と同月・未来年」の行のうち、
--   対象期間の周辺（対象月初から2ヶ月未満）に**作成**された行だけを
--   年の誤入力（typo）として数える。対象期間の締め後に作成された行は
--   翌年の正当な業務データであり異常ではない。
--   slips には作成時刻の列が無かったため追加する。
--   既存行はライフサイクル時刻（printed_at / ledger_confirmed_at / cancelled_at）
--   → 無ければ transaction_date で近似バックフィルする。
--   ※ ADD COLUMN 時に DEFAULT を付けると既存行が移行時刻で埋まってしまうため、
--     「無DEFAULTで追加 → バックフィル → DEFAULT設定」の3段で行う。
-- すべて冪等DDL。
-- ============================================================

ALTER TABLE slips ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;

UPDATE slips
SET created_at = COALESCE(printed_at, ledger_confirmed_at, cancelled_at, transaction_date)
WHERE created_at IS NULL;

ALTER TABLE slips ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
