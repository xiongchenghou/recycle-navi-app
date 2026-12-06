-- 便1 の最後の 1 ホップ: 証件で引き当てた結果を<b>PC が読める所</b>へ置く。
--
-- ## なぜこの列が要るのか
--
-- 便1 で「証件の氏名＋生年月日で控えを引く」判断（`CounterIdentityMatch`）と
-- 問い合わせ（`CounterIdentityService`）は書いた。テストも通っている。
-- ところが <b>呼ぶ人が一人も居なかった</b>（2026-09-20 実測: 参照するファイル 0 件）——
-- この仓库が繰り返している「作った層の隣へ渡す 1 ホップが落ちる」形そのもので、
-- 例外もテスト失敗も出ないまま、**機能が一度も起きていなかった**。
--
-- 引き当てが当たったときは `customer_id` を書けば PC の受付条に名前が出る。
-- 問題は<b>当たらなかったとき・複数当たったとき</b>で、
-- 置き場が無いと PC は「なぜ名前が出ないのか」を言えない
-- —— 黙って何も起きない画面は、この機能で一番作ってはいけない物。
--
-- ## 何を入れるか
--
-- `CounterIdentityMatch.Resolution` をそのまま JSON で。
--   {"outcome":"ONE|AMBIGUOUS|NOT_FOUND","customerId":43168,
--    "candidates":[123,456],"hints":[789],"reason":"氏名と生年月日で 1 件"}
--
-- ⚠️ <b>顧客の氏名そのものは入れない</b>。id だけ置き、名前は PC が
--    自分の権限で引く（設備資格の通路から顧客情報が漏れる道を作らない・裁定 B-12）。
--
-- ## 列 1 本で済ませる理由
--
-- outcome / customerId / candidates を別々の列にすると、
-- 「outcome は AMBIGUOUS なのに customerId が入っている」ような、
-- <b>組み合わせとして在り得ない状態</b>が表現できてしまう。
-- 1 つの判断の結果は 1 つの値として置く。

ALTER TABLE counter_sessions
    ADD COLUMN IF NOT EXISTS identity_resolution TEXT;

COMMENT ON COLUMN counter_sessions.identity_resolution IS
    '証件から控えを引き当てた結果（便1）。CounterIdentityMatch.Resolution の JSON。'
    'NULL = まだ引き当てていない（証件が読めていない・氏名か生年月日が欠けている）。'
    '⚠️ 顧客の氏名は入れない —— id だけ置き、名前は PC が自分の権限で引く';
