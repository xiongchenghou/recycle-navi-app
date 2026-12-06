-- 外場のゴミ行が保存できない不具合の修正。ゴミは品目を持たず（product_id_snapshot NULL）、master_revision は
-- 0 が 63 個＋1（FieldCatalogService.GARBAGE_REVISION）。V180 の CHECK は 0 が 64 個（品名未入力）しか通さないので、
-- ゴミの completeReading はすべて 500 になっていた（本番 2026-11-07 実測: ゴミの記録 0 件）。
-- 2 つの哨兵だけを通す。品目ありの行は従来どおり sha256 で、片方だけ NULL／哨兵になった行は作らない。単位 kg も不変。
-- 〔仮番〕main へ合流する瞬間の最大 +1 へ改める（規則 A）。
ALTER TABLE shared_work_recorded_sources DROP CONSTRAINT sw_source_unassigned_product;
ALTER TABLE shared_work_recorded_sources ADD CONSTRAINT sw_source_unassigned_product
  CHECK((product_id_snapshot IS NULL)=(master_revision::text IN (repeat('0',64),repeat('0',63)||'1')) AND (product_id_snapshot IS NOT NULL OR unit_code='kg'));
