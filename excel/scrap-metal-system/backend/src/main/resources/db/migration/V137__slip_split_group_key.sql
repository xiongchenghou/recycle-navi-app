-- 拆单（把一张未保存の単を同じ客の複数張に分ける）の束の印（Q-20261007-10・大王 2026-10-08 の暫缓項解禁）。
--
-- 🔴 仮番号（V138）: 番号は規則 A に従い「main へ合流するその日の最大 +1」で振り直す（V137 は 1.1 が仮取り）。
--
-- slips.split_group_key: 拆単で出来た伝票の束の鍵（UUID）。同じ鍵の未作廃の伝票が 1 つの束＝1 回の取引。
--   普通の伝票・7 行続単（continuation_of_slip_id）は NULL のまま。束の合計は保存せず、読む側が slips から足す
--   （保存すると成員の加入・作廃・金額訂正のたびに同期が要り、漏れると法定判断が静かに狂う）。
-- slip_legal_ledger.split_group_key: 台帳行が持つ鍵の不変の控え。台帳の 1 万円判断が束合計で読む（JUDGMENT_AMOUNT_SQL）。
--   成員は「束に入るだけで、束を替えられない」（顧客・種別の変更は後端が 409）ので、控えは一度書いたら動かない。
ALTER TABLE slips ADD COLUMN IF NOT EXISTS split_group_key UUID;
CREATE INDEX IF NOT EXISTS idx_slips_split_group_key ON slips (split_group_key) WHERE split_group_key IS NOT NULL;
ALTER TABLE slip_legal_ledger ADD COLUMN IF NOT EXISTS split_group_key UUID;
