-- ============================================================================
-- カウンター実機検証（2026-09-19〜20）で当窓が本番に作った行を消す
--
-- 大王の指示 2026-09-20:「现在就清」。
-- ⚠️ 本番の書き込みは Claude 側で実行できない（分類器が止める）ので、
--    大王が Session Manager から手で流す。
--
-- 🔴 消すのは<b>当窓が作った 4 枚と、当窓が作った顧客 1 人</b>だけ。
--    - 伝票 100019 / 100020 / 100021 / 100022（すべて Web 経由・テスト品名）
--    - 顧客 46562「大王本人（テスト客）」（4377・この検証で新規に生えた）
--
-- 🔴 <b>消さない物</b>（間違えると本物を壊す）:
--    - 伝票 100023（大王が自分で試した分。本人の申告により残す）
--    - 顧客 45204「小林」/ 44828「（株）橘建」/ 37529「田中」——<b>いずれも実在の既存客</b>
--    - Excel 経由の伝票（当日 106 件）——本物の商売
-- ============================================================================
--
-- 🔴 <b>本番で実測した数字（2026-09-20 15:5x）</b> —— ①で同じ数が出なければ流さない:
--    消す伝票 4 件: 100019(小林/98/¥1000) 100020(（株）橘建/87/¥1000)
--                   100021(小林/98/¥11990/PRINTED) 100022(大王本人/4377/¥1200)
--    顧客 46562「大王本人（テスト客）」: 車号 4377・取引 1 件・created_at 2026-09-20 15:06
--    46562 の他の伝票: 0 件（＝消しても他の単を巻き込まない）
--    大王の 100023: 在る（残す）
--    当日の Excel 由来の商売: <b>39 件</b>（消した後も 39 のままであること）
--
-- 表名は 15 個すべて本番で実在を確認済み（to_regclass）。
-- ============================================================================

-- ── ① まず読むだけ。数が合わなければ<b>先へ進まない</b> ─────────────────
--    期待: 4 行（100019/100020/100021/100022）、顧客は 45204・44828・46562 のみ
SELECT id, slip_no, transaction_date, customer_id, customer_name, plate_no,
       total_amount, status
  FROM slips
 WHERE slip_no IN (100019, 100020, 100021, 100022)
 ORDER BY slip_no;

--    期待: 1 行・name = 大王本人の氏名・total_transactions は小さい数
SELECT id, name, plate_no, plate_region, plate_class, plate_kana,
       total_transactions, total_amount, created_at
  FROM customers
 WHERE id = 46562;

--    🔴 陽性対照: この顧客に<b>他の伝票が無い</b>ことを確かめる。
--       0 でなければ実在の客に化けているので、顧客の削除は<b>やめる</b>
SELECT count(*) AS other_slips
  FROM slips
 WHERE customer_id = 46562
   AND slip_no NOT IN (100019, 100020, 100021, 100022);

-- ── ② ここから書き込み。①の数が合ってから流す ───────────────────────
BEGIN;

-- 法定台帳（親より先に。外部キーは無いが、順序を人が追えるように）
DELETE FROM slip_legal_ledger
 WHERE slip_no IN (100019, 100020, 100021, 100022);

-- 伝票の子（明細・監査・写真・印刷スナップショット）
DELETE FROM slip_items
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));
DELETE FROM slip_audit_log
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));
DELETE FROM slip_photos
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));
DELETE FROM slip_print_snapshots
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));
DELETE FROM print_tasks
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));

-- 出納帳（100021 は印刷済みだが「記入」は通していない。念のため）
DELETE FROM cash_ledger_entries
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));

-- 受付（セッション・署名・証件の預かり）
DELETE FROM counter_signatures
 WHERE session_id IN (SELECT id FROM counter_sessions
                       WHERE slip_id IN (SELECT id FROM slips
                                          WHERE slip_no IN (100019,100020,100021,100022)));
DELETE FROM counter_sessions
 WHERE slip_id IN (SELECT id FROM slips WHERE slip_no IN (100019,100020,100021,100022));

-- 伝票そのもの
DELETE FROM slips WHERE slip_no IN (100019, 100020, 100021, 100022);

-- 当窓が作った顧客と、その証件まわり
DELETE FROM customer_id_document_audit WHERE customer_id = 46562;
DELETE FROM customer_id_documents      WHERE customer_id = 46562;
DELETE FROM customer_id_scan_jobs      WHERE customer_id = 46562;
DELETE FROM customer_contacts          WHERE customer_id = 46562;
DELETE FROM customers                  WHERE id = 46562;

-- ── ③ 消し過ぎていないかを、COMMIT する<b>前に</b>確かめる ──────────────
--    期待: 0 / 0 / 1（100023 は残る）
SELECT count(*) AS should_be_0_slips     FROM slips  WHERE slip_no IN (100019,100020,100021,100022);
SELECT count(*) AS should_be_0_customer  FROM customers WHERE id = 46562;
SELECT count(*) AS should_be_1_daiou     FROM slips  WHERE slip_no = 100023;
--    🔴 陽性対照: Excel 由来の当日の商売が無傷か（当日 100 件超のはず）
SELECT count(*) AS excel_slips_today FROM slips
 WHERE transaction_date::date = DATE '2026-09-20' AND slip_no < 100000;

-- 上の 4 つが 0 / 0 / 1 / 100件超 なら:
COMMIT;
-- どれか 1 つでも違ったら:
-- ROLLBACK;
