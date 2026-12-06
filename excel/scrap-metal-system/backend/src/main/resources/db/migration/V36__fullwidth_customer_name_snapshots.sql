-- ============================================================================
-- V33 の抜け — 伝票側に控えてある顧客名も全角へ
-- ============================================================================
--
-- V33 は customers.name（マスタ）と slip_items.product_name（伝票の品名）を全角にしたが、
-- <<顧客名の控えを持つ他のテーブルを見落としていた>>。
-- 品名について「集計キーだから揃える」と判断したのに、同じ性質を持つ
-- 顧客名のスナップショットに同じ判断を適用していなかった。
--
-- 【V33 だけを出すと何が起きるか】
--     customers.name        （株）山田商店   全角（V33 で変換済み）
--     slips.customer_name   (株)山田商店     半角（手つかず）
--
--   - SlipMapper.aggregateTopCustomers は GROUP BY customer_name。
--     ダッシュボードの取引先ランキングで<<同じ会社が 2 行に割れる>>
--   - ShipmentMapper も GROUP BY customer_id, customer_name
--   - 検索は UPPER(customer_name) LIKE …（SlipMapper / ShipmentMapper / InvoiceMapper）。
--     マスタの表記で検索しても伝票が出てこない、逆も同じ
--
-- 【対象】実測（本番同構のミラー）
--     slips                4,144 / 35,378
--     cash_ledger_entries  1,229 /  9,914
--     purchase_payables / purchase_payments / shipments / invoices / slip_drafts  0 件
-- 0 件のテーブルも将来のために同じ処理を入れておく（実行コストは無視できる）。
-- customer_name を含む一意制約・一意インデックスは無いので、衝突は起きない（確認済み）。
--
-- 【変えないもの】
-- 金額・重量・日付・伝票番号は 1 つも触らない。記号の字形だけ。
-- customer_id は元から変えていないので、顧客との紐付けは影響を受けない。
-- ============================================================================

UPDATE slips               SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';
UPDATE cash_ledger_entries SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';
UPDATE purchase_payables   SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';
UPDATE purchase_payments   SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';
UPDATE shipments           SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';
UPDATE invoices            SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';
UPDATE slip_drafts         SET customer_name = translate(customer_name, '():', '（）：') WHERE customer_name ~ '[():]';

-- 旧名の履歴（顧客統合で残る）も揃える。ここが半角のままだと
-- 「昔の名前で探す」ができなくなる
UPDATE customer_former_identities
   SET former_name = translate(former_name, '():', '（）：')
 WHERE former_name ~ '[():]';
