-- ============================================================================
-- V119 : 台帳の行を書き換えたら、<b>前の内容を消さずに残す</b>
--        （大王 2026-09-26 11:3x 問答卡「改动要留历史」・本人確認書 ③・0 窓経由・当窓 1.1）
--
-- <h2>なぜ要るか</h2>
-- 金属盗対策法 施行規則 8 条 3 項: 本人確認記録の内容に変更があったときは<b>追記</b>し、
-- 前の内容を消さない。slip_legal_ledger は伝票を保存し直すたびに行ごと差し替える（upsert）ので、
-- 直した事実も直す前の値も残っていなかった。
--
-- <h2>🔴 なぜ<b>トリガー</b>か（A の査読 2026-09-26）</h2>
-- 最初はアプリ（upsert の前後比較）で書いていたが、台帳を書くのは upsert だけではない ——
-- 顧客統合（CustomerMergeMapper）は customer_id を直接 UPDATE する。アプリの比較は
-- <b>自分が書いた分しか見えない</b>ので、それ以外の経路の変更は黙って消える。
-- AFTER UPDATE トリガーなら<b>どの経路の UPDATE でも</b>必ず通る（形で守る）。
--
-- <h2>何を残すか</h2>
-- 1 回の UPDATE につき 1 行。変わった欄ごとに {field, before, after} を JSON 配列で持つ。
-- 対象は本人確認記録・取引記録の<b>中身</b>の欄（下の cols）。監査用の operator_name / updated_at /
-- created_at、経路の印 origin（Excel 同期と Web で行き来するだけで記録の中身ではない）は入れない。
-- <b>空だった欄が埋まっただけ</b>は記録の完成なので残さない（伝票の保存 → 受付の結び付けで毎回起きる）。
-- 既定値で「空」を表す欄（id_doc_expiry_state='NONE'・capture_source='DEVICE_NOT_INSTALLED'）も空と見なす。
--
-- <h2>誰が</h2>
-- アプリが同じ取引の中で set_config('app.ledger_changed_by', 名前, true) を置く
-- （保存した操作員 /「Excel 同期」/「カウンター受付」）。置かれていない UPDATE は「システム（直接更新）」。
-- 時刻は<b>JST を明示</b>して書く（DB の既定時区に任せない。本番 RDS は UTC）。
--
-- ⚠️ 追記専用。アプリは UPDATE も DELETE もしない。
-- ⚠️ リセット時は KEEP（親表 slip_legal_ledger と同じ・7 年保存）。scripts/reset-for-golive.sh へ同便で足す。
-- ============================================================================

CREATE TABLE slip_legal_ledger_changes (
    id           BIGSERIAL    PRIMARY KEY,
    ledger_id    BIGINT       NOT NULL REFERENCES slip_legal_ledger (id) ON DELETE RESTRICT,
    slip_no      INTEGER      NOT NULL,
    changed_at   TIMESTAMP    NOT NULL,
    changed_by   VARCHAR(100) NOT NULL,   -- 保存した操作員の名前 /「Excel 同期」/「カウンター受付」/「システム（直接更新）」
    changes      JSONB        NOT NULL,   -- [{"field":"counterparty_address","before":"…","after":"…"}, …]
    CONSTRAINT ck_sllc_changes_nonempty CHECK (jsonb_typeof(changes) = 'array' AND jsonb_array_length(changes) > 0)
);
CREATE INDEX idx_sllc_ledger ON slip_legal_ledger_changes (ledger_id, changed_at);

COMMENT ON TABLE slip_legal_ledger_changes IS
    '法定台帳の書き換えの追記（V119・施行規則 8 条 3 項）。トリガーがどの経路の UPDATE でも書く。値が在った欄が変わった／消えたときだけ 1 行。追記専用';

CREATE OR REPLACE FUNCTION slip_legal_ledger_append_changes() RETURNS trigger AS $$
DECLARE
    cols text[] := ARRAY[
        'slip_no', 'transacted_on', 'transacted_at', 'total_amount', 'payment_method', 'net_weight_total',
        'item_summary', 'customer_id', 'counterparty_kind', 'counterparty_name', 'counterparty_address',
        'counterparty_occupation', 'counterparty_age', 'counterparty_phone',
        'plate_region', 'plate_class', 'plate_kana', 'plate_no',
        'id_doc_type', 'id_doc_expires_on', 'id_doc_expiry_state', 'id_doc_presented_on', 'copper_line',
        'check_outcome', 'check_reason_code', 'check_reason_text', 'signature_id', 'capture_source', 'skip_reason',
        'tax_special_basis', 'transitional_rate',
        'antique_check_method', 'theft_law_check',
        'id_front_intake_id', 'frozen_birth_date', 'frozen_id_doc_no'];
    c    text;
    o    jsonb := to_jsonb(OLD);
    n    jsonb := to_jsonb(NEW);
    ov   text;
    nv   text;
    diff jsonb := '[]'::jsonb;
BEGIN
    FOREACH c IN ARRAY cols LOOP
        ov := nullif(btrim(o ->> c), '');
        nv := nullif(btrim(n ->> c), '');
        -- 既定値で「空」を表す欄は空と見なす（埋まっただけを変更と言わない）
        IF c = 'id_doc_expiry_state' AND ov = 'NONE' THEN ov := NULL; END IF;
        IF c = 'capture_source' AND ov = 'DEVICE_NOT_INSTALLED' THEN ov := NULL; END IF;
        CONTINUE WHEN ov IS NULL OR ov IS NOT DISTINCT FROM nv;
        diff := diff || jsonb_build_array(jsonb_build_object('field', c, 'before', ov, 'after', nv));
    END LOOP;
    IF jsonb_array_length(diff) > 0 THEN
        INSERT INTO slip_legal_ledger_changes (ledger_id, slip_no, changed_at, changed_by, changes)
        VALUES (NEW.id, NEW.slip_no, (now() AT TIME ZONE 'Asia/Tokyo'),
                coalesce(nullif(current_setting('app.ledger_changed_by', true), ''), 'システム（直接更新）'),
                diff);
    END IF;
    RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sll_append_changes
    AFTER UPDATE ON slip_legal_ledger
    FOR EACH ROW EXECUTE FUNCTION slip_legal_ledger_append_changes();
