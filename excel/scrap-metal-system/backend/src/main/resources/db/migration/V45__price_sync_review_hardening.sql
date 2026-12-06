-- ============================================================
-- V45: Codex 復審 001 の指摘に対する DDL 側の手当て
-- ============================================================
-- 対象は 3 つだけ。アプリ側だけで直せるものはここに入れない。
--
--   P1-11  active-state の「sourceMode ⇔ shadowAccepted」を DB でも守る
--   P1-09  非 200 応答（error-v2）の生バイトと構造化フィールドを永続化する
--   P2-1   Excel 一次性 code に<b>行ごとの salt</b>を持たせる（pepper と独立）
--
-- V44 は本番未適用だが、開発ミラーには既に流れている。**適用済みのファイルは
-- 1 文字も書き換えない**という規則どおり、訂正はこの後続移行に書く。

-- ------------------------------------------------------------
-- 1. P1-11: shadow は「shadow を張っているモード」でしか受理されない
-- ------------------------------------------------------------
-- 契約 active-state-response-v2 の if/then:
--   sourceMode ∈ {web_order_shadow, web_order_active} ⇔ shadowAccepted = true
-- これを見ていなかったので、maintenance なのに shadowAccepted=true という
-- 契約上あり得ない応答で shadow 観測を始められた。応答検証でも弾くが、
-- **観測の保存先そのものが受け付けない**ようにしておく（二重の守り）。
ALTER TABLE website_active_state_snapshots
    ADD CONSTRAINT ck_active_state_mode_shadow_pair CHECK (
        (source_mode IN ('web_order_shadow', 'web_order_active') AND shadow_accepted = TRUE)
     OR (source_mode IN ('legacy_excel_transition', 'maintenance') AND shadow_accepted = FALSE));

-- ------------------------------------------------------------
-- 2. P1-09: error-v2 の永続化
-- ------------------------------------------------------------
-- これまで非 200 は http_status と note しか残らず、**errorCode も currentState も
-- 捨てていた**。対帳は「相手が何をどう拒んだか」を後から読めないと始まらない。
-- 生バイトも残す（構造化に失敗した応答こそ証拠が要る）。
CREATE TABLE IF NOT EXISTS price_publish_error_receipts (
    id                      BIGSERIAL PRIMARY KEY,
    outbox_id               UUID NOT NULL REFERENCES price_publish_outbox(id) ON DELETE RESTRICT,
    attempt_id              UUID NOT NULL REFERENCES price_publish_delivery_attempts(id) ON DELETE RESTRICT,
    http_status             INT NOT NULL,
    -- 契約に適合した error-v2 だったか。false なら構造化フィールドは NULL で raw だけが残る
    contract_valid          BOOLEAN NOT NULL,
    validation_problem      TEXT,
    raw_body                BYTEA NOT NULL,
    raw_body_sha256         CHAR(64) NOT NULL,
    error_id                UUID,
    request_id              VARCHAR(128),
    event_id                UUID,
    candidate_id            UUID,
    error_code              VARCHAR(64),
    retryable               BOOLEAN,
    reconciliation_required BOOLEAN,
    -- currentState は丸ごと控える（対の規則つきの塊なので分解して失うほうが惜しい）
    current_state_json      TEXT,
    responded_at            TIMESTAMPTZ,
    recorded_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_error_receipt_structured CHECK (
        contract_valid = FALSE
     OR (error_id IS NOT NULL AND request_id IS NOT NULL AND error_code IS NOT NULL
         AND retryable IS NOT NULL AND reconciliation_required IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_error_receipts_outbox ON price_publish_error_receipts (outbox_id);
CREATE INDEX IF NOT EXISTS idx_error_receipts_recorded ON price_publish_error_receipts (recorded_at DESC);

-- ------------------------------------------------------------
-- 3. P2-1: grant の code に行ごとの salt を足す
-- ------------------------------------------------------------
-- 契約 admin-and-excel-workflows.md:124 は「独立 salt/pepper 策略」を要求している。
-- pepper（環境変数・全行共通）だけでは「DB ダンプ + 設定」を両方取られた時に
-- 全行が同じ土俵で総当たりできる。行ごとの salt を足すと 1 行ずつしか攻められない。
--
-- 照合キーの問題:
--   code_hash に salt を混ぜると `WHERE code_hash = ?` で引けなくなる。
--   そこで **引くための列（code_lookup = pepper だけ）** と
--   **検証するための列（code_hash = salt + pepper）** を分ける。
--   lookup が当たっても、salt 付きの検証を通らなければ受け付けない。
ALTER TABLE excel_price_grants
    ADD COLUMN IF NOT EXISTS code_salt   CHAR(32),
    ADD COLUMN IF NOT EXISTS code_lookup CHAR(64);

-- 既存行（開発の残骸のみ。本番未適用なので実データは無い）は照合不能になる。
-- TTL 15 分の使い捨てなので失効させてよい。
UPDATE excel_price_grants
   SET status = 'REVOKED', revoked_at = now()
 WHERE code_salt IS NULL AND status = 'ISSUED';

CREATE UNIQUE INDEX IF NOT EXISTS uk_excel_grant_lookup ON excel_price_grants (code_lookup);

ALTER TABLE excel_price_grants_consumed
    ADD COLUMN IF NOT EXISTS code_lookup CHAR(64);

-- ------------------------------------------------------------
-- 4. P1-07: 提醒の「誰が処理したか」を身元ごと残す
-- ------------------------------------------------------------
-- acknowledged_by（login_code）だけでは、後から名前が変わると誰か分からない。
-- 発行時の身元を控える（伝票の顧客名の控えと同じ考え方）。
ALTER TABLE excel_emergency_reminders
    ADD COLUMN IF NOT EXISTS acknowledged_by_operator_id BIGINT,
    ADD COLUMN IF NOT EXISTS acknowledged_by_name        VARCHAR(100);

CREATE INDEX IF NOT EXISTS idx_excel_reminders_unacked
    ON excel_emergency_reminders (generated_at DESC) WHERE acknowledged_at IS NULL;

-- ------------------------------------------------------------
-- 5. P1-06: Excel の原始セルの<b>型</b>も控える
-- ------------------------------------------------------------
-- 契約 admin-and-excel-workflows.md:157 は監査に「原始单元格字符串／类型」を求めている。
-- 文字列だけ持ち上げると、Excel 側で 1200 が数値だったのか文字列 "1200" だったのかが
-- 後から分からない。丸めや型変換の疑いが出たときに再現できないので、型も残す。
ALTER TABLE excel_import_batch_items
    ADD COLUMN IF NOT EXISTS raw_cell_type VARCHAR(16);

-- 消費済み束縛も索引で引く（再送の冪等性のため。権限そのものは grant 検証が持つ）
CREATE UNIQUE INDEX IF NOT EXISTS uk_excel_grant_consumed_lookup
    ON excel_price_grants_consumed (code_lookup, request_id, payload_hash);
