-- ============================================================
-- V214（仮番号・規則 A：main 合流の瞬間に「main の最大 +1」へ振り直す）
-- Excel v4 双方向同期の土台（設計 docs/DESIGN-excel-v4-bidirectional-2026-11-17.md §3.2）
--
-- 1) sync_changes … 伝票・明細・顧客・商品が書かれたら「どれが変わったか」だけを 1 行残す。
--    中身は持たない（Excel は行を見て該当の伝票を取り直す）。顧客の氏名などは載せない。
--    🔴 アプリの書込経路（SlipService 6,000 行・他サービス・旧 VBA 経路）へ 1 か所ずつ
--    足すと必ず書き忘れが出る（作廃の防護で 2026-08 に 4 度起きた形）。だから<b>表の触発器</b>で
--    書く —— 同じ取引の中で書かれ、取引が巻き戻れば変更行も一緒に消える。
--    source は取引ごとの設定 app.sync_source（Excel の端点が SET LOCAL する）。無ければ WEB。
--    xid … 書いた取引の番号。読み手は「まだ commit していない取引」より後ろへ游標を進めない
--    （bigserial は commit 順ではないので seq だけで游標を作ると、遅れて commit した行を飛ばす）。
-- 2) sync_change_purges … 30 日より古い変更行を消した水位。游標がそれより古ければ Excel は全件取り直す。
--
-- 時刻はアプリ（JVM=JST）と揃えるため、触発器は Asia/Tokyo の壁時計を明示して書く
-- （DEFAULT CURRENT_TIMESTAMP は RDS で UTC になる・既知の坑）。
--
-- 🔴 宁可记错，也不能挡营业: 触発器の中で変更行が書けなくても（表が無い・制約・何であれ）、
--    元の伝票・明細・顧客・商品の書き込みは止めない。例外は触発器の中で受け、WARNING を DB の記録に残すだけ。
--    取りこぼした変更は Excel が次に全件を取り直すまで見えない（記錯はあり得る・営業は止まらない）。
--    代わりに 1 行ごとに副取引が 1 つ増える（1 取引で 64 を超えると他の接続の可視判定が少し重くなる・この店の量では無視できる）。
-- ============================================================

CREATE TABLE sync_changes (
    seq        BIGSERIAL PRIMARY KEY,
    entity     VARCHAR(16) NOT NULL,          -- SLIP / CUSTOMER / PRODUCT
    entity_id  BIGINT      NOT NULL,
    slip_no    INT,
    version    INT,
    op         VARCHAR(8)  NOT NULL,          -- INSERT / UPDATE / DELETE
    source     VARCHAR(16) NOT NULL,          -- WEB / EXCEL
    xid        XID8        NOT NULL,
    changed_at TIMESTAMP   NOT NULL,
    CONSTRAINT ck_sync_changes_entity CHECK (entity IN ('SLIP', 'CUSTOMER', 'PRODUCT')),
    CONSTRAINT ck_sync_changes_op CHECK (op IN ('INSERT', 'UPDATE', 'DELETE'))
);

CREATE INDEX idx_sync_changes_xid_seq ON sync_changes (xid, seq);
CREATE INDEX idx_sync_changes_changed_at ON sync_changes (changed_at);

CREATE TABLE sync_change_purges (
    id             BIGSERIAL PRIMARY KEY,
    purged_through_xid XID8  NOT NULL,          -- この取引番号以下の行は消した（游標がこれ以下なら全件取り直し）
    purged_at      TIMESTAMP NOT NULL
);

CREATE OR REPLACE FUNCTION sync_changes_source() RETURNS VARCHAR AS $$
    SELECT COALESCE(NULLIF(current_setting('app.sync_source', true), ''), 'WEB')::VARCHAR(16)
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION sync_changes_on_slip() RETURNS trigger AS $$
BEGIN
    BEGIN
        IF TG_OP = 'DELETE' THEN
            INSERT INTO sync_changes (entity, entity_id, slip_no, version, op, source, xid, changed_at)
            VALUES ('SLIP', OLD.id, OLD.slip_no, OLD.version, TG_OP, sync_changes_source(),
                    pg_current_xact_id(), (now() AT TIME ZONE 'Asia/Tokyo'));
        ELSE
            INSERT INTO sync_changes (entity, entity_id, slip_no, version, op, source, xid, changed_at)
            VALUES ('SLIP', NEW.id, NEW.slip_no, NEW.version, TG_OP, sync_changes_source(),
                    pg_current_xact_id(), (now() AT TIME ZONE 'Asia/Tokyo'));
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'sync_changes: 伝票の変更行を書けなかった（伝票の書き込みは続ける）: % %', SQLSTATE, SQLERRM;
    END;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- 明細だけが書き換わる経路もあるので、明細の変更は親の伝票の変更として残す
CREATE OR REPLACE FUNCTION sync_changes_on_slip_item() RETURNS trigger AS $$
DECLARE
    sid BIGINT;
BEGIN
    IF TG_OP = 'DELETE' THEN sid := OLD.slip_id; ELSE sid := NEW.slip_id; END IF;
    IF sid IS NULL THEN RETURN NULL; END IF;
    BEGIN
        INSERT INTO sync_changes (entity, entity_id, slip_no, version, op, source, xid, changed_at)
        SELECT 'SLIP', s.id, s.slip_no, s.version, 'UPDATE', sync_changes_source(),
               pg_current_xact_id(), (now() AT TIME ZONE 'Asia/Tokyo')
        FROM slips s WHERE s.id = sid;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'sync_changes: 明細の変更行を書けなかった（明細の書き込みは続ける）: % %', SQLSTATE, SQLERRM;
    END;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sync_changes_on_master() RETURNS trigger AS $$
DECLARE
    eid BIGINT;
BEGIN
    IF TG_OP = 'DELETE' THEN eid := OLD.id; ELSE eid := NEW.id; END IF;
    BEGIN
        INSERT INTO sync_changes (entity, entity_id, op, source, xid, changed_at)
        VALUES (TG_ARGV[0], eid, TG_OP, sync_changes_source(),
                pg_current_xact_id(), (now() AT TIME ZONE 'Asia/Tokyo'));
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'sync_changes: % の変更行を書けなかった（元の書き込みは続ける）: % %', TG_ARGV[0], SQLSTATE, SQLERRM;
    END;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_slips_sync_changes
    AFTER INSERT OR UPDATE OR DELETE ON slips
    FOR EACH ROW EXECUTE FUNCTION sync_changes_on_slip();

CREATE TRIGGER trg_slip_items_sync_changes
    AFTER INSERT OR UPDATE OR DELETE ON slip_items
    FOR EACH ROW EXECUTE FUNCTION sync_changes_on_slip_item();

CREATE TRIGGER trg_customers_sync_changes
    AFTER INSERT OR UPDATE OR DELETE ON customers
    FOR EACH ROW EXECUTE FUNCTION sync_changes_on_master('CUSTOMER');

CREATE TRIGGER trg_products_sync_changes
    AFTER INSERT OR UPDATE OR DELETE ON products
    FOR EACH ROW EXECUTE FUNCTION sync_changes_on_master('PRODUCT');

COMMENT ON TABLE sync_changes IS
    'Excel v4 双方向同期の変更行。伝票・明細・顧客・商品の触発器が同じ取引の中で書く。中身は持たない。30 日で消す';
COMMENT ON COLUMN sync_changes.xid IS
    '書いた取引の番号。読み手は pg_snapshot_xmin より後ろへ游標を進めない（遅れて commit した行を飛ばさない）';
