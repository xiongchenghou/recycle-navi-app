-- V236（仮番・規則 A：合流の瞬間に main の最大 +1 へ振り直す）
-- Excel「売鉄記録」表の受け取りと照合（裁定 307〔1.0 発番〕・契約 excel-sale-ledger-contract-v1）
--
-- 【なぜ】売鉄記録は事務員が Excel の表にも書いている。Excel の面板が表の行を送ってくるので、
--   日 × 買主の組で売り伝票と突き合わせ、認められる組は伝票の重量・単価を Excel の版へ設定する（§6）。
--   Excel の数は直接は帳簿に入らない —— 伝票を直す道は今までの検収訂正（correctSaleRecord）だけ。
--
-- 【6 つ】
--   excel_sale_workbooks   … 送ってきた Excel の本（文書属性の workbookId）。最後に届いた時刻・場所。場所が変われば「副本かも」
--   excel_sale_snapshots   … 1 回の送信。同じ snapshot_id の再送は保存した結果を返すだけ（冪等）
--   excel_sale_rows        … 行の版（clientId ごと）。内容が変わるたび 1 版増える。古い版は消さない
--   excel_sale_row_heads   … clientId ごとの今の状態: 受け入れた版・保留の版（並びずれ／日付・会社・品名が変わった）・疑似削除
--   excel_buyer_aliases    … Excel の会社名（正規化キー）→ 買主。人が画面で一度だけ結ぶ。自動で買主を作らない
--   excel_sale_applies     … 伝票へ Excel のどの版を設定したか（または「手入力のまま」と人が選んだか）
--
-- 【FK を張らない】customer_id・slip_id: 顧客統合・伝票の完全削除の門を増やさないため（V204 の sale_statements と同じ判断）。
-- 【誰が】*_by は文字列。【時刻】DEFAULT CURRENT_TIMESTAMP は本番 RDS=UTC なので使わない。応用側が JST で書く。

CREATE TABLE excel_sale_workbooks (
    workbook_id      VARCHAR(128) PRIMARY KEY,
    workbook_name    VARCHAR(255),
    workbook_path    TEXT,
    last_device_id   VARCHAR(128),
    last_received_at TIMESTAMP    NOT NULL,
    last_received_by VARCHAR(64)
);

CREATE TABLE excel_sale_snapshots (
    snapshot_id   VARCHAR(64)  PRIMARY KEY,
    workbook_id   VARCHAR(128) NOT NULL,
    device_id     VARCHAR(128),
    workbook_path TEXT,
    status        VARCHAR(16)  NOT NULL,
    request_json  TEXT         NOT NULL,
    result_json   TEXT,
    received_at   TIMESTAMP    NOT NULL,
    received_by   VARCHAR(64),
    resolved_at   TIMESTAMP,
    resolved_by   VARCHAR(64),
    CONSTRAINT excel_sale_snapshots_status CHECK (status IN ('DONE', 'PENDING_COPY', 'COPY_IGNORED'))
);
CREATE INDEX idx_excel_sale_snapshots_pending ON excel_sale_snapshots (status) WHERE status = 'PENDING_COPY';

CREATE TABLE excel_sale_rows (
    id                BIGSERIAL     PRIMARY KEY,
    workbook_id       VARCHAR(128)  NOT NULL,
    client_id         VARCHAR(128)  NOT NULL,
    version           INTEGER       NOT NULL,
    content_hash      VARCHAR(64)   NOT NULL,
    excel_row         INTEGER,
    row_date          DATE,
    company_name      VARCHAR(255),
    product_name      VARCHAR(255),
    empty_weight      NUMERIC(14,2),
    gross_weight      NUMERIC(14,2),
    weight            NUMERIC(14,2),
    dust_deduction    NUMERIC(14,2),
    net_weight        NUMERIC(14,2),
    unit_price_ex_tax NUMERIC(14,4),
    unit_price_in_tax NUMERIC(14,4),
    amount            NUMERIC(14,0),
    plate_no          VARCHAR(64),
    raw_text          TEXT,
    snapshot_id       VARCHAR(64)   NOT NULL,
    received_at       TIMESTAMP     NOT NULL,
    CONSTRAINT uk_excel_sale_rows_version UNIQUE (workbook_id, client_id, version)
);

CREATE TABLE excel_sale_row_heads (
    workbook_id      VARCHAR(128) NOT NULL,
    client_id        VARCHAR(128) NOT NULL,
    accepted_version INTEGER,
    pending_version  INTEGER,
    pending_reason   VARCHAR(32),
    state            VARCHAR(16)  NOT NULL,
    row_date         DATE,
    updated_at       TIMESTAMP    NOT NULL,
    updated_by       VARCHAR(128),
    PRIMARY KEY (workbook_id, client_id),
    CONSTRAINT excel_sale_row_heads_state CHECK (state IN ('ACTIVE', 'SUSPECT_DELETED', 'REMOVED', 'DISMISSED', 'IGNORED_COPY')),
    CONSTRAINT excel_sale_row_heads_reason CHECK (pending_reason IS NULL OR pending_reason IN ('CONTENT_MISMATCH', 'IDENTITY_CHANGED'))
);
CREATE INDEX idx_excel_sale_row_heads_date ON excel_sale_row_heads (row_date);

CREATE TABLE excel_buyer_aliases (
    match_key   VARCHAR(255) PRIMARY KEY,
    raw_name    VARCHAR(255) NOT NULL,
    customer_id BIGINT       NOT NULL,
    created_at  TIMESTAMP    NOT NULL,
    created_by  VARCHAR(64)
);

CREATE TABLE excel_sale_applies (
    id                 BIGSERIAL    PRIMARY KEY,
    slip_id            BIGINT       NOT NULL,
    kind               VARCHAR(16)  NOT NULL,
    versions_json      TEXT         NOT NULL,
    slip_version_after INTEGER      NOT NULL,
    applied_at         TIMESTAMP    NOT NULL,
    applied_by         VARCHAR(128) NOT NULL,
    CONSTRAINT excel_sale_applies_kind CHECK (kind IN ('APPLIED', 'ALREADY_EQUAL', 'KEEP_MANUAL'))
);
CREATE INDEX idx_excel_sale_applies_slip ON excel_sale_applies (slip_id, id DESC);
