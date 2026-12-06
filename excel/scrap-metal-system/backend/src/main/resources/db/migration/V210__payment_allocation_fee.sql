-- 売鉄記録 v7 裁定 261③〔仮番・規則 A で合流時に確定〕: 入金が残より少なかった時、人が「振込手数料として締める」を
-- 選んだ分を、同じ入金の下へ別の行（kind = 'FEE'）で置く。
--   ・出荷（売掛金）の側では消し込んだ額に数える（残 0 → settled・組は入金済で錠）
--   ・入金（通帳の 1 行）の側では数えない（payments.amount は通帳の額のまま・未充当を偽って減らさない）
--   ・入金を取り消すと消込行ごと消える（PaymentService.voidPayment の既存の動き）
-- 既存の行は全部 PAYMENT（今までの意味は変わらない）。
ALTER TABLE payment_allocations ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'PAYMENT';
ALTER TABLE payment_allocations ADD CONSTRAINT ck_payment_allocations_kind CHECK (kind IN ('PAYMENT', 'FEE'));
