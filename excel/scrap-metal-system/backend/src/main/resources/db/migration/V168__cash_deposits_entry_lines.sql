-- V168（規則 A・#962 の V165・#981 の V166 が先に main へ入ったので振り直し）: ② 途中の出し入れを「記録」単位にする（草稿 v3・大王 2026-10-19 点頭）
--
-- 格子は見るだけ。お金を動かしたら「記録を追加」で 1 件ずつ: 入れる（IN）／取り出す（OUT）／両替（EXCHANGE）。
-- 1 件の記録の中は面額ごとの行（入れる・取り出す・枚数）で、行ごとに直す・消す・戻すができる（消した行は隠すだけ）。
--
-- entry_kind: IN / OUT / EXCHANGE。NULL＝この移行より前の行（枚数の符号から画面が読む：全部＋＝入れる・全部−＝取り出す・混在＝両替）
-- entry_lines: 行の JSON 配列（応用が書く・読む）。NULL＝この移行より前の行（yen_* の 0 でない面額をそのまま行として読む）。
--   形: [{"d":10000,"s":1,"n":100,"deletedAt":null,"deletedBy":null}, ...]  d=面額・s=+1 入れる/-1 取り出す・n=枚数（>0）
--   行の番号は配列の位置。行は配列から外さない（消すは deletedAt を書くだけ）ので番号は変わらない。
-- amount と yen_* は「生きている行の差し引き」を応用が毎回書き直す —— 日結・税理士の経費帳・統計（yen_* と amount を読む 19 か所）は変えない。
--
-- 既存の行は書き換えない（読むときに導く）。⚠️ 時刻列は足さない（行の消した時刻は JSON の中・応用が JST で書く）。

ALTER TABLE cash_deposits
    ADD COLUMN entry_kind  VARCHAR(10),
    ADD COLUMN entry_lines TEXT;

ALTER TABLE cash_deposits
    ADD CONSTRAINT chk_cash_deposits_entry_kind CHECK (entry_kind IS NULL OR entry_kind IN ('IN', 'OUT', 'EXCHANGE'));

COMMENT ON COLUMN cash_deposits.entry_kind IS '② の記録の種類 IN=入れる / OUT=取り出す / EXCHANGE=両替。NULL＝V168 より前（枚数の符号で読む）';
COMMENT ON COLUMN cash_deposits.entry_lines IS '② の記録の行（JSON 配列・面額×入出×枚数・消した行は deletedAt）。amount・yen_* は生きている行の差し引き。NULL＝V168 より前（yen_* で読む）';
