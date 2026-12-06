-- ============================================================================
-- 顧客名に書き込まれていたインボイス登録番号を、専用の列へ移す
-- ============================================================================
--
-- オーナー承認（2026-08-07）。
--
-- 【現状】
-- 913 件の顧客名に適格請求書発行事業者登録番号（T + 13 桁）が混入していた:
--     （株）金澤紙業（T1021001000498）
-- customers.invoice_registration という専用の列があるのに <<8,931 件すべて空>>。
-- 記録する場所が画面に出ていないので、名前欄へ書くしかなかったと見られる。
--
-- 【なぜ直すか】
-- 番号は支払明細書に必要（インボイス制度では、買手が作る仕入明細書に
-- <<売手の登録番号>>を記載する）。今は名前の一部として偶然印字されているだけで、
-- - 顧客検索で番号がノイズになる
-- - 名前で名寄せするときに同じ会社が別物に見える
-- - 番号だけを機械で取り出せない（税務の突合ができない）
-- この移行と同時に PDF 側を直し、番号は独立した行として印字する。
--
-- 【書き方が 4 通りに割れていた】
--     （T1021001000498）    素直な形            804 件
--     （T 8030001140173 ）  空白や Tab 混じり    100 件
--     （7021002056542）     T が無い              5 件
--     T4010602029812        括弧が無い / 「」/ 全角Ｔ  7 件
-- そこで <<13 桁の連続数字を錨にして>> 掴む。括弧・T・内部の空白ごと 1 かたまりとして
-- 取り除き、数字だけを残して T を付け直す。
-- 会社名に 13 桁の数字が現れることはまず無いので、これが最も外れにくい。
--
-- 【触らないもの】
-- 数字が 14 桁ある 3 件は 1 桁多い打ち間違いで、どの桁が余分か機械では決められない:
--     （有）イナバ工業（T10210020346911）
--     ワイ・エス販売（株）（T70800010055707）
--     SAITOKOGYO（T15021001085791）
-- <<推測せず名前に残す>>。画面で番号を入れ直したときに名前から消えるべきだが、
-- それは人が見て直す作業なので、ここではしない。
--
-- 検証: ローカル実 DB で 913 件すべてが 13 桁で抽出でき、
-- <<名前が空になる行は 0 件>>であることを確認済み。
-- ============================================================================

-- 番号のかたまりを掴んで、番号と「掃除後の名前」を作る
WITH extracted AS (
    SELECT id,
           name,
           plate_region, plate_class, plate_kana, plate_no,
           substring(name from
               '[（(「]?[[:space:]]*[TＴ]?[[:space:]]*[0-9][0-9[:space:]]{11,18}[0-9][[:space:]]*[）)」]?'
           ) AS chunk
      FROM customers
     WHERE name ~ '[0-9][0-9[:space:]]{11,18}[0-9]'
       AND coalesce(invoice_registration, '') = ''
), cleaned AS (
    SELECT id, name, plate_region, plate_class, plate_kana, plate_no,
           regexp_replace(chunk, '[^0-9]', '', 'g')                            AS digits,
           btrim(regexp_replace(replace(name, chunk, ''), '[[:space:]]+$', '')) AS new_name
      FROM extracted
), eligible AS (
    SELECT *,
           -- 一意インデックスは車号がある行にだけ効く
           (coalesce(plate_no,'') <> '') AS plate_scoped
      FROM cleaned
     WHERE length(digits) = 13     -- 14 桁（打ち間違い）は保留
       AND new_name <> ''          -- 名前が消えるなら触らない
), deduped AS (
    -- <<同じバッチの中でぶつかる分>>を落とす。番号を外すと
    -- 「同じ会社が番号違いで 2 行」だったものが同名・同車号になる。
    -- 既存行との衝突（下の NOT EXISTS）だけ見ても、この batch 内の衝突は防げない
    -- — 実際これで 2 度落とした。車号がある行だけ 1 行に絞る。
    SELECT *,
           CASE WHEN plate_scoped
                THEN ROW_NUMBER() OVER (
                       PARTITION BY new_name,
                                    coalesce(plate_region,''), coalesce(plate_class,''),
                                    coalesce(plate_kana,''),   coalesce(plate_no,'')
                       ORDER BY id)
                ELSE 1 END AS rn
      FROM eligible
)
UPDATE customers c
   SET invoice_registration = 'T' || d.digits,
       name                 = d.new_name
  FROM deduped d
 WHERE c.id = d.id
   AND d.rn = 1
   -- 番号を外すと「番号なしで既に居る同じ会社」と同名・同車号になる行がある。
   -- customers の一意インデックス uk_customer_plate_full
   --   (plate_region, plate_class, plate_kana, plate_no, name) WHERE plate_no が空でない
   -- に当たって移行ごと落ちる（V33 でも同じ形を踏んだ。制約ではなくインデックスなので
   -- pg_constraint には出てこない）。
   --
   -- <<顧客の統合はここでやらない>> — CustomerMergeService（監査つき）の仕事で、
   -- 移行に手書きすると統計キャッシュやイベント履歴の整合を自前で見ることになる。
   -- 残った分は名前に番号を持ったままになる。画面の統合機能で寄せてから拾い直す。
   AND NOT (
       d.plate_scoped AND EXISTS (
           SELECT 1 FROM customers o
            WHERE o.id <> c.id
              AND o.name = d.new_name
              AND coalesce(o.plate_region,'') = coalesce(d.plate_region,'')
              AND coalesce(o.plate_class,'')  = coalesce(d.plate_class,'')
              AND coalesce(o.plate_kana,'')   = coalesce(d.plate_kana,'')
              AND coalesce(o.plate_no,'')     = coalesce(d.plate_no,'')
       )
   );
