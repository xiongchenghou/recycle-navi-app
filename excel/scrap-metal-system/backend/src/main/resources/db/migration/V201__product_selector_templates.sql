-- V201（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 商品選択の模板を永久保存する（裁定 201〔仮番〕・大王 2026-11-06 問答卡「全按推荐」・草稿 5qJmSMdjEFN8YUsZeokUid）
--
-- 【なぜ】模板は各電脳の localStorage にしか無く、「保存」は黙って上書き・「クリア」は黙って消していた。
--   店で開単している 2 つのアカウントはどちらも ADMIN（10-24〜11-05 本番実測）なので、役割では誰も止められない。
--   だから「止める」のではなく「旧い版が永久に残り、いつでも戻せる・誰がいつ何をしたか残る」で守る。
--
-- 【3 つの表】
--   product_selector_templates          … 模板 1 個（名前・錠・回収箱・いまの版）。行は消さない（回収箱は deleted_at）
--   product_selector_template_versions  … 保存のたびに 1 行。🔴 書き換え・削除・TRUNCATE を DB が拒む
--   product_selector_template_events    … 誰が何をしたか（保存・改名・錠・回収箱・戻す）。🔴 同上
--
-- 【誰が】saved_by / actor は login_code の文字列（FK を張らない・V44 の先例）: 操作員を物理削除しても痕跡は残る。
--   signed_name は保存のときに本人が選んだ名前（共用アカウントでは系統に人は分からないので、自分で名乗った値と明記）。
-- 【時刻】DEFAULT CURRENT_TIMESTAMP は DB の時区（本番 RDS=UTC）なので使わない。応用側が JST で書く。

CREATE TABLE product_selector_templates (
    id                 BIGSERIAL    PRIMARY KEY,
    name               VARCHAR(40)  NOT NULL DEFAULT '',
    locked             BOOLEAN      NOT NULL DEFAULT FALSE,
    deleted_at         TIMESTAMP,
    deleted_by         VARCHAR(64),
    current_version_no INTEGER      NOT NULL,
    created_at         TIMESTAMP    NOT NULL,
    created_by         VARCHAR(64)  NOT NULL,
    updated_at         TIMESTAMP    NOT NULL,
    CONSTRAINT product_selector_templates_deleted_pair CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
    CONSTRAINT product_selector_templates_version_positive CHECK (current_version_no >= 1)
);

CREATE TABLE product_selector_template_versions (
    id             BIGSERIAL    PRIMARY KEY,
    template_id    BIGINT       NOT NULL REFERENCES product_selector_templates (id),
    version_no     INTEGER      NOT NULL CHECK (version_no >= 1),
    snapshot       JSONB        NOT NULL,
    content_hash   VARCHAR(64)  NOT NULL,
    viewport_w     INTEGER,
    viewport_h     INTEGER,
    note           VARCHAR(80)  NOT NULL DEFAULT '',
    saved_by       VARCHAR(64)  NOT NULL,
    signed_name    VARCHAR(40)  NOT NULL DEFAULT '',
    saved_browser  VARCHAR(64)  NOT NULL DEFAULT '',
    created_at     TIMESTAMP    NOT NULL,
    CONSTRAINT uk_product_selector_template_versions UNIQUE (template_id, version_no)
);
CREATE INDEX idx_product_selector_template_versions_hash ON product_selector_template_versions (content_hash);

CREATE TABLE product_selector_template_events (
    id             BIGSERIAL    PRIMARY KEY,
    template_id    BIGINT       NOT NULL REFERENCES product_selector_templates (id),
    kind           VARCHAR(16)  NOT NULL CHECK (kind IN ('CREATE', 'IMPORT', 'SAVE', 'REVERT', 'RENAME', 'LOCK', 'UNLOCK', 'DELETE', 'RESTORE')),
    version_no     INTEGER,
    detail         VARCHAR(200) NOT NULL DEFAULT '',
    actor          VARCHAR(64)  NOT NULL,
    signed_name    VARCHAR(40)  NOT NULL DEFAULT '',
    saved_browser  VARCHAR(64)  NOT NULL DEFAULT '',
    created_at     TIMESTAMP    NOT NULL
);
CREATE INDEX idx_product_selector_template_events_created ON product_selector_template_events (created_at DESC, id DESC);

-- 版と記録は追記だけ。行ごとの UPDATE／DELETE と、行の trigger をすり抜ける TRUNCATE を両方止める
CREATE FUNCTION product_selector_template_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% は追記のみです（旧い版と記録は消せません・裁定 201）', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ps_template_versions_no_change BEFORE UPDATE OR DELETE ON product_selector_template_versions
    FOR EACH ROW EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_template_versions_no_truncate BEFORE TRUNCATE ON product_selector_template_versions
    FOR EACH STATEMENT EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_template_events_no_change BEFORE UPDATE OR DELETE ON product_selector_template_events
    FOR EACH ROW EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_template_events_no_truncate BEFORE TRUNCATE ON product_selector_template_events
    FOR EACH STATEMENT EXECUTE FUNCTION product_selector_template_append_only();
-- 模板そのものも消さない（回収箱＝deleted_at）。名前・錠・いまの版は変わってよい
CREATE TRIGGER trg_ps_templates_no_delete BEFORE DELETE ON product_selector_templates
    FOR EACH ROW EXECUTE FUNCTION product_selector_template_append_only();
CREATE TRIGGER trg_ps_templates_no_truncate BEFORE TRUNCATE ON product_selector_templates
    FOR EACH STATEMENT EXECUTE FUNCTION product_selector_template_append_only();
