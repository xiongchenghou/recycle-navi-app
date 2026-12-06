-- V235（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 大秤の読数に「看车牌」・F8 で読んだナンバーも結ぶ（大王 2026-12-05 問答卡「读出就自动绑（推荐）」）
--
-- 【何が変わる】scale_history_plates はこれまで来場カメラの自動読み（YARD）だけが書いた。
--   これからは開単頁の「看车牌」・F8 の答え（人が押した F8 ／上秤の先読み PREFETCH）も、撮った時刻に秤の上にいた
--   1 回の計量（同じ trip の大秤 STABLE ≥700kg 全部）へ書く。読めた要素だけ（1〜4 組・欠けたままでよい）・文字だけ・期限なし。
-- 【source】YARD＝来場の自動読み（既存の行は全部これ）／F8＝人が押した看车牌・F8／PREFETCH＝上秤の先読み（人がまだ見ていない）
-- 【look_taken_at】看车牌を撮った時刻（JST・アプリが書く）。同じ計量に 2 回読んだとき、要素が同数なら後の答えを残す
ALTER TABLE scale_history_plates
    ADD COLUMN source VARCHAR(8) NOT NULL DEFAULT 'YARD' CHECK (source IN ('YARD', 'F8', 'PREFETCH')),
    ADD COLUMN look_taken_at TIMESTAMP;
