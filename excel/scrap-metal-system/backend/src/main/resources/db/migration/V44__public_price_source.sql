-- ============================================================================
-- 官网公開価格の主源化（订单系统 = 唯一の価格主系統・唯一の revision 分配者）
-- 契約: jinwa-price-sync-v2.0.0 / 官网 commit 1229854b92e62c62a6994201b4ee4aa093229e32
-- ============================================================================
--
-- この移行だけで「公開価格の子ドメイン」を丸ごと立てる。番号は全体で 1 本の資源なので
-- 複数に割らず V44 の 1 本にまとめた。
--
-- 【この移行が守っている 5 つの契約】
--  1. 内部商品には<b>不変の統合ID</b>がある。名前で身元を決めない（名前は変わる）
--  2. 公開 18 項は固定。身元（UUID + slug）は契約が決めた定数で、こちらで発明しない
--  3. revision は<b>2 段階予約</b>で払い出す。短事務で RESERVED を先に確定させるので、
--     主事務が落ちても番号は戻らない（＝監査可能な欠番が残る。これは仕様）
--  4. Outbox の正本は<b>不可変の生バイト</b>。再直列化した本文で送り直してはならない
--  5. 監査の actor は operators へ FK しない。9/1 リセットで operators は
--     TRUNCATE RESTART IDENTITY されるので、FK があるとリセットが止まるか監査が嘘になる
--
-- 【時刻の型について】
-- 既存テーブルは TIMESTAMP（タイムゾーン無し）で統一されているが、この子ドメインだけは
-- TIMESTAMPTZ を使う。契約が「effectiveAt の JST 業務日 = 18 項の effectiveDate」を
-- 要求しており、瞬間（instant）と日付（JST の暦日）を混同すると 1 日ずれるため。
-- 「UTC で日付を切ってから JST と称する」のが契約の名指しする事故なので、
-- 瞬間は瞬間として保存し、日付への変換は JstBusinessDate 1 箇所だけで行う。
--
-- 【MAPPING_REVIEW】
-- 受控 60 の名簿と 60→18 の対応は<b>業務判断</b>であり、この移行では 1 行も入れない。
-- public_price_items（固定 18 の身元）だけは契約の定数なので入れる。
-- controlled_products と public_price_mappings は空で作られ、大王の確認後に入る。
-- 空のままなら真実の草稿は作れず、preview も publication も出せない（アプリ側で門を閉じる）。

-- ============================================================
-- 1. 内部商品の不変な身元と行バージョン
-- ============================================================
--
-- integration_id: 商品の一生を通じて変わらない UUID。改名しても分類を変えても不変。
--                 Excel の 1 行 1 行がこれを持って上がってくる（名前照合を禁じるため）
-- canonical_code: 人が読める安定コード。<b>名前からは作らない</b>（名前が変われば
--                 コードも変わってしまい「不変な身元」ではなくなる）。id から一度だけ導き、
--                 以後アプリは絶対に再生成しない
-- row_version   : 楽観ロック。Excel の一括取込が「編集していた版」と突き合わせるために要る

ALTER TABLE products ADD COLUMN IF NOT EXISTS integration_id UUID;
ALTER TABLE products ADD COLUMN IF NOT EXISTS canonical_code VARCHAR(64);
ALTER TABLE products ADD COLUMN IF NOT EXISTS row_version BIGINT NOT NULL DEFAULT 0;

UPDATE products SET integration_id = gen_random_uuid() WHERE integration_id IS NULL;
UPDATE products SET canonical_code = 'prod-' || lpad(id::text, 5, '0') WHERE canonical_code IS NULL;

ALTER TABLE products ALTER COLUMN integration_id SET NOT NULL;
ALTER TABLE products ALTER COLUMN canonical_code SET NOT NULL;
ALTER TABLE products ALTER COLUMN integration_id SET DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS uk_products_integration_id ON products (integration_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_products_canonical_code ON products (canonical_code);

-- 【なぜトリガーなのか】
-- 商品を作る経路は 1 本ではない: 画面の商品登録、DataInitializer の初期シード、
-- そして<b>伝票入力で未知の品名が来たときの自動作成</b>（SlipService.ensureProductExists）。
-- 最後の経路は VBA 同期からも通り、毎日 50〜90 件の開単が通っている現役の道。
-- 「新しい列を埋める」をアプリの各経路に足して回ると、必ずどれか 1 本を書き忘れる
-- （そして書き忘れたその 1 本が、本番で最も多く通る道だったりする）。
-- DB 側の 1 箇所で埋めれば、経路が今後増えても漏れない。
CREATE OR REPLACE FUNCTION products_assign_integration_identity() RETURNS trigger AS $$
BEGIN
    IF NEW.integration_id IS NULL THEN
        NEW.integration_id := gen_random_uuid();
    END IF;
    IF NEW.canonical_code IS NULL THEN
        -- 列の DEFAULT では id を参照できないのでここで組む。
        -- BEFORE INSERT の時点で serial の DEFAULT は既に評価済み（NEW.id は入っている）。
        NEW.canonical_code := 'prod-' || lpad(NEW.id::text, 5, '0');
    END IF;
    IF NEW.row_version IS NULL THEN
        NEW.row_version := 0;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_assign_integration_identity ON products;
CREATE TRIGGER trg_products_assign_integration_identity
    BEFORE INSERT ON products
    FOR EACH ROW EXECUTE FUNCTION products_assign_integration_identity();

-- 身元は<b>不変</b>。改名しても分類を変えても変わらない、というのが約束なので、
-- 変えようとしたら DB が拒む。アプリのどこかが整行 update で古い値を書き戻す事故も
-- ここで止まる（「気づかないうちに身元が入れ替わる」のが一番怖い）。
CREATE OR REPLACE FUNCTION products_reject_identity_change() RETURNS trigger AS $$
BEGIN
    IF NEW.integration_id IS DISTINCT FROM OLD.integration_id THEN
        RAISE EXCEPTION 'products.integration_id は不変です（id=%）', OLD.id;
    END IF;
    IF NEW.canonical_code IS DISTINCT FROM OLD.canonical_code THEN
        RAISE EXCEPTION 'products.canonical_code は不変です（id=%）', OLD.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_reject_identity_change ON products;
CREATE TRIGGER trg_products_reject_identity_change
    BEFORE UPDATE ON products
    FOR EACH ROW EXECUTE FUNCTION products_reject_identity_change();

-- 受控 60 の全体価格版本。Excel 取込も通常 Web 改価も、成功のたびに 1 だけ増やす。
-- grant の baseVersion はこの値を指す（CAS の基準）。
CREATE TABLE IF NOT EXISTS controlled_price_state (
    id                   SMALLINT PRIMARY KEY DEFAULT 1,
    global_price_version BIGINT NOT NULL DEFAULT 0,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_controlled_price_state_single_row CHECK (id = 1)
);
INSERT INTO controlled_price_state (id, global_price_version)
VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

-- 受控 60 の名簿。空のまま作る（MAPPING_REVIEW）。
-- products への FK は<b>意図的に張る</b> — 公開項目に紐づく商品の物理削除を
-- DB 側でも止めたいから（アプリ側のガードと二重防御）。products は 9/1 リセットの
-- KEEP なので、この FK がリセットを止めることはない。
CREATE TABLE IF NOT EXISTS controlled_products (
    product_id      BIGINT PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT,
    added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(64),
    actor_name        VARCHAR(100),
    note            TEXT
);

-- ============================================================
-- 2. 固定 18 項の身元（契約の定数）
-- ============================================================
--
-- ここは契約 catalog-items.json の写し。<b>内部の id や品名ではない</b>ので直書きしてよい
-- （開発ミラーと本番で違う値になり得るのは内部品目の話）。
-- 起動時に vendor バンドルの catalog-items.json と突き合わせ、食い違えば起動を止める。
CREATE TABLE IF NOT EXISTS public_price_items (
    public_item_id UUID PRIMARY KEY,
    slug           VARCHAR(120) NOT NULL UNIQUE,
    name_ja        VARCHAR(120) NOT NULL,
    display_mode   VARCHAR(16)  NOT NULL,
    unit           VARCHAR(8)   NOT NULL,
    sort_order     INT          NOT NULL,
    CONSTRAINT ck_public_price_items_mode CHECK (display_mode IN ('highest','reference','range','quote')),
    CONSTRAINT ck_public_price_items_unit CHECK (unit IN ('kg','t','item'))
);

INSERT INTO public_price_items (public_item_id, slug, name_ja, display_mode, unit, sort_order) VALUES
    ('8536d12a-7c89-5437-ae20-08d9eb4a9600', 'iron-scrap', '鉄', 'reference', 'kg', 1),
    ('311fdb55-e46a-588f-a887-709831be9bef', 'copper-scrap', '銅', 'highest', 'kg', 2),
    ('8a5e56d9-f584-55f2-abc9-64d63abb7748', 'copper-pipe', '銅管・被覆銅管', 'quote', 'kg', 3),
    ('73c82bce-0c21-55d2-8f73-52ea3676b6b3', 'single-core-wire', '一本線', 'reference', 'kg', 4),
    ('4ad036d5-23b5-5239-88db-45c63c04d387', 'three-core-wire', '三本線', 'quote', 'kg', 5),
    ('17fe65be-5777-508b-a4c8-042aa5860417', 'power-tools', '電動工具', 'reference', 'kg', 6),
    ('f5969b08-9c7d-5ca4-a8ae-b37e583d4c15', 'gunmetal', '砲金', 'highest', 'kg', 7),
    ('da758745-1cde-5bd1-9ff1-5e0cb57d37fb', 'brass', '真鍮', 'highest', 'kg', 8),
    ('24796a23-3b13-5ecb-8063-c6c75453d8d5', 'va-wire', 'F線', 'reference', 'kg', 9),
    ('2877f3a3-acb6-50a2-94a6-d3fd75d5d38c', 'mixed-wire', '雑線', 'reference', 'kg', 10),
    ('0fba1dc2-efd6-5f82-acb9-8781edd16cfa', 'stainless-steel', 'ステン', 'highest', 'kg', 11),
    ('b8765df8-ab78-5628-a53a-7e6ede11ec7f', 'motors', 'モーター', 'highest', 'kg', 12),
    ('45ed4dfa-6f95-58bc-ba0d-3e0800f16f56', 'aluminum-sash', 'アルミサッシ', 'reference', 'kg', 13),
    ('9521a228-bb86-5251-a0dd-a49c97b64197', 'aluminum-wheels', 'アルミホイール', 'reference', 'kg', 14),
    ('3e9dc69d-c2fe-5203-b99c-7300e82c1a0e', 'industrial-mixed-scrap', '工業雑品', 'reference', 'kg', 15),
    ('767416e8-a216-5ad3-89bd-d26aee418e8d', 'premium-mixed-scrap', '上雑品', 'reference', 'kg', 16),
    ('d4fd87ad-8ec6-53be-a6fa-cd6ee2001699', 'batteries', 'バッテリー', 'highest', 'kg', 17),
    ('ba4317b0-4a17-5302-9ef8-b8dfdc5075a6', 'water-heaters', '給湯器', 'reference', 'kg', 18)
ON CONFLICT (public_item_id) DO NOTHING;

-- 60→18 の対応。版ごとに丸ごと差し替える（部分更新はしない）。
CREATE TABLE IF NOT EXISTS public_price_mapping_versions (
    id                BIGSERIAL PRIMARY KEY,
    -- wire の mappingVersion にそのまま載る。schema の pattern ^[A-Za-z0-9._-]+$ に従う
    mapping_version   VARCHAR(120) NOT NULL UNIQUE,
    status            VARCHAR(16)  NOT NULL DEFAULT 'DRAFT',
    confirmed_at      TIMESTAMPTZ,
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(64),
    actor_name        VARCHAR(100),
    note              TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_mapping_version_status CHECK (status IN ('DRAFT','CONFIRMED','SUPERSEDED')),
    CONSTRAINT ck_mapping_version_pattern CHECK (mapping_version ~ '^[A-Za-z0-9._-]+$')
);

-- 「どの公開項目が、どの内部商品から値を取るか」。
-- 1 公開項目に複数行を許すのは displayMode=highest（組の中の最高値）を表せるようにするため。
-- ただし「固定 1 件に束ねる」か「組の最高値」かは大王の裁定待ち（Q3）なので、
-- 解釈は selection_rule 列に明示して保存する（コードに埋めない）。
CREATE TABLE IF NOT EXISTS public_price_mappings (
    id                 BIGSERIAL PRIMARY KEY,
    mapping_version_id BIGINT NOT NULL REFERENCES public_price_mapping_versions(id) ON DELETE CASCADE,
    public_item_id     UUID   NOT NULL REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    -- NO_INTERNAL_SOURCE のときだけ NULL。それ以外は必ず商品を指す
    product_id         BIGINT REFERENCES products(id) ON DELETE RESTRICT,
    -- SINGLE            = この 1 件で決まる
    -- GROUP_MAX         = 同一公開項目の行のうち最高単価を採る
    -- NO_INTERNAL_SOURCE = 内部に対応商品が無いことを<b>明示的に宣言する</b>
    --   （quote 表示の項目向け。宣言が無いと「決め忘れ」と「対応無しと決めた」を
    --     区別できず、沈黙が決定の代わりになってしまう）
    selection_rule     VARCHAR(24) NOT NULL,
    note               TEXT,
    CONSTRAINT ck_public_price_mapping_rule
        CHECK (selection_rule IN ('SINGLE','GROUP_MAX','NO_INTERNAL_SOURCE')),
    CONSTRAINT ck_public_price_mapping_product
        CHECK ((selection_rule = 'NO_INTERNAL_SOURCE' AND product_id IS NULL)
            OR (selection_rule <> 'NO_INTERNAL_SOURCE' AND product_id IS NOT NULL))
);
-- 「同じ版で同じ公開項目に同じ商品を 2 回」を禁じる。product_id が NULL の行は
-- UNIQUE では重複扱いにならないので、NO_INTERNAL_SOURCE 側は別の部分索引で 1 本に縛る。
CREATE UNIQUE INDEX IF NOT EXISTS uk_public_price_mapping
    ON public_price_mappings (mapping_version_id, public_item_id, product_id)
    WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uk_public_price_mapping_no_source
    ON public_price_mappings (mapping_version_id, public_item_id)
    WHERE product_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_public_price_mappings_version ON public_price_mappings (mapping_version_id);

-- ============================================================
-- 3. 候補（草稿 / 影子 / 回滚）
-- ============================================================
CREATE TABLE IF NOT EXISTS public_price_candidates (
    id                 UUID PRIMARY KEY,
    kind               VARCHAR(16) NOT NULL,
    -- 由来した受控 60 の全体価格版本。Excel 取込直後の草稿はこの値で追跡できる
    source_version     BIGINT NOT NULL,
    mapping_version    VARCHAR(120) NOT NULL,
    -- 同じ候補を作り直すたびに増える。preview はこれを束縛して「候補が変わった」を検出する
    candidate_version  BIGINT NOT NULL DEFAULT 1,
    checksum           VARCHAR(71) NOT NULL,
    origin             VARCHAR(24) NOT NULL,
    rollback_of_revision BIGINT,
    generated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_candidate_kind CHECK (kind IN ('DRAFT','SHADOW','ROLLBACK')),
    CONSTRAINT ck_candidate_origin CHECK (origin IN ('order_ui','excel_emergency','rollback')),
    CONSTRAINT ck_candidate_rollback CHECK (
        (origin = 'rollback' AND rollback_of_revision IS NOT NULL)
        OR (origin <> 'rollback' AND rollback_of_revision IS NULL))
);

CREATE TABLE IF NOT EXISTS public_price_candidate_items (
    id             BIGSERIAL PRIMARY KEY,
    candidate_id   UUID NOT NULL REFERENCES public_price_candidates(id) ON DELETE CASCADE,
    public_item_id UUID NOT NULL REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    slug           VARCHAR(120) NOT NULL,
    display_mode   VARCHAR(16) NOT NULL,
    price_low      INTEGER,
    price_high     INTEGER,
    unit           VARCHAR(8) NOT NULL,
    tax_included   BOOLEAN NOT NULL DEFAULT TRUE,
    effective_date DATE NOT NULL,
    valid_until    DATE NOT NULL,
    item_order     INT NOT NULL,
    -- 値の出どころ（監査用。公開載荷には絶対に載せない）
    source_product_id BIGINT,
    CONSTRAINT uk_candidate_item UNIQUE (candidate_id, public_item_id),
    -- 契約 §6: quote は両方 null、それ以外は両方正の整数
    CONSTRAINT ck_candidate_item_price CHECK (
        (display_mode = 'quote'  AND price_low IS NULL AND price_high IS NULL)
     OR (display_mode <> 'quote' AND price_low IS NOT NULL AND price_high IS NOT NULL
         AND price_low > 0 AND price_high > 0 AND price_low <= price_high)),
    CONSTRAINT ck_candidate_item_tax CHECK (tax_included = TRUE),
    CONSTRAINT ck_candidate_item_dates CHECK (valid_until >= effective_date)
);
CREATE INDEX IF NOT EXISTS idx_candidate_items_candidate ON public_price_candidate_items (candidate_id);

-- ============================================================
-- 4. 服务端二段確認（preview → confirm）
-- ============================================================
--
-- 前端の確認ダイアログは二段確認ではない。二段目は<b>服务端の持続状態</b>で強制する。
-- preview は 10 分で失効し、1 回しか消費できず、発行時と同じ actor しか confirm できない。
CREATE TABLE IF NOT EXISTS public_price_previews (
    id                 UUID PRIMARY KEY,
    candidate_id       UUID NOT NULL REFERENCES public_price_candidates(id) ON DELETE RESTRICT,
    candidate_checksum VARCHAR(71) NOT NULL,
    candidate_version  BIGINT NOT NULL,
    mapping_version    VARCHAR(120) NOT NULL,
    publisher_epoch    BIGINT NOT NULL,
    base_revision      BIGINT NOT NULL,
    base_checksum      VARCHAR(71) NOT NULL,
    -- 完全 18 項の差異の決定的ハッシュ。preview で見せた差異と confirm 時の差異が
    -- 1 項でも違えば拒否するための束縛
    diff_hash          VARCHAR(71) NOT NULL,
    -- 発行時点の権限スナップショット（operators へ FK しない）
    actor_operator_id  BIGINT NOT NULL,
    actor_login_code   VARCHAR(64) NOT NULL,
    actor_name         VARCHAR(100),
    actor_role         VARCHAR(32) NOT NULL,
    actor_capabilities TEXT NOT NULL,
    issued_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at         TIMESTAMPTZ NOT NULL,
    consumed_at        TIMESTAMPTZ,
    consumed_command_id VARCHAR(120),
    status             VARCHAR(16) NOT NULL DEFAULT 'ISSUED',
    CONSTRAINT ck_preview_status CHECK (status IN ('ISSUED','CONSUMED','EXPIRED','SUPERSEDED'))
);
CREATE INDEX IF NOT EXISTS idx_previews_candidate ON public_price_previews (candidate_id);

-- ============================================================
-- 5. revision の 2 段階予約 + 全体 single-flight
-- ============================================================
--
-- カウンタは単行。confirm の第 1 段（独立短事務）でここを行ロックして払い出し、
-- RESERVED を<b>先に確定（COMMIT）</b>させる。だから主事務が落ちても番号は戻らない。
-- 「同じ事務でロールバックした番号」を欠番と呼んではいけない、という契約の但し書きは
-- この構造で機械的に守られる。
CREATE TABLE IF NOT EXISTS publication_revision_counter (
    id            SMALLINT PRIMARY KEY DEFAULT 1,
    last_revision BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT ck_publication_revision_counter_single_row CHECK (id = 1)
);
INSERT INTO publication_revision_counter (id, last_revision) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS publication_revision_reservations (
    id                UUID PRIMARY KEY,
    revision          BIGINT NOT NULL UNIQUE,
    status            VARCHAR(16) NOT NULL,
    -- confirm の冪等キー。同じ commandId の再送で 2 本目の revision を出さないための唯一制約
    command_id        VARCHAR(120) NOT NULL UNIQUE,
    preview_id        UUID NOT NULL,
    candidate_id      UUID NOT NULL,
    base_revision     BIGINT NOT NULL,
    base_checksum     VARCHAR(71) NOT NULL,
    publisher_epoch   BIGINT NOT NULL,
    actor_operator_id BIGINT NOT NULL,
    actor_login_code  VARCHAR(64) NOT NULL,
    actor_name        VARCHAR(100),
    actor_role        VARCHAR(32) NOT NULL,
    reserved_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at       TIMESTAMPTZ,
    publication_id    UUID,
    -- ABANDONED になった理由。欠番には必ず理由が要る（後から誰も説明できない番号を残さない）
    abandon_reason    TEXT,
    CONSTRAINT ck_reservation_status CHECK (status IN ('RESERVED','CONSUMED','ABANDONED'))
);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON publication_revision_reservations (status, reserved_at);

-- 正式 publication の single-flight ヘッド。単行。
-- preview の発行と confirm の両方がここをロックして「未終結の事象が無い」ことを確かめる。
CREATE TABLE IF NOT EXISTS publication_head (
    id               SMALLINT PRIMARY KEY DEFAULT 1,
    current_event_id UUID,
    current_status   VARCHAR(32),
    current_revision BIGINT,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_publication_head_single_row CHECK (id = 1)
);
INSERT INTO publication_head (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 6. 不可変 publication と凍結された 18 項
-- ============================================================
CREATE TABLE IF NOT EXISTS public_price_publications (
    id                   UUID PRIMARY KEY,
    event_id             UUID NOT NULL UNIQUE,
    candidate_id         UUID NOT NULL,
    revision             BIGINT NOT NULL UNIQUE,
    base_revision        BIGINT NOT NULL,
    base_checksum        VARCHAR(71) NOT NULL,
    publisher_epoch      BIGINT NOT NULL,
    origin               VARCHAR(24) NOT NULL,
    rollback_of_revision BIGINT,
    mapping_version      VARCHAR(120) NOT NULL,
    effective_at         TIMESTAMPTZ NOT NULL,
    published_at         TIMESTAMPTZ NOT NULL,
    checksum             VARCHAR(71) NOT NULL,
    status               VARCHAR(32) NOT NULL,
    reason               TEXT NOT NULL,
    command_id           VARCHAR(120) NOT NULL UNIQUE,
    preview_id           UUID NOT NULL,
    reservation_id       UUID NOT NULL REFERENCES publication_revision_reservations(id) ON DELETE RESTRICT,
    actor_operator_id    BIGINT NOT NULL,
    actor_login_code     VARCHAR(64) NOT NULL,
    actor_name           VARCHAR(100),
    actor_role           VARCHAR(32) NOT NULL,
    actor_capabilities   TEXT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    status_changed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    reconciliation_note  TEXT,
    CONSTRAINT ck_publication_status CHECK (status IN (
        'APPROVED','DELIVERY_PENDING','RECEIPT_ACCEPTED','DELIVERED',
        'DELIVERY_FAILED','DEAD_LETTER','RECONCILIATION_REQUIRED','CANCELLED','ABANDONED')),
    CONSTRAINT ck_publication_origin CHECK (origin IN ('order_ui','excel_emergency','rollback')),
    -- 契約 §5: revision は base より真に大きい（跳号は許す）
    CONSTRAINT ck_publication_revision_gt_base CHECK (revision > base_revision),
    CONSTRAINT ck_publication_rollback CHECK (
        (origin = 'rollback' AND rollback_of_revision IS NOT NULL AND rollback_of_revision < revision)
        OR (origin <> 'rollback' AND rollback_of_revision IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_publications_status ON public_price_publications (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public_price_publication_items (
    id             BIGSERIAL PRIMARY KEY,
    publication_id UUID NOT NULL REFERENCES public_price_publications(id) ON DELETE RESTRICT,
    public_item_id UUID NOT NULL REFERENCES public_price_items(public_item_id) ON DELETE RESTRICT,
    slug           VARCHAR(120) NOT NULL,
    display_mode   VARCHAR(16) NOT NULL,
    price_low      INTEGER,
    price_high     INTEGER,
    unit           VARCHAR(8) NOT NULL,
    tax_included   BOOLEAN NOT NULL DEFAULT TRUE,
    effective_date DATE NOT NULL,
    valid_until    DATE NOT NULL,
    item_order     INT NOT NULL,
    CONSTRAINT uk_publication_item UNIQUE (publication_id, public_item_id),
    CONSTRAINT ck_publication_item_price CHECK (
        (display_mode = 'quote'  AND price_low IS NULL AND price_high IS NULL)
     OR (display_mode <> 'quote' AND price_low IS NOT NULL AND price_high IS NOT NULL
         AND price_low > 0 AND price_high > 0 AND price_low <= price_high)),
    CONSTRAINT ck_publication_item_tax CHECK (tax_included = TRUE),
    CONSTRAINT ck_publication_item_dates CHECK (valid_until >= effective_date)
);
CREATE INDEX IF NOT EXISTS idx_publication_items_publication ON public_price_publication_items (publication_id);

-- ============================================================
-- 7. Outbox / 投遞試行 / 回執
-- ============================================================
--
-- raw_body は BYTEA。TEXT にすると「符号化・改行・バイトが変わらない」ことを別途
-- 証明しないといけなくなる（契約が明示的に要求している）。最初から BYTEA なら証明が要らない。
CREATE TABLE IF NOT EXISTS price_publish_outbox (
    id               UUID PRIMARY KEY,
    publication_id   UUID REFERENCES public_price_publications(id) ON DELETE RESTRICT,
    candidate_id     UUID,
    event_id         UUID NOT NULL UNIQUE,
    endpoint         VARCHAR(24) NOT NULL,
    raw_body         BYTEA NOT NULL,
    raw_body_sha256  CHAR(64) NOT NULL,
    checksum         VARCHAR(71),
    revision         BIGINT,
    -- effectiveAt に達するまで worker は取らない（契約 §4 の門）
    available_at     TIMESTAMPTZ NOT NULL,
    status           VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    attempt_count    INT NOT NULL DEFAULT 0,
    next_attempt_at  TIMESTAMPTZ,
    locked_at        TIMESTAMPTZ,
    last_error       TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_outbox_endpoint CHECK (endpoint IN ('PUBLICATION','SHADOW','STATE')),
    -- RECEIPT_ACCEPTED = 回執の厳格検証は通ったが、官网の公開投影がまだ ready でない状態。
    --   自動では再送しない（auto-claim の対象は PENDING / FAILED のみ）。
    --   投影状態を取り直すには同じ生バイトを<b>意図して</b>再送する（契約 §6）。
    CONSTRAINT ck_outbox_status CHECK (status IN
        ('PENDING','INFLIGHT','RECEIPT_ACCEPTED','DELIVERED','FAILED','DEAD_LETTER',
         'RECONCILIATION_REQUIRED'))
);
CREATE INDEX IF NOT EXISTS idx_outbox_dispatch ON price_publish_outbox (status, available_at, next_attempt_at);

-- 送る<b>前に</b>必ず 1 行書く。最初の応答が失われても「送った事実」が残るので、
-- 2 回目に idempotent_replay=true の回執を受け取っても正当に受理できる。
-- 逆に対応する試行が 1 行も無いのに replay 回執が来たら、それは異常 200（対帳へ）。
CREATE TABLE IF NOT EXISTS price_publish_delivery_attempts (
    id                   UUID PRIMARY KEY,
    outbox_id            UUID NOT NULL REFERENCES price_publish_outbox(id) ON DELETE RESTRICT,
    event_id             UUID NOT NULL,
    attempt_no           INT NOT NULL,
    request_id           VARCHAR(128) NOT NULL,
    raw_body_sha256      CHAR(64) NOT NULL,
    signature_timestamp  BIGINT NOT NULL,
    key_id               VARCHAR(64) NOT NULL,
    sent_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at         TIMESTAMPTZ,
    http_status          INT,
    outcome              VARCHAR(32),
    error_code           VARCHAR(64),
    note                 TEXT,
    CONSTRAINT uk_delivery_attempt UNIQUE (outbox_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_delivery_attempts_event ON price_publish_delivery_attempts (event_id);

CREATE TABLE IF NOT EXISTS price_publish_receipts (
    id                      UUID PRIMARY KEY,
    publication_id          UUID NOT NULL REFERENCES public_price_publications(id) ON DELETE RESTRICT,
    attempt_id              UUID NOT NULL REFERENCES price_publish_delivery_attempts(id) ON DELETE RESTRICT,
    receipt_id              UUID NOT NULL,
    event_id                UUID NOT NULL,
    candidate_id            UUID NOT NULL,
    publisher_epoch         BIGINT NOT NULL,
    received_revision       BIGINT NOT NULL,
    applied_revision        BIGINT NOT NULL,
    applied_checksum        VARCHAR(71) NOT NULL,
    current_active_revision BIGINT NOT NULL,
    current_active_checksum VARCHAR(71) NOT NULL,
    activation              VARCHAR(24) NOT NULL,
    idempotent_replay       BOOLEAN NOT NULL,
    data_commit_status      VARCHAR(24) NOT NULL,
    projection_status       VARCHAR(24) NOT NULL,
    projection_job_id       UUID NOT NULL,
    first_received_at       TIMESTAMPTZ NOT NULL,
    responded_at            TIMESTAMPTZ NOT NULL,
    raw_receipt             BYTEA NOT NULL,
    accepted_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_publish_receipt_event UNIQUE (event_id)
);

CREATE TABLE IF NOT EXISTS price_shadow_receipts (
    id                          UUID PRIMARY KEY,
    candidate_id                UUID NOT NULL,
    attempt_id                  UUID NOT NULL REFERENCES price_publish_delivery_attempts(id) ON DELETE RESTRICT,
    receipt_id                  UUID NOT NULL,
    event_id                    UUID NOT NULL,
    shadow_epoch                UUID NOT NULL,
    source_version              BIGINT NOT NULL,
    received_checksum           VARCHAR(71) NOT NULL,
    current_active_revision     BIGINT,
    current_active_checksum     VARCHAR(71),
    current_shadow_epoch        UUID NOT NULL,
    last_accepted_source_version BIGINT NOT NULL,
    difference_count            INT NOT NULL,
    unexplained_count           INT NOT NULL,
    difference_digest           VARCHAR(71) NOT NULL,
    idempotent_replay           BOOLEAN NOT NULL,
    first_received_at           TIMESTAMPTZ NOT NULL,
    responded_at                TIMESTAMPTZ NOT NULL,
    raw_receipt                 BYTEA NOT NULL,
    accepted_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_shadow_receipt_event UNIQUE (event_id)
);

-- 影子の source_version は<b>跨リセットで持続する</b>連番（契約 §4）。
-- 官网が持つ currentShadowEpoch / lastAcceptedSourceVersion は<b>読むだけ</b>。
-- こちらで epoch を作ってはいけないので、観測した値を控えるだけの列にしてある。
CREATE TABLE IF NOT EXISTS price_shadow_state (
    id                            SMALLINT PRIMARY KEY DEFAULT 1,
    next_source_version           BIGINT NOT NULL DEFAULT 1,
    observed_shadow_epoch         UUID,
    observed_last_accepted_version BIGINT,
    observed_at                   TIMESTAMPTZ,
    CONSTRAINT ck_price_shadow_state_single_row CHECK (id = 1)
);
INSERT INTO price_shadow_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 官网 active-state の最後の観測。publicationReady=false のときは base が無いので
-- 正式 preview / confirm / publication を止める（bootstrap は<b>実装しない</b>）。
CREATE TABLE IF NOT EXISTS website_active_state_snapshots (
    id                           BIGSERIAL PRIMARY KEY,
    event_id                     UUID NOT NULL,
    source_mode                  VARCHAR(32) NOT NULL,
    publisher_epoch              BIGINT NOT NULL,
    publication_ready            BOOLEAN NOT NULL,
    current_active_revision      BIGINT,
    current_active_checksum      VARCHAR(71),
    shadow_accepted              BOOLEAN NOT NULL,
    current_shadow_epoch         UUID,
    last_accepted_source_version BIGINT,
    observed_at                  TIMESTAMPTZ NOT NULL,
    fetched_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_active_state_ready_pair CHECK (
        (publication_ready = TRUE  AND current_active_revision IS NOT NULL AND current_active_checksum IS NOT NULL)
     OR (publication_ready = FALSE AND current_active_revision IS NULL     AND current_active_checksum IS NULL)),
    CONSTRAINT ck_active_state_shadow_pair CHECK (
        (shadow_accepted = TRUE  AND current_shadow_epoch IS NOT NULL AND last_accepted_source_version IS NOT NULL)
     OR (shadow_accepted = FALSE AND current_shadow_epoch IS NULL     AND last_accepted_source_version IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_active_state_fetched ON website_active_state_snapshots (fetched_at DESC);

-- ============================================================
-- 8. Excel 紧急候選入口
-- ============================================================
--
-- モードは<b>単行・持続・自動 TTL 無し</b>。15 分は grant の話であってモードの話ではない。
-- excel_grant_epoch は订单系统ローカルの整数で、官网の publisher_epoch とは無関係。
CREATE TABLE IF NOT EXISTS excel_emergency_mode (
    id                 SMALLINT PRIMARY KEY DEFAULT 1,
    enabled            BOOLEAN NOT NULL DEFAULT FALSE,
    excel_grant_epoch  BIGINT NOT NULL DEFAULT 1,
    opened_at          TIMESTAMPTZ,
    opened_by_operator_id BIGINT,
    opened_by_login_code  VARCHAR(64),
    opened_reason      TEXT,
    closed_at          TIMESTAMPTZ,
    closed_by_operator_id BIGINT,
    closed_by_login_code  VARCHAR(64),
    last_reminder_at   TIMESTAMPTZ,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_excel_emergency_mode_single_row CHECK (id = 1)
);
INSERT INTO excel_emergency_mode (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS excel_emergency_audit (
    id                BIGSERIAL PRIMARY KEY,
    action            VARCHAR(32) NOT NULL,
    excel_grant_epoch BIGINT NOT NULL,
    detail            TEXT,
    actor_operator_id BIGINT,
    actor_login_code  VARCHAR(64),
    actor_name        VARCHAR(100),
    actor_role        VARCHAR(32),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 站内の毎時提醒。<b>プロセス内 timer を唯一の事実源にしない</b>ため表に残す。
CREATE TABLE IF NOT EXISTS excel_emergency_reminders (
    id                BIGSERIAL PRIMARY KEY,
    excel_grant_epoch BIGINT NOT NULL,
    generated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- 生成時点で active だった ADMIN の login_code をカンマ区切りで控える（可視範囲の監査）
    visible_to        TEXT NOT NULL,
    external_notify_ok BOOLEAN,
    external_notify_error TEXT,
    acknowledged_at   TIMESTAMPTZ,
    acknowledged_by   VARCHAR(64)
);
CREATE INDEX IF NOT EXISTS idx_excel_reminders_generated ON excel_emergency_reminders (generated_at DESC);

-- ephemeral: 未使用の grant。<b>リセットで消してよい</b>ので durable 側と分ける。
-- 平文 code は保存しない（hash だけ）。
CREATE TABLE IF NOT EXISTS excel_price_grants (
    id                UUID PRIMARY KEY,
    code_hash         CHAR(64) NOT NULL UNIQUE,
    purpose           VARCHAR(64) NOT NULL,
    reason            TEXT NOT NULL,
    base_version      BIGINT NOT NULL,
    template_version  VARCHAR(32) NOT NULL,
    excel_grant_epoch BIGINT NOT NULL,
    status            VARCHAR(16) NOT NULL DEFAULT 'ISSUED',
    issuer_operator_id BIGINT NOT NULL,
    issuer_login_code  VARCHAR(64) NOT NULL,
    issuer_name        VARCHAR(100),
    issued_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at        TIMESTAMPTZ NOT NULL,
    revoked_at        TIMESTAMPTZ,
    CONSTRAINT ck_excel_grant_status CHECK (status IN ('ISSUED','EXPIRED','REVOKED','CONSUMED'))
);

-- durable: 消費済み grant の最小限の再送束縛。<b>リセットで消さない</b>。
-- 応答が失われた再送に対し「元の import receipt を読むだけで返す」ために要る。
CREATE TABLE IF NOT EXISTS excel_price_grants_consumed (
    id                 UUID PRIMARY KEY,
    code_hash          CHAR(64) NOT NULL UNIQUE,
    request_id         VARCHAR(128) NOT NULL,
    payload_hash       CHAR(64) NOT NULL,
    import_batch_id    UUID NOT NULL,
    excel_grant_epoch  BIGINT NOT NULL,
    consumed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uk_excel_grant_consumed_binding UNIQUE (code_hash, request_id, payload_hash)
);

CREATE TABLE IF NOT EXISTS excel_import_batches (
    id                     UUID PRIMARY KEY,
    grant_id               UUID NOT NULL,
    request_id             VARCHAR(128) NOT NULL,
    payload_hash           CHAR(64) NOT NULL,
    template_version       VARCHAR(32) NOT NULL,
    base_version           BIGINT NOT NULL,
    resulting_version      BIGINT NOT NULL,
    item_count             INT NOT NULL,
    changed_count          INT NOT NULL,
    candidate_id           UUID,
    excel_grant_epoch      BIGINT NOT NULL,
    actor_operator_id      BIGINT NOT NULL,
    actor_login_code       VARCHAR(64) NOT NULL,
    actor_name             VARCHAR(100),
    actor_role             VARCHAR(32) NOT NULL,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS excel_import_batch_items (
    id              BIGSERIAL PRIMARY KEY,
    batch_id        UUID NOT NULL REFERENCES excel_import_batches(id) ON DELETE RESTRICT,
    product_id      BIGINT NOT NULL,
    integration_id  UUID NOT NULL,
    canonical_code  VARCHAR(64) NOT NULL,
    source_row_no   INT NOT NULL,
    -- 生のセル文字列。丸めや変換の前の姿を残す（後から「何が来たか」を争えるように）
    raw_cell        VARCHAR(255) NOT NULL,
    old_price       NUMERIC(12,2) NOT NULL,
    new_price       NUMERIC(12,2) NOT NULL,
    old_row_version BIGINT NOT NULL,
    new_row_version BIGINT NOT NULL,
    CONSTRAINT uk_excel_import_batch_item UNIQUE (batch_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_excel_import_items_batch ON excel_import_batch_items (batch_id);

-- ============================================================
-- 9. 権限（capability）とトークン世代
-- ============================================================
--
-- 【なぜ operator_id ではなく login_code を鍵にするのか】
-- 9/1 リセットは operators を TRUNCATE ... RESTART IDENTITY する。id は 1 から振り直され、
-- DataInitializer が rika / ryui / makoto を作り直す。ここで operator_id を鍵にすると、
-- リセット前に PRICE_PUBLISH を持っていた id=1 の権限が、リセット後の<b>別人</b>に付く。
-- login_code は人の業務上の識別子で再作成後も同じなので、これを鍵にする。
-- operator_id は「付与した時点のスナップショット」としてだけ持つ（FK は張らない）。
CREATE TABLE IF NOT EXISTS operator_capabilities (
    id                 BIGSERIAL PRIMARY KEY,
    login_code         VARCHAR(64) NOT NULL,
    capability         VARCHAR(64) NOT NULL,
    granted_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    granted_by_operator_id BIGINT,
    granted_by_login_code  VARCHAR(64),
    granted_operator_id_snapshot BIGINT,
    revoked_at         TIMESTAMPTZ,
    note               TEXT,
    CONSTRAINT uk_operator_capability UNIQUE (login_code, capability)
);
CREATE INDEX IF NOT EXISTS idx_operator_capabilities_login ON operator_capabilities (login_code) WHERE revoked_at IS NULL;

-- JWT の世代。リセット事務の中でこれを増やすと、発行済みトークンが全部通らなくなる。
-- （現状は JWT_SECRET も回さず失効機構も無いので、旧トークンの sub=1 がリセット後の
--   別人に当たる。これはその穴を塞ぐための最小の仕掛け）
CREATE TABLE IF NOT EXISTS auth_token_epoch (
    id         SMALLINT PRIMARY KEY DEFAULT 1,
    epoch      BIGINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reason     TEXT,
    CONSTRAINT ck_auth_token_epoch_single_row CHECK (id = 1)
);
INSERT INTO auth_token_epoch (id, epoch) VALUES (1, 1) ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 10. dispatcher の一時停止（リセット前提条件）
-- ============================================================
--
-- 契約: リセット前に dispatcher を止め、pending/inflight が 0 であることを確かめる。
-- 止める手段が無いとその確認自体ができないので、表として置く（環境変数だと
-- 「止めたはず」を後から検証できない）。
CREATE TABLE IF NOT EXISTS price_dispatcher_state (
    id         SMALLINT PRIMARY KEY DEFAULT 1,
    paused     BOOLEAN NOT NULL DEFAULT FALSE,
    paused_at  TIMESTAMPTZ,
    paused_by  VARCHAR(64),
    reason     TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_price_dispatcher_state_single_row CHECK (id = 1)
);
INSERT INTO price_dispatcher_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
