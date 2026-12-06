-- 外場の「品名未入力」の計量を保存・送信できるようにする（10-26 晚 裁定 141〔仮番〕「发内场什么都不查」）。
-- 品名の無い読取は product_id_snapshot を NULL、master_revision を 0 が 64 個（品目マスタの sha256 とは重ならない）、単位 kg で記録する。
-- 片方だけ NULL／哨兵になった行は作らない。既存行は全部品目あり（sha256）なので新しい CHECK をそのまま満たす。
-- 〔仮番〕main へ合流する瞬間の最大 +1 へ改める（規則 A）。
ALTER TABLE shared_work_recorded_sources ALTER COLUMN product_id_snapshot DROP NOT NULL;
ALTER TABLE shared_work_recorded_sources ADD CONSTRAINT sw_source_unassigned_product
  CHECK((product_id_snapshot IS NULL)=(master_revision::text=repeat('0',64)) AND (product_id_snapshot IS NOT NULL OR unit_code='kg'));
