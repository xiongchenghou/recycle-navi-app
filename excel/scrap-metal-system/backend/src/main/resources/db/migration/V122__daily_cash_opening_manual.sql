-- V122（規則 A の仮番号）: 現金日結の「今日の開始残高」を手で決められるようにする
--
-- 大王 2026-09-26（Q-20260926-16）:「今天开始有多少钱」は自由入力を主に、昨日の実測は既定値として出すだけ。
-- 同日の問答で「过去的日子也能改开始余额，原因可写可不写」。
-- 09-02 の設計（開始残高は前回の実測の続きなので手で打たせない）を、代価（どの日に金が合わなくなったかを
-- 後から追いにくくなる）を承知のうえで覆した。追える材料を残すため、手で決めたときの
-- 「そのとき自動で引き継いでいた額」と「誰が・いつ」を同じ行に持ち、変更のたびに cash_audit_log へも書く。
--
-- 1 日 1 行。行が無い日は従来どおり「前回の実測（daily_cash_counts.counted_total）」を引き継ぐ。
-- 翌日の繰越は手で決めた開始残高ではなく、その日の実測から取る（ここは変えない）。
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC・本地 PG は JST。値はアプリが JST で書く）。
-- ⚠️ reset-for-golive.sh の KEEP には入れない（daily_cash_counts と同じく日々の現金記録の側）。
CREATE TABLE daily_cash_openings (
    business_date   DATE          PRIMARY KEY,
    amount          NUMERIC(12,0) NOT NULL CHECK (amount >= 0),
    -- 決めた瞬間に自動で引き継いでいた額（前回の実測。無ければ NULL）。差を後から読むための控え
    carried_amount  NUMERIC(12,0),
    carried_from    DATE,
    notes           VARCHAR(200),
    set_by          VARCHAR(50)   NOT NULL,
    set_at          TIMESTAMP     NOT NULL
);

COMMENT ON TABLE daily_cash_openings IS '現金日結: 手で決めた「今日の開始残高」（Q-20260926-16）。行が無い日は前回の実測を引き継ぐ';
