-- V231（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 大秤の読数ごとに「その時に秤の上にいた車のナンバー」を文字で残す（大王 2026-11-24 問答卡・草稿 78dawSjLxcew6WnnajdEfM）
--
-- 【なぜ別の表】scale_history_events は値と時刻を trigger で書き換えられない（V198）。
--   ナンバーは読数より後に決まる（カメラの読み取りは秤の安定より遅れ、読み取りの開関が閉じている間は「待読」のまま）ので
--   読数の行には書かず、1 読数 1 行のこの表へ後から書く。読数を日付で消すと一緒に消える（ON DELETE CASCADE）。
--
-- 【誰が決めるか】ナンバーの判定は車牌の窓（yard）の scaleAt が唯一の口径。ここはその答えを写すだけで、判定し直さない。
--   写真は裁定 319 で 7 日だけ。ここは文字だけで、読数と同じく期限なしで残す（大王「跟称重记录一样一直留」）。
--
-- 【state】SOLID＝2 台一致・四要素揃い ／ WEAK＝読めたが弱い ／ UNPLATED＝最後の進場は読み終えたが板が無い（叉車・台車など）
--          UNREAD＝まだ読んでいない・開関が閉じている（「待読」・後でもう一度聞く・杂项に数えない）
--          AMBIGUOUS＝2 台の読みが違う ／ NONE＝秤の前後に進場が無い
-- 【顧客】ここに顧客は持たない。ナンバー ≠ 顧客（裁定 254）

CREATE TABLE scale_history_plates (
    event_id      BIGINT      PRIMARY KEY REFERENCES scale_history_events (id) ON DELETE CASCADE,
    state         VARCHAR(10) NOT NULL CHECK (state IN ('SOLID', 'WEAK', 'UNPLATED', 'UNREAD', 'AMBIGUOUS', 'NONE')),
    plate_no      VARCHAR(4),
    plate_region  VARCHAR(20),
    plate_class   VARCHAR(4),
    plate_kana    VARCHAR(2),
    full_read     BOOLEAN     NOT NULL DEFAULT FALSE,
    cameras       SMALLINT,
    vehicle_type  VARCHAR(20),
    yard_event_id BIGINT,
    checked_at    TIMESTAMP   NOT NULL,
    attempts      INTEGER     NOT NULL DEFAULT 1
);

-- 「この 4 桁の車はいつ秤に乗ったか」を引く
CREATE INDEX idx_scale_history_plates_no ON scale_history_plates (plate_no) WHERE plate_no IS NOT NULL;
-- 「待読」をもう一度聞く
CREATE INDEX idx_scale_history_plates_unread ON scale_history_plates (checked_at) WHERE state = 'UNREAD';
