-- V189〔仮番・規則 A〕: 法人の司機（customer_contacts）を「不再来了」で収起・重複を合併する（大王 2026-10-31 定稿 A＝V12・D 草稿 Hoomyg7c9FbgttLtQKvYfF）。
--
-- 🔴 なぜ合併された行を消さないのか
--   証件の写しは (customer_id, contact_id, side) で 1 枚（V109 の uk_customer_id_documents_side_contact）。
--   同じ人の 2 行が各自 表の写しを持っていると、片方へ寄せられない。V109 の外部キーは ON DELETE CASCADE なので、
--   行を消すと写しも一緒に消える＝法定保存の記録を失う。だから被合併側は merged_into_contact_id を立てて残し、
--   名簿・選択・照合からは外す（照合は合併先へ読み替える）。顧客統合（merged_into_customer_id）と同じ作法。
--
-- hidden_at: 「不再来了，収起」。開単の司機の札・名簿の既定表示から外すだけで、伝票・写し・台帳は変わらない。
--            同じ人がまた証件で来れば受付が自動で戻す（108 の「隠した老客は戻る」と同じ考え）。
-- 時刻列は応用側が JST で書く（DEFAULT を置かない・本番 RDS は UTC）。
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS hidden_at              TIMESTAMP;
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS hidden_by_name         VARCHAR(100);
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS merged_into_contact_id BIGINT REFERENCES customer_contacts(id);
ALTER TABLE customer_contacts ADD COLUMN IF NOT EXISTS merged_at              TIMESTAMP;

ALTER TABLE customer_contacts ADD CONSTRAINT ck_customer_contacts_not_self_merged
    CHECK (merged_into_contact_id IS NULL OR merged_into_contact_id <> id);
-- 合併された行は主担当にならない（uk_customer_contacts_one_primary を生きた行へ譲る）
ALTER TABLE customer_contacts ADD CONSTRAINT ck_customer_contacts_merged_not_primary
    CHECK (merged_into_contact_id IS NULL OR NOT is_primary);

CREATE INDEX IF NOT EXISTS idx_customer_contacts_merged_into ON customer_contacts (merged_into_contact_id)
    WHERE merged_into_contact_id IS NOT NULL;
-- 司機ごとの伝票数・最近の来場を名簿で数える
CREATE INDEX IF NOT EXISTS idx_slips_visitor_contact ON slips (visitor_contact_id)
    WHERE visitor_contact_id IS NOT NULL;

ALTER TABLE customer_contact_audit DROP CONSTRAINT IF EXISTS ck_customer_contact_audit_action;
ALTER TABLE customer_contact_audit ADD CONSTRAINT ck_customer_contact_audit_action
    CHECK (action IN ('CREATE', 'UPDATE', 'DELETE', 'OCR_CONFIRM', 'HIDE', 'RESTORE', 'MERGE'));

COMMENT ON COLUMN customer_contacts.hidden_at IS '「不再来了」で収起した時刻（JST・応用が書く）。NULL＝名簿に出す。伝票・写しは変わらない';
COMMENT ON COLUMN customer_contacts.merged_into_contact_id IS
    '重複の合併で吸収された先。立っている行は名簿・選択から外し、証件照合は先へ読み替える。写しの法定保存のため行は消さない';
