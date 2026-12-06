-- 品目マスタに無い売りの行でも在庫出荷を作れるようにし、作れずに抜けていた出荷を補う。
--
-- 経緯: 2026-09-07 以降、販売伝票の手打ち品名は品目を自動作成しない（product_id = NULL のまま）。
-- ところが在庫出荷の明細 outbound_shipment_items.product_id は NOT NULL のままで、
-- その行を含む販売伝票は出荷の作成だけが savepoint ごと失敗し、ログに残るだけだった
-- （本番 2026-10-22 No.101780 で発覚）。
--
-- 大王 2026-10-22 問答卡: ① 照记出货，不扣库存 ② 补上。
--   → 出荷明細は品名・重量・金額のまま載せる（product_id は NULL 可）。
--     在庫トランザクション（OUTBOUND）は品目のある行だけ —— どの品目の在庫も減らさない。
--     inventory_transactions.product_id は NOT NULL のまま（在庫を動かす行は必ず品目を持つ）。

ALTER TABLE outbound_shipment_items ALTER COLUMN product_id DROP NOT NULL;

-- 補填の対象: 作廃でない販売伝票 × 出荷が 1 件も無い × 品目の無い行を含む。
-- 伝票番号・id は書かない（開発ミラーと本番で違う）。条件だけで選ぶので、再実行しても
-- 2 回目は「出荷が無い」に当たらず何も入らない（幂等）。中身は InventoryService
-- .createOutboundFromSaleSlipInternal と同じ形（番号 OS-NNNNNN を最大から続けて採る）。
CREATE TEMP TABLE v170_targets ON COMMIT DROP AS
SELECT s.id AS slip_id,
       s.slip_no,
       s.transaction_date,
       s.customer_name,
       s.operator_name,
       s.total_net_weight,
       s.total_amount,
       COALESCE((SELECT MAX(CAST(SUBSTRING(o.shipment_no FROM 4) AS INTEGER))
                   FROM outbound_shipments o WHERE o.shipment_no LIKE 'OS-%'), 0)
         + ROW_NUMBER() OVER (ORDER BY s.slip_no, s.id) AS next_no
  FROM slips s
 WHERE s.slip_type = 'SALE'
   AND COALESCE(s.status, 'SAVED') <> 'VOID'
   AND NOT EXISTS (SELECT 1 FROM outbound_shipments o WHERE o.slip_id = s.id)
   AND EXISTS (SELECT 1 FROM slip_items i WHERE i.slip_id = s.id AND i.product_id IS NULL);

INSERT INTO outbound_shipments
       (shipment_no, shipment_date, buyer_name, operator_name, notes,
        total_weight, total_amount, slip_id, created_at)
SELECT 'OS-' || LPAD(t.next_no::text, 6, '0'),
       COALESCE(t.transaction_date::date, (now() AT TIME ZONE 'Asia/Tokyo')::date),
       LEFT(COALESCE(t.customer_name, ''), 100),
       LEFT(t.operator_name, 50),
       '伝票No.' || t.slip_no || ' からの自動作成（2026-10-22 補填）',
       COALESCE(t.total_net_weight, 0),
       COALESCE(t.total_amount, 0),
       t.slip_id,
       now() AT TIME ZONE 'Asia/Tokyo'
  FROM v170_targets t;

INSERT INTO outbound_shipment_items (shipment_id, product_id, product_name, weight, unit_price, amount)
SELECT o.id, i.product_id, LEFT(COALESCE(i.product_name, ''), 100),
       COALESCE(i.net_weight, 0), i.unit_price, i.amount
  FROM v170_targets t
  JOIN outbound_shipments o ON o.slip_id = t.slip_id
  JOIN slip_items i ON i.slip_id = t.slip_id
 ORDER BY o.id, i.line_no, i.id;

-- 品目のある行だけ在庫を減らす（同じ伝票に品目の有る行と無い行が混ざる場合）。
-- 時刻は伝票の取引時刻（transaction_date）にする: 在庫の基準日集計
-- （getSystemStockByProductAsOf・本日の出庫合計）は created_at で区切るので、移行の日付で
-- 入れると「取引日〜移行日」の期末棚卸がこの出庫を漏らし、本日の出庫に昔の分が混ざる。
INSERT INTO inventory_transactions
       (product_id, product_name, transaction_type, weight, outbound_shipment_id,
        operator_name, notes, created_at)
SELECT i.product_id, LEFT(COALESCE(i.product_name, ''), 100), 'OUTBOUND',
       COALESCE(i.net_weight, 0), o.id,
       LEFT(t.operator_name, 50),
       '販売 ' || o.shipment_no || ' → ' || COALESCE(t.customer_name, ''),
       COALESCE(t.transaction_date, now() AT TIME ZONE 'Asia/Tokyo')
  FROM v170_targets t
  JOIN outbound_shipments o ON o.slip_id = t.slip_id
  JOIN slip_items i ON i.slip_id = t.slip_id
 WHERE i.product_id IS NOT NULL
 ORDER BY o.id, i.line_no, i.id;
