-- V52: PIN の関所を「期限つきで一時停止」できるようにする（大王裁定 2026-08-22 夜）。
--
-- 大王「如果有一个全局设置可以一键停止 Pin 码验证的话，是不是也挺好的呢？」
-- 用途は主に検証 —— 複数の窓口が本番で動作確認するとき、画面を移るたびに
-- PIN を聞かれると作業にならない。
--
-- 🔴 <b>期限つきにするのが肝。</b> ただの ON/OFF だと「戻し忘れ」が起きたときに
-- 誰も気づかない —— 「PIN を聞かれない」状態は「さっき入れたばかり」と見分けがつかず、
-- 保護が消えたまま何日も走る。時刻で自動復帰させれば人の記憶に依存しない
-- （下書きの DRAFT_EPOCH や PIN の寿命と同じ考え方）。
--
-- 🔴 <b>停止スイッチ自体は PIN の内側に置く。</b> 方針画面 `/settings/pin-policy` は
-- `ALWAYS_PIN_PROTECTED` なので、停止するには一度 PIN を通す必要がある。
-- スイッチが関所の外にあったら、座った人が最初にそれを押すだけで関所は無意味になる。

ALTER TABLE pin_policy ADD COLUMN IF NOT EXISTS paused_until TIMESTAMP;
ALTER TABLE pin_policy ADD COLUMN IF NOT EXISTS paused_by    VARCHAR(100);
ALTER TABLE pin_policy ADD COLUMN IF NOT EXISTS paused_at    TIMESTAMP;

-- ⚠️ 時刻はアプリ側（JST の LocalDateTime）が書く。列に DEFAULT を付けない —
-- DB の now() は RDS のタイムゾーン（UTC）で、9 時間ずれた値が混ざる
-- （V51 の pin_set_at の回填で実際に踏んだ。全移行に 71 箇所ある既存の系統的問題）。

COMMENT ON COLUMN pin_policy.paused_until IS
  'この時刻までPIN関所を停止する。NULL または過去 = 稼働中。アプリ側(JST)が書く';
