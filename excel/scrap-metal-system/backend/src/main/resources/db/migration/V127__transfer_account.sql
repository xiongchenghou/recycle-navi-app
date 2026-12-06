-- ============================================================================
-- V127（仮番号・規則 A: main へ合流する瞬間に最大 +1 へ振り直す）
--   振込で支払ったときの<b>振込先</b>を記録する（BOARD #42・大王 2026-09-27 問答卡・当窓 1.2）
--
-- <h2>なぜ要るか</h2>
-- 金属盗対策法 施行規則 10 条: 取引記録には支払の方法を記し、振込なら<b>金融機関名・口座番号・名義</b>も記す
-- （0 窓の法定項目表・e-Gov 原文）。これまで振込は「銀行名」の自由入力 1 欄しか無かった。
--
-- <h2>何を足すか</h2>
-- ① purchase_payments（買掛金の支払記録）に 支店・種別・口座番号・名義。銀行名は既存の bank_name。
--    大王裁定: 口座番号は<b>全桁</b>記録・印字する／同じ客の 2 回目以降は前回の振込先を初期値に出す（直せる）。
-- ② slip_legal_ledger（法定台帳）に transfer_account ——「架空銀行 厚木支店 普通 1234567 ゾクキ タロウ」の 1 文。
--    伝票ごとに、その伝票の買掛金へ配分された<b>最新の有効な振込</b>から作る。印刷時に支払記録を読みに行くのでなく
--    台帳の列にするのは、<b>変わったら追記が残る</b>ようにするため（施行規則 8 条 3 項・V119 のトリガー）。
-- ③ V119 のトリガー関数を CREATE OR REPLACE し、比較する欄に transfer_account を足す。
--    ⚠️ 足さないと、振込先を直しても追記が残らない（新しい列はトリガーから見えない）。
--    空だった欄が埋まっただけ（開単時は未払 → 支払で埋まる）は記録の完成なので追記しない（V119 の規則のまま）。
-- ============================================================================

ALTER TABLE purchase_payments ADD COLUMN bank_branch    VARCHAR(100);
ALTER TABLE purchase_payments ADD COLUMN account_type   VARCHAR(10);
ALTER TABLE purchase_payments ADD COLUMN account_number VARCHAR(20);
ALTER TABLE purchase_payments ADD COLUMN account_holder VARCHAR(100);

COMMENT ON COLUMN purchase_payments.bank_branch    IS '振込先の支店名（V127・施行規則 10 条）';
COMMENT ON COLUMN purchase_payments.account_type   IS '振込先の口座種別（普通／当座／貯蓄）（V127）';
COMMENT ON COLUMN purchase_payments.account_number IS '振込先の口座番号・全桁（V127・大王 2026-09-27「账号全部印」）';
COMMENT ON COLUMN purchase_payments.account_holder IS '振込先の口座名義（カナ）（V127）';

ALTER TABLE slip_legal_ledger ADD COLUMN transfer_account VARCHAR(300);
COMMENT ON COLUMN slip_legal_ledger.transfer_account IS
    '振込で支払った伝票の振込先（銀行 支店 種別 口座番号 名義）。最新の有効な振込から作る。未払・現金は NULL（V127）';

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
        'id_front_intake_id', 'frozen_birth_date', 'frozen_id_doc_no',
        'transfer_account'];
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
