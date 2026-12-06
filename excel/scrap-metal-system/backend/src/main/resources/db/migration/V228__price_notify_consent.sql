-- ============================================================
-- V228〔仮番・規則 A で合流時に main の最大＋1〕: 価格のお知らせ（SMS）の同意 第③便（裁定 306）
-- ============================================================
-- 大王 2026-11-23 問答卡「照这版做（推荐）」・D 稿 G7KHP25dkcCgZVZS3tAokd。
-- 受付の iPad で、銅・真鍮をよく売る常連に「価格のお知らせを SMS で受け取りますか」を 1 枚だけ聞く。
-- 客が自分で ON にしたときだけ同意。店員は PC で「止める」「次回 iPad でもう一度聞く」だけ（店員が代わりに ON にはできない）。
--
-- 🔴 この便は送信しない。同意（誰が・いつ・どの端末・どの受付・どの文言・どの番号）を残すだけ。
-- 🔴 送り先の番号は「その受付で客が iPad で確かめた携帯番号」（Q4・本窓の判断。顧客主档の電話は使わない）。
-- 時刻列はアプリが JST で明示的に書く（DB の DEFAULT は本番 RDS で UTC になるので使わない）。

-- 1) 客ごとの今の状態（1 客 1 行・無い＝まだ聞いていない＝NONE と同じ）
--    status: NONE＝未回答 / ON＝本人が iPad で ON / OFF＝本人が iPad で OFF にした・または店員が PC で止めた
--            REASK＝店員が「次回 iPad でもう一度聞く」を押した（同意ではない。本人が ON にするまで送らない）
--    phone・text_version・consented_*: 最後に ON にしたときの番号・文言の版・受付・端末
--    last_asked_at: 最後に「聞いた」（カードが 5 秒出きった）時刻。30 日は聞き直さない
CREATE TABLE price_notify_consents (
    customer_id         BIGINT       PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    status              VARCHAR(8)   NOT NULL,
    phone               VARCHAR(50),
    text_version        VARCHAR(40),
    consented_at        TIMESTAMP,
    consent_session_id  UUID,
    consent_device_id   UUID,
    stopped_at          TIMESTAMP,
    stopped_source      VARCHAR(8),
    stopped_by          VARCHAR(100),
    stop_reason         VARCHAR(200),
    reask_by            VARCHAR(100),
    reask_at            TIMESTAMP,
    last_asked_at       TIMESTAMP,
    updated_at          TIMESTAMP    NOT NULL,
    CONSTRAINT ck_price_notify_status CHECK (status IN ('NONE', 'ON', 'OFF', 'REASK')),
    CONSTRAINT ck_price_notify_stopped_source CHECK (stopped_source IS NULL OR stopped_source IN ('IPAD', 'PC')),
    -- ON なら番号・文言・時刻が必ず在る（同意の記録の欠けを DB で止める）
    CONSTRAINT ck_price_notify_on_complete CHECK (status <> 'ON'
        OR (phone IS NOT NULL AND text_version IS NOT NULL AND consented_at IS NOT NULL))
);

-- 2) 変更の記録（消さない・PC の「変更履歴」と +7 日の数字はここから）
--    kind: ASKED＝カードが 5 秒出きった（受付ごとに 1 回）/ ON / OFF / REASK / REASK_CANCEL
--    source: IPAD（客本人）/ PC（店員・actor に名前）
CREATE TABLE price_notify_consent_events (
    id            BIGSERIAL    PRIMARY KEY,
    customer_id   BIGINT       NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    kind          VARCHAR(16)  NOT NULL,
    source        VARCHAR(8)   NOT NULL,
    session_id    UUID,
    device_id     UUID,
    phone         VARCHAR(50),
    text_version  VARCHAR(40),
    actor         VARCHAR(100),
    reason        VARCHAR(200),
    created_at    TIMESTAMP    NOT NULL,
    CONSTRAINT ck_price_notify_event_kind CHECK (kind IN ('ASKED', 'ON', 'OFF', 'REASK', 'REASK_CANCEL')),
    CONSTRAINT ck_price_notify_event_source CHECK (source IN ('IPAD', 'PC'))
);

CREATE INDEX idx_price_notify_events_customer ON price_notify_consent_events (customer_id, created_at DESC);
CREATE INDEX idx_price_notify_events_session ON price_notify_consent_events (session_id);
-- 「聞いた」は受付ごとに 1 回だけ（再送・二重送信で 2 回数えない）
CREATE UNIQUE INDEX uk_price_notify_asked_once ON price_notify_consent_events (session_id) WHERE kind = 'ASKED';
