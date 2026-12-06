-- V50: 操作員の人事档案（住所・連絡先・証件・写真）と、アカウント作成時刻。
--
-- 【なぜ operators に列を足さず別表にしたか】
-- CurrentActorService.resolveById() は <b>API リクエストのたびに</b>
-- operatorMapper.selectById() を呼ぶ。MyBatis Plus は全列を取るので、
-- base64 の写真（数十〜数百 KB）を operators に置くと、JWT を解くたびに
-- 写真がネットワークと JVM ヒープを往復することになる。
-- 認証の熱路径を 1 バイトも重くしないため、人事情報は 1:1 の別表に置く。
--
-- 【外部キーを張らない理由】
-- このリポジトリは operators に対して外部キーを 1 本も張っていない（V44 の
-- operator_capabilities も同じ方針で、あちらは login_code を鍵にしている）。
-- 既存の作法に合わせ、ここも FK 無しの 1:1 とし、削除は
-- OperatorDeletionService が明示的に両方消す。

CREATE TABLE IF NOT EXISTS operator_profiles (
    operator_id             BIGINT PRIMARY KEY,

    -- 連絡先
    postal_code             VARCHAR(20),
    address                 VARCHAR(300),
    phone                   VARCHAR(50),
    email                   VARCHAR(200),

    -- 雇用情報
    birth_date              DATE,
    hired_on                DATE,
    retired_on              DATE,
    job_title               VARCHAR(100),
    department              VARCHAR(100),

    -- 証件（種別は自由文字 — 在留カード / 運転免許証 / その他を運用で決める）
    id_document_type        VARCHAR(50),
    id_document_no          VARCHAR(100),

    -- 緊急連絡先
    emergency_contact_name  VARCHAR(100),
    emergency_contact_phone VARCHAR(50),

    note                    TEXT,

    -- 画像は base64 の TEXT（company_settings.logo_image / shipment_photos.image_data と同じ作法）
    photo_image             TEXT,
    document_images         TEXT,

    created_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMENT ON TABLE  operator_profiles                    IS '操作員の人事档案。認証の熱路径を重くしないため operators とは別表';
COMMENT ON COLUMN operator_profiles.id_document_no      IS '証件番号。画面では既定で伏せ字表示（●●●●1234）';
COMMENT ON COLUMN operator_profiles.photo_image         IS '本人写真の base64。前端 compressImage() で縮小済み';
COMMENT ON COLUMN operator_profiles.document_images     IS '証件写しの base64 を JSON 配列で。前端 parsePhotos() が解く';

-- アカウント作成時刻。
--
-- 【既存行を回填しない】 PostgreSQL の ADD COLUMN ... DEFAULT は既存行にも既定値を書く。
-- それをやると「移行を流した瞬間」が全員のアカウント作成日として記録され、
-- 監査上まったくの嘘になる。そこで <b>DEFAULT 無しで足してから</b> DEFAULT を付ける。
-- 既存行は NULL（＝作成時刻は不明）のまま残り、以後の新規行だけ自動で埋まる。
-- V35 が打ち間違いの登録番号を「推測せず保留」した判断、V40 が旧表記の単位を
-- NULL のままにした判断と同じ原則 —— 分からないものを埋めない。
ALTER TABLE operators ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;
ALTER TABLE operators ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;

COMMENT ON COLUMN operators.created_at IS 'アカウント作成時刻。NULL = V50 より前に作られた行（時刻不明。推測して埋めない）';
