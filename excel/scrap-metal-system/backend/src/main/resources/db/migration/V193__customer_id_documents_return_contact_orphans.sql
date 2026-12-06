-- 顧客統合で取り残された司机（担当者）の証件写しを、その司机の今の会社へ戻す（裁定 157〔仮番〕・大王 2026-10-30 問答卡）。
-- 規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 背景（本番只読実測 10-30）: 顧客統合の写し付け替え（CustomerMergeMapper#repointCustomerIdDocuments）が V109 の区切りを
-- 見ておらず、司机だけ統合先へ移って証件写しが統合元に残った（15 枚）。受付は司机の会社の写しで認めるので、その人を
-- 見つけられず同じ人をもう 1 人作った。付け替えの SQL は同じ便で直した。
--
-- この移行は写しの customer_id を司机の今の会社へ揃えるだけ。行は消さない・司机は合わせない
-- （重複した司机は裁定 168 の画面で 1 組ずつ合併する。一括の合併はしない）。
-- 戻す先に同じ司机の同じ面が既に在れば動かさない（V109 の一意索引）。id・氏名は直書きしない。

-- 同じ司机・同じ面の取り残しが複数あれば新しい 1 枚だけ戻す（同時に戻すと一意索引にぶつかる）
UPDATE customer_id_documents d SET customer_id = c.customer_id
FROM customer_contacts c
WHERE d.contact_id = c.id AND d.customer_id <> c.customer_id
  AND d.id IN (SELECT DISTINCT ON (d2.contact_id, d2.side) d2.id
               FROM customer_id_documents d2 JOIN customer_contacts c2 ON c2.id = d2.contact_id
               WHERE d2.customer_id <> c2.customer_id
               ORDER BY d2.contact_id, d2.side, d2.created_at DESC, d2.id DESC)
  AND NOT EXISTS (SELECT 1 FROM customer_id_documents t
                  WHERE t.customer_id = c.customer_id AND t.contact_id = d.contact_id AND t.side = d.side);
