-- ============================================================
-- 退避スキーマに残った税理士報告の 1 版を public へ写す（コピーであって移動ではない）
--
-- 2026-09-01 の履歴退避は monthly_tax_reports / monthly_tax_report_files も丸ごと持って行った。
-- 本番実測（2026-09-16）: 2026-08 は退避側の v2（8/28 生成・仕入記録 156,464 バイト）が実物で、
-- public に在る v1（9/2 生成）は伝票 0 枚で作った空報告（85 バイト）。
--
-- 門: 列構成が両側で一致 / public に同じ (year_month, version) が無い / 退避側に在る /
--     退避側の status が GENERATED か CORRECTION_GENERATED（それ以外は戻しても出口が無い）。
-- 検証: 写したファイル数と各ファイルの sha256 が退避側と一致。1 つでも違えば全部巻き戻す。
-- @@ARCHIVE@@ / @@YM@@ / @@VER@@ は golive-via-ssm.sh が実行時に置換する。
-- ============================================================
BEGIN;

-- 列の門は table_schema='public' を直書きしているのに、下の INSERT は無修飾。
-- search_path を固定して「検めた先」と「書く先」を証明可能に同じにする。
SET LOCAL search_path = public;

DO $$
DECLARE pc text; ac text; st text;
BEGIN
  FOR pc, ac IN
    SELECT (SELECT string_agg(column_name||':'||data_type, ',' ORDER BY ordinal_position)
              FROM information_schema.columns WHERE table_schema='public' AND table_name=t),
           (SELECT string_agg(column_name||':'||data_type, ',' ORDER BY ordinal_position)
              FROM information_schema.columns WHERE table_schema='@@ARCHIVE@@' AND table_name=t)
      FROM unnest(ARRAY['monthly_tax_reports','monthly_tax_report_files']) AS t
  LOOP
    IF pc IS NULL OR ac IS NULL OR pc <> ac THEN
      RAISE EXCEPTION '列構成が public と @@ARCHIVE@@ で違う（退避後に移行が列を足した）。列を並べ直してから戻すこと: public=% archive=%', pc, ac;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM monthly_tax_reports WHERE year_month='@@YM@@' AND version=@@VER@@) THEN
    RAISE EXCEPTION 'public に @@YM@@ v@@VER@@ が既に在る（戻し済み）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM @@ARCHIVE@@.monthly_tax_reports WHERE year_month='@@YM@@' AND version=@@VER@@) THEN
    RAISE EXCEPTION '@@ARCHIVE@@ に @@YM@@ v@@VER@@ が無い';
  END IF;
  -- status はそのまま写す（監査の事実なので書き換えない）。だからこそ、
  -- 写した先で行き止まりになる版は最初から戻さない: SENT / CHANGED_AFTER_SENT は
  -- confirmReview も markSent も受け付けず、凍結月なので generate も塞がっている。
  SELECT status INTO st FROM @@ARCHIVE@@.monthly_tax_reports WHERE year_month='@@YM@@' AND version=@@VER@@;
  IF st IS NULL OR st NOT IN ('GENERATED','CORRECTION_GENERATED') THEN
    RAISE EXCEPTION '@@ARCHIVE@@ の @@YM@@ v@@VER@@ は status=% — 戻しても確認も送付もできず、凍結月なので作り直しもできない。GENERATED か CORRECTION_GENERATED の版を選び直すこと（退避側の版一覧はこのスクリプトを呼ぶ前に表示している）', coalesce(st, '(NULL)');
  END IF;
END $$;

CREATE TEMP TABLE restored_report ON COMMIT DROP AS
WITH src AS (
  SELECT * FROM @@ARCHIVE@@.monthly_tax_reports WHERE year_month='@@YM@@' AND version=@@VER@@
), ins AS (
  INSERT INTO monthly_tax_reports (year_month, version, status, generated_at, sent_at, operator_name,
                                   correction_reason, check_result_json, source_snapshot_hash, created_at,
                                   reviewed_at, reviewed_by, reviewed_zip_sha256)
  SELECT year_month, version, status, generated_at, sent_at, operator_name,
         correction_reason, check_result_json, source_snapshot_hash, created_at,
         NULL, NULL, NULL            -- レビューは public の行に対して改めて行う
  FROM src
  RETURNING id
)
SELECT (SELECT id FROM ins) AS new_id, (SELECT id FROM src) AS old_id;

INSERT INTO monthly_tax_report_files (report_id, file_type, file_name, content, created_at)
SELECT r.new_id, f.file_type, f.file_name, f.content, f.created_at
  FROM @@ARCHIVE@@.monthly_tax_report_files f
  JOIN restored_report r ON f.report_id = r.old_id;

DO $$
DECLARE n_src int; n_dst int; mism int;
BEGIN
  SELECT count(*) INTO n_src FROM @@ARCHIVE@@.monthly_tax_report_files f JOIN restored_report r ON f.report_id = r.old_id;
  SELECT count(*) INTO n_dst FROM monthly_tax_report_files f JOIN restored_report r ON f.report_id = r.new_id;
  SELECT count(*) INTO mism FROM (
      SELECT file_type, sha256(content) h FROM @@ARCHIVE@@.monthly_tax_report_files f JOIN restored_report r ON f.report_id = r.old_id
    ) a FULL JOIN (
      SELECT file_type, sha256(content) h FROM monthly_tax_report_files f JOIN restored_report r ON f.report_id = r.new_id
    ) b USING (file_type, h)
   WHERE a.file_type IS NULL OR b.file_type IS NULL;
  IF n_src = 0 OR n_src <> n_dst OR mism <> 0 THEN
    RAISE EXCEPTION '検証NG: ファイル数 archive % / public %、内容不一致 % 件 → 巻き戻す', n_src, n_dst, mism;
  END IF;
  RAISE NOTICE '復元OK: @@YM@@ v@@VER@@ ファイル % 本（sha256 一致）', n_dst;
END $$;

COMMIT;
