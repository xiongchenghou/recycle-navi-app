-- V154（規則 A の仮番号・#799 合流時に V149→V152→V154。main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 扫过证件却没挂到客户名下的受付を、操作員が「別の方なので紐付けない」と判断した控え（大王 2026-10-12 問答卡「照这个做」）。
--
-- 【なぜ要るか】
--   データ健康ページに「証明書が顧客に紐付いていない受付」を出す（挂け漏れを当日に見つける）。
--   代理の方・家族など本当に別の方の受付は挂けてはいけないので、判断した事実を残して一覧から外す。
--
-- 【形】
--   ・追加だけの表。既存の表・列・制約は 1 つも変えない。受付・証件・顧客の行は書き換えない。
--   ・1 枚の預かりにつき 1 行（判断は 1 回）。預かりが消えたら控えも消える（ON DELETE CASCADE）。
--   ・reviewed_at は応用側で JST を明示して書く（DEFAULT CURRENT_TIMESTAMP は DB の時区に依る）。
CREATE TABLE counter_intake_unattached_reviews (
    intake_id               BIGINT       PRIMARY KEY REFERENCES customer_id_document_intake(id) ON DELETE CASCADE,
    decision                VARCHAR(20)  NOT NULL,
    reviewed_by_operator_id BIGINT,
    reviewed_by_name        VARCHAR(100),
    reviewed_at             TIMESTAMP    NOT NULL,
    CONSTRAINT ck_counter_intake_unattached_reviews_decision CHECK (decision IN ('NOT_SAME_PERSON'))
);
