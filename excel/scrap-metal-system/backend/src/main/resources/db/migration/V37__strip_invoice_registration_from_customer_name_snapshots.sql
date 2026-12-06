-- ============================================================================
-- V35 の抜け — 伝票側に控えてある顧客名からも登録番号を外す
-- ============================================================================
--
-- V35 は customers.name（マスタ）から登録番号を抜いて専用列へ移した。
-- だが <<顧客名の控えを持つテーブルには番号が残ったまま>>。
--
-- 【V35 だけを出すと何が起きるか】
--     customers.name        （株）金澤紙業                    ← V35 で番号を外した
--     slips.customer_name   （株）金澤紙業（T1021001000498）  ← 手つかず
--
--   SlipMapper.aggregateTopCustomers は GROUP BY customer_name（2 箇所）。
--   V35 の後に入る伝票は番号なしの名前で控えられるので、
--   <<同じ会社が「番号つき」と「番号なし」の 2 行に割れる>>。
--   ダッシュボードの取引先ランキングが V35 を出した日を境に分裂する。
--   UPPER(customer_name) LIKE … の検索も、どちらの表記で探すかで結果が変わる。
--
-- 【対象】実測（本番同構のミラー、V32 時点）
--     slips                5,193 / 35,604
--     cash_ledger_entries  1,766 /  9,914
--
-- purchase_payables / purchase_payments / shipments / invoices / slip_drafts /
-- customer_former_identities は 0 件。V36 はこれらにも同じ処理を入れたが、
-- <<こちらは入れない>> — V36 が防ぐ「VBA が半角で送ってくる」は今後も起き続けるのに対し、
-- 番号つきの名前は V35 以降どこからも生まれない（画面に専用の入力欄がある）。
-- 起こり得ないことに備えたコードは、後から読む人に「起こり得る」と誤解させる。
--
-- 【外す条件 — 推測しない】
-- 番号を機械的に剥がすのではなく、<<剥がした結果がマスタに実在すること>>を条件にする:
--
--     剥がした名前 = customers.name  かつ  剥がした数字 = customers.invoice_registration
--
-- この形にすると、V35 が保留した分（14 桁の打ち間違い・車号衝突で更新できなかった行）が
-- 自動的に除外される — マスタ側にまだ番号が残っているので上の等式が成立しない。
-- 「マスタが番号を外せた顧客だけ、控えも外す」＝ 両者が必ず同じ形になる。
--
-- customer_id が NULL の控え（実測 105 件）も、名前と番号の一致だけで判定するので
-- 同じ規則で拾える。逆に、顧客名が改名されている控えは等式が成立せず<<触らない>>。
-- スナップショットの改名履歴は保たれる。
--
-- 【変えないもの】
-- 金額・重量・日付・伝票番号・customer_id は 1 つも触らない。記号の字形も触らない
-- （それは V36 の仕事で、先に流れている）。
-- ============================================================================

-- 剥がし方は V35 と同じ — 13 桁の連続数字を錨に、括弧・T・内部の空白ごと 1 かたまりで掴む。
-- V36 が先に記号を全角へ寄せているが、パターンは半角/全角の両方の括弧を受けるので
-- 順序に依存しない。

-- ── slips ───────────────────────────────────────────────────────────────
WITH src AS (
    SELECT id, customer_name AS nm,
           substring(customer_name from
               '[（(「]?[[:space:]]*[TＴ]?[[:space:]]*[0-9][0-9[:space:]]{11,18}[0-9][[:space:]]*[）)」]?'
           ) AS chunk
      FROM slips
     WHERE customer_name ~ '[0-9][0-9[:space:]]{11,18}[0-9]'
), cleaned AS (
    SELECT id,
           btrim(regexp_replace(replace(nm, chunk, ''), '[[:space:]]+$', '')) AS new_name,
           regexp_replace(chunk, '[^0-9]', '', 'g')                          AS digits
      FROM src
)
UPDATE slips s
   SET customer_name = c.new_name
  FROM cleaned c
 WHERE s.id = c.id
   AND length(c.digits) = 13
   AND c.new_name <> ''
   AND EXISTS (SELECT 1 FROM customers cu
                WHERE cu.name = c.new_name
                  AND cu.invoice_registration = 'T' || c.digits);

-- ── cash_ledger_entries ─────────────────────────────────────────────────
WITH src AS (
    SELECT id, customer_name AS nm,
           substring(customer_name from
               '[（(「]?[[:space:]]*[TＴ]?[[:space:]]*[0-9][0-9[:space:]]{11,18}[0-9][[:space:]]*[）)」]?'
           ) AS chunk
      FROM cash_ledger_entries
     WHERE customer_name ~ '[0-9][0-9[:space:]]{11,18}[0-9]'
), cleaned AS (
    SELECT id,
           btrim(regexp_replace(replace(nm, chunk, ''), '[[:space:]]+$', '')) AS new_name,
           regexp_replace(chunk, '[^0-9]', '', 'g')                          AS digits
      FROM src
)
UPDATE cash_ledger_entries e
   SET customer_name = c.new_name
  FROM cleaned c
 WHERE e.id = c.id
   AND length(c.digits) = 13
   AND c.new_name <> ''
   AND EXISTS (SELECT 1 FROM customers cu
                WHERE cu.name = c.new_name
                  AND cu.invoice_registration = 'T' || c.digits);
