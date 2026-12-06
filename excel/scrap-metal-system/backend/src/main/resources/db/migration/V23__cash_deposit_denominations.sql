-- ============================================================
-- V23: 入金の金種内訳 + 経費補充という入金種別
--
-- 【1】金種内訳（オーナー要望「前に設計したやり方が一番いい・追い方が楽」）
--   現場は帯封のまま金庫へ入れる。紙幣は 100 枚 1 束、硬貨は 50 枚 1 本（棒金）。
--   束を入れるたびに 1 件 入金を記録する運用なので、金額だけでなく
--   「何をいくつ入れたか」を残さないと後から突き合わせられない。
--   daily_cash_counts と同じ金種10列を持たせる（枚数で保持。束数は画面で換算）。
--   既存4行には内訳が無いので NULL 可。
--
-- 【2】入金種別に EXPENSE_FUND（経費補充）を足す
--   受入テスト後の確認で、OPENING（朝）も ADDITIONAL（追加）も
--   <b>どちらも仕入用の現金補充</b>だと判明した（オーナー確認 2026-08-02:
--   「追加入金は今日収貨の金」）。
--   したがって税理士の経費一覧の「借方」に載せてよい入金は、
--   この2つのどちらでもない。経費のために入れた現金だけを載せるため、
--   専用の種別を新設する。
--   deposit_type に CHECK 制約は無いので DDL 変更は不要 — この列コメントが
--   唯一の仕様書になるため、意味をここに残す。
-- ============================================================

ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_10000 INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_5000  INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_2000  INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_1000  INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_500   INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_100   INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_50    INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_10    INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_5     INT;
ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_1     INT;

COMMENT ON COLUMN cash_deposits.deposit_type IS
  'OPENING=朝の準備金(仕入用) / ADDITIONAL=日中の追加補充(仕入用) / EXPENSE_FUND=経費用の補充。'
  '経費一覧の借方に載るのは EXPENSE_FUND だけ。前2つは仕入記録側で既に計上済みのため二重計上になる。';
