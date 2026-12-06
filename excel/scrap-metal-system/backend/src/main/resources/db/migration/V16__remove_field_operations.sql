-- ============================================================
-- V16: 現場計量（計量カード/一括精算）の撤去 + FIELD_OPERATOR の退役（F6）
--
-- なぜ撤去するか:
--   計量カードは「秤と伝票の間の情報が揃わない空白」を埋めるつもりで作ったが、
--   業主確認の結果、伝票入力画面そのものがその空白を既に埋めていた —
--   総重量から先に入れ、車号で新規客判定、客が屋内に入ってから名前を確定し、
--   ナンバー詳細を後から補記して顧客マスタへ書き戻す、という流れが全部できる。
--   カードは同じ仕事を「カード作成 → 精算」の二段に分けるだけの余計な中間層だった。
--   本番実績も 0 件（weighing_cards / settlement_batches とも 1 行もない）。
--   7行超えの取引（全体の約4%）は Excel 時代から手作業で2枚目を切って解決してきた。
--
-- 削除対象:
--   weighing_cards / weighing_card_lines / settlement_batches の3テーブルと
--   slips.settlement_batch_id / print_tasks.settlement_batch_id の2列。
--   ⚠️ 本番データが 0 件であることを確認済み（2026-07-31 の本番コピーで検証）。
--   印刷スナップショット系（slip_print_snapshots / print_logs / print_tasks）は
--   通常伝票の印刷が使い続けるため残す。
--
-- FIELD_OPERATOR の退役:
--   現場計量の撤去でこのロールの存在理由が消える。該当アカウント
--   （室外操作員A/B/C = op4/op5/op6）は一度も使われた形跡がなく、無効化する。
--   行は消さない（監査のため）。
-- ============================================================

-- 依存列から先に削除（FK は無いが論理参照のため順序を明示）
ALTER TABLE slips DROP COLUMN IF EXISTS settlement_batch_id;
ALTER TABLE print_tasks DROP COLUMN IF EXISTS settlement_batch_id;

DROP TABLE IF EXISTS weighing_card_lines;
DROP TABLE IF EXISTS weighing_cards;
DROP TABLE IF EXISTS settlement_batches;

-- FIELD_OPERATOR アカウントの無効化（行は残す）
UPDATE operators SET active = FALSE WHERE role = 'FIELD_OPERATOR';
