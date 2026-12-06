-- V141（規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す）— 出納帳の金額修正（2b・大王 2026-10-08）
--
-- 出納帳の記入金額は、現金行に限り理由つきで直せる（伝票は動かさない）。version は楽観ロック
-- （expectedVersion と一致したときだけ更新）。直した事実は列と cash_audit_log（AMOUNT_EDIT）の両方に残す。
-- 既存行は version=0・未修正（NULL）のまま。時刻はアプリが JST で書く（DB DEFAULT を置かない）。
ALTER TABLE cash_ledger_entries
    ADD COLUMN version INT NOT NULL DEFAULT 0,
    ADD COLUMN amount_edited_at TIMESTAMP,
    ADD COLUMN amount_edited_by VARCHAR(100);
