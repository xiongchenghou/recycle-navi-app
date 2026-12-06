-- V157（規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す）— 出納帳の「確認済み」（現金日結 v3 ③・大王 2026-10-16）
--
-- 差額を追うとき、操作員が 1 行ずつ「この行は実物と対った」と印を付ける。印は金額にも差額にも効かない（目印だけ）。
-- 外したら両方 NULL へ戻す。記入を取り消すと行ごと消えるので印も消える（補記し直した行は未確認から）。
-- 既存行は未確認（NULL）のまま。時刻はアプリが JST で書く（DB DEFAULT を置かない）。
ALTER TABLE cash_ledger_entries
    ADD COLUMN checked_at TIMESTAMP,
    ADD COLUMN checked_by VARCHAR(100);
