-- V73: 伝票そのものの写真（磅秤の読み・荷台・先方の秤量票など、その取引の物証）。
--
-- これまで取引履歴に在った「写真」は顧客マスタの写真（customers.photo）で、
-- 同じ客の伝票はどれも同じ3枚を見ていた。「今日この車から何を買ったか」は
-- どこにも残っていない。金属スクラップの仕入は現物勝負なので、後から金額で
-- 揉めたときに立ち返る先を作る。
--
-- ⚠️ V50 の教訓どおり slips 本表には置かない。理由は2つあり、どちらも単独で十分:
--   ① CurrentActorService 経由の selectById が全列を運ぶ（MyBatis Plus は列を選ばない）
--   ② SlipAuditService.insertAction が objectMapper.writeValueAsString(slip) を書くので、
--      slips に画像列があると<b>監査行1本ごとに base64 が丸ごと乗る</b>
-- 独立表 + 専用エンドポイントで、一覧クエリは原図バイトに一切触れない。
--
-- ⚠️ この表は<b>2種類のバイトを同じ行に持つ</b>（原図 image_bytes とサムネ thumb_bytes）。
-- 一覧は 1 ページ最大 100 行なので、サムネ 1 枚でも原図を混ぜたら数 MB になる。
-- **この表に対して SELECT * を書いてはいけない。** 取る列は必ず明示すること。
-- 一覧用の一括取得は thumb_bytes だけを読み、image_bytes は「1枚を開くとき」しか読まない。
-- SlipPhotoSqlScopeTest がこの規律を文字列で固定している。
--
-- 枚数の上限（4枚）は COUNT(*) では守らない。UNIQUE(slip_id, position) +
-- CHECK(position BETWEEN 1 AND 4) で<b>DB の事実</b>にする — 2台の端末から同時に
-- 上げても 5 枚目は物理的に入らない（V68 の slot と同じ形）。
--
-- UNIQUE(slip_id, sha256) は弱電波でのダブルタップ対策。同じ写真の再送は
-- ON CONFLICT DO NOTHING で冪等になり、配額を 1 枚無駄にしない。
--
-- created_at は DB DEFAULT を持たない — RDS の now() は UTC で 9 時間ずれる
-- 既知の系統問題（CLAUDE.md「時刻列に UTC と JST が同居」）。アプリ側が
-- JST の LocalDateTime を明示的に入れる。

CREATE TABLE slip_photos (
    id BIGSERIAL PRIMARY KEY,
    slip_id BIGINT NOT NULL REFERENCES slips(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL,
    mime VARCHAR(32) NOT NULL,
    byte_size INTEGER NOT NULL,
    sha256 CHAR(64) NOT NULL,
    image_bytes BYTEA NOT NULL,
    thumb_mime VARCHAR(32) NOT NULL,
    thumb_byte_size INTEGER NOT NULL,
    thumb_bytes BYTEA NOT NULL,
    created_by_operator_id BIGINT,
    created_by_login_code VARCHAR(100),
    created_by_name VARCHAR(100),
    created_at TIMESTAMP NOT NULL,
    CONSTRAINT uk_slip_photos_position UNIQUE (slip_id, position),
    CONSTRAINT uk_slip_photos_digest UNIQUE (slip_id, sha256),
    CONSTRAINT ck_slip_photos_position CHECK (position BETWEEN 1 AND 4),
    CONSTRAINT ck_slip_photos_mime
        CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_slip_photos_thumb_mime
        CHECK (thumb_mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_slip_photos_size
        CHECK (byte_size BETWEEN 1 AND 1048576),
    CONSTRAINT ck_slip_photos_thumb_size
        CHECK (thumb_byte_size BETWEEN 1 AND 24576)
);

CREATE INDEX idx_slip_photos_slip ON slip_photos (slip_id, position);
