-- V239（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 大秤の重さの動き（車が載ってから降りるまで・大王 2026-12-21 問答卡「照草稿做」・草稿 JXVwame 第 2 段）
--
-- 【なぜ別の表】scale_history_events は「止まった値」だけで、載り方・降り方は残っていない。一度の乗り降りに 1 行。
--   値の記録とは寿命も違う: 曲線は 1 年で消し、重量の記録は残す（夜の処理・ScaleHistoryAdminService）。
--
-- 【points】[[乗り始めからのミリ秒, kg], …]。重さが変わったときだけの点で、次の点までは同じ重さ。
-- 【結び方】外部キーは張らない（届く順が決まっていない・曲線が無くても記録は成り立つ）。
--   同じ記録機（agent_uuid）の、記録機の時計での乗り始め（agent_trip_ms）で引く。時計のずれは便ごとに量り直すので、
--   直した後の時刻（trip_started_at）では同じ乗り降りでも数ミリ秒〜数秒違うことがある。
--
-- 時刻はアプリが JST で書く。既存の表には触れない。

CREATE TABLE scale_history_curves (
    id              BIGSERIAL   PRIMARY KEY,
    source          VARCHAR(10) NOT NULL CHECK (source IN ('small', 'truck')),
    trip_started_at TIMESTAMP   NOT NULL,
    ended_at        TIMESTAMP   NOT NULL,
    points          JSONB       NOT NULL,
    agent_uuid      VARCHAR(40) NOT NULL,
    agent_uid       BIGINT      NOT NULL,
    agent_trip_ms   BIGINT      NOT NULL,
    UNIQUE (agent_uuid, agent_uid)
);
CREATE INDEX idx_scale_history_curves_trip ON scale_history_curves (agent_uuid, agent_trip_ms);
CREATE INDEX idx_scale_history_curves_time ON scale_history_curves (trip_started_at);
