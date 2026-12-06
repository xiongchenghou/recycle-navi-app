-- V191（規則 A：main の V190〔OCR の明細待ちスロット〕が先に入ったので 190→191）:
-- 署名し直しの控え（V155 counter_signature_revisions.contact_id）を、合併で吸収された司機から残した方へ付け替える。
--
-- 大王 2026-11-01 問答卡「合并重复司机后，签字重签记录要指向保留下来的那位司机，连同已有数据一起」（裁定 168）。
-- V155 の注記「消さない・統合しない」は顧客の統合の話で、この司機の合併については大王の 11-01 の裁定で覆す。
-- V155 自体は適用済みなので一字も変えない。行は消さない・contact_id 以外の列（署名・申告の原文）は変えない。
--
-- 対象は「contact_id が合併された司機（merged_into_contact_id が在る）を指している行」だけ。
-- 合併の鎖は合併のときに平らにしてある（V189・CustomerContactService.merge）ので 1 段で残した方に届く。
-- 2 度流しても 2 度目は 0 行（付け替えた先は merged_into_contact_id が NULL）。
-- 本番の対象行数は配布の直前に只読で数える:
--   SELECT count(*) FROM counter_signature_revisions r
--     JOIN customer_contacts c ON c.id = r.contact_id WHERE c.merged_into_contact_id IS NOT NULL;
-- これから先の合併は CustomerContactService.merge が同じ取引の中で付け替える。
UPDATE counter_signature_revisions r
   SET contact_id = c.merged_into_contact_id
  FROM customer_contacts c
 WHERE r.contact_id = c.id
   AND c.merged_into_contact_id IS NOT NULL;
