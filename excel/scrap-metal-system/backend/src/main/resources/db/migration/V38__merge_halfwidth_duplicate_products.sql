-- ============================================================================
-- V32 の直後に生えた半角の重複品目を統合する
-- ============================================================================
--
-- V32 が商品マスタを全角に揃えた直後（本番 14:00 デプロイ）、その日のうちに
-- <<半角の品名で 8 件の品目が自動作成された>>。本番実測:
--
--     id 1021 雑線(銅率:50%)        14:15  伝票 50038
--     id 1022 真鍮B(付物有)         14:21  伝票 50040
--     id 1023 真鍮A(付物無)         14:21  伝票 50040
--     id 1024 ステンレスA(付物無)    14:21  伝票 50040
--     id 1025 アルミガラA(付物無)    14:26  伝票 50041
--     id 1026 アルミガラB(付物有)    14:26  伝票 50041
--     id 1027 雑線(銅率:70%)        15:47  伝票 50051
--     id 1028 三本線(銅率:60%以上)   15:47  伝票 50051
--
-- 原因は SlipService.ensureProductExists が<<完全一致>>で探していたこと。
-- VBA 同期は半角のまま送ってくるので、全角に揃えたマスタに当たらず自動作成が走る。
-- 発生は bf0c07d / a18af84 で止めた（照合は記号の差を無視し、記録は正規化して保存）。
-- <<この移行は、止まるまでに生えた分の後始末>>。
--
-- 【残すほうの決め方 — V32 と規則を変えた】
-- V32 は「slip_items.product_name が一致する行数が多いほう」を残した。
-- <<今それをやると逆を選ぶ>>。マスタは V32 で全角になったのに伝票の控えは半角のままなので、
-- 半角の重複品目のほうが「一致する控え」を大量に持っている:
--
--     真鍮A（付物無）  id 34   … 控えの一致    0 件 / product_id 参照 1,277 行
--     真鍮A(付物無)    id 1023 … 控えの一致 4,231 件 / product_id 参照     2 行
--
-- 名前で数えると id 1023 が勝ち、<<分類も相場紐付けも回収率も持つ本物を消す>>ことになる。
-- そこで規則を明示的にする:
--   1. auto_created = false（レビュー済みの本物）を優先
--   2. 同じなら product_id で参照されている伝票行が多いほう
--   3. それも同じなら id の小さいほう
-- 実データでは 8 組すべて 1 だけで決着する（全角側は分類・相場・回収率つき、
-- 半角側は category='未分類'・紐付けなし）。
--
-- 【slip_items.product_id は当てにならない列である】
-- ミラー実測で 75,187 行中 42,563 行の product_id が<<存在しない id>>を指している
-- （804 / 2012 / 8449 … products の id 範囲は 1〜1028）。VBA 経路が Excel 側の
-- 品目コードをそのまま入れているため。だから 2 は補助的な基準にしかならず、
-- 1 を先に置いている。集計の実キーは product_name（控え）のほうである。
-- ※ この dangling は以前からあるもので、この移行では扱わない（別件）。
--
-- 【控えの品名は触らない】
-- 付け替えた 25 行の product_name は半角のままだが、V33 が全 25,827 行を
-- 全角へ揃えるので放っておけば残す側と一致する。ここで二重に触らない。
-- ============================================================================

CREATE TEMP TABLE v38_dup ON COMMIT DROP AS
WITH norm AS (
    SELECT p.id,
           coalesce(p.auto_created, false)     AS auto_created,
           translate(p.name, '():', '（）：')   AS normalized,
           (SELECT count(*) FROM slip_items si WHERE si.product_id = p.id) AS slip_rows
      FROM products p
)
SELECT normalized,
       (array_agg(id ORDER BY auto_created ASC, slip_rows DESC, id ASC))[1] AS keep_id,
       array_agg(id)                                                        AS all_ids
  FROM norm
 GROUP BY normalized
HAVING count(*) > 1;

-- ── 参照の付け替え ──────────────────────────────────────────────────────
-- products を参照する列は 7 つある。V32 は slip_items と price_history しか
-- 面倒を見ていなかったので、ここで全部書く（実測の該当件数を添える）。

UPDATE slip_items t SET product_id = d.keep_id                      -- 実測 25 行
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

UPDATE inventory_transactions t SET product_id = d.keep_id          -- 実測 12 行
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

UPDATE outbound_shipment_items t SET product_id = d.keep_id         -- 実測 1 行
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

UPDATE shipment_items t SET product_id = d.keep_id                  -- 実測 1 行
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

UPDATE inventory_snapshot_items t SET product_id = d.keep_id        -- 実測 0 行
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

-- price_history は products への FK が ON DELETE CASCADE。付け替えずに消すと
-- 価格の履歴ごと消える（V32 が同じ理由で先に付け替えている）
UPDATE price_history t SET product_id = d.keep_id                   -- 実測 0 行
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

-- favorite_products だけは UNIQUE(operator_id, product_id) があるので、
-- 「残すほうを既にお気に入りにしている担当者」の分は付け替えると衝突する。
-- 先に落としてから付け替える（実測 0 行。将来のための保険）
DELETE FROM favorite_products f
 USING v38_dup d
 WHERE f.product_id = ANY(d.all_ids)
   AND f.product_id <> d.keep_id
   AND EXISTS (SELECT 1 FROM favorite_products k
                WHERE k.operator_id = f.operator_id AND k.product_id = d.keep_id);

UPDATE favorite_products t SET product_id = d.keep_id
  FROM v38_dup d WHERE t.product_id = ANY(d.all_ids) AND t.product_id <> d.keep_id;

-- ── 重複を消す ──────────────────────────────────────────────────────────
DELETE FROM products p
 USING v38_dup d
 WHERE p.id = ANY(d.all_ids)
   AND p.id <> d.keep_id;
