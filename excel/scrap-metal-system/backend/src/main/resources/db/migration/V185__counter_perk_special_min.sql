-- 特典を出す金額の下限を後台で変えられるように（大王 2026-10-28 問答卡「做成后台可调」・10 万円）。
-- 規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- V181 の counter_perk_settings（1 行）に列を 1 つ足すだけ。既定も既存の 1 行も 10 万円（大王 10-28 晚の口径）。
-- 変えるのは ADMIN だけ（CounterPerkController）。平板は盆と一緒に読む —— 読めなければ前端も 10 万円で判断する。
-- 5,000 円未満は意味が無い（ふだんの飲み物の段が 5,000 円から）ので CHECK で止める。

ALTER TABLE counter_perk_settings
    ADD COLUMN special_min_yen INTEGER NOT NULL DEFAULT 100000
        CHECK (special_min_yen BETWEEN 5000 AND 100000000);

UPDATE counter_perk_settings SET special_min_yen = 100000 WHERE id = 1;
