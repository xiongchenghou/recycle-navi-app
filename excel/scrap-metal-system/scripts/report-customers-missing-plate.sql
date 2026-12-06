-- Q-29（大王 2026-10-08）: 档案の車号（customers.plate_no）が空なのに、その客の伝票には車号がある客の一覧。【読むだけ・何も書かない】
-- 回填（UPDATE）は大王が内容を見て承認してから、別の手順で行う（本番への書き込みは大王本人か、大王が明示授権した窓だけ）。
-- 使い方: 本番の読み取り専用接続で実行し、結果をそのまま報告する。このファイルは SELECT しか持たない。
--
-- ① 客ごとの要約（最近の伝票の車号・使われた車号の数）。「複数車」は人が選ぶ必要がある客
WITH blank AS (
  SELECT id, name, customer_kind, created_at FROM customers
   WHERE merged_into_customer_id IS NULL AND COALESCE(is_test, false) = false
     AND (plate_no IS NULL OR plate_no = '')
), plates AS (
  SELECT s.customer_id, s.plate_no, COUNT(*) AS slips, MAX(s.transaction_date) AS last_at
    FROM slips s JOIN blank b ON b.id = s.customer_id
   WHERE COALESCE(s.status, 'SAVED') != 'VOID' AND s.plate_no IS NOT NULL AND s.plate_no <> '' AND s.plate_no <> '0'
   GROUP BY s.customer_id, s.plate_no
)
SELECT b.id AS customer_id, b.name, b.customer_kind, b.created_at::date AS created_on,
       COUNT(p.plate_no) AS distinct_plates,
       (ARRAY_AGG(p.plate_no ORDER BY p.last_at DESC))[1] AS latest_plate,
       STRING_AGG(p.plate_no || '(' || p.slips || '枚)', ' / ' ORDER BY p.last_at DESC) AS plates
  FROM blank b JOIN plates p ON p.customer_id = b.id
 GROUP BY b.id, b.name, b.customer_kind, b.created_at
 ORDER BY distinct_plates DESC, b.id;

-- ② 伝票の明細（100791 を含むか確認する用）。档案の車号が空の客の伝票で、車号が入っているもの
SELECT s.slip_no, s.id AS slip_id, s.transaction_date, s.customer_id, c.name AS customer_name, s.plate_no AS slip_plate_no
  FROM slips s JOIN customers c ON c.id = s.customer_id
 WHERE c.merged_into_customer_id IS NULL AND COALESCE(c.is_test, false) = false
   AND (c.plate_no IS NULL OR c.plate_no = '')
   AND COALESCE(s.status, 'SAVED') != 'VOID' AND s.plate_no IS NOT NULL AND s.plate_no <> '' AND s.plate_no <> '0'
 ORDER BY s.transaction_date DESC;
