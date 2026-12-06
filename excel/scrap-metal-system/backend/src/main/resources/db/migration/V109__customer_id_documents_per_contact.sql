-- 便5 法人分岐: 証件の写しを「会社ごと」から「その会社の担当者ごと」へ。
--
-- 🔴 いま何が起きるか（この移行の前）
--    V74 の UNIQUE (customer_id, side) は<b>一顧客につき 表 1 枚・裏 1 枚</b>しか許さない。
--    法人は 1 社に運転手が何人も居るので、2 人目の写しを入れた瞬間に 1 人目が消えるか、
--    重複違反で入らないかのどちらかになる —— どちらも台帳としては壊れている
--    （古物営業法・金属盗対策法とも写しの保存は 3 年）。
--
-- 🔴 大王裁定 2026-09-18:「一家公司多个担挡要有多个档案，每个司机一个自己的个人信息」
--    「法人司机来的话，不知道他是谁，以后有情况出现了就是麻烦」＝ 担当者も証件を読む。
--    （2026-09-16 の「法人は証件扫描不要」はこの裁定で置き換わった）
--
-- ⚠️ NULL は UNIQUE の中で互いに等しくない。だから 1 本の索引では
--    「個人客（contact_id IS NULL）は 1 枚だけ」を守れない —— 部分索引を 2 本に割る。
--    ① 個人客（contact_id IS NULL）: (customer_id, side) で 1 枚
--    ② 法人の担当者（contact_id 有）: (customer_id, contact_id, side) で 1 枚
--
-- ⚠️ 既存行は全部 contact_id = NULL のまま（＝①に入る）。個人客の振る舞いは 1 ミリも変わらない。

ALTER TABLE customer_id_documents
    ADD COLUMN IF NOT EXISTS contact_id BIGINT REFERENCES customer_contacts(id) ON DELETE CASCADE;

ALTER TABLE customer_id_documents DROP CONSTRAINT IF EXISTS uk_customer_id_documents_side;

CREATE UNIQUE INDEX IF NOT EXISTS uk_customer_id_documents_side_personal
    ON customer_id_documents (customer_id, side) WHERE contact_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uk_customer_id_documents_side_contact
    ON customer_id_documents (customer_id, contact_id, side) WHERE contact_id IS NOT NULL;

COMMENT ON COLUMN customer_id_documents.contact_id IS
    '誰の写しか。NULL = 顧客本人（個人客）／非 NULL = その法人の担当者（便5）。担当者を消したら写しも消える';
