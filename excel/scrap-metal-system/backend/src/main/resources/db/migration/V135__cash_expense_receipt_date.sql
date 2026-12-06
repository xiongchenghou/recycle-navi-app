-- V135: 小口現金の支出に「領収書日」（規則 A: 合流時の main 最大 V134（#549）+1）
--
-- 領収書（票面）に書かれた発行日。**付款日（expense_date）とも費用の帰属月とも別物**:
--   * 現金の発生日は従来どおり expense_date。この列は残高・月帳・税理士 CSV に一切影響しない
--     （大王 2026-10-06「領収書日は費用月・税理士 CSV に影響しない」）。
--   * NULL = 未入力。旧い行を録入日や付款日で補造しない。
ALTER TABLE cash_expenses ADD COLUMN IF NOT EXISTS receipt_date DATE;
