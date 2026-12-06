-- 顔で探す頁の取景の輪を、iPad の前面カメラの側へ寄せる（大王 2026-11-24 草稿 Bxwm1jAHErUCgRZQD6ucdh「照这版做」）。
-- 横置きの iPad はカメラが左右の縁の中ほどにあり、輪が真ん中だとお客様の視線がカメラから外れて斜めの顔になる。
-- AUTO＝iPad の向きから左右を判じる（判じられなければ真ん中）／LEFT・RIGHT＝その側／TOP＝真ん中（カメラが上の縁の機種）。
-- 番号は仮番（規則 A: 合流の直前に main の最大 +1 へ振り直す）
ALTER TABLE counter_face_settings ADD COLUMN lookup_camera_side VARCHAR(8) NOT NULL DEFAULT 'AUTO';
ALTER TABLE counter_face_settings ADD CONSTRAINT ck_counter_face_lookup_camera_side
    CHECK (lookup_camera_side IN ('AUTO', 'LEFT', 'RIGHT', 'TOP'));
COMMENT ON COLUMN counter_face_settings.lookup_camera_side IS
    '顔で探す頁で、受付 iPad の前面カメラがどの縁にあるか（AUTO＝向きから判じる・LEFT・RIGHT・TOP）。取景の輪をその側へ寄せる';
