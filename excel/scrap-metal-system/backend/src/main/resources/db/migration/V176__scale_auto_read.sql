-- 秤の自動読取（2.5 方案 v1・大王 2026-10-24「可合并，可执行，可部署，只是我需要可随时切换，保证不影响现有正常营业流程」）。
-- 規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 【何を持つか】読数そのものは持たない（サーバのメモリだけ・1 秒に何回も変わる・再起動で消えてよい）。
-- 持つのは 2 つだけ:
--   scale_settings … 小秤／大秤の開関と切り下げ単位（1 行）。🔴 開関の既定は両方 FALSE ＝今までどおり手で打つ。戻すときは FALSE にするだけ。
--                    単位: 小秤 0.5kg（壁の告示）・大秤は空＝未決定（方案 §8・空の間は大秤の取り入れを断る）。
--   scale_takes    … 「↓」で取り入れた記録（どの秤の・どの読数を・誰が・いくつで）。同じ読数は 1 回しか入らない。
-- 既存の伝票・shared_work_readings には触れない（開関が閉じている間、既存の手入力は一字も変わらない）。
--
-- 【時刻列に DEFAULT を置かない】RDS の now() は UTC。アプリが JST を明示的に書く。

CREATE TABLE scale_settings (
    id             SMALLINT    PRIMARY KEY CHECK (id = 1),
    small_enabled  BOOLEAN     NOT NULL,
    truck_enabled  BOOLEAN     NOT NULL,
    -- 切り下げ単位（kg）。切り下げは秤から取り入れた値にだけ掛ける（手入力・既存の伝票には掛けない）
    small_step     DECIMAL(6,1),
    truck_step     DECIMAL(6,1),
    updated_at     TIMESTAMP,
    updated_by     VARCHAR(64),
    CONSTRAINT ck_scale_settings_step CHECK ((small_step IS NULL OR small_step > 0) AND (truck_step IS NULL OR truck_step > 0))
);
INSERT INTO scale_settings (id, small_enabled, truck_enabled, small_step, truck_step) VALUES (1, FALSE, FALSE, 0.5, NULL);

COMMENT ON TABLE scale_settings IS
    '秤の自動読取の開関（小秤・大秤）。既定は両方 OFF＝手入力のまま。切替は ADMIN（大王 2026-10-24）';

CREATE TABLE scale_takes (
    id           BIGSERIAL     PRIMARY KEY,
    source       VARCHAR(8)    NOT NULL,
    -- 読数の番号はサーバの起動ごとに 1 から数え直すので、起動の印と組で一意にする
    boot_id      VARCHAR(16)   NOT NULL,
    reading_seq  BIGINT        NOT NULL,
    raw_value    DECIMAL(10,3) NOT NULL,
    taken_value  DECIMAL(10,1) NOT NULL,
    -- 取り入れたその時の設定（後から開関や単位を変えても、この行が何で切り下げたか分かるように）
    step               DECIMAL(6,1) NOT NULL,
    small_enabled_at   BOOLEAN      NOT NULL,
    truck_enabled_at   BOOLEAN      NOT NULL,
    unit         VARCHAR(4)    NOT NULL,
    channel      VARCHAR(8)    NOT NULL,
    taken_by     VARCHAR(64)   NOT NULL,
    taken_at     TIMESTAMP     NOT NULL,
    -- 画面がどこへ入れたか（2.5 10-24：出所の印は伝票明細へ持たず、この表で手打ちの上書きと突き合わせる）。
    -- 開単タブの id は頁を閉じると消えるので、伝票が既に在れば伝票 id も残す（後で突き合わせる固定の番号）。どれも任意。
    -- 行は取り入れたその時の画面の何行目（後から行を消す・挿すとずれるが補正しない —— 時刻と値と合わせて見る）。
    -- 伝票 id に外部キーを張らない：記録の書き込みが伝票側の都合で失敗すると取り入れ（営業）が止まる
    target_ref      VARCHAR(64),
    target_slip_id  BIGINT,
    target_row      SMALLINT,
    target_field VARCHAR(8),
    CONSTRAINT ck_scale_take_source  CHECK (source IN ('small', 'truck')),
    CONSTRAINT ck_scale_take_channel CHECK (channel IN ('PC', 'FIELD')),
    CONSTRAINT ck_scale_take_unit    CHECK (unit = 'kg'),
    CONSTRAINT ck_scale_take_value   CHECK (taken_value >= 0 AND taken_value <= raw_value),
    CONSTRAINT ck_scale_take_step    CHECK (step > 0),
    CONSTRAINT ck_scale_take_slip    CHECK (target_slip_id IS NULL OR target_slip_id > 0),
    CONSTRAINT ck_scale_take_row     CHECK (target_row IS NULL OR target_row BETWEEN 0 AND 99),
    CONSTRAINT ck_scale_take_field   CHECK (target_field IS NULL OR target_field IN ('gross', 'tare'))
);
-- 一つの読数は一行にしか入らない（PC と DT3 が同時に「↓」を押しても片方だけ通る）
CREATE UNIQUE INDEX uk_scale_take_reading ON scale_takes (source, boot_id, reading_seq);

COMMENT ON TABLE scale_takes IS
    '秤の読数を「↓」で取り入れた記録。サーバが 安定・2 秒以内・未使用・切り下げ を確かめてから書く';
