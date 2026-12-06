-- 営業日報・月報の「今月の仕入目標（金額）」（大王 2026-10-22 問答卡 Q1・草稿 WUhQhro6dbYASLZxPT49MD）。規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 月に 1 行。行が無い月は「目標 未設定」として先月同日比だけ出す（0 を目標として扱わない＝CHECK > 0）。
-- 設定画面（ADMIN）が書く。⚠️ DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
CREATE TABLE business_monthly_targets (
    target_month     DATE PRIMARY KEY,
    purchase_amount  NUMERIC(14,0) NOT NULL,
    updated_by       VARCHAR(64) NOT NULL,
    updated_at       TIMESTAMP NOT NULL,
    CONSTRAINT ck_business_monthly_target_first_day CHECK (EXTRACT(DAY FROM target_month) = 1),
    CONSTRAINT ck_business_monthly_target_positive CHECK (purchase_amount > 0)
);
