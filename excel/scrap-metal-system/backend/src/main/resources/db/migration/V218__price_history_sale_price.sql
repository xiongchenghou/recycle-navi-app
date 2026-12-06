-- 商品管理の調価履歴（大王 2026-11-20 問答卡③「售价的调价历史这次一起做」・D 稿 DdU9utkGeoVAS3aqJKKsxz）。〔仮番〕・規則 A で合流時に確定。
-- 売値（V171・税抜）の変更は今まで change_type='SALE_PRICE' の行に<b>文字だけ</b>（change_reason「売値: ¥X → 未設定」）で残り、
-- old_price/new_price には買値がそのまま入っていた。売値の調価履歴（回数・期初→期末・走勢）を数えるには数値が要るので列を足す。
-- 両方 NULL の SALE_PRICE 行＝読めなかった旧い行（売値は「変わった時だけ」書くので、新しい行で両方 NULL は起こらない）。
-- その行は「全部の変更」にだけ出し、売値の回数には入れない。
ALTER TABLE price_history ADD COLUMN old_sale_price DECIMAL(10,2);
ALTER TABLE price_history ADD COLUMN new_sale_price DECIMAL(10,2);

-- 旧い SALE_PRICE 行を書いた文の形（ProductService.saleLabel）だけを読む。読めない行は触らない。
UPDATE price_history ph
   SET old_sale_price = CASE WHEN m.v[1] = '未設定' THEN NULL ELSE substr(m.v[1], 2)::numeric END,
       new_sale_price = CASE WHEN m.v[2] = '未設定' THEN NULL ELSE substr(m.v[2], 2)::numeric END
  FROM (SELECT id, regexp_match(change_reason, '^売値: (未設定|¥[0-9]+(?:\.[0-9]+)?) → (未設定|¥[0-9]+(?:\.[0-9]+)?)$') AS v
          FROM price_history
         WHERE change_type = 'SALE_PRICE') m
 WHERE ph.id = m.id
   AND m.v IS NOT NULL
   AND NOT (m.v[1] = '未設定' AND m.v[2] = '未設定');

-- どこで直したか（D 稿の明細「方式」と +7 天復盤「商品管理から出た改価が過半か」を数えるため）。
-- 画面が送る値だけを入れる: BOARD=商品管理（盤面・右欄）／SELECTOR=開単の選品窓／GRID=価格表まとめて保存／
-- UNDO=8 秒の取り消し／COMPETITOR=競合価格の追随。それ以外・旧い行は NULL（RELATION/BATCH は change_type で分かる）。
ALTER TABLE price_history ADD COLUMN change_source VARCHAR(16);
