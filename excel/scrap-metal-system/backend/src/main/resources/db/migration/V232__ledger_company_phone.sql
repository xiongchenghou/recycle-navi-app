-- 法人の会社電話を台帳へ凍結する（〔仮番〕・大王 2026-11-27 問答卡「两个都印」「公司电话保持选填」）。
--
-- 🔴 経緯: 本番の伝票 104175（法人・(株)クオーレ）の本人確認記録で、電話が「未取得」と刷られた。
--    受付 iPad は法人の電話を declared.contact.phone（来た担当者）と declared.company.phone（会社）へ分けて送るが、
--    台帳は declared.phone（個人の形）と主担当の連絡先しか読んでいなかった。
--    担当者の電話は既存の counterparty_phone、会社の電話はこの列に分けて持つ
--    （裁定 2026-10-02「会社電話と来店者本人電話を分ける」「会社住所／電話を本人資料へ流用しない」）。
--
-- 電話は法定外（古物営業法 規則 17 条・金属盗対策法の記録事項に無い）。NULL = 取れていない。個人の行は常に NULL。

ALTER TABLE slip_legal_ledger ADD COLUMN IF NOT EXISTS counterparty_company_phone VARCHAR(20);
COMMENT ON COLUMN slip_legal_ledger.counterparty_company_phone IS
    '法人の会社電話（V232）。受付の申告（company.phone・空への訂正も保持）、無ければ会社主档 customers.phone。個人は NULL。担当者本人の電話は counterparty_phone';

-- 変更の追記（V119・V127）に新しい列を足す。列の並びは V127 のまま末尾へ 1 つ足すだけ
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
        'transfer_account', 'counterparty_company_phone'];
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
