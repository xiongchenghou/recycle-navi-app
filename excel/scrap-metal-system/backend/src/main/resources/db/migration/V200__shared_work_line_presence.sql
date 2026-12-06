-- 外場 ② 同時編集（11-09 設計稿 v3 §2・A 審済）: 「いまこの行を触っている」の札を借り（lease）から外す。
-- 札は版（version）・柵（fence）・作業の番号（seq）を一切動かさず、shared_work_events にも書かない —— 25 秒ごとの更新が
-- 相手の書き込みを VERSION_CONFLICT にしないため。全部 NULL 可（旧後端・旧端末はこの列を知らなくても壊れない）。
ALTER TABLE shared_work_lines
    ADD COLUMN presence_actor_kind TEXT,
    ADD COLUMN presence_actor_id_text TEXT,
    ADD COLUMN presence_device_key TEXT,
    ADD COLUMN presence_holder_ref TEXT,
    ADD COLUMN presence_expires_at_ms BIGINT;
ALTER TABLE shared_work_lines ADD CONSTRAINT shared_work_lines_presence_all_or_none CHECK(
    (presence_actor_kind IS NULL AND presence_actor_id_text IS NULL AND presence_device_key IS NULL AND presence_holder_ref IS NULL AND presence_expires_at_ms IS NULL)
 OR (presence_actor_kind IS NOT NULL AND presence_actor_id_text IS NOT NULL AND presence_device_key IS NOT NULL AND presence_holder_ref IS NOT NULL
     AND presence_expires_at_ms BETWEEN 0 AND 9007199254740991));
