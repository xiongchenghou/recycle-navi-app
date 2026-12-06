-- ============================================================
-- V5: 業務チェーン修正
--   1) slip_no_reservations — 伝票番号予約テーブル
--      /slips/reserve-slip-no で nextval した番号を記録し、
--      伝票作成時に消し込む。24時間以上未使用の予約番号は
--      次回採番時に再利用され、恒久的な欠番を防止する。
--   2) daily_stats 削除 — 未使用モジュール（オーナー決定）。
--      統計は slips/slip_items のリアルタイム集計に一本化済み。
-- ============================================================

-- ---------- 1) 伝票番号予約 ----------
CREATE TABLE IF NOT EXISTS slip_no_reservations (
    slip_no INT PRIMARY KEY,
    reserved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_snr_reserved_at ON slip_no_reservations(reserved_at);

-- ---------- 2) daily_stats 削除 ----------
DROP TABLE IF EXISTS daily_stats;
