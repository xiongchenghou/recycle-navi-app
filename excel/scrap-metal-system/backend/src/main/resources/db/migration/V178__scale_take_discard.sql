-- 秤の取り入れの「未反映」（2.5 10-24・#1076「既知の限界」を補う・規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す）。
--
-- 後端が取り入れを認めて scale_takes に 1 行書いた後、返事を待つ間に画面が値を捨てることがある
-- （PC：手で直した・行を消した・リセット・退回／外場：鍵盤を閉じた・別の欄へ移った）。
-- そのとき画面が「捨てた」を返し、後端は行に印を付ける。行は消さない（取り入れを許した控えとして残す）。
--   discarded_at / discarded_by … 空＝欄に入った（または返しが届かなかった）。値あり＝画面が捨てた＝伝票には入っていない。
--
-- 一つの読数は一行、を「捨てていない行の中で一行」へ緩める —— 捨てた読数は同じ安定読数のまま取り直せる
-- （秤を下ろさずにもう一度 F9／↓）。捨てた行と取り直した行は同じ番号で並ぶ。
--
-- 【時刻列に DEFAULT を置かない】RDS の now() は UTC。アプリが JST を明示的に書く。

ALTER TABLE scale_takes ADD COLUMN discarded_at TIMESTAMP;
ALTER TABLE scale_takes ADD COLUMN discarded_by VARCHAR(64);
ALTER TABLE scale_takes ADD CONSTRAINT ck_scale_take_discard CHECK ((discarded_at IS NULL) = (discarded_by IS NULL));

DROP INDEX uk_scale_take_reading;
CREATE UNIQUE INDEX uk_scale_take_reading ON scale_takes (source, boot_id, reading_seq) WHERE discarded_at IS NULL;

COMMENT ON COLUMN scale_takes.discarded_at IS
    '画面が値を捨てた時刻（未反映）。空＝欄に入った。印の付いた行の値は伝票に入っていない';
