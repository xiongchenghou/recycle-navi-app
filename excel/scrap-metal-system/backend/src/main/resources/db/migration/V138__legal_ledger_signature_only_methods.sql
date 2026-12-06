-- 台帳の古物栏「確認の方法」に 2 つの新しい値を足す（Q-21・大王 2026-10-07・規則A 仮番号）。
--
--   REUSED_FRONT_SIGNATURE_ONLY … 司機直接署名。旧写しを再利用し、本日の提示も申告もなく、署名のみ。
--                                 大王裁定「その場合は確認済みとして扱う」ので台帳の判定は「確認済」（要対応にしない）。
--   SIGNATURE_ONLY              … 証件なしで署名だけ（skip-id・暫定保留中）。値だけ先に許す。判定は従来の裁定どおり要対応で、
--                                 直接署名とは<b>別の判定</b>（LedgerLawJudgment が値ごとに分岐する）。
--
-- ⚠️ 既存の行は 1 行も触らない（DECLARATION_AND_SIGNATURE 等の既存の読みはそのまま）。CHECK を広げるだけ。
-- ⚠️ 列は VARCHAR(28)。REUSED_FRONT_SIGNATURE_ONLY は 27 文字で収まる（広げない）。
ALTER TABLE slip_legal_ledger DROP CONSTRAINT ck_sll_antique_method;
ALTER TABLE slip_legal_ledger ADD CONSTRAINT ck_sll_antique_method CHECK (antique_check_method IS NULL OR antique_check_method IN (
    'ID_PRESENTED','DECLARATION_AND_SIGNATURE','PC_VISIT_VERIFIED','REUSED_FRONT_SIGNATURE_ONLY','SIGNATURE_ONLY'));
