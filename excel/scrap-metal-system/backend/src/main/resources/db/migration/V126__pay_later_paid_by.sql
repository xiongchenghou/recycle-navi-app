-- V126（規則 A の仮番号）: 後日払い（大王 2026-09-27 11:0x〜11:1x 問答卡）—— 払った時刻と払った人を買掛金の行に残す
--
-- 後日払い＝「今日は現金を渡さず、お客様が伝票を持って来た日に現金で払う」第 4 の支払方法（slips.payment_method = 'PAY_LATER'）。
-- 待ちの間は既存の買掛金（purchase_payables）の行で持つ（新しい表は作らない・約定日は due_date をそのまま使う）。
-- 払ったら「M/D 支払済・担当」を画面と補印に出す（大王「记经手人」）ので、その 2 つを同じ行に置く。
-- 月結・振込の支払は従来どおり purchase_payments 側に記録され、この 2 列は使わない（NULL のまま）。
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC。値はアプリが JST で書く）。
-- ⚠️ 既存行は NULL のまま（後日払いは今回からなので、埋める過去は無い）。
ALTER TABLE purchase_payables ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP;
ALTER TABLE purchase_payables ADD COLUMN IF NOT EXISTS paid_by VARCHAR(100);

COMMENT ON COLUMN purchase_payables.paid_at IS '後日払い: 支払った時刻（JST・アプリが書く）。月結・振込では使わない';
COMMENT ON COLUMN purchase_payables.paid_by IS '後日払い: 支払った担当者。月結・振込では使わない';
