-- 経費一覧（税理士提出）の期首繰越の起点（規則A 仮番号・1.3・大王 2026-10-10）。
--
-- Web の経費帳は「データ開始から自走する残高」だったが、Excel 時代の 9 月末残高（マイナスもあり得る。6 月実物は −8,290）を
-- 入れる道が無かった（入金は 0 超でないと登録できない）。10 月分から Web で出すため、「この日の初めの残高は X 円」を記録する。
--   繰越 = 最新の起点（as_of_date <= 対象月 1 日）の amount + そこから対象月前日までの（経費帳の入金 − 経費）。
--   起点が無ければ従来どおり（データ開始から累計）。
-- 履歴を残す（上書きしない）: 同じ日付を入れ直したら新しい行が勝つ（id の大きい方）。
-- ⚠️ set_at に DB DEFAULT を置かない（UTC 混入防止・応用側で JST を明示）。
CREATE TABLE IF NOT EXISTS expense_ledger_opening (
    id          BIGSERIAL PRIMARY KEY,
    as_of_date  DATE           NOT NULL,
    amount      NUMERIC(14, 0) NOT NULL,
    note        VARCHAR(200),
    set_by      VARCHAR(100),
    set_at      TIMESTAMP      NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expense_ledger_opening_asof ON expense_ledger_opening (as_of_date, id);
