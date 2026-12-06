-- 競合先ごとの「比較する／しない」（大王 2026-12-03 問答卡：後台で勾選・オフ＝取得も表示も日報も止める・過去の価格は残す）
-- 〔仮番〕規則 A：main へ合流するその時点の最大＋1 へ付け替える
CREATE TABLE competitor_settings (
    code        VARCHAR(20) PRIMARY KEY,
    name        VARCHAR(50) NOT NULL,
    enabled     BOOLEAN     NOT NULL DEFAULT TRUE,
    sort_order  INT         NOT NULL DEFAULT 0,
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(50)
);

-- 初期値：新栄通商だけ比較する。大畑商事（大阪府・県外）とサンビーム（未税・競合にならない）は大王の判断で外す
INSERT INTO competitor_settings (code, name, enabled, sort_order, updated_by) VALUES
    ('SHINEI',  '新栄通商',   TRUE,  1, NULL),
    ('SUNBEAM', 'サンビーム', FALSE, 2, '大王 2026-12-03 問答卡'),
    ('OHATA',   '大畑商事',   FALSE, 3, '大王 2026-12-03 問答卡');
