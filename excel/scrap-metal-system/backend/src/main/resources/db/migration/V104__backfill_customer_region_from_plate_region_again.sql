-- V47 の埋め合わせを、もう一度。**V47 の「これが最後」は外れていた。**
--
-- 🔴 V47 のファイル自身は直せない（適用済み移行を 1 文字でも書き換えると checksum 検証で
--    後端が起動しなくなる。`spring.flyway.validate-on-migrate` は既定の true のまま＝
--    application.properties に緩和設定は 1 行も無い、2026-09-18 実測）。
--    よって **V47 の誤りの訂正はここに置く** —— V47 の 14 行目「`ee9260d` 以降この形は
--    増えないので、これが最後の埋め合わせ」を読んだ人は、この移行まで読み進めること。
--
-- V47（2026-08）は「`ee9260d` 以降この形は増えない」と書いて 21 人を埋め戻した。
-- ところが穴は 1 つ残っていた:
--   `frontend/src/utils/newCustomerPayload.ts` が `region: ''` を直書きしており、
--   後端の `create()` / `toEntity()` は region ↔ plate_region をミラーしない。
--   ＝ 開単頁から新規登録された客は、今日まで `plate_region` だけが埋まり続けていた。
--
-- なぜ実害があるか（V47 と同じ）: 地名で検索する側が読むのは `region` のほう
--   （`CustomerService.advancedWrapper` の region eq / 一覧の「地域」列 / 並べ替え /
--    GET /customers/by-region / searchByRegionAndKeyword）。
--   車牌カードには地名が出ているのに、地名で絞ると出てこない。
--
-- 本番実測 2026-09-18（SSM 経由で SELECT。総顧客 9,711 人）:
--   該当 9 人 —— 横浜 3 / 相模 2 / 八王子 1 / 大宮 1 / 川崎 1 / 練馬 1
--   内訳: `region IS NULL` 0 人 / `region = ''` 9 人（全部が空文字）
--   ※ 参考: 両列に値が有って食い違う客が別に 62 人居るが、**それは本移行の対象外**。
--     どちらが正しいかを機械で決められないため触らない（報告のみ・別便の判断）。
--
-- 発生源の修正は同じ便で入れた（`newCustomerPayload.ts` を `plateRegionUpdate()` へ）。
-- 守衛 `newCustomerPayload.test.ts` が「2 列が同値で出る」を釘付けにしている。
-- ⚠️ それでも「これが最後」とは書かない —— V47 がそう書いて外した。
--
-- 安全性（V47 と同じ性質。改めて確認した）:
--   ・`region` は uk_customer_plate_full の構成列では**ない** → 一意制約に当たらない
--   ・表示は `plateRegion || region` の順なので、画面の見た目は 1 件も変わらない
--   ・`updated_at` は触らない（系側の埋め戻しで「最近直した客」の見え方を汚さない）
--   ・id も品名も直書きしない。条件式だけなので、行が違う環境では空振りするだけ
--   ・冪等: 走ったあと region は非空になるので 2 回目は 0 行
--   ・`DataInitializer` の埋め戻しは `isNull` ガードで動くが、ここは NULL へ**しない**
--     （空文字 → 地名）ので打ち消されない。起動 2 回で実測すること。

UPDATE customers
   SET region = plate_region
 WHERE COALESCE(plate_region, '') <> ''
   AND COALESCE(region, '')       =  '';
