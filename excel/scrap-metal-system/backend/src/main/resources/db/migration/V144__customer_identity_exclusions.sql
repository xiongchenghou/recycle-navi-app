-- P0 B（大王 2026-10-10 08:19「「別の方」要跨来店记住（扫描图片・生日・证件号等）」）
-- 受付で PC が「新しいお客様」を選んだとき、その時の不確かな候補（姓だけの旧い記録など）を
-- 「この証件の人ではない」と記録する。次の来店で同じ証件なら、その候補を不確かな候補から外す
-- （証件で確かに当たる客は外さない —— 判定側の約束）。
--
-- 証件の鍵:
--   id_key_hmac … 証件番号（照合と同じ正規化・免許証は前 11 桁）の HMAC-SHA256。鍵（pepper）はサーバの環境変数
--                 APP_IDENTITY_EXCLUSION_PEPPER。裸のハッシュは番号の少なさから総当たりで戻せるので使わない。
--                 pepper が無い・番号が読めない・マイナンバーカード（番号法 20 条: 個人番号は持たない）のときは NULL
--   birth_date＋name_key … 番号を使えないときの鍵（生年月日＋正規化した氏名）
-- 取消（同じ方だったと判った・統合した）は revoked_at を入れて残す（消さない・履歴）。
-- 空の表を作るだけ。既存の行は書き換えない。
CREATE TABLE customer_identity_exclusions (
    id                      BIGSERIAL PRIMARY KEY,
    excluded_customer_id    BIGINT       NOT NULL REFERENCES customers(id),
    chosen_customer_id      BIGINT       REFERENCES customers(id),
    id_key_hmac             VARCHAR(64),
    birth_date              DATE,
    name_key                VARCHAR(200),
    source_session_id       UUID,
    created_by_operator_id  BIGINT,
    created_at              TIMESTAMP    NOT NULL,
    revoked_at              TIMESTAMP,
    revoked_reason          VARCHAR(200),
    CONSTRAINT ck_identity_exclusion_key CHECK (id_key_hmac IS NOT NULL OR (birth_date IS NOT NULL AND name_key IS NOT NULL))
);
CREATE INDEX ix_identity_exclusion_hmac ON customer_identity_exclusions (id_key_hmac) WHERE revoked_at IS NULL AND id_key_hmac IS NOT NULL;
CREATE INDEX ix_identity_exclusion_birth_name ON customer_identity_exclusions (birth_date, name_key) WHERE revoked_at IS NULL;
CREATE INDEX ix_identity_exclusion_excluded ON customer_identity_exclusions (excluded_customer_id) WHERE revoked_at IS NULL;
