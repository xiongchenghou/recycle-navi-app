-- OCR の「明細待ちスロット」（大王 2026-10-28 晚問答卡・D 草稿 v8 81bu1TFPzKAU61KSeRwHzM「照 v8 开发」・規則 wait-slot-rules-20261028）。
-- 規則 A の仮番号。合流する瞬間の main の最大 +1 へ振り直す。
-- 景表法: 無料で 1 来場 1 回だけ・単価／税／伝票は一切変えない。可乐は系統で数えない（日の上限・在庫なし）。
-- ⚠️ 時刻列に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
-- reset: 設定（counter_slot_settings・counter_slot_bands）は残す（KEEP）。抽選と草稿合計は来場の記録なので消す。

-- 1) 設定（1 行だけ）。行が無ければ既定（開・軽トラ 350kg）
CREATE TABLE counter_slot_settings (
    id                     SMALLINT    PRIMARY KEY CHECK (id = 1),
    enabled                BOOLEAN     NOT NULL,
    kg_per_truck           INTEGER     NOT NULL CHECK (kg_per_truck BETWEEN 1 AND 10000),
    updated_at             TIMESTAMP,
    updated_by             VARCHAR(50)
);

-- 1b) 金額の段（大王 2026-11-01 問答卡「对多少钱中奖率可调」・総司令の派単）。1 行＝「この金額から」の段。
--     段は from_yen の昇順で次の段の手前まで。0 円の段が必ず在る（アプリが守る）。普通は 0 円の段だけ（D 草稿 v8: 普通は少額の客）。
--     行が 1 つも無ければ既定（0 円〜 普通 7%／可乐 3%・5,000 円〜 可乐 10%）。管理者だけが段を足す・消す・率を変える。
CREATE TABLE counter_slot_bands (
    from_yen         BIGINT      PRIMARY KEY CHECK (from_yen BETWEEN 0 AND 999999999999),
    normal_rate_pct  INTEGER     NOT NULL CHECK (normal_rate_pct BETWEEN 0 AND 100),
    cola_rate_pct    INTEGER     NOT NULL CHECK (cola_rate_pct BETWEEN 0 AND 100),
    CONSTRAINT ck_counter_slot_band_sum CHECK (normal_rate_pct + cola_rate_pct <= 100),
    CONSTRAINT ck_counter_slot_band_normal_first CHECK (normal_rate_pct = 0 OR from_yen = 0)
);

-- 2) PC が録っている途中の合計（抽く瞬間の分档に使う・PC の送り直しは上書き・抽いた後は変えない）
CREATE TABLE counter_slot_draft_totals (
    session_id  UUID        PRIMARY KEY REFERENCES counter_sessions (id) ON DELETE CASCADE,
    total_yen   BIGINT      NOT NULL CHECK (total_yen BETWEEN 0 AND 999999999999),
    updated_at  TIMESTAMP   NOT NULL,
    updated_by  VARCHAR(100)
);

-- 3) 抽選の結果（1 来場 1 行＝session_id が一意。段の起点・その時の率・合計を写す。tier は声と文言の区分だけ＝5 千と特典の下限で分ける）
CREATE TABLE counter_slot_draws (
    id               BIGSERIAL   PRIMARY KEY,
    session_id       UUID        NOT NULL UNIQUE REFERENCES counter_sessions (id) ON DELETE CASCADE,
    business_date    DATE        NOT NULL,
    tier             VARCHAR(10) NOT NULL CHECK (tier IN ('UNDER_5K', 'MID', 'OVER_100K')),
    result           VARCHAR(6)  NOT NULL CHECK (result IN ('NONE', 'NORMAL', 'COLA')),
    draft_total_yen  BIGINT      NOT NULL CHECK (draft_total_yen >= 0),
    band_from_yen    BIGINT      NOT NULL CHECK (band_from_yen >= 0),
    normal_rate_pct  INTEGER     NOT NULL CHECK (normal_rate_pct BETWEEN 0 AND 100),
    cola_rate_pct    INTEGER     NOT NULL CHECK (cola_rate_pct BETWEEN 0 AND 100),
    test_mode        BOOLEAN     NOT NULL,
    drawn_at         TIMESTAMP   NOT NULL,
    handed_at        TIMESTAMP,
    handed_by        VARCHAR(100),
    CONSTRAINT ck_counter_slot_normal_only_first CHECK (result <> 'NORMAL' OR band_from_yen = 0),
    CONSTRAINT ck_counter_slot_handed_only_win CHECK (handed_at IS NULL OR result <> 'NONE')
);
CREATE INDEX ix_counter_slot_draws_pending ON counter_slot_draws (business_date) WHERE handed_at IS NULL AND result <> 'NONE';
