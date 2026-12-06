-- 5 万以上の特典（大王 2026-10-25 問答卡・D 草稿 MreiqSQC51Cz1jxUbPMuZZ・後に通用「特典」へ範囲を広げた）。
-- 規則 A の仮番号 —— 合流の直前に main の最大 +1 へ振り直す。
--
-- 【何を持つか】
--   counter_perk_categories … 分類（飲み物・お菓子・小さな贈り物…）。ADMIN が増減。is_drink が平板の言い回しを決める
--                             （トレイに開いている品が全部飲み物なら「お飲み物」・1 つでも違えば「お好きな品」）
--   counter_perks           … 特典の品。写真は DB の bytea（他の写真と同じ）・名前の読み上げ（OCR配音の PerkNameVoiceService が書く）
--   counter_perk_settings   … 開場の動画 A/B/C（既定 B）。1 行
-- 客が選んだ品は受付の display_json（perkChoice）へサーバだけが書く —— ここには持たない（伝票へも足さない）。
--
-- 【時刻列に DEFAULT を置かない】RDS の now() は UTC。アプリが JST を明示的に書く。

CREATE TABLE counter_perk_categories (
    id          BIGSERIAL    PRIMARY KEY,
    name_ja     VARCHAR(40)  NOT NULL,
    name_en     VARCHAR(60),
    is_drink    BOOLEAN      NOT NULL,
    sort_order  INT          NOT NULL,
    created_at  TIMESTAMP,
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(64),
    CONSTRAINT ck_counter_perk_categories_name CHECK (btrim(name_ja) <> '')
);
CREATE UNIQUE INDEX uk_counter_perk_categories_name ON counter_perk_categories (btrim(name_ja));
INSERT INTO counter_perk_categories (name_ja, name_en, is_drink, sort_order) VALUES
    ('飲み物', 'Drinks', TRUE, 1),
    ('お菓子', 'Snacks', FALSE, 2),
    ('小さな贈り物', 'Small gifts', FALSE, 3);

CREATE TABLE counter_perks (
    id                  BIGSERIAL     PRIMARY KEY,
    category_id         BIGINT        NOT NULL REFERENCES counter_perk_categories (id),
    name_ja             VARCHAR(60)   NOT NULL,
    name_en             VARCHAR(80),
    enabled             BOOLEAN       NOT NULL,
    sort_order          INT           NOT NULL,
    photo               BYTEA,
    photo_content_type  VARCHAR(40),
    photo_updated_at    TIMESTAMP,
    -- 名前の読み上げ（OCR配音 PerkNameVoiceService が書く・PC が「お客様が、○○をお選びです。」で鳴らす）
    name_voice          BYTEA,
    name_voice_text     VARCHAR(120),
    name_voice_status   VARCHAR(8)    NOT NULL DEFAULT 'NONE',
    name_voice_error    VARCHAR(500),
    created_at          TIMESTAMP,
    created_by          VARCHAR(64),
    updated_at          TIMESTAMP,
    updated_by          VARCHAR(64),
    CONSTRAINT ck_counter_perks_name CHECK (btrim(name_ja) <> ''),
    CONSTRAINT ck_counter_perks_voice_status CHECK (name_voice_status IN ('NONE', 'PENDING', 'READY', 'FAILED'))
);
CREATE INDEX idx_counter_perks_order ON counter_perks (sort_order, id);

COMMENT ON TABLE counter_perks IS
    '5 万以上の買取で客が平板で選ぶ特典の品。開関は全操作員・増減と編集は ADMIN（大王 2026-10-25）';

CREATE TABLE counter_perk_settings (
    id          SMALLINT    PRIMARY KEY CHECK (id = 1),
    open_video  VARCHAR(1)  NOT NULL CHECK (open_video IN ('A', 'B', 'C')),
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(64)
);
INSERT INTO counter_perk_settings (id, open_video) VALUES (1, 'B');
