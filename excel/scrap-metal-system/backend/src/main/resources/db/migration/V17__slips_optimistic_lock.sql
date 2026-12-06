-- V17: 伝票の楽観ロック（Web の同時編集による「後勝ち上書き」防止）
--
-- 背景: 2 人が同じ伝票を開いて編集すると、後から保存した側が相手の変更を
-- 無言で消していた（PUT /slips/{id} は最終書き込み勝ち、競合検知なし）。
-- MyBatis-Plus の @Version + OptimisticLockerInnerInterceptor で
-- UPDATE ... WHERE id = ? AND version = ? とし、0 行なら 409 を返す。
--
-- 既存行は DEFAULT 0 で初期化される（バックフィル不要）。
-- version を送らない古いクライアントや VBA 同期経路では
-- インターセプタが条件を付けないため、従来どおりの挙動になる（前方互換）。

ALTER TABLE slips ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0;
