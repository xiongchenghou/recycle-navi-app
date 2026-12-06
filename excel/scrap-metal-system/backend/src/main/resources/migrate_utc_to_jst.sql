-- ============================================================
-- UTC → JST 時間修正スクリプト
-- EC2サーバーがUTCで動作していたため、全timestamp列を+9時間する
-- 実行前にバックアップを取ること！
-- ============================================================

-- 伝票: transaction_date, created_at, updated_at, printed_at, ledger_confirmed_at
UPDATE slips SET
    transaction_date = transaction_date + INTERVAL '9 hours',
    created_at = created_at + INTERVAL '9 hours',
    updated_at = CASE WHEN updated_at IS NOT NULL THEN updated_at + INTERVAL '9 hours' ELSE NULL END,
    printed_at = CASE WHEN printed_at IS NOT NULL THEN printed_at + INTERVAL '9 hours' ELSE NULL END,
    ledger_confirmed_at = CASE WHEN ledger_confirmed_at IS NOT NULL THEN ledger_confirmed_at + INTERVAL '9 hours' ELSE NULL END;

-- 出納帳: confirmed_at + entry_dateの再計算
UPDATE cash_ledger_entries SET
    confirmed_at = confirmed_at + INTERVAL '9 hours';

-- entry_dateを正しいJST日付に再計算（slipのtransaction_dateから）
UPDATE cash_ledger_entries cle SET
    entry_date = (s.transaction_date)::date
FROM slips s
WHERE cle.slip_id = s.id;

-- 入金: deposit_time
UPDATE cash_deposits SET
    deposit_time = deposit_time + INTERVAL '9 hours';

-- 費用: expense_time
UPDATE cash_expenses SET
    expense_time = expense_time + INTERVAL '9 hours';

-- 金種計算: closed_at
UPDATE daily_cash_counts SET
    closed_at = CASE WHEN closed_at IS NOT NULL THEN closed_at + INTERVAL '9 hours' ELSE NULL END;

-- 顧客: created_at, updated_at, last_transaction_at
UPDATE customers SET
    created_at = CASE WHEN created_at IS NOT NULL THEN created_at + INTERVAL '9 hours' ELSE NULL END,
    updated_at = CASE WHEN updated_at IS NOT NULL THEN updated_at + INTERVAL '9 hours' ELSE NULL END,
    last_transaction_at = CASE WHEN last_transaction_at IS NOT NULL THEN last_transaction_at + INTERVAL '9 hours' ELSE NULL END;

-- 商品: updated_at
UPDATE products SET
    updated_at = CASE WHEN updated_at IS NOT NULL THEN updated_at + INTERVAL '9 hours' ELSE NULL END;

-- 価格履歴: changed_at
UPDATE price_history SET
    changed_at = CASE WHEN changed_at IS NOT NULL THEN changed_at + INTERVAL '9 hours' ELSE NULL END;

-- 日次統計: 日付は変更不要（date型）、ただしtimestampがあれば修正

-- 操作員: last_login_at
UPDATE operators SET
    last_login_at = CASE WHEN last_login_at IS NOT NULL THEN last_login_at + INTERVAL '9 hours' ELSE NULL END;

-- 伝票監査ログ: action_at
UPDATE slip_audit_logs SET
    action_at = CASE WHEN action_at IS NOT NULL THEN action_at + INTERVAL '9 hours' ELSE NULL END;

-- 在庫トランザクション: transaction_date
UPDATE inventory_transactions SET
    transaction_date = CASE WHEN transaction_date IS NOT NULL THEN transaction_date + INTERVAL '9 hours' ELSE NULL END;

-- 顧客イベント: event_date
UPDATE customer_events SET
    event_date = CASE WHEN event_date IS NOT NULL THEN event_date + INTERVAL '9 hours' ELSE NULL END;
