-- OCR の「熟練モード」＝熟客には案内の声を黙る（大王 2026-10-28 問答卡・草稿 v10 Hp5QGFoG5VaPScdzAXCJug「定稿，10/30 开发」）。
-- 規則 A の仮番号。合流する瞬間の main の最大 +1 へ振り直す。
-- 判定は PC が「OCR へ渡す」瞬間にサーバが行い、受付の display_json に voiceFamiliar を書く（受付ごとの記録＝来源 AUTO/PC/BULK もそこ）。
-- 人の数え方: 個人＝customers.id（証件の表の写しがある人だけ）・法人の司機＝customer_contacts.id。来場の回数は counter_sessions から数え、別に持たない。
-- ⚠️ updated_at / seen_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
-- reset では 3 表とも残す（KEEP）：管理者・店員が決めた設定と、客がもう聞いた案内の控えなので。

-- 1) 全体の開関と門槛（1 行だけ）。行が無ければ既定（開・60 日・3 回・90 日あいたら通常へ戻す）
CREATE TABLE counter_voice_familiar_settings (
    id          SMALLINT     PRIMARY KEY CHECK (id = 1),
    enabled     BOOLEAN      NOT NULL,
    window_days INTEGER      NOT NULL CHECK (window_days BETWEEN 1 AND 365),
    min_visits  INTEGER      NOT NULL CHECK (min_visits BETWEEN 1 AND 100),
    idle_days   INTEGER      NOT NULL DEFAULT 90 CHECK (idle_days BETWEEN 1 AND 365),
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(50)
);

-- 2) 人ごとの固定（PC の喇叭＝PC・熟客一覧の一括＝BULK）。行が無い人は「自動」
CREATE TABLE counter_voice_familiar_overrides (
    person_kind VARCHAR(10)  NOT NULL CHECK (person_kind IN ('CUSTOMER', 'CONTACT')),
    person_id   BIGINT       NOT NULL CHECK (person_id > 0),
    mode        VARCHAR(12)  NOT NULL CHECK (mode IN ('ALWAYS_MUTE', 'ALWAYS_PLAY')),
    source      VARCHAR(5)   NOT NULL CHECK (source IN ('PC', 'BULK')),
    updated_at  TIMESTAMP    NOT NULL,
    updated_by  VARCHAR(50),
    PRIMARY KEY (person_kind, person_id)
);

-- 3) 改版の保護: この人がどの頁の案内を、どの版まで聞いたか（版が上がった頁は熟客にも 1 回だけ全部流す）
CREATE TABLE counter_voice_page_seen (
    person_kind   VARCHAR(10) NOT NULL CHECK (person_kind IN ('CUSTOMER', 'CONTACT')),
    person_id     BIGINT      NOT NULL CHECK (person_id > 0),
    page          VARCHAR(40) NOT NULL CHECK (page ~ '^[A-Za-z0-9_]{1,40}$'),
    guide_version INTEGER     NOT NULL CHECK (guide_version BETWEEN 1 AND 10000),
    seen_at       TIMESTAMP   NOT NULL,
    PRIMARY KEY (person_kind, person_id, page)
);
