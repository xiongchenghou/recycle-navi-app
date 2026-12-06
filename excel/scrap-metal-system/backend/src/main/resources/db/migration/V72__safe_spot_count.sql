-- V72: 金庫の実査（spot count）— 締めずに数えて帳簿を実際へ合わせる
--
-- 大王の裁定 2026-09-01:「我每天都要变更总现金…我盘点以后就要立刻输入新现金数」。
--
-- なぜ「月次締め」を流用できないか:
--   SAFE_RESERVE の期間粒度は月（ck_cash_period_cadence が完全な自然月を強制）。
--   月中に締めると ensureOperationalPeriodsForNewWrite が「当期は既に確定済み」を返し、
--   その月の残り日数、金庫の収付が全部 409 になる。月内に二本目の期間を開くことも
--   uk_cash_period_account_start と cash_lock_opened_from_source_period
--   （source.period_end < new.period_start）で構造的に不可能。
--   ＝ 実査は close_version を作ってはならない。数えることと期間を閉じることを分ける。
--
-- 現物箱が毎日数えられるのは期間粒度＝盤点粒度だから。金庫だけがこの表を必要とする。

-- 1) 実査の帳簿調整イベント種別。
--    ⚠️ 差異系の既存3種（SHORTAGE_TOPUP_IN / OVERAGE_SEAL / VARIANCE_PROVIDER_REFUND_OUT）は
--    ck_cash_event_variance_reference により variance_case_id を必須とし、その案件は
--    close_version にぶら下がる（cash_validate_variance_case_contract）。実査は締めないので
--    その系列に入れられない —— 別種別として足し、variance/envelope の参照制約からは外す。
ALTER TABLE cash_events DROP CONSTRAINT ck_cash_event_type;
ALTER TABLE cash_events ADD CONSTRAINT ck_cash_event_type CHECK (event_type IN (
    'BANK_TO_SAFE_IN', 'SAFE_EXTERNAL_OUT', 'INTERNAL_TRANSFER',
    'CASH_ORDER_PAID_OUT', 'CASH_ORDER_RETURN_IN',
    'PETTY_EXPENSE_PAID_OUT', 'PETTY_EXPENSE_RETURN_IN',
    'PAYABLE_CASH_PAID_OUT', 'PAYABLE_CASH_RETURN_IN',
    'SHORTAGE_TOPUP_IN', 'OVERAGE_SEAL',
    'SEALED_RELEASE_TO_SAFE_IN', 'VARIANCE_PROVIDER_REFUND_OUT',
    'SAFE_SPOT_ADJUST_IN', 'SAFE_SPOT_ADJUST_OUT',
    'REVERSAL'
));

-- 2) 実査の記録。「いつ・誰が・帳簿いくら・実際いくら・差いくら・なぜ」を 1 行で残す。
--    金額を動かした事実そのものは cash_events 側（adjustment_event_id）にあり、
--    この表はその理由と経緯を持つ。
CREATE TABLE cash_spot_counts (
    id                       BIGSERIAL PRIMARY KEY,
    account_code             VARCHAR(32) NOT NULL REFERENCES cash_accounts(account_code),
    period_id                BIGINT NOT NULL REFERENCES cash_control_periods(id),
    -- 1 回の点検セッションから実査は 1 回だけ確定できる（二重計上の防止）
    session_id               UUID NOT NULL UNIQUE REFERENCES cash_count_sessions(id),
    business_date            DATE NOT NULL,
    expected_total           NUMERIC(14,0) NOT NULL CHECK (expected_total >= 0),
    counted_total            NUMERIC(14,0) NOT NULL CHECK (counted_total >= 0),
    variance                 NUMERIC(14,0) NOT NULL,
    -- 差異があるときだけ帳簿を動かすイベントが要る（無いのに在る／在るのに無いを禁じる）
    adjustment_event_id      BIGINT REFERENCES cash_events(id),
    reason                   TEXT NOT NULL,
    counted_by_operator_id   BIGINT NOT NULL REFERENCES operators(id),
    approved_by_operator_id  BIGINT NOT NULL REFERENCES operators(id),
    -- ⚠️ DEFAULT を付けない: DB の now() は RDS の UTC で 9 時間ずれる。
    --    このリポジトリの流儀どおりアプリが JST を明示的に書く
    created_at               TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_spot_variance_is_derived CHECK (variance = counted_total - expected_total),
    CONSTRAINT ck_spot_adjustment_presence CHECK ((variance <> 0) = (adjustment_event_id IS NOT NULL))
);

CREATE INDEX idx_cash_spot_counts_account_date
    ON cash_spot_counts (account_code, business_date DESC, id DESC);

-- 3) イベント契約の関数へ実査の2種別を教える。
--    ck_cash_event_type を緩めただけでは足りない —— cash_assert_event_contract が
--    「種別ごとにどの口座へどちら向きに、期待残高へ効かせて記帳してよいか」を
--    ホワイトリストで持っており、載っていない種別は 1 件も記帳できない（V71 の設計）。
--    ⚠️ 以下は V71 の同名関数の全文に実査 2 行を足したもの。V71 のファイルは一字も
--    書き換えない（checksum 検証）ので、ここで CREATE OR REPLACE して上書きする。
CREATE OR REPLACE FUNCTION cash_assert_event_contract(p_event_id BIGINT)
RETURNS VOID AS $$
DECLARE
    e cash_events%ROWTYPE;
    posting_count INTEGER;
    posting_sum NUMERIC(14,0);
    matching_count INTEGER;
BEGIN
    SELECT * INTO e FROM cash_events WHERE id = p_event_id;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT count(*), COALESCE(sum(signed_amount), 0)
    INTO posting_count, posting_sum
    FROM cash_postings WHERE event_id = p_event_id;

    IF e.event_type = 'INTERNAL_TRANSFER' THEN
        IF NOT EXISTS (
            SELECT 1 FROM cash_transfers t
            WHERE t.id=e.transfer_id
              AND t.amount=e.amount
              AND t.actor_operator_id=e.actor_operator_id
              AND t.business_date=e.business_date
        ) THEN
            RAISE EXCEPTION 'INTERNAL_TRANSFER % must match transfer actor, business date and amount', e.id;
        END IF;

        SELECT count(*) INTO matching_count
        FROM cash_postings p
        JOIN cash_transfers t ON t.id = e.transfer_id
        WHERE p.event_id = e.id
          AND ((p.account_code = t.from_account AND p.signed_amount = -t.amount)
            OR (p.account_code = t.to_account AND p.signed_amount = t.amount))
          AND p.affects_operating_expected;
        IF posting_count <> 2 OR posting_sum <> 0 OR matching_count <> 2
           THEN
            RAISE EXCEPTION 'INTERNAL_TRANSFER % must have balanced, account-safe postings', e.id;
        END IF;
    ELSIF e.event_type = 'REVERSAL' THEN
        IF e.amount <> (SELECT amount FROM cash_events WHERE id=e.reversal_of_event_id)
           OR posting_count <> (SELECT count(*) FROM cash_postings WHERE event_id=e.reversal_of_event_id)
           OR EXISTS (
                SELECT account_code, signed_amount, affects_operating_expected
                FROM cash_postings WHERE event_id=e.id
                EXCEPT
                SELECT account_code, -signed_amount, affects_operating_expected
                FROM cash_postings WHERE event_id=e.reversal_of_event_id
           ) THEN
            RAISE EXCEPTION 'REVERSAL % must exactly reverse the original event', e.id;
        END IF;
    ELSE
        IF posting_count <> 1 THEN
            RAISE EXCEPTION 'Cash event % must have exactly one posting', e.id;
        END IF;

        SELECT count(*) INTO matching_count
        FROM cash_postings p
        WHERE p.event_id=e.id AND (
            (e.event_type='BANK_TO_SAFE_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='SAFE_EXTERNAL_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='CASH_ORDER_PAID_OUT' AND p.account_code='PURCHASE_DRAWER'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='CASH_ORDER_RETURN_IN' AND p.account_code='PURCHASE_DRAWER'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='PETTY_EXPENSE_PAID_OUT' AND p.account_code='PETTY_CASH'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='PETTY_EXPENSE_RETURN_IN' AND p.account_code='PETTY_CASH'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='PAYABLE_CASH_PAID_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected) OR
            (e.event_type='PAYABLE_CASH_RETURN_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected) OR
            (e.event_type='SHORTAGE_TOPUP_IN' AND p.account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                AND p.signed_amount=e.amount AND NOT p.affects_operating_expected
                AND e.variance_case_id IS NOT NULL) OR
            (e.event_type='OVERAGE_SEAL' AND p.account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                AND p.signed_amount=-e.amount AND NOT p.affects_operating_expected
                AND e.variance_case_id IS NOT NULL AND e.envelope_id IS NOT NULL) OR
            (e.event_type='SEALED_RELEASE_TO_SAFE_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected
                AND e.envelope_id IS NOT NULL) OR
            (e.event_type='VARIANCE_PROVIDER_REFUND_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected
                AND e.variance_case_id IS NOT NULL) OR
            -- V72 実査。金庫だけ・期待残高に効く・variance_case は持たない（締めない調整だから）
            (e.event_type='SAFE_SPOT_ADJUST_IN' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=e.amount AND p.affects_operating_expected
                AND e.variance_case_id IS NULL AND e.envelope_id IS NULL) OR
            (e.event_type='SAFE_SPOT_ADJUST_OUT' AND p.account_code='SAFE_RESERVE'
                AND p.signed_amount=-e.amount AND p.affects_operating_expected
                AND e.variance_case_id IS NULL AND e.envelope_id IS NULL)
        );
        IF matching_count <> 1 THEN
            RAISE EXCEPTION 'Cash event % has an invalid account, direction, or expected-balance flag', e.id;
        END IF;
    END IF;

    IF e.event_type = 'INTERNAL_TRANSFER' THEN
        IF (SELECT count(*) FROM cash_event_denomination_lines WHERE event_id=e.id) <> 9
           OR (SELECT COALESCE(sum(line_amount),0) FROM cash_event_denomination_lines WHERE event_id=e.id) <> e.amount THEN
            RAISE EXCEPTION 'Transfer event % must have nine denomination lines whose total matches amount', e.id;
        END IF;
    ELSIF EXISTS (SELECT 1 FROM cash_event_denomination_lines WHERE event_id=e.id AND quantity=0) THEN
        RAISE EXCEPTION 'Non-transfer cash event % denomination quantities must be positive', e.id;
    ELSIF EXISTS (SELECT 1 FROM cash_event_denomination_lines WHERE event_id=e.id)
      AND (SELECT sum(line_amount) FROM cash_event_denomination_lines WHERE event_id=e.id) <> e.amount THEN
        RAISE EXCEPTION 'Cash event % denomination total does not match amount', e.id;
    END IF;

    IF e.event_type='OVERAGE_SEAL' AND NOT EXISTS (
        SELECT 1 FROM cash_variance_settlements s
        WHERE s.event_id=e.id AND s.envelope_id=e.envelope_id
          AND s.variance_case_id=e.variance_case_id
          AND s.settlement_type='OVERAGE_SEALED' AND s.amount=e.amount
    ) THEN
        RAISE EXCEPTION 'OVERAGE_SEAL % must have one exact envelope settlement', e.id;
    END IF;
    IF e.event_type='SEALED_RELEASE_TO_SAFE_IN' AND NOT EXISTS (
        SELECT 1 FROM restricted_cash_envelope_actions a
        WHERE a.event_id=e.id AND a.envelope_id=e.envelope_id
          AND a.action_type='RELEASED_TO_AVAILABLE' AND a.amount=e.amount
    ) THEN
        RAISE EXCEPTION 'SEALED_RELEASE_TO_SAFE_IN % must have one exact envelope action', e.id;
    END IF;
    IF e.event_type='VARIANCE_PROVIDER_REFUND_OUT' AND NOT EXISTS (
        SELECT 1 FROM cash_variance_settlements settlement
        WHERE settlement.event_id=e.id
          AND settlement.variance_case_id=e.variance_case_id
          AND settlement.settlement_type='PROVIDER_REFUND'
          AND settlement.amount=e.amount
    ) THEN
        RAISE EXCEPTION 'VARIANCE_PROVIDER_REFUND_OUT % must have one exact provider-refund settlement', e.id;
    END IF;
END;
$$ LANGUAGE plpgsql;
