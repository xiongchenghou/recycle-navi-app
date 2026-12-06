-- 受付 OCR 平板の接口の待ち時間を使用統計へ足す（無感監視 第 4 歩・裁定 302・大王 2026-11-20 問答卡）。
-- 規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 平板が叩いた接口 1 回 ＝ 事象 API 1 行: 控件名＝接口の名前（`api:confirm` 等・Service の白名単）、
-- dwell_ms＝平板が待った全体の ms、server_ms＝そのうち後端が処理した ms（応答頭 X-Server-Ms・旧い後端や
-- 読めなかった便は NULL）、http_status＝応答の状態（通信が切れて応答が無い便は 0）。
--
-- 🔴 客の資料は持たない（A5 の約束は変えない）: 送るのは接口の名前・ms・状態だけ。URL の問い合わせ（郵便番号など）・
--    本文・請求番号は送らないし、ここにも列を作らない。
-- ⚠️ 行は 1 本も書かない。既存の行は 2 列とも NULL のまま。
-- ⚠️ V159 の CHECK は列に名前無しで書いたので自動命名（V173 で作り直した名前も同じ）。名前を当て推量で落とし損ねると
--    古い CHECK が残って API が 1 件も入らない —— V173 と同じく event_type を見る CHECK を全部落としてから足す。
DO $$
DECLARE c record;
BEGIN
    FOR c IN SELECT conname FROM pg_constraint
             WHERE conrelid = 'counter_ux_events'::regclass AND contype = 'c'
               AND pg_get_constraintdef(oid) LIKE '%event_type%'
    LOOP
        EXECUTE format('ALTER TABLE counter_ux_events DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;
ALTER TABLE counter_ux_events ADD CONSTRAINT counter_ux_events_event_type_check CHECK (event_type IN (
    'PAGE_ENTER', 'PAGE_LEAVE', 'TAP', 'BACK', 'CALL_STAFF', 'FIELD_EDIT',
    'VALIDATION_BLOCK', 'TIMEOUT', 'CANCEL', 'VOICE', 'API'));

ALTER TABLE counter_ux_events
    ADD COLUMN server_ms   INTEGER  CHECK (server_ms IS NULL OR (server_ms >= 0 AND server_ms <= 600000)),
    ADD COLUMN http_status SMALLINT CHECK (http_status IS NULL OR (http_status >= 0 AND http_status <= 599));
