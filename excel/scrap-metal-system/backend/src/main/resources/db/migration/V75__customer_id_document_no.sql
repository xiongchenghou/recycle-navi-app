-- V75: 証件番号を顧客マスタへ持つ。
--
-- 【大王裁定 2026-09-03】「写进主档且画面直接显示全号」
-- V74 は番号を customer_id_documents.doc_no にだけ置き、API は必ず伏せ字（●●●●1234）で
-- 返していた。大王の要求は「主档に持ち、画面には全号を出す」なので、
-- <b>用途の違う 2 つの列</b>として分ける:
--
--   customers.id_document_no        … 業務で使う確定値。画面へ<b>全号のまま</b>出す（この移行）
--   customer_id_documents.doc_no    … 写し 1 枚ごとの読み取り結果。状態・一覧の応答は
--                                     今までどおり伏せ字（この移行では 1 文字も触らない）
--
-- 列名は operator_profiles.id_document_no に合わせる。社員側と顧客側で同じものを
-- 別の名前で呼ぶと、探すときに片方を必ず取りこぼす。
--
-- 索引は付けない。番号で検索する画面は無く（探すのは車号と名前）、
-- 8,985 行の全表走査のほうが 1 行直すたびの索引書き込みより安い（V74 と同じ判断）。

ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_no VARCHAR(40);

COMMENT ON COLUMN customers.id_document_no IS
    '証件番号（全号）。**大王裁定 2026-09-03 により画面へ伏せずに表示する** — '
    '伏せ忘れではない。写し側の customer_id_documents.doc_no は従来どおり API が伏せて返す';
