-- OCR の声の行く末を使用統計へ足す（大王 2026-10-22「OCR 语音这一块能否跟踪分析…根据沉淀数据分析出改善点」）。
-- 規則 A の番号（1.0 が合流順を決定: #1044=V172 → 本 PR=V173）。
--
-- V159 の counter_ux_events は「どの頁に何秒いたか・どの釦を押したか」しか持たず、
-- 声が実際に鳴ったか・最後まで聞かせたか・端末に拒まれたかは記録されていなかった。
-- 新しい事象 VOICE を 1 つ足すだけ: 控件名＝「句.言語.結果」（例 p17.ja.cut）、dwell_ms＝鳴るまで／鳴った ms（任意）。
--
-- 🔴 客の資料は持たない（句の名前・言語・結果の列挙の掛け合わせだけ。Service の白名単）。
-- ⚠️ 行は 1 本も書かない。CHECK を広げるだけ（既存の 9 種は 1 つも落とさず書き写す）。
-- ⚠️ V159 の CHECK は列に名前無しで書いたので、名前は PostgreSQL の自動命名（counter_ux_events_event_type_check）。
--    名前を当て推量で落とし損ねると古い CHECK が残って VOICE が 1 件も入らない —— event_type を見る CHECK を全部落とす。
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
    'VALIDATION_BLOCK', 'TIMEOUT', 'CANCEL', 'VOICE'));
