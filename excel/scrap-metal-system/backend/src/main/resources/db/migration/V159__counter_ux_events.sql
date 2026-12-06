-- 受付 OCR 平板の使用統計（大王 2026-10-18「你得有这种统计能力，就好像 google 广告分析一下，
-- 过段时间根据数据的沉淀，才知道后面如何优化」）。規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 端末は「頁に入った／出た（停留ミリ秒）・釦を押した・戻った・店員を呼んだ・欄を直した・校验に止められた・
-- 超時・取消」を束で送る。管理者の看板が頁ごとの停留の中位数と P90・流失・控件の回数・日／週の推移・版の前後を読む。
--
-- 🔴 客の資料は 1 字も持たない。頁名・控件名・版は小文字の機械の語だけ（Service の白名単。外れた事象は捨てる）。
--    欄を直したことは記録しても、何に直したかは記録しない。
-- ⚠️ 受付（counter_sessions）・端末（counter_devices）へ外部キーを張らない（V156 と同じ: 消える側どうし・端末は毎朝入れ替わる）。
-- ⚠️ occurred_at / received_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
CREATE TABLE counter_ux_events (
    id           BIGSERIAL    PRIMARY KEY,
    -- 端末が振る。弱電波での再送を黙って捨てる
    event_uid    UUID         NOT NULL,
    device_id    UUID         NOT NULL,
    -- 受付に紐付かない頁（待機・未登録など）は NULL
    session_id   UUID,
    event_type   VARCHAR(20)  NOT NULL CHECK (event_type IN (
                     'PAGE_ENTER', 'PAGE_LEAVE', 'TAP', 'BACK', 'CALL_STAFF', 'FIELD_EDIT',
                     'VALIDATION_BLOCK', 'TIMEOUT', 'CANCEL')),
    page         VARCHAR(48)  NOT NULL,
    control      VARCHAR(48),
    -- PAGE_LEAVE だけが持つ（その頁にいたミリ秒）
    dwell_ms     INTEGER      CHECK (dwell_ms IS NULL OR (dwell_ms >= 0 AND dwell_ms <= 3600000)),
    -- 前端の版（配布ごとに変わる）。版の前後比較に使う
    app_version  VARCHAR(48)  NOT NULL,
    client_ts    BIGINT       NOT NULL,
    occurred_at  TIMESTAMP    NOT NULL,
    received_at  TIMESTAMP    NOT NULL,
    CONSTRAINT uk_counter_ux_events_uid UNIQUE (event_uid)
);

CREATE INDEX idx_counter_ux_events_occurred ON counter_ux_events (occurred_at);
CREATE INDEX idx_counter_ux_events_session ON counter_ux_events (session_id) WHERE session_id IS NOT NULL;
