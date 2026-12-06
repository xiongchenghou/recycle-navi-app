-- 基板A・基板B を注文システムの商品マスタへ開档する（官网からの移管）。
--
-- 経緯: この 2 品目は 2026-08-29 に官网側の移行 059 で public_catalog_items へ直接播種された
-- 「官网自営品目」で、注文システムの products には 1 行も無かった。そのため官网には出るのに
-- 官网価格センターの一覧には現れず、大王が価格を触れない状態だった（一覧の SQL は WHERE 句を
-- 持たず products を全行返すので、出てこない理由は「元データが無い」以外に有り得ない）。
-- 059 のコメント自身が「将来訂単側に内部品目「基板A/B」が立てば direct sync へ移管できる」と
-- 書いており、同日の作業記録も「订单系统侧内部品目「基板A/B」开档」を未実施として残している。
-- 大王 2026-08-29 裁定: 完全移管（以後は他 18 品目と同じく注文システムで一元管理）。
--
-- 【canonical_code を書かない理由】
-- V44 の規約は「id から一度だけ導く。名前からは作らない」で、
-- FlywayUpgradePathIntegrationTest.assertBackfilledIdentity が全行について
-- canonical_code = 'prod-' || lpad(id,5,'0') を断言している。ここでも規約に従い、
-- V44 の BEFORE INSERT トリガーに採番させる。
-- 官网側の紐付けは canonical_code ではなく<b>内部品名で照合する</b>（既存 18 項を繋いだ
-- 官网移行 032 と同じ方式: catalog_items.name_ja の完全一致）。よって環境ごとに id が
-- 違っても紐付けは書ける。
--
-- 【website_public_active を false で作る理由 — 順序の罠】
-- 官网の catalog-mirror は order_source_product_id で紐付け先を探す。橋渡し（官网側に
-- public_catalog_members の行を置く）より先にこちらが公開すると、既存タイルには当たらず
-- 'order-product-*' という別カードが新設され、以後どちらが本物か判別できなくなる。
-- 公開ONは橋渡しが本番に入ってから画面（官网価格センター）で行う。
-- website_sort_order 5・6 は V56 が官网実測から写したときに空いたままだったスロット。
--
-- 【単価が官网の公開価格と同額である理由】
-- 紐付いた瞬間に catalog-mirror が公開カードの価格を注文システムの値で上書きする。
-- 800 / 500 は 2026-08-29 に大王が藤沢・新栄通商に追随して決め、既に官网で公開している額。
-- ここを違う額にすると、移管しただけで対外価格が動く。
--
-- 【同名の行があれば作らない】
-- 伝票入力・VBA 同期は未知の品名を見ると products を自動作成する（ensureProductExists）。
-- 先に「基板A」が自動作成されていた環境で二重に生やさないためのガード。
--
-- 【空の products には入れない — DataInitializer を黙らせないため】
-- `DataInitializer.run()` は <b>products が 0 件のときだけ</b> 56 品目の初期シードを流す。
-- まっさらな DB では Flyway が先に走るので、ここで 2 行入れると件数が 2 になり、
-- <b>商品マスタの初期シードが丸ごとスキップされる</b>（実測: 統合テスト 4 クラスが
-- 「商品が 2 件しかない」状態で落ちた）。本番は既に 64 件あるので影響しないが、
-- 新規環境・CI・正式運用リセット後に商品マスタが空になる。
-- よって<b>既に商品がある DB にだけ</b>足す。まっさらな DB には DataInitializer が
-- 基板A・基板B ごと播く（同ファイル末尾に追加済み）。
-- V56 の「skip legacy website preselection on an empty product table」と同じ考え方。
--
-- ロールバック: DELETE FROM products WHERE name IN ('基板A','基板B');
--   （伝票が 1 枚でも切られた後は消さないこと。品目は is_active=false で止める）

INSERT INTO products (
    name, unit_price, unit, category, category_id,
    dust_rate, sort_order, price_direction, processing_fee,
    auto_created, is_active,
    website_public_active, website_display_name_ja, website_category, website_sort_order
)
SELECT '基板A', 800, 'kg', '雑品類',
       (SELECT id FROM product_categories WHERE name = '雑品類' ORDER BY id LIMIT 1),
       0, 58, '-', 0,
       FALSE, TRUE,
       FALSE, '基板A（パソコン・通信基板）', '基板類', 5
WHERE EXISTS (SELECT 1 FROM products)
  AND NOT EXISTS (SELECT 1 FROM products WHERE name = '基板A');

INSERT INTO products (
    name, unit_price, unit, category, category_id,
    dust_rate, sort_order, price_direction, processing_fee,
    auto_created, is_active,
    website_public_active, website_display_name_ja, website_category, website_sort_order
)
SELECT '基板B', 500, 'kg', '雑品類',
       (SELECT id FROM product_categories WHERE name = '雑品類' ORDER BY id LIMIT 1),
       0, 59, '-', 0,
       FALSE, TRUE,
       FALSE, '基板B（家電・電源基板）', '基板類', 6
WHERE EXISTS (SELECT 1 FROM products)
  AND NOT EXISTS (SELECT 1 FROM products WHERE name = '基板B');
