-- V167（規則 A・#962 の V165・#981 の V166 が先に main へ入ったので振り直し）: ② 途中の補充（cash_deposits）を消しても戻せるようにする
--（大王 2026-10-19「想改就改，想撤就撤，想删就删，误删了也能撤回」・乙＝消した行は隠すだけ・いつでも戻せる）
--
-- 消すは行を DELETE せず deleted_at／deleted_by／delete_reason を書く。戻すは 3 列を NULL へ戻す。
-- 読む側は全部 deleted_at IS NULL で絞る（合計・日結・税理士の経費帳・統計・流水）。
-- 冪等キー（idempotency_key）の引き当てだけは消した行も見る —— 同じキーの再送が別の行を作らないため。
-- この移行より前に物理削除した行は戻らない（監査の DELETE だけが残る）。
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC）。deleted_at は応用側で JST を書く。

ALTER TABLE cash_deposits
    ADD COLUMN deleted_at    TIMESTAMP,
    ADD COLUMN deleted_by    VARCHAR(100),
    ADD COLUMN delete_reason TEXT;

COMMENT ON COLUMN cash_deposits.deleted_at IS '消した時刻（JST・応用が書く）。NULL＝生きている。戻すと NULL へ戻る';
COMMENT ON COLUMN cash_deposits.deleted_by IS '消した人';
COMMENT ON COLUMN cash_deposits.delete_reason IS '消した理由（任意）';
