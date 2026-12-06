-- 開単頁の外場の帯「今日は外場を使わない」（D 窓 草稿 v1・大王 2026-10-20 点頭）。規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 外場の営業の班（counter_shifts.purpose='FIELD'・mode='LIVE'）に「誰が・いつ押したか」を持たせる。
-- 班は営業開始で開き 0 時で閉じるので、次の営業開始の班は空 —— 帯はまた出る（別の表も日付の判断も要らない）。
-- 押されていても外場の平板がつながれば PC は緑の帯を出す（それは前端の判断。ここは記録だけ）。
-- ⚠️ DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
ALTER TABLE counter_shifts ADD COLUMN banner_dismissed_at TIMESTAMP;
ALTER TABLE counter_shifts ADD COLUMN banner_dismissed_by VARCHAR(64);
ALTER TABLE counter_shifts ADD CONSTRAINT ck_counter_shift_banner_dismissed
    CHECK ((banner_dismissed_at IS NULL) = (banner_dismissed_by IS NULL));
