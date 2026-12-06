-- V69: 工場の実物価格看板（本日価格ボード）に載る品目の標記。
--
-- 価格中心で改定した後、工場裏の実物看板（鉄・銅・アルミ…約9枠）を人手で
-- 更新する。そのとき「看板品目の現在価格 + 本日の変動」を A4 一枚で印刷する
-- ため、どの商品が看板に載っているかを商品マスタに標記する。
--
-- website_public_active（官网公開・V53）と同構造の別集合。官网とは無関係:
-- 看板は物理的に約9枠しか無く、官网公開集合とは顔ぶれが一致しない。
-- 品目の選定は画面（価格中心）で行う — 移行では seed しない
-- （開発ミラーと本番で品名が違うため、id・品名の直書きは禁止。既知の坑）。
--
-- signboard_sort_order は看板の枠順（NULL = 未指定・末尾）。官网公開順のような
-- 重複拒否はしない（印刷の並びが安定すればよく、重複しても実害が無い）。

ALTER TABLE products ADD COLUMN signboard_active BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE products ADD COLUMN signboard_sort_order INTEGER;

CREATE INDEX idx_products_signboard_active
    ON products (signboard_sort_order, id) WHERE signboard_active;
