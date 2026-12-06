-- 只読: 同じ人の証件（表面）が 2 件以上の「統合されていない顧客」に分かれて付いている組を並べる（大王 2026-09-29 問答卡）。
-- 受付で「候補が N 人います」（AMBIGUOUS）になり、保存が下書きへ回り続ける元。
-- 結果を見て、大王が画面の「顧客統合」で 1 組ずつまとめる（統合は取り消せない・理由必須。批量の統合スクリプトは作らない）。
--
-- 同じ人の判定: 証件の生年月日が同じ ＋ 証件の氏名（空白を除く）が同じ、または 同じ種類の証件番号が同じ。
-- テストの写し（is_test）は除く。法人の担当者の写し（contact_id あり）は除く。
-- ⚠️ 読むだけ（READ ONLY の取引で走らせ、最後は ROLLBACK）。個人情報（氏名）が出るので結果は手元だけで見る。

BEGIN READ ONLY;

WITH docs AS (
    SELECT d.customer_id,
           d.id_birth_date,
           regexp_replace(coalesce(d.id_name, ''), '[[:space:]　]+', '', 'g') AS name_key,
           nullif(d.doc_type, '')                                              AS doc_type,
           nullif(regexp_replace(coalesce(d.doc_no, ''), '[^0-9A-Za-z]', '', 'g'), '') AS doc_no
    FROM customer_id_documents d
    JOIN customers c ON c.id = d.customer_id
    WHERE d.side = 'FRONT'
      AND d.contact_id IS NULL
      AND c.merged_into_customer_id IS NULL
      AND coalesce(d.is_test, FALSE) = FALSE
),
by_name AS (
    SELECT array_agg(DISTINCT customer_id ORDER BY customer_id) AS ids
    FROM docs
    WHERE id_birth_date IS NOT NULL AND name_key <> ''
    GROUP BY id_birth_date, name_key
    HAVING count(DISTINCT customer_id) > 1
),
by_no AS (
    SELECT array_agg(DISTINCT customer_id ORDER BY customer_id) AS ids
    FROM docs
    WHERE doc_no IS NOT NULL AND doc_type IS NOT NULL
    GROUP BY doc_type, doc_no
    HAVING count(DISTINCT customer_id) > 1
),
grp AS (
    SELECT DISTINCT ids FROM (SELECT ids FROM by_name UNION ALL SELECT ids FROM by_no) u
),
numbered AS (
    SELECT row_number() OVER (ORDER BY ids) AS group_no, ids FROM grp
)
SELECT n.group_no                                          AS "組",
       c.id                                                AS "顧客番号",
       c.name                                              AS "氏名",
       c.plate_no                                          AS "車号",
       (SELECT count(*) FROM slips s
         WHERE s.customer_id = c.id AND s.status <> 'VOID') AS "伝票数",
       (SELECT max(s.transaction_date) FROM slips s
         WHERE s.customer_id = c.id AND s.status <> 'VOID') AS "最後の伝票日",
       c.created_at::date                                  AS "登録日"
FROM numbered n
JOIN customers c ON c.id = ANY (n.ids)
ORDER BY n.group_no, c.id;

ROLLBACK;
