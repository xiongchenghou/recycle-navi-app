-- V198（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 秤の記録を秤の横の機械から受ける（裁定 229〔仮番〕・大王 11-07「记录的数据要极其可信」「先做备份和断网补传」）
--
-- 【なぜ】後端は 1 日 1〜9 回再起動し、1 回で約 29 秒読数を受けられない（2026-11-07 本番実測）。
--   サーバのメモリで畳むと、その間に載った車は残らない。代理が先に手元のファイルへ残し、番号付きで送る。
--   同じ行を何度送っても (agent_uuid, agent_uid) で 1 行にしかならない。
--
-- 【単笔は書き換えられない】値・種類・時刻の開始は DB の trigger で止める。変えられるのは終わりの時刻だけ
--   （止まっている途中に一度送り、閉じたらもう一度送るため）。消すのは日付の範囲で（別の便）。
--
-- 【V196 の行】agent_uuid が NULL の行はサーバが畳んだ行（代理を更新するまでの経路）。そのまま残す。

ALTER TABLE scale_history_events ADD COLUMN agent_uuid VARCHAR(40);
ALTER TABLE scale_history_events ADD COLUMN agent_uid BIGINT;
ALTER TABLE scale_history_events ADD COLUMN clock_skew_ms INTEGER;
CREATE UNIQUE INDEX uk_scale_history_events_agent ON scale_history_events (agent_uuid, agent_uid) WHERE agent_uuid IS NOT NULL;

ALTER TABLE scale_history_spans ADD COLUMN agent_uuid VARCHAR(40);
ALTER TABLE scale_history_spans ADD COLUMN agent_uid BIGINT;
CREATE UNIQUE INDEX uk_scale_history_spans_agent ON scale_history_spans (agent_uuid, agent_uid) WHERE agent_uuid IS NOT NULL;

-- 記録機の今の姿: 「最後に連絡があった時刻」「未送信の件数」「時計のずれ」を画面が如実に言うため
CREATE TABLE scale_history_agents (
    agent_uuid    VARCHAR(40) PRIMARY KEY,
    agent_id      VARCHAR(64),
    last_seen_at  TIMESTAMP   NOT NULL,
    last_skew_ms  INTEGER     NOT NULL,
    pending_count INTEGER     NOT NULL
);

-- 記録機が数えた日ごとの件数。サーバの件数と突き合わせる
CREATE TABLE scale_history_agent_counts (
    agent_uuid VARCHAR(40) NOT NULL,
    day        DATE        NOT NULL,
    source     VARCHAR(10) NOT NULL,
    count      INTEGER     NOT NULL,
    updated_at TIMESTAMP   NOT NULL,
    PRIMARY KEY (agent_uuid, day, source)
);

-- 管理者の削除・保存期限で消した記録（誰が・いつ・どの範囲・何件）。これ自体は消さない。
-- 代理はここの番号まで手元へ反映したと毎便言い、サーバは範囲に入る行を受け直さない（消した物が補送で生き返らない）
CREATE TABLE scale_history_purges (
    id         BIGSERIAL   PRIMARY KEY,
    kind       VARCHAR(12) NOT NULL CHECK (kind IN ('MANUAL', 'RETENTION')),
    from_day   DATE,
    to_day     DATE        NOT NULL,
    events     INTEGER     NOT NULL,
    spans      INTEGER     NOT NULL,
    actor      VARCHAR(64) NOT NULL,
    purged_at  TIMESTAMP   NOT NULL
);

CREATE FUNCTION scale_history_event_immutable() RETURNS trigger AS $$
BEGIN
    IF NEW.value IS DISTINCT FROM OLD.value
       OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.started_at IS DISTINCT FROM OLD.started_at
       OR NEW.trip_started_at IS DISTINCT FROM OLD.trip_started_at THEN
        RAISE EXCEPTION 'scale_history_events は値と時刻を書き換えられません (id=%)', OLD.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_scale_history_event_immutable BEFORE UPDATE ON scale_history_events
    FOR EACH ROW EXECUTE FUNCTION scale_history_event_immutable();
