-- 受付「顔で客を探す」C（大王 2026-11-18 問答卡・D 稿 4hhmm9yfcdUdSypmGeSXWK）。V216〔仮番〕の A の上に足す。
-- 受付を客を選ばずに始めたとき、iPad が撮った 1 枚で顔庫（AWS Rekognition collection・東京）を探し、
-- PC の右上に似ている方を 1〜3 人だけ並べる。🔴 店員が押した時だけ客を入れる（自動で選ばない）。
-- 時刻列は全部アプリが JST で書く（DEFAULT を置かない・CLAUDE.md「時刻列」節）。

-- C の開関は A と別。🔴 C 用の告示（「証明書の写真も照合に使う」を足した版）を貼った日時が無いと開けない
ALTER TABLE counter_face_settings ADD COLUMN search_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE counter_face_settings ADD COLUMN search_notice_posted_at TIMESTAMP;
ALTER TABLE counter_face_settings ADD CONSTRAINT ck_counter_face_search_needs_notice
    CHECK (NOT search_enabled OR search_notice_posted_at IS NOT NULL);

-- 顔庫に預けた顔（1 人 1 つ・法人の担当者は担当者ごとに 1 つ）。行が在る＝AWS に face が在る（face_id が NULL の行は「顔が見つからなかった」印で、AWS には無い）。
-- 外部キーを張らない: 顧客の削除・統合で行が黙って消えると AWS の face だけが残る。消すのは CounterFaceIndexService が
-- 「今あるべき状態」と突き合わせて DeleteFaces してから（顧客が消えた・統合された・申し出・顔が替わった・最後に見えて 1 年）。
CREATE TABLE customer_face_index (
    id              BIGSERIAL PRIMARY KEY,
    customer_id     BIGINT NOT NULL,
    contact_id      BIGINT,
    face_id         VARCHAR(64),
    source          VARCHAR(16) NOT NULL CHECK (source IN ('COUNTER', 'ID_DOCUMENT')),
    source_version  VARCHAR(64) NOT NULL,
    document_id     BIGINT,
    box_left        REAL,
    box_top         REAL,
    box_width       REAL,
    box_height      REAL,
    indexed_at      TIMESTAMP NOT NULL,
    last_seen_at    TIMESTAMP NOT NULL
);
CREATE UNIQUE INDEX uk_customer_face_index_person ON customer_face_index (customer_id, COALESCE(contact_id, 0));
CREATE UNIQUE INDEX uk_customer_face_index_face ON customer_face_index (face_id) WHERE face_id IS NOT NULL;

-- 探した結果（受付 1 件につき 1 行）。画像は持たない。24 時間で消す
CREATE TABLE counter_face_searches (
    session_id   UUID PRIMARY KEY,
    status       VARCHAR(16) NOT NULL CHECK (status IN ('FOUND', 'NONE', 'ERROR')),
    candidates   TEXT,
    attempts     SMALLINT NOT NULL,
    searched_at  TIMESTAMP NOT NULL
);
COMMENT ON COLUMN counter_face_searches.candidates IS
    '[{customerId, contactId, similarity, source}] の JSON。氏名・住所は持たない（画面が開くたびに引き直す）';
COMMENT ON COLUMN counter_face_searches.attempts IS
    'iPad は 1 受付で数回撮る。見つかるまで最大 3 回だけ探す（費用の上限）';
CREATE INDEX idx_counter_face_searches_at ON counter_face_searches (searched_at);

-- 証明書の写しに触る操作は全部監査する（V74）。顔庫へ預けた（FACE_INDEX）・候補の顔を切り出して店員に見せた（FACE_VIEW）を足す。
-- 既存の 18 個は V194 から一字も変えずに書き写した
ALTER TABLE customer_id_document_audit
    DROP CONSTRAINT ck_customer_id_document_audit_action;
ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_action
    CHECK (action IN (
        'MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY', 'PAPER_ONLY',
        'INTAKE', 'INTAKE_VIEW', 'INTAKE_DELETE', 'ATTACH', 'CORRECT', 'REVIEW',
        'TRANSCRIBE', 'FORCE_ATTACH', 'THUMB_VIEW', 'CUSTOMER_THUMB_VIEW',
        'FACE_INDEX',   -- V217: 証明書の顔を顔庫（AWS Rekognition 東京）へ預けた
        'FACE_VIEW'     -- V217: 顔で探した候補として、証明書から顔の部分だけ切り出して PC に出した
    ));
COMMENT ON CONSTRAINT ck_customer_id_document_audit_action ON customer_id_document_audit IS
    'FORCE_ATTACH は ATTACH と別物: ATTACH は条件を満たした普通の紐付け、FORCE_ATTACH は接客が成立していない写しを人が責任を持って越えた紐付け。detail に理由書が入る。'
    'THUMB_VIEW は VIEW と別物: VIEW / INTAKE_VIEW は原図 1 枚の閲覧、THUMB_VIEW は取引履歴の 1 頁ぶんの小図（対象は slip_ids）。'
    'CUSTOMER_THUMB_VIEW は顧客管理の一覧の 1 頁ぶんの小図（対象は customer_ids）。'
    'FACE_INDEX は顔庫へ預けた、FACE_VIEW は顔の部分だけを候補として出した（どちらも原図そのものは出さない）';
