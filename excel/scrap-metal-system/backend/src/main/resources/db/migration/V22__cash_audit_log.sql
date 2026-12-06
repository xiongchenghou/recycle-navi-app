-- ============================================================
-- V22: 入金・費用の削除監査（cash_audit_log）
--
-- 問題: 入金(cash_deposits)と費用(cash_expenses)の削除は物理削除で、
--   確認も記録も無かった。締め済みの日の行を消しても「締め後変更」検査は
--   現存する行しか見ないため、削除だけが構造的に検査をすり抜ける。
--   消えた金額・日付・操作者は、システムのどこにも残らなかった。
--
-- 対策: 削除の直前に行のスナップショットをこの表へ書いてから消す。
--   監査の書込みは削除と同一トランザクション — 監査が書けなければ削除ごと失敗する
--   （SlipAuditService の「失敗しても本体を止めない」とは逆の極性。
--     ここでは記録が残らない削除を成立させないことが目的そのものだから）。
--
-- slip_audit_log を使わない理由: あちらは slip_id/slip_no を軸にした伝票の
--   ライフサイクル監査で、伝票に紐づかない現金行を挿すと軸が壊れる。
-- ============================================================

CREATE TABLE IF NOT EXISTS cash_audit_log (
    id            BIGSERIAL PRIMARY KEY,
    entity_type   VARCHAR(20) NOT NULL,   -- DEPOSIT / EXPENSE
    entity_id     BIGINT NOT NULL,        -- 削除された行の id
    action        VARCHAR(20) NOT NULL,   -- DELETE
    entry_date    DATE,                   -- 削除された行の日付（入金日/費用日）
    amount        DECIMAL(12, 0),         -- 削除された金額
    detail        TEXT,                   -- 行スナップショット（種別・摘要・元の操作者など）
    operator_name VARCHAR(100),           -- 削除を行った操作者
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 「この日の締めの後に何が消されたか」を日付で引くための索引
CREATE INDEX IF NOT EXISTS idx_cash_audit_entry_date ON cash_audit_log(entry_date);
