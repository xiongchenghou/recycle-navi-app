-- 客が iPad で「同意して送信」を押した記録（大王 2026-09-26 13:3x 問答卡・Q-20260924-05 ②）。
--
-- 「明確な同意」＝ 客が「同意して送信」を押し、<b>その時の同意文案の版と時刻をサーバが控えた</b>もの。
-- 署名の筆跡だけでは同意にならない。
--
-- 既存の consent_version は PC が受付を起こした時点の版で、iPad が実際に見せた文案の版ではない
-- （iPad は自分の前端に入っている文案を出す。iPad の前端が古いと食い違う）。
-- だから iPad が押した瞬間に自分の版を送り、ここへ控える。
--
-- ⚠️ DEFAULT を置かない（RDS は UTC。時刻はアプリが JST で書く）。
-- ⚠️ 既存行は NULL のまま（押した記録が無いものを「押した」と埋めない）。
ALTER TABLE counter_sessions
    ADD COLUMN consent_agreed_version VARCHAR(32),
    ADD COLUMN consent_agreed_at      TIMESTAMP;

-- 🔴 回填（総指揮 0・2026-09-26）: 配布の瞬間に<b>接客中で既に署名済み</b>（＝「同意して送信」を押した）なのに
-- 同意の時刻がまだ無い受付は、署名の時刻で控える。しないと、移行前に押した客の申告が配布直後の
-- 期限切れ・取消で捨てられる。版は NULL のまま（＝版不明 legacy。'legacy' のような文字を入れると、
-- 移行期が終わって「版が在ること」を条件にした日に、版があるふりをして通ってしまう）。
-- 触るのは 接客中（PENDING / IN_PROGRESS / SUSPENDED）・署名の行が在る・同意の時刻が無い 行だけ。
UPDATE counter_sessions s
   SET consent_agreed_at = sig.captured_at
  FROM counter_signatures sig
 WHERE sig.session_id = s.id
   AND s.status IN ('PENDING', 'IN_PROGRESS', 'SUSPENDED')
   AND s.consent_agreed_at IS NULL;
