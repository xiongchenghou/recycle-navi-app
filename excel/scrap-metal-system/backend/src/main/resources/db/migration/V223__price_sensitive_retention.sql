-- ============================================================
-- V223〔仮番・規則 A で合流時に main の最大＋1〕: 価格に敏感な客の引き留め 第①便（裁定 306）
-- ============================================================
-- 大王 2026-11-21 問答卡: 11 月に銅・真鍮の買取価格が新栄通商を下回った期間に常連が流れた。
-- 「敏感な客」の札・システムの候補（常連が本人の普段の間隔の 2 倍を超えて来ていない）・
-- 店員が聞いた相手の店頭価格・連絡の記録・朝の Slack の重複防止を持つ。
--
-- 🔴 価格・税・伝票の口径には一切触れない（一人一価・自動特価は作らない＝大王卡答 1）。
-- 🔴 外への送信（LINE・SMS）はこの便に無い。同意の記録（第③便）より前に送る経路を作らない。
-- 時刻列はアプリが JST で明示的に書く（DB の DEFAULT は本番 RDS で UTC になるので使わない）。
-- id・品名はここに直書きしない（重点品目は分類で選ぶ＝アプリの設定）。

-- 1) 札（1 客 1 行）。外すときは消さずに active=false（誰がいつ外したかを残す）
--    focus_product_ids = 主に売る重点品目（products.id のカンマ区切り・D 稿の「主に売る品目」）。
--    competitor_label  = 比べている店（「、」区切り）
CREATE TABLE retention_watch_customers (
    customer_id      BIGINT       PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    active           BOOLEAN      NOT NULL,
    origin           VARCHAR(16)  NOT NULL,
    competitor_label VARCHAR(60),
    focus_product_ids VARCHAR(200),
    note             VARCHAR(500),
    marked_by        VARCHAR(100),
    marked_at        TIMESTAMP    NOT NULL,
    unmarked_by      VARCHAR(100),
    unmarked_at      TIMESTAMP,
    updated_at       TIMESTAMP    NOT NULL,
    CONSTRAINT ck_retention_watch_origin CHECK (origin IN ('MANUAL', 'CANDIDATE')),
    CONSTRAINT ck_retention_watch_unmark_pair CHECK (active OR unmarked_at IS NOT NULL)
);

-- 2) 候補への店員の答え（履歴を残す。効くのは客ごとの「取り消していない」最新 1 行）
--    undone_* = 押し間違いの「取り消す」（行は消さない）
CREATE TABLE retention_candidate_reviews (
    id           BIGSERIAL    PRIMARY KEY,
    customer_id  BIGINT       NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    decision     VARCHAR(8)   NOT NULL,
    snooze_until DATE,
    decided_by   VARCHAR(100),
    decided_at   TIMESTAMP    NOT NULL,
    undone_by    VARCHAR(100),
    undone_at    TIMESTAMP,
    CONSTRAINT ck_retention_review_decision CHECK (decision IN ('YES', 'NO', 'LATER')),
    CONSTRAINT ck_retention_review_snooze CHECK (decision <> 'LATER' OR snooze_until IS NOT NULL)
);
CREATE INDEX idx_retention_reviews_customer ON retention_candidate_reviews (customer_id, decided_at DESC);

-- 3) 店員が客から聞いた相手の店頭価格（円/kg・税込）。誤入力は消さずに取り消し印
CREATE TABLE competitor_quote_reports (
    id              BIGSERIAL     PRIMARY KEY,
    competitor_code VARCHAR(30)   NOT NULL,
    product_id      BIGINT        NOT NULL REFERENCES products(id),
    price_per_kg    NUMERIC(10,2) NOT NULL,
    quoted_on       DATE          NOT NULL,
    customer_id     BIGINT        REFERENCES customers(id) ON DELETE SET NULL,
    note            VARCHAR(500),
    recorded_by     VARCHAR(100),
    recorded_at     TIMESTAMP     NOT NULL,
    voided_by       VARCHAR(100),
    voided_at       TIMESTAMP,
    CONSTRAINT ck_competitor_quote_price CHECK (price_per_kg > 0)
);
CREATE INDEX idx_competitor_quote_product_day ON competitor_quote_reports (product_id, quoted_on DESC);

-- 4) 連絡の記録（電話・LINE・SMS・来店時の声かけ）。効果の集計の元
CREATE TABLE retention_contacts (
    id           BIGSERIAL    PRIMARY KEY,
    customer_id  BIGINT       NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    contacted_at TIMESTAMP    NOT NULL,
    channel      VARCHAR(16)  NOT NULL,
    result       VARCHAR(16)  NOT NULL,
    note         VARCHAR(500),
    recorded_by  VARCHAR(100),
    recorded_at  TIMESTAMP    NOT NULL,
    CONSTRAINT ck_retention_contact_channel CHECK (channel IN ('PHONE', 'LINE', 'SMS', 'IN_PERSON', 'OTHER')),
    CONSTRAINT ck_retention_contact_result CHECK (result IN ('REACHED', 'NO_ANSWER', 'WILL_COME', 'DECLINED', 'OTHER'))
);
CREATE INDEX idx_retention_contacts_customer ON retention_contacts (customer_id, contacted_at DESC);

-- 5) 朝の Slack を 1 日 1 回にする控え（送れた日だけ行がある）
CREATE TABLE retention_alert_log (
    alert_date DATE         PRIMARY KEY,
    sent_at    TIMESTAMP    NOT NULL,
    summary    VARCHAR(500)
);

-- 6) 「離れそうな方」に入った記録（大王 11-21 問答卡「提示后 30 天内来卖 1 单才算拉回」）。
--    朝の仕事（RetentionAlertService）が、その日いつもの間隔の 2 倍を超えた常連を 1 行ずつ書く。
--    同じ「最後に来た日」からの不在は 1 回だけ（来てまた離れたら別の行）。戻ったかは来場から読むので列は持たない。
CREATE TABLE retention_absence_episodes (
    id                BIGSERIAL  PRIMARY KEY,
    customer_id       BIGINT     NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    last_visit_before DATE       NOT NULL,
    overdue_since     DATE       NOT NULL,
    flagged_on        DATE       NOT NULL,
    flagged_at        TIMESTAMP  NOT NULL,
    CONSTRAINT uk_retention_absence_episode UNIQUE (customer_id, last_visit_before),
    CONSTRAINT ck_retention_absence_order CHECK (last_visit_before < overdue_since AND overdue_since <= flagged_on)
);
CREATE INDEX idx_retention_absence_flagged ON retention_absence_episodes (flagged_on);
