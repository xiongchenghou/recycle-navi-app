-- ============================================================================
-- V149（規則 A の仮番号・合流の瞬間に main の最大+1 へ振り直す）
-- 取引履歴の「証件の態」（SlipIdEvidenceSql.STATE の ON_FILE 枝）が引く索引。
--
-- STATE は伝票 1 行ごとに「この客に表側（FRONT）の写しがあるか」を
--   customer_id_documents WHERE customer_id = ? AND side = 'FRONT' AND NOT is_test
-- で確かめる。既存の索引は uk_..._personal（contact_id IS NULL 限定）・uk_..._contact（contact_id IS NOT NULL 限定）
-- の部分索引で、この問い（contact_id を問わない）には使えず**全表走査**になる。
-- 生産副本（伝票 35,654・写し 8,189）での実測: 全期間の本人確認集計が 48.8 秒 → この索引で 0.36 秒。
--
-- 追加だけ（列も既存の索引も変えない）。IF NOT EXISTS で再実行しても害なし。
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_customer_id_documents_front_live
    ON customer_id_documents (customer_id)
    WHERE side = 'FRONT' AND NOT is_test;
