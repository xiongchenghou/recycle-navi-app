-- 戻したまま内場が強制印刷したとき（ended_kind='PRINTED'）、PC がその時点で取り込んでいた外場の作業の位置（epoch・seq）。
-- 外場は自分の直し（戻された後）の位置と比べ、これより後の直しだけを「伝票に入っていない」と数える（T 実測 10-19 A・大王 10-19 問答卡 (1)）。
-- 仮番号（規則 A: 合流の瞬間に main の最大 +1）。既存の行・既存の応答の形は変えない（空＝PC が位置を送らなかった：外場は直した全部を数える）。
ALTER TABLE shared_work_field_returns
  ADD COLUMN printed_seen_epoch BIGINT CHECK(printed_seen_epoch IS NULL OR printed_seen_epoch BETWEEN 0 AND 9007199254740991),
  ADD COLUMN printed_seen_seq BIGINT CHECK(printed_seen_seq IS NULL OR printed_seen_seq BETWEEN 0 AND 9007199254740991),
  ADD CONSTRAINT ck_sw_field_return_printed_seen CHECK(
    (printed_seen_epoch IS NULL AND printed_seen_seq IS NULL)
    OR (printed_seen_epoch IS NOT NULL AND printed_seen_seq IS NOT NULL AND ended_kind='PRINTED'));
