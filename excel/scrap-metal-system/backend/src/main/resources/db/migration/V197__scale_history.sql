-- V197（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 秤の履歴（裁定 229〔仮番〕・大王 2026-11-07「之前只能通过录像一点一点回看，折磨疯了」）
--
-- 【なぜ要るか】
--   読数はサーバのメモリを通るだけで、取り入れた値（scale_takes）しか残らなかった。
--   忘れた重量を確かめるには防犯カメラを見返すしかなかった。この 2 表が記録の器。画面は別の便。
--
-- 【何を残すか】
--   scale_history_events: 秤に止まった値（STABLE）と、一度も止まらずに降りたときの最大値（PEAK）。
--     毎秒の心跳は残さない。0 付近も行にしない。trip_started_at が同じ行が「一度の乗り降り」。
--     boot_id + reading_seq で scale_takes と結ぶ（どの伝票へ入ったかはあちらが持つ）。
--     ended_at が NULL = 止まっている途中か、後端の再起動で終わりが分からなくなった行。
--   scale_history_spans: 秤と繋がっていた時間。間の空きが「秤と繋がっていない時間」で、
--     行が無いのを「車が来なかった」と言わないために要る。
--
-- 時刻はアプリが JST で書く（DB の DEFAULT は RDS で UTC になるので置かない）。
-- 既存の表には触れない。外部キーも張らない（書けなくても営業を止めない）。

CREATE TABLE scale_history_events (
    id              BIGSERIAL      PRIMARY KEY,
    source          VARCHAR(10)    NOT NULL CHECK (source IN ('small', 'truck')),
    kind            VARCHAR(10)    NOT NULL CHECK (kind IN ('STABLE', 'PEAK')),
    value           NUMERIC(10, 3) NOT NULL,
    trip_started_at TIMESTAMP      NOT NULL,
    started_at      TIMESTAMP      NOT NULL,
    ended_at        TIMESTAMP,
    boot_id         VARCHAR(64),
    reading_seq     BIGINT,
    agent_id        VARCHAR(64)
);
CREATE INDEX idx_scale_history_events_time ON scale_history_events (source, started_at);
CREATE INDEX idx_scale_history_events_value ON scale_history_events (source, value, started_at);

CREATE TABLE scale_history_spans (
    id         BIGSERIAL   PRIMARY KEY,
    source     VARCHAR(10) NOT NULL CHECK (source IN ('small', 'truck')),
    started_at TIMESTAMP   NOT NULL,
    ended_at   TIMESTAMP   NOT NULL,
    agent_id   VARCHAR(64)
);
CREATE INDEX idx_scale_history_spans_time ON scale_history_spans (source, started_at);
