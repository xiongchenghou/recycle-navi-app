-- V160（規則 A で確定。仮番号 V158→V159→V160：#925 の V158・#930 の V159 が先に main へ入ったため。合流の直前に main の最大 +1 を再確認）— 多人多車 PR1（RULINGS 多人多车・計画 docs/PLAN-multi-vehicle-people-2026-10-15.md §2）
--
-- 伝票に「本次来た人」を残す。名義（slips.customer_id）とは別。加えるだけ・既存行は書き換えない・回填しない。
--   visitor_customer_id : 個人の来店者（customers.id）。証件で確かめた人
--   visitor_contact_id  : 法人の司机（customer_contacts.id）。司机の個人档案は作らない（大王 2026-10-16）
-- 両方 NULL = 来店者「不明」（受付なし・証件なし・SEPARATE_VISITOR など）。両方入ることは無い（CHECK）。
-- FK は張らない（counter_sessions と同じ流儀。顧客統合で付け替えるため）。
ALTER TABLE slips
    ADD COLUMN visitor_customer_id BIGINT,
    ADD COLUMN visitor_contact_id  BIGINT,
    ADD CONSTRAINT ck_slips_visitor_one_kind
        CHECK (visitor_customer_id IS NULL OR visitor_contact_id IS NULL);

-- 「この車で来た人」を数える読み取り（PR2）用。車号が空の行は対象外
CREATE INDEX idx_slips_plate_visitor_customer ON slips (plate_no, visitor_customer_id)
    WHERE visitor_customer_id IS NOT NULL AND plate_no IS NOT NULL AND plate_no <> '';
CREATE INDEX idx_slips_plate_visitor_contact ON slips (plate_no, visitor_contact_id)
    WHERE visitor_contact_id IS NOT NULL AND plate_no IS NOT NULL AND plate_no <> '';
