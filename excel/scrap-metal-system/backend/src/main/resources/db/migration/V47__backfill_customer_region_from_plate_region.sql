-- ナンバーの地名が「顧客管理の絞り込みから見えない」顧客の埋め合わせ。
--
-- customers にはナンバーの地名が 2 列ある（region / plate_region）。実測すると中身は同じ物で、
-- 両方に値があって食い違う顧客は 0 人。ところが
--   ・読み: 5 画面すべてが `plateRegion || region` の順
--   ・書き: 口によってバラバラ（`ee9260d` で 4 つのうち 3 つを両列書きへ揃えた）
-- だったため、plate_region にしか地名が無い顧客が残っている。
--
-- その顧客は `region` 列を見る 5 か所から漏れる:
--   顧客管理の「地域」絞り込み（CustomerService.advancedWrapper が region で eq）/
--   一覧の「地域」列 / 「地域」での並べ替え / GET /customers/by-region / searchByRegionAndKeyword
-- 車牌カードには地名が出ているのに表からは消える、という状態だった。
--
-- 本番実測 21 人（統括窓が SELECT）。`ee9260d` 以降この形は増えないので、これが最後の埋め合わせ。
--
-- 安全性:
--   ・両列に値があって食い違う顧客は 0 人 → 画面の表示は 1 件も変わらない（表示は plateRegion 優先）
--   ・`region` は uk_customer_plate_full の構成列では**ない** → 一意制約に当たらない
--   ・`updated_at` は触らない。これは利用者の編集ではなく系側の埋め戻しで、
--     更新日時を汚すと「最近直した客」の見え方が狂う
--   ・id 直書きなし。条件式だけなので、ミラーと本番で行が違っても空振りするだけ
--   ・冪等: 走ったあと region は非空になるので 2 回目は 0 行
--
-- ミラー彩排（scrapmetaldb_fc）: 1 回目 UPDATE 22 / 2 回目 UPDATE 0。
--   湘南 33→44 / 相模 43→47 / 横浜 20→24 / 練馬 4→5 / 品川 1→2 / 多摩 1→2、合計 117→139。
--   他の地名は 1 件も動かず、取り残し 0。真ブラウザでも絞り込みの件数が 33→44 になることを確認。

UPDATE customers
   SET region = plate_region
 WHERE COALESCE(plate_region, '') <> ''
   AND COALESCE(region, '')       =  '';
