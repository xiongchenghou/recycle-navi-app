-- V150（規則 A の仮番号・合流時に main の最大号＋1 へ振り直す。V149 は #794 が取得済み）
-- 顧客の「休眠」（大王 2026-10-13 裁定）。個人客・証件写しなし・最近 12 か月無取引の老客を、候補／検索／車号補全／一覧／待補全から
-- 既定で外す。消さない・伝票／応収／統計／台帳／税理士 CSV は変わらない。証件匹配／認人／重複検出／VBA 同期は休眠档も候補に入れる。
-- 追加型（列・表・索引・関数・トリガーの追加のみ。既存データは一切変えない）。
-- 戻し方: ALTER TABLE customers DROP COLUMN dormant_at, DROP COLUMN dormant_batch_id; DROP TABLE customer_dormancy_batches;
--         DROP TRIGGER trg_wake_dormant_* ; DROP FUNCTION wake_dormant_customer(bigint, text);

ALTER TABLE customers ADD COLUMN IF NOT EXISTS dormant_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS dormant_batch_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_customers_dormant ON customers (id) WHERE dormant_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS customer_dormancy_batches (
    id             BIGSERIAL PRIMARY KEY,
    created_at     TIMESTAMP NOT NULL,
    created_by     VARCHAR(100),
    rule           VARCHAR(500) NOT NULL,
    customer_count INT NOT NULL,
    backup_table   VARCHAR(100) NOT NULL,
    restored_at    TIMESTAMP,
    restored_by    VARCHAR(100)
);

-- 休眠档が「また来た」ことを DB 側 1 か所で拾う: 伝票の新規・証件写しの新規・受付の証件の挂け先決定。
-- VBA 同期・Web 開単・柜台の証件スキャン・合併のどれも通るので、呼び出し点ごとに足さずに済み、漏れない。
CREATE OR REPLACE FUNCTION wake_dormant_customer(cid BIGINT, src TEXT) RETURNS VOID AS $$
BEGIN
    IF cid IS NULL THEN RETURN; END IF;
    UPDATE customers SET dormant_at = NULL WHERE id = cid AND dormant_at IS NOT NULL;
    IF FOUND THEN
        INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at)
        VALUES (cid, 'DORMANT_WAKE', '{"source":"' || src || '"}', 'system', now());
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trg_wake_dormant_slip() RETURNS TRIGGER AS $$
BEGIN
    PERFORM wake_dormant_customer(NEW.customer_id, 'SLIP');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_wake_dormant_slips ON slips;
CREATE TRIGGER trg_wake_dormant_slips AFTER INSERT OR UPDATE OF customer_id ON slips
    FOR EACH ROW WHEN (NEW.customer_id IS NOT NULL) EXECUTE FUNCTION trg_wake_dormant_slip();

CREATE OR REPLACE FUNCTION trg_wake_dormant_document() RETURNS TRIGGER AS $$
BEGIN
    PERFORM wake_dormant_customer(NEW.customer_id, 'ID_DOCUMENT');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_wake_dormant_documents ON customer_id_documents;
CREATE TRIGGER trg_wake_dormant_documents AFTER INSERT ON customer_id_documents
    FOR EACH ROW WHEN (NEW.customer_id IS NOT NULL) EXECUTE FUNCTION trg_wake_dormant_document();

CREATE OR REPLACE FUNCTION trg_wake_dormant_intake() RETURNS TRIGGER AS $$
BEGIN
    PERFORM wake_dormant_customer(NEW.attached_customer_id, 'COUNTER_INTAKE');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_wake_dormant_intake ON customer_id_document_intake;
CREATE TRIGGER trg_wake_dormant_intake AFTER INSERT OR UPDATE OF attached_customer_id ON customer_id_document_intake
    FOR EACH ROW WHEN (NEW.attached_customer_id IS NOT NULL) EXECUTE FUNCTION trg_wake_dormant_intake();
