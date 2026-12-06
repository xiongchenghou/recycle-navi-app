-- ============================================================================
-- 伝票明細に単位のスナップショットを持たせる（タイヤは「本」で数える）
-- ============================================================================
--
-- オーナー指摘（2026-08-07）: 通知にタイヤが「8.0kg」と出る。本来は「8 本」。
--
-- 単位は `products.unit` にしか無く（実測: kg 62 件 / 本 5 件＝すべてタイヤ）、
-- 伝票明細は単位を持っていなかったため、通知は全品目に kg を固定で付けていた。
--
-- 【なぜ生きた products を JOIN せずスナップショットするのか】
-- V12 で `slip_items.category` について学んだのと同じ話。生きたマスタに結合すると、
-- 品目を改名・統合した瞬間に**過去の伝票の表示が変わる**。
-- 通知は伝票アクションから何日も後に再送できるので、
-- 「そのとき何の単位で数えたか」は伝票側に凍らせておくのが正しい。
-- 書き込みは `SlipService.calculateAndBuildItem()`（category と同じ場所・同じ流儀）。
--
-- 【埋め戻しの範囲 — 名前で当てない】
-- 1) product_id が引ける行はマスタから確定的に取る（実測 46 行がタイヤ）
-- 2) product_id が無い行は **products.name の完全一致でのみ** 補う。
--    `products.name` は UNIQUE なので一致すれば一意に決まる。
--    ただし V32/V33 の全角統一より前に切った伝票は、控えの品名が半角のままで
--    一致しないことがある。その場合は NULL のまま残す — **推測で埋めない**。
-- NULL は「単位不明」であって「kg」ではない。表示側が kg へ落とす
--    （NotificationService。従来の見た目と同じになる）。

ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS unit VARCHAR(10);

-- 1) product_id から確定的に
UPDATE slip_items si
   SET unit = p.unit
  FROM products p
 WHERE si.product_id = p.id
   AND si.unit IS NULL
   AND p.unit IS NOT NULL;

-- 2) 1) で埋まらなかった行を、品名の完全一致だけで補う（name は UNIQUE なので一意）
--
--    <<product_id が「有る」行も対象にする>>。品目の統合（V32/V38）で参照先が消えており、
--    JOIN が外れて 1) を素通りする行が実測 183 件あった。うち品名が現マスタと
--    逐字一致するものは確実に救える。
--    残るのは「タイヤ12-13」「タイヤ（12-13インチ）」のような、統合前の古い表記で
--    現マスタに対応が無い行 — これは NULL のまま置く。**推測で埋めない**（表示は kg）。
UPDATE slip_items si
   SET unit = p.unit
  FROM products p
 WHERE si.unit IS NULL
   AND p.unit IS NOT NULL
   AND si.product_name = p.name;
