-- ============================================================================
-- V95 : カウンターで客が「係員を呼ぶ」を押せるようにする
--
-- 裁定 B-9:「客側の出口は『私ではありません』と『係員を呼ぶ』の 2 つ。
--   平板に『入力しない』『あとで』は置かない」。
-- 便 2/3 では前者しか実装していなかった —— <b>詰まる確率が高いほうに出口が無い</b>
-- 形（氏名住所が違う・電話が打てない・署名が書けない）。
--
-- <h2>🔴 なぜ列が要るか</h2>
-- いま iPad → PC の合図を載せられる列が 1 つも無い。
-- `display_json` は PC→iPad、`submitted_json` は書いた瞬間に受付が終わる。
-- 画面だけ「呼んでいます」と出して PC が何も知らない形は<b>画面上の嘘</b>
-- （`degrade-silently-is-a-lie-on-screen`）。
--
-- ⚠️ DB DEFAULT を置かない（本番 RDS は UTC・ローカル PG は JST）。値はアプリが JST で書く。
-- ⚠️ `counter_sessions` は<b>消える側</b>（reset で落ちる）。列を足すだけなので分類は変わらない。
-- ============================================================================

ALTER TABLE counter_sessions
    ADD COLUMN help_requested_at TIMESTAMP;

COMMENT ON COLUMN counter_sessions.help_requested_at IS
    '客が「係員を呼ぶ」を押した時刻（裁定 B-9）。係員が対応したら NULL へ戻す。NULL = 呼ばれていない';

-- 受付条は 1.5 秒ごとに 1 件ずつ引くので索引は要らないが、
-- 「いま呼ばれている受付が在るか」を将来ダッシュボードで数えるとき用に部分索引を置く
CREATE INDEX idx_counter_session_help
    ON counter_sessions (help_requested_at)
    WHERE help_requested_at IS NOT NULL;
