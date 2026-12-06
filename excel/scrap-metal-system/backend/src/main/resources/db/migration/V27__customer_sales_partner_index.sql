-- V27: 売り先（買い手）の索引だけを足す（F8-B2）
--
-- 【背景】
-- customers は 9000 件超あるが、売り先フラグ（V19 の is_sales_partner）が立っているのは数十件。
-- F8-B1 の売り先クイック選択と F8-B2 の「売り先ビュー」は、どちらもこの数十件を
-- 「最近取引した順」で引く。索引が無いと 9000 行の seq scan になる。
--
-- 【この DDL がすること】
-- 部分索引を 1 本足すだけ。行は 1 件も書き換えない。
--
-- 【行を触らない理由 — F8 の赤線】
-- 買い手名義なのに仕入として記録された伝票が 265 枚（¥5.55億）ある。これは Excel 時代に
-- 顧客名の表記ゆれで売買判定を取りこぼしたもので、V19 のコメントに経緯が残っている。
-- 業主の判断は「歴史データは書き換えない。売鉄記録ページ側が買い手判定で読む」。
-- したがってこのマイグレーションに UPDATE / DELETE は存在してはならない（V27MigrationTest が検査する）。

CREATE INDEX IF NOT EXISTS idx_customers_sales_partner_recent
    ON customers (last_transaction_at DESC NULLS LAST, total_transactions DESC NULLS LAST)
    WHERE is_sales_partner = TRUE AND merged_into_customer_id IS NULL;

COMMENT ON INDEX idx_customers_sales_partner_recent IS
    '売り先の最近取引順（F8-B1 クイック選択 / F8-B2 売り先ビュー）。統合済みは対象外';
