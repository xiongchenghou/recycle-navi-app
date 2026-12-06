-- 便5 法人分岐: 担当者の「フリガナ」と「生年月日（任意）」を置く場所を作る。
--
-- 🔴 なぜ customers ではなく customer_contacts なのか
--    法人の本人確認の対象は<b>会社ではなく、今日来た担当者その人</b>
--    （金属盗対策法: 法人＝名称・本店所在地 ＋ 取引担当者本人の確認）。
--    一社に担当者は複数居て、それぞれが自分の証件を持つ。だから人ごとの行に持たせる。
--
-- ⚠️ 生年月日は<b>任意</b>（大王裁定 Q6・2026-09-10「担当者の生年月日は可選」）。
--    NULL = 聞いていない。「不明」という文字列を入れない —— 後で集計するとき
--    「聞いていない」と「答えなかった」を区別できなくなる。
--
-- ⚠️ 会社そのものの生年月日という列は作らない（法人に生年月日は無い）。

ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS furigana   VARCHAR(120);
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS birth_date DATE;

COMMENT ON COLUMN customer_contacts.furigana IS
    '担当者のフリガナ。受付 iPad で客本人が申告した値（便5）。NULL = 未申告';
COMMENT ON COLUMN customer_contacts.birth_date IS
    '担当者の生年月日。任意項目（裁定 Q6）。NULL = 聞いていない';
