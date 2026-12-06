-- PC 開単の操作の軌跡（大王 2026-10-22「开单过程完整轨迹＋每日自我诊断」）。規則 A の仮番号 ——
-- 合流の直前に main の最大 +1 へ振り直す。
--
-- 事務所 PC の開単頁で、操作員が「どの欄をどんな順に触り、どこで止まり、何を直し、何に止められたか」を
-- 束で送る。毎日の自己診断（遅い欄・迷う順序・校验で止まる箇所・版の前後）がここを読む。
-- 設計の正本は docs/superpowers/specs/2026-10-22-order-entry-trace-self-diagnosis-design.md（阶段 1 = 記録のみ）。
--
-- 🔴 この表は客の資料を原样で持つ（大王 Q1「连客人资料原样记」）。だから ADMIN だけが読む・90 日で消す。
--    証件の影像・OCR が自動で埋めた値は持たない（value_source='OCR' と counter_session_id だけ）。
--    type=password / PIN の入力は前端が送らず、後端も弾く（ここには 1 字も入らない）。
-- ⚠️ 伝票（slips）・受付（counter_sessions）へ外部キーを張らない（V159 と同じ: 伝票は作廃・リセットで消える／
--    記録は伝票より先に生まれる。紐付けは slip_id / counter_session_id の「写し」だけ）。
-- ⚠️ occurred_at / received_at / updated_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
CREATE TABLE pc_trace_events (
    id                  BIGSERIAL    PRIMARY KEY,
    -- ブラウザが振る。弱電波での再送を黙って捨てる
    event_uid           UUID         NOT NULL,
    -- 1 回の開単（タブ 1 つの 1 枚）を貫く id
    trace_id            UUID         NOT NULL,
    pc_tab_key          VARCHAR(64),
    -- 保存前は NULL。保存後の件から埋まる
    slip_id             BIGINT,
    counter_session_id  UUID,
    -- 受付のテストの印（テストの客・伝票の記録を診断から外す）
    is_test             BOOLEAN      NOT NULL,
    operator_login_code VARCHAR(50),
    browser_id          UUID         NOT NULL,
    -- 前端の版（配布ごとに変わる）。版の前後比較に使う
    app_version         VARCHAR(48)  NOT NULL,
    event_type          VARCHAR(24)  NOT NULL CHECK (event_type IN (
                            'TRACE_START', 'TRACE_END', 'TAB_SWITCH', 'DIALOG_OPEN', 'DIALOG_CLOSE',
                            'PAGE_HIDE', 'PAGE_SHOW', 'FIELD', 'CLICK', 'KEY', 'LAYOUT', 'SCROLL',
                            'VALIDATION_BLOCK', 'API', 'ERROR', 'MILESTONE', 'IDLE')),
    target              VARCHAR(120),
    field               VARCHAR(80),
    -- 値の出どころ。TYPED 以外は「人が打ったのではない」ことを診断が見分けるため
    value_source        VARCHAR(12)  CHECK (value_source IS NULL OR value_source IN (
                            'TYPED', 'OCR', 'PICKED', 'PASTED', 'AUTO')),
    -- 各 2KB で切る（Service）。OCR の値は入れない
    value_before        TEXT,
    value_after         TEXT,
    -- 4KB で切る（Service）
    meta                JSONB,
    dwell_ms            INTEGER      CHECK (dwell_ms IS NULL OR (dwell_ms >= 0 AND dwell_ms <= 3600000)),
    client_ts           BIGINT       NOT NULL,
    occurred_at         TIMESTAMP    NOT NULL,
    received_at         TIMESTAMP    NOT NULL,
    CONSTRAINT uk_pc_trace_events_uid UNIQUE (event_uid)
);

CREATE INDEX idx_pc_trace_events_occurred ON pc_trace_events (occurred_at);
CREATE INDEX idx_pc_trace_events_trace ON pc_trace_events (trace_id);
CREATE INDEX idx_pc_trace_events_slip ON pc_trace_events (slip_id) WHERE slip_id IS NOT NULL;
CREATE INDEX idx_pc_trace_events_counter_session ON pc_trace_events (counter_session_id) WHERE counter_session_id IS NOT NULL;

-- 記録の開関と保存日数（会社設定の画面から ADMIN が変える・単一行）。
-- 既定は「開」・90 日。閉じると前端は送らないが、すでにある記録は期限どおり消える。
CREATE TABLE pc_trace_settings (
    id             SMALLINT     PRIMARY KEY CHECK (id = 1),
    enabled        BOOLEAN      NOT NULL,
    retention_days INTEGER      NOT NULL CHECK (retention_days BETWEEN 1 AND 365),
    -- NULL = 初期値のまま誰も変えていない（移行が流れた時刻を「人が変えた時刻」にしない）
    updated_by     VARCHAR(50),
    updated_at     TIMESTAMP
);

INSERT INTO pc_trace_settings (id, enabled, retention_days, updated_by, updated_at)
VALUES (1, TRUE, 90, NULL, NULL);
