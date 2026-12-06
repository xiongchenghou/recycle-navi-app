-- V24: 価格アラートに「何の・どこの」を持たせる
--
-- これまで price_alerts は metal_type だけを持ち、競合スクレイパは
-- そこへリテラル 'COMPETITOR' を入れていた。品目名も競合名も
-- ログと通知には出していたが、行そのものには残していなかった。
-- 結果、ダッシュボードにはこう並ぶ:
--
--   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)
--   COMPETITOR ¥1,260 → ¥1,750  +490 (+38.9%)
--   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)
--
-- 何の値段が動いたのか、どこの店なのかが分からないので、
-- 見ても仕入値を変える判断ができない（オーナー「COMPETITOR が何か分からない」）。
-- 上下逆の行が並ぶのも、別々の品目・別々の店だから。
--
-- 既存行は品目が復元できないので NULL のまま残す（画面側で「品目不明」と出す）。
ALTER TABLE price_alerts ADD COLUMN IF NOT EXISTS product_name VARCHAR(120);
ALTER TABLE price_alerts ADD COLUMN IF NOT EXISTS source_name  VARCHAR(80);

COMMENT ON COLUMN price_alerts.product_name IS '対象品目名（自社名に寄せた後の名前。復元不能な旧行は NULL）';
COMMENT ON COLUMN price_alerts.source_name  IS '出どころ（競合店名 / 自社建値 など。旧行は NULL）';

-- 同じ日・同じ出どころ・同じ品目・同じ値動きを二重に出さない。
-- スクレイパが1日に複数回走ると同一内容が積まれ、画面が同じ行で埋まる。
CREATE UNIQUE INDEX IF NOT EXISTS uk_price_alert_daily
    ON price_alerts (alert_date, metal_type, source_name, product_name, old_price, new_price)
    WHERE product_name IS NOT NULL;
