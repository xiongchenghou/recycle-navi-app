-- V163（規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す）: 現金日結 式の第 3 版＋印紙代の取り出し（大王 2026-10-18 D 草稿 v1+v2）
--
-- ① 式の第 3 版: 本来あるはずの額 ＝ ① 初期資金 ＋ ② 中途の補充 − ③ 伝票合計（現金）。印紙代（5 万円超の束 × ¥200）は
--    決算のときに箱から取り出してから数えるので、式にも入れない（第 2 版は ③ が実付額＝伝票合計 − 印紙代）。
--    既に第 1・第 2 版で決算した日は、その版のまま読む（歴史は動かさない）。
-- ② 印紙代を取り出した記録（誰・いつ・いくら・何件）。決算の前に押すので日結の行とは別の表に置き、
--    決算のときに daily_cash_counts の行へ写す（その日の決算記録に残る）。取り消しは行を消す。
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC）。taken_at / stamp_out_at は応用側で JST を書く。

ALTER TABLE daily_cash_counts DROP CONSTRAINT IF EXISTS daily_cash_counts_formula_version_check;
ALTER TABLE daily_cash_counts
    ADD CONSTRAINT ck_daily_cash_counts_formula_version CHECK (formula_version IN (1, 2, 3)),
    ADD COLUMN stamp_total  NUMERIC(12,0),
    ADD COLUMN stamp_count  INT,
    ADD COLUMN stamp_out_by VARCHAR(100),
    ADD COLUMN stamp_out_at TIMESTAMP;

COMMENT ON COLUMN daily_cash_counts.formula_version IS '1＝旧式（承継・買掛現金を引く・印紙なし）／2＝初期資金＋補充−実付額（伝票合計−印紙代）／3＝初期資金＋補充−伝票合計（印紙代は決算時に取り出す）';
COMMENT ON COLUMN daily_cash_counts.stamp_total IS '第 3 版: 決算した時の印紙代の合計（取り出す額）';
COMMENT ON COLUMN daily_cash_counts.stamp_out_by IS '第 3 版: 印紙代を取り出したと押した人（押さずに決算したら NULL）';

CREATE TABLE daily_cash_stamp_outs (
    out_date   DATE PRIMARY KEY,
    amount     NUMERIC(12,0) NOT NULL CHECK (amount >= 0),
    slip_count INT NOT NULL CHECK (slip_count >= 0),
    taken_by   VARCHAR(100),
    taken_at   TIMESTAMP NOT NULL
);

COMMENT ON TABLE daily_cash_stamp_outs IS '現金日結 STEP 1「印紙代を取り出しました」。押した時の額と件数。印紙代が後から変わったら画面がもう一度出す';
