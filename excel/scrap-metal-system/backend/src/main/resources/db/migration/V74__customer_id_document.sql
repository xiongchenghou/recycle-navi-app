-- V74: 顧客の身分証（運転免許証）写しの追跡。
--
-- 【なぜ customers 本表に画像を置かないか】
-- V50 と同じ理由。CustomerService は 9,000 行を LambdaQueryWrapper で丸ごと
-- selectList し、MyBatis-Plus は全列を運ぶ。画像バイトを customers に置くと
-- 顧客一覧を開くたびに数 MB が JVM を往復する。画像は独立表 + 専用端点で、
-- 一覧・検索・開単の経路は 1 バイトも画像に触れない。
-- customers 側に置くのは「写しを持っているか」の小さなスカラーだけ。
--
-- 【mime を jpeg / png に絞る理由】
-- V68 は webp も許したが、この表の画像は OCR の前に ImageIO で 1568px へ
-- 縮小する。標準 JDK の ImageIO は webp を読めないので、webp を受けると
-- 「保存はできるが解析だけ静かに落ちる」形になる。受け口で閉じる。
-- 前端は imageCompress.ts が既に image/jpeg を吐く。
--
-- 【created_at に DB DEFAULT を置かない】
-- RDS の now() は UTC で 9 時間ずれる既知の系統問題（CLAUDE.md「時刻列に
-- UTC と JST が同居」）。アプリが JST の LocalDateTime を明示的に書く。
--
-- 【索引を足さない判断】
-- customers は本番 8,985 行。「写し未取得だけ」の絞り込みに部分索引を足しても
-- 節約はマイクロ秒で、代わりに顧客を 1 行直すたびに索引の書き込みが増える。
-- 9,000 行の全表走査のほうが安い。行数が桁で増えたら作り直す。

-- 1) customers: 写しの有無と、証明書から拾える 2 項目
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_by VARCHAR(100);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_type      VARCHAR(30);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS address               VARCHAR(200);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date            DATE;

COMMENT ON COLUMN customers.id_document_copied_at IS
    '身分証の写しを取った時刻（JST）。NULL = まだ取っていない。この列が唯一の真偽源で、真偽値の列は持たない';
COMMENT ON COLUMN customers.id_document_copied_by IS
    '写しを取った操作員の表示名スナップショット（当時の名前。FK は張らない）';
COMMENT ON COLUMN customers.id_document_type IS
    '証件種別: 運転免許証 / 在留カード / マイナンバーカード / パスポート / その他';
COMMENT ON COLUMN customers.address IS
    '住所。region は車牌の地名なので別物、features は自由メモなので別物';

-- 2) 画像の実体（表・裏で最大 2 枚）
-- scan_job_id に外部キーを張らない: customer_id_scan_jobs は
-- 9/1 リセットで消える側（数分で終わる一時的な作業行）で、この表は残す側。
-- 残す表が消す表を参照すると reset-for-golive.sh の向き検査で止まる。
CREATE TABLE customer_id_documents (
    id                      BIGSERIAL PRIMARY KEY,
    customer_id             BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    side                    VARCHAR(8) NOT NULL,
    doc_type                VARCHAR(30),
    mime                    VARCHAR(32) NOT NULL,
    byte_size               INTEGER NOT NULL,
    sha256                  CHAR(64) NOT NULL,
    image_bytes             BYTEA NOT NULL,
    source                  VARCHAR(16) NOT NULL,
    scan_job_id             BIGINT,
    -- OCR の結果。doc_no は完全な番号を保持し、API は必ず伏せ字で返す
    doc_no                  VARCHAR(40),
    expires_on              DATE,
    ocr_status              VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    ocr_json                TEXT,
    ocr_error               VARCHAR(300),
    ocr_extracted_at        TIMESTAMP,
    created_by_operator_id  BIGINT,
    created_by_login_code   VARCHAR(100),
    created_by_name         VARCHAR(100),
    created_at              TIMESTAMP NOT NULL,
    CONSTRAINT uk_customer_id_documents_side UNIQUE (customer_id, side),
    CONSTRAINT ck_customer_id_documents_side CHECK (side IN ('FRONT', 'BACK')),
    CONSTRAINT ck_customer_id_documents_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_customer_id_documents_size CHECK (byte_size BETWEEN 1 AND 3145728),
    CONSTRAINT ck_customer_id_documents_source CHECK (source IN ('SCANNER', 'UPLOAD')),
    CONSTRAINT ck_customer_id_documents_ocr_status CHECK (ocr_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED'))
);
COMMENT ON TABLE  customer_id_documents        IS '顧客の身分証写し（BYTEA 実体）。閲覧は ADMIN のみ・全操作を監査する';
COMMENT ON COLUMN customer_id_documents.doc_no IS '証件番号（完全な値）。API は必ず ●●●●1234 に伏せて返す（operator_profiles.id_document_no と同じ規約）';
COMMENT ON COLUMN customer_id_documents.scan_job_id IS 'どのスキャン作業から来たか（診断用）。外部キーは張らない — 作業表はリセットで消える側';
CREATE INDEX idx_customer_id_documents_ocr_pending ON customer_id_documents (id) WHERE ocr_status = 'PENDING';

-- 3) スキャン作業（事務所 Windows PC の常駐エージェントが引き取る）。一時的な行。3 分で EXPIRED。
CREATE TABLE customer_id_scan_jobs (
    id                        BIGSERIAL PRIMARY KEY,
    customer_id               BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    side                      VARCHAR(8) NOT NULL,
    print_copy                BOOLEAN NOT NULL DEFAULT TRUE,
    status                    VARCHAR(16) NOT NULL DEFAULT 'REQUESTED',
    requested_by_operator_id  BIGINT,
    requested_by_login_code   VARCHAR(100),
    requested_by_name         VARCHAR(100),
    agent_id                  VARCHAR(64),
    claimed_at                TIMESTAMP,
    document_id               BIGINT REFERENCES customer_id_documents(id) ON DELETE SET NULL,
    printed                   BOOLEAN,
    print_error               VARCHAR(300),
    error_message             VARCHAR(300),
    created_at                TIMESTAMP NOT NULL,
    updated_at                TIMESTAMP NOT NULL,
    expires_at                TIMESTAMP NOT NULL,
    CONSTRAINT ck_customer_id_scan_jobs_side CHECK (side IN ('FRONT', 'BACK')),
    CONSTRAINT ck_customer_id_scan_jobs_status CHECK (status IN ('REQUESTED', 'CLAIMED', 'SCANNING', 'DONE', 'FAILED', 'CANCELLED', 'EXPIRED'))
);
CREATE INDEX idx_customer_id_scan_jobs_claimable ON customer_id_scan_jobs (created_at) WHERE status = 'REQUESTED';
CREATE INDEX idx_customer_id_scan_jobs_active ON customer_id_scan_jobs (customer_id) WHERE status IN ('REQUESTED', 'CLAIMED', 'SCANNING');

-- 4) 監査。閲覧も記録する。極性は cash_audit_log（V22）: 監査が書けなければ操作ごと失敗。
CREATE TABLE customer_id_document_audit (
    id                 BIGSERIAL PRIMARY KEY,
    customer_id        BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    document_id        BIGINT REFERENCES customer_id_documents(id) ON DELETE SET NULL,
    action             VARCHAR(40) NOT NULL,
    document_side      VARCHAR(8),
    actor_operator_id  BIGINT,
    actor_login_code   VARCHAR(100),
    actor_name         VARCHAR(100),
    actor_role         VARCHAR(20),
    detail             VARCHAR(300),
    created_at         TIMESTAMP NOT NULL,
    CONSTRAINT ck_customer_id_document_audit_action CHECK (action IN ('MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY'))
);
CREATE INDEX idx_customer_id_document_audit_customer ON customer_id_document_audit (customer_id, created_at DESC);
COMMENT ON TABLE customer_id_document_audit IS '身分証写しの全操作（閲覧を含む）の監査。書き込みは操作と同一トランザクション — 記録が残らない閲覧を成立させない';

-- 5) スキャナ常駐エージェントの生存痕跡（単一行・上書き）。vba_channel_heartbeat（V14）と同じ作法。
CREATE TABLE scanner_agent_heartbeat (
    id             INT PRIMARY KEY,
    agent_id       VARCHAR(64),
    agent_version  VARCHAR(32),
    scanner_status VARCHAR(16),
    scanner_model  VARCHAR(64),
    last_seen_at   TIMESTAMP NOT NULL,
    poll_count     BIGINT NOT NULL DEFAULT 0,
    updated_at     TIMESTAMP NOT NULL,
    CONSTRAINT ck_scanner_agent_heartbeat_single_row CHECK (id = 1),
    CONSTRAINT ck_scanner_agent_heartbeat_status CHECK (scanner_status IS NULL OR scanner_status IN ('READY', 'BUSY', 'ERROR', 'OFFLINE'))
);
COMMENT ON TABLE scanner_agent_heartbeat IS 'スキャナ常駐エージェントの生存痕跡（単一行・上書き）。30 秒以内の到達が無ければ画面はオフライン表示に落として手動アップロードを案内する';
