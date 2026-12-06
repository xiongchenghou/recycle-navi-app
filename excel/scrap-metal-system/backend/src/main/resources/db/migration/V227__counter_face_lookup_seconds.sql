-- 顔で探す頁（大王 2026-11-23: 操作員が PC で始め、iPad の専用頁でお客様が「はじめる」を押した時だけ撮る）。
-- 有効な顔を合わせられないまま止めるまでの秒数。大王「20 秒・以后可调」＝会社設定の画面で 10〜60 秒に変えられる。
-- 番号は仮番（規則 A: 合流の直前に main の最大 +1 へ振り直す）
ALTER TABLE counter_face_settings ADD COLUMN lookup_align_seconds SMALLINT NOT NULL DEFAULT 20;
ALTER TABLE counter_face_settings ADD CONSTRAINT ck_counter_face_lookup_align_seconds
    CHECK (lookup_align_seconds BETWEEN 10 AND 60);
COMMENT ON COLUMN counter_face_settings.lookup_align_seconds IS
    '顔で探す頁で、有効な顔が写らないまま止めるまでの秒数（10〜60・既定 20）';
