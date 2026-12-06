-- V68: 商品の官网向け実物写真（批4）。
--
-- V50 の教訓どおり products 本表には置かない（CurrentActorService 経由の
-- selectById が全列を運ぶ）。独立表 + 専用エンドポイントで、一覧クエリは
-- 写真バイトに一切触れない。
--
-- 単スロット（slot=1）で開始するが、官网側 wire（product-images）は position
-- 1..3 を受けるので、CHECK は 3 枠まで開けておく（将来の拡張に移行不要）。
--
-- push_state は官网への送達状態機:
--   PENDING = 未送達（公開前の商品はカード不在で送れないのも PENDING のまま待つ）
--   SENT    = 官网が受理し card へ反映済み
--   FAILED  = 送達失敗（tick が上限つきで再送する）
--
-- created_at は DB DEFAULT を持たない — RDS の now() は UTC で 9 時間ずれる
-- 既知の系統問題（CLAUDE.md「時刻列に UTC と JST が同居」）。アプリ側が
-- JST の LocalDateTime を明示的に入れる。

CREATE TABLE product_website_images (
    id BIGSERIAL PRIMARY KEY,
    product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    slot SMALLINT NOT NULL,
    mime VARCHAR(32) NOT NULL,
    byte_size INTEGER NOT NULL,
    sha256 CHAR(64) NOT NULL,
    image_bytes BYTEA NOT NULL,
    push_state VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    push_attempts INTEGER NOT NULL DEFAULT 0,
    last_push_at TIMESTAMP,
    last_push_error VARCHAR(240),
    created_by_operator_id BIGINT,
    created_by_login_code VARCHAR(100),
    created_by_name VARCHAR(100),
    created_at TIMESTAMP NOT NULL,
    CONSTRAINT uk_product_website_images_slot UNIQUE (product_id, slot),
    CONSTRAINT ck_product_website_images_slot CHECK (slot BETWEEN 1 AND 3),
    CONSTRAINT ck_product_website_images_mime
        CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_product_website_images_size
        CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_product_website_images_push_state
        CHECK (push_state IN ('PENDING', 'SENT', 'FAILED'))
);

CREATE INDEX idx_product_website_images_push
    ON product_website_images (push_state, push_attempts);
