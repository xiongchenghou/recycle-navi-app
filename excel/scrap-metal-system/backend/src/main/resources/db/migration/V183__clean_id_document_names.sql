-- 証件の氏名から枠線の縦棒・同じ行の生年月日を外す（2026-10-27 大王 問答卡「清理写し和档案，伝票先不动」）
--
-- 免許証は氏名と生年月日が同じ行で、枠線が「|」として読まれた。本番で
-- 「|氏名 平成XX年XX月XX日生」が写しの id_name と顧客の name に入っていた（10-27 只読実測: 写し 12・顧客 2）。
-- 口径は IdDocumentNameCleaner と同じ: 末尾の「…年…月…日生」と前後の区切り記号だけ外す。推測で埋めない。
--
-- 触らない物: ocr_json（読取の原文・控え）／受付の取込 intake／伝票・台帳・印刷快照（大王「伝票先不动」）。
-- 顧客の旧名は customer_former_identities へ残す（重複客の工作台と同じ形・時刻はアプリと同じ JST）。

CREATE TEMP TABLE v181_clean ON COMMIT DROP AS
SELECT kind, id, old_name,
       NULLIF(regexp_replace(regexp_replace(regexp_replace(btrim(old_name, E' \t\r\n　'),
           '[\s　|｜]*(明治|大正|昭和|平成|令和|[MTSHR]\.?)?[\s　]*(元|[0-9０-９]{1,4})[\s　]*年[\s　]*[0-9０-９]{1,2}[\s　]*月[\s　]*[0-9０-９]{1,2}[\s　]*日[\s　]*生?[\s　)）|｜]*$', ''),
           '^[\s　|｜¦│┃\[\]【】「」:：;；_＿]+', ''),
           '[\s　|｜¦│┃\[\]【】「」:：;；_＿]+$', ''), '') AS new_name
FROM (
    SELECT 'DOC' AS kind, id, id_name AS old_name FROM customer_id_documents
     WHERE id_name ~ '[|｜]' OR id_name ~ '年[\s　]*[0-9０-９]{1,2}[\s　]*月[\s　]*[0-9０-９]{1,2}[\s　]*日'
    UNION ALL
    SELECT 'CUSTOMER', id, name FROM customers
     WHERE name ~ '[|｜]' OR name ~ '年[\s　]*[0-9０-９]{1,2}[\s　]*月[\s　]*[0-9０-９]{1,2}[\s　]*日生'
) found;

-- 外した後が空・変化なしの行は触らない（読めなかった物を空にしない）
DELETE FROM v181_clean WHERE new_name IS NULL OR new_name = old_name;

-- 🔴 控え（1.0・A 審: 主档を書き換える移行は改める前の値を残す）。戻すときは:
--   UPDATE customer_id_documents d SET id_name = b.old_name FROM id_name_cleanup_20261027 b WHERE b.kind='DOC' AND d.id=b.row_id;
--   UPDATE customers u SET name = b.old_name FROM id_name_cleanup_20261027 b WHERE b.kind='CUSTOMER' AND u.id=b.row_id;
CREATE TABLE id_name_cleanup_20261027 (
    kind       VARCHAR(10)  NOT NULL,
    row_id     BIGINT       NOT NULL,
    old_name   TEXT         NOT NULL,
    new_name   TEXT         NOT NULL,
    cleaned_at TIMESTAMP    NOT NULL,
    PRIMARY KEY (kind, row_id)
);
COMMENT ON TABLE id_name_cleanup_20261027 IS '証件氏名の掃除（2026-10-27）で改める前の値の控え。戻し方は移行ファイルの注記';
INSERT INTO id_name_cleanup_20261027 (kind, row_id, old_name, new_name, cleaned_at)
SELECT kind, id, old_name, new_name, (now() AT TIME ZONE 'Asia/Tokyo') FROM v181_clean;

UPDATE customer_id_documents d SET id_name = c.new_name
  FROM v181_clean c WHERE c.kind = 'DOC' AND d.id = c.id;

INSERT INTO customer_former_identities (customer_id, former_name, source_customer_id, created_at)
SELECT c.id, c.old_name, c.id, (now() AT TIME ZONE 'Asia/Tokyo')
  FROM v181_clean c WHERE c.kind = 'CUSTOMER';

UPDATE customers u SET name = c.new_name, updated_at = (now() AT TIME ZONE 'Asia/Tokyo')
  FROM v181_clean c WHERE c.kind = 'CUSTOMER' AND u.id = c.id;
