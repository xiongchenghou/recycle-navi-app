-- 売り伝票の「計上」を、印刷から切り離すための列。
--
-- ■ 何が問題だったか
-- 大王の言葉（2026-08-18）:「我可能只想打印，而不再次记账」「卖货时我还是需要这样的控制、
-- 我可能会任意时刻再次打印」。買い側は印刷（status）と記帳（cash_ledger_entries）が
-- **データの上で別々**なので、実行オプションでどちらか片方だけを選べる。
-- ところが売り側は実体表を持たず、「真帳に入ったか」が status に埋まっていた:
--
--   ShipmentMapper.NOT_FROM_DRAFT_SLIP … 「slips.status = 'SAVED' でない」＝売掛金の母数
--   SalesRecordMapper.SALE_PREDICATE   … VOID 以外は全部＝売鉄記録
--
-- つまり markAsPrinted が status を SAVED→PRINTED に動かした瞬間、印刷と計上が
-- **同時に起きる**。片方だけ選ぶ余地が構造的に無かった。この列がその受け皿になる。
--
-- ■ なぜ status に新しい値（SALE_CONFIRMED）を足さないのか
-- 本番に **販売なのに LEDGER_CONFIRMED の伝票が 2 枚**実在する
-- （39979 富士繫 ¥282,920 / 39991 大西金属 ¥154,500、いずれも 2026-03-13。
--  監査ログは CREATE のみ＝区分訂正ではなく、SALE ガード導入 `7503bc6` 前の残骸）。
-- ここで status を SALE_CONFIRMED へ寄せると、この 2 枚は
-- 「出納帳には行が在るのに、伝票は記帳状態でない」という**新しい分裂**になる。
-- 移行で古い誤りを埋めることになるので、status は一切動かさない。
-- 大王の裁定（2026-08-18）: この 2 枚は今回触らない・記録だけ。
--
-- 副産物として、状態機（assertTransition）/ markAsPrinted / cancelPrint / 作廃ガードを
-- 1 行も触らずに済む。「計上済か」は status ではなくこの列の NULL 判定で答える。
--
-- ■ 回填の範囲と根拠
-- 「いま既に真帳へ入っている売り伝票」＝ status が SAVED でも VOID でもないもの。
-- 本番実測 2026-08-18（SSM・ENV_LABEL=Web-Prod）:
--   販売伝票 630 枚 = 回填対象 628（PRINTED 626 + LEDGER_CONFIRMED 2）+ 下書き 1 + 作廃 1
-- 回填しないと、この 628 枚が一斉に「未計上」に落ちて売掛金と売鉄記録から消える。
--
-- 時刻は COALESCE(printed_at, created_at, transaction_date)。printed_at は markAsPrinted が
-- 入れる値で、まさに「真帳へ入った瞬間」なので第一候補。
-- ⚠️ **slips に updated_at 列は無い**（時刻列は transaction_date / printed_at /
-- ledger_confirmed_at / cancelled_at / created_at の 5 本だけ）。最初 updated_at を
-- 書いていて、本番へ出していたら Flyway が落ちて**後端が起動しなくなっていた**。
-- SELECT で予行してから気づいた（2026-08-18）。
-- 最後の受けは transaction_date — この表で唯一の NOT NULL な時刻列なので、
-- どの行でも必ず値が入る（created_at は nullable）。
--
-- ■ 触ってはいけないもの
-- epoch(2026-09-01) 前の**歴史救済** — `transaction_date < epoch AND c.is_sales_partner`
-- で売上に数えている 264 枚（本番実測）。これらは slip_type が **PURCHASE** のままなので
-- この UPDATE の WHERE に当たらない。売鉄記録側の述語でも、救済節にはこの列の条件を
-- **足さない**（足すと日高金属 ¥4.38 億が画面から消える）。
--
-- ■ 安全性
--   ・列を足すだけ。既存の列・行は書き換えない（status も updated_at も触らない）
--   ・冪等: `sale_confirmed_at IS NULL` 条件付きなので 2 回目は 0 行
--   ・id・伝票番号・品名の直書きなし。条件式だけなので、ミラーと本番で行が違っても空振りするだけ
--   ・DataInitializer の埋め戻しとは衝突しない（あれが打ち消すのは「NULL にする」変更で、
--     これは「値を入れる」変更）。起動を 2 回挟んで実測すること
--
-- ■ ミラー彩排（scrapmetaldb・2026-08-18 実測）
--   1 回目: ALTER TABLE / UPDATE 625 / CREATE INDEX
--   2 回目: UPDATE 0（＝冪等。列・索引は IF NOT EXISTS で skip）
--   回填後の内訳: PRINTED 623→全件計上済 / LEDGER_CONFIRMED 2→全件計上済 /
--                 VOID 1→未計上のまま（WHERE が正しく除外している）
--   時刻の出どころ: 625 件すべて printed_at と一致（fallback は 1 件も使われず）
--   ⚠️ ミラーは本番時点ではない（本番 630 枚に対しミラー 626 枚・下書き 0 枚）。
--      本番では回填 628・未計上 2（下書き 1 + 作廃 1）になる見込み。

ALTER TABLE slips ADD COLUMN IF NOT EXISTS sale_confirmed_at TIMESTAMP;

COMMENT ON COLUMN slips.sale_confirmed_at IS
  '売り伝票を売鉄記録・売掛金へ計上した日時。NULL = 未計上（印刷済みでも数えない）。買い側の ledger_confirmed_at と対。';

UPDATE slips
   SET sale_confirmed_at = COALESCE(printed_at, created_at, transaction_date)
 WHERE slip_type = 'SALE'
   AND COALESCE(status, 'SAVED') NOT IN ('SAVED', 'VOID')
   AND sale_confirmed_at IS NULL;

-- 「未計上のみ」の絞り込み用。未計上の行だけを持つ部分索引なので極めて小さい
-- （本番では回填直後 1 行）。全件走査に落ちると 3 万行超の slips を毎回舐めることになる。
CREATE INDEX IF NOT EXISTS idx_slips_sale_unconfirmed
    ON slips (transaction_date DESC)
 WHERE slip_type = 'SALE' AND sale_confirmed_at IS NULL;
