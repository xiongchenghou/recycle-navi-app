-- 敏感画面の PIN（ナビ改修 Phase B）。role とは別問題を解く：
-- role =「誰が見てよいか」／PIN =「いま本人がそこに居るか」。
ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin_hash        VARCHAR(255);
ALTER TABLE operators ADD COLUMN IF NOT EXISTS pin_grace_hours INTEGER NOT NULL DEFAULT 24;

COMMENT ON COLUMN operators.pin_hash        IS 'BCrypt。平文で持たない。NULL = 未設定';
COMMENT ON COLUMN operators.pin_grace_hours IS '再入力までの時間。既定24・上限72（保存時と読み出し時の両方で検査）';
