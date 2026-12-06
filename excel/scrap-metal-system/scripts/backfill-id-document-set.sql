-- ════════════════════════════════════════════════════════════════════════
-- 旧 applyOcr が customers へ書いてしまった証件の値を、証件セット側へ複製する
--   裁定 1-3 / 58-2「両方に一份」・V96 の後始末 ・ 2026-09-16
-- ════════════════════════════════════════════════════════════════════════
--
-- 【何をするか】
--   V96 以前の applyOcr は、読み取った氏名を customers.name、住所を customers.address
--   へ書いていた。V96 で書き先を証件セット（customer_id_documents.id_*）へ移したので、
--   それ以前に反映された顧客は **証件セット側が空のまま** になっている。
--   → 顧客詳細の証件欄に何も出ない（読み取ったはずの内容が画面から消えている）。
--
-- 【なぜ「複製」であって「移動」ではないか】
--   裁定 1-3 / 58-2: 搬进証件侧的同时、主档那份**不动**。
--   customers 側を消すと、その顧客の住所欄が税理士 CSV から**黙って空になる**。
--   すでに提出した月との辻褄も合わなくなる。だから **COPY**。
--
-- 【安全性】
--   ・証件セット側が **すでに値を持っている行には触らない**（COALESCE ではなく
--     WHERE ... IS NULL で絞る）。新しく読み取った値を古い値で上書きしない。
--   ・冪等。2 回流しても 2 回目は 0 行。
--   ・OCR_APPLY の監査が在る顧客だけが対象（＝実際に反映を押した人だけ）。
--     監査が無い顧客の customers.address は「人が打った申告住所」なので、
--     証件セットへ複製してはいけない（申告を証件の顔にすることになる）。
--
-- 【使い方】STEP 1 → 2 → 3 の順に。STEP 1 と 3 は読むだけ。

\timing on

-- ─────────────────────────────────────────────────────────────
-- STEP 1: 対象を数える（書き込みなし）。この数を控えてから STEP 2 へ
-- ─────────────────────────────────────────────────────────────
SELECT
    count(*)                                                        AS "対象の写し行",
    count(*) FILTER (WHERE d.id_name IS NULL AND c.name IS NOT NULL)        AS "氏名を入れる",
    count(*) FILTER (WHERE d.id_address IS NULL AND c.address IS NOT NULL)  AS "住所を入れる",
    count(*) FILTER (WHERE d.id_birth_date IS NULL AND c.birth_date IS NOT NULL) AS "生年月日を入れる"
FROM customer_id_documents d
JOIN customers c ON c.id = d.customer_id
WHERE EXISTS (
    SELECT 1 FROM customer_id_document_audit a
    WHERE a.customer_id = d.customer_id
      AND a.action = 'OCR_APPLY'
      AND (a.document_side IS NULL OR a.document_side = d.side)
);

-- 陽性対照: そもそも OCR_APPLY の監査が何件あるか（0 なら STEP 2 は何もしない）
SELECT count(*) AS "OCR_APPLY の監査件数",
       count(DISTINCT customer_id) AS "反映された顧客数"
FROM customer_id_document_audit WHERE action = 'OCR_APPLY';

-- ─────────────────────────────────────────────────────────────
-- STEP 2: 複製する（ここだけが書き込み）
--   ⚠️ customers は 1 列も触らない
-- ─────────────────────────────────────────────────────────────
BEGIN;

UPDATE customer_id_documents d
SET id_name       = COALESCE(d.id_name,       c.name),
    id_address    = COALESCE(d.id_address,    c.address),
    id_birth_date = COALESCE(d.id_birth_date, c.birth_date)
FROM customers c
WHERE c.id = d.customer_id
  -- 反映を実際に押した顧客だけ
  AND EXISTS (
      SELECT 1 FROM customer_id_document_audit a
      WHERE a.customer_id = d.customer_id
        AND a.action = 'OCR_APPLY'
        AND (a.document_side IS NULL OR a.document_side = d.side)
  )
  -- 空の項目が 1 つ以上ある行だけ（＝冪等。2 回目は 0 行）
  AND (
      (d.id_name       IS NULL AND c.name       IS NOT NULL) OR
      (d.id_address    IS NULL AND c.address    IS NOT NULL) OR
      (d.id_birth_date IS NULL AND c.birth_date IS NOT NULL)
  );

-- ⚠️ ここで出る UPDATE の行数が STEP 1 の「対象の写し行」と食い違っていたら
--    COMMIT せずに ROLLBACK して報告すること
COMMIT;

-- ─────────────────────────────────────────────────────────────
-- STEP 3: 回読して確かめる（書き込みなし）
-- ─────────────────────────────────────────────────────────────
-- ① 複製された行（値そのものは出さない。入ったかどうかだけ）
SELECT d.customer_id,
       d.side,
       (d.id_name       IS NOT NULL) AS "氏名あり",
       (d.id_address    IS NOT NULL) AS "住所あり",
       (d.id_birth_date IS NOT NULL) AS "生年月日あり"
FROM customer_id_documents d
WHERE EXISTS (
    SELECT 1 FROM customer_id_document_audit a
    WHERE a.customer_id = d.customer_id AND a.action = 'OCR_APPLY')
ORDER BY d.customer_id, d.side;

-- ② 🔴 陰性対照: customers 側が 1 行も変わっていないこと
--    （複製であって移動ではない。ここが減っていたら税理士 CSV の住所欄が空になる）
SELECT count(*) AS "住所を持つ顧客（STEP 2 の前後で変わらないこと）"
FROM customers WHERE address IS NOT NULL AND address <> '';

-- ③ 冪等の確認: STEP 2 をもう一度流すと 0 行になるはず
--    （流さずに、下の SELECT が 0 であることで代用できる）
SELECT count(*) AS "まだ複製できる行（0 であること）"
FROM customer_id_documents d
JOIN customers c ON c.id = d.customer_id
WHERE EXISTS (
    SELECT 1 FROM customer_id_document_audit a
    WHERE a.customer_id = d.customer_id
      AND a.action = 'OCR_APPLY'
      AND (a.document_side IS NULL OR a.document_side = d.side))
  AND (
      (d.id_name       IS NULL AND c.name       IS NOT NULL) OR
      (d.id_address    IS NULL AND c.address    IS NOT NULL) OR
      (d.id_birth_date IS NULL AND c.birth_date IS NOT NULL)
  );
