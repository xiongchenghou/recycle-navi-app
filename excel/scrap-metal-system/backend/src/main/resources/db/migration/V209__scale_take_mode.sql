-- 秤の取り入れ方を残す（大秤データ活用 第 1・2 条〔仮番〕・大王 2026-11-10 問答卡）
--
-- 何が困っていたか:
--   取り入れは「安定・2 秒以内」の 1 通りしか無かったので、scale_takes はどう取ったかを持っていなかった。
--   車が降りた後に直前の安定値を入れる（第 1 条）・揺れている間に一番長く出ていた値を入れる（第 2 条）を足すと、
--   その行を安定の取り入れと見分けられなくなる。🔴 記録は取り方を偽らない（D 引継ぎ「STABLE と書かない」）。
--
-- 何を足すか:
--   take_mode  STABLE＝安定（今までの全部）／JUST_LEFT＝車が降りた後に取り入れ／UNSTABLE＝安定前に取り入れ。
--   既存の行は当時 STABLE しか在り得なかったので既定値のまま STABLE。埋め戻しは要らない。
--   定数の既定値つき ADD COLUMN は PostgreSQL 11 以降は表を書き換えない（本番 15）。
ALTER TABLE scale_takes ADD COLUMN take_mode VARCHAR(10) NOT NULL DEFAULT 'STABLE';
ALTER TABLE scale_takes ADD CONSTRAINT ck_scale_take_mode CHECK (take_mode IN ('STABLE', 'JUST_LEFT', 'UNSTABLE'));

COMMENT ON COLUMN scale_takes.take_mode IS
    '取り入れ方。STABLE＝安定した読数を／JUST_LEFT＝車が降りた後 60 秒以内に直前の安定値を／UNSTABLE＝揺れが続く間に一番長く出ていた値を';
