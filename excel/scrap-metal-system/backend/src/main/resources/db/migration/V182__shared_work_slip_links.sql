-- V182〔仮番・規則 A：合流の瞬間に main の最大 +1 へ振り直す〕: 外場の来場と、その標签から作った 1 枚目の伝票の対応（裁定 145〔仮番〕）
--
-- 大王 2026-10-26 問答卡「关闭就是作废的话，同时关闭外场订单，同意」＋「关闭时问一句」:
--   交易履歴（単票・一括）で外場の来場から作った伝票を作廃したら、その来場も終わらせる（まだ開いているときだけ）。
--   印刷前の伝票は来場との結び付きをどこにも持っていなかった（shared_work_print_finals は印刷したときにしか書かれない）ので、
--   PC が外場の標签から 1 枚目を保存した瞬間にここへ 1 行残す。
--
-- 設計判断:
--   * 1 枚目だけ（続き伝票・拆単の 2 枚目以降は書かない）。続き伝票の自動作廃で来場が終わらないようにするため
--   * slip_id を主キー・work_id を UNIQUE（1 つの来場から 1 枚目は 1 枚）。書き込みは ON CONFLICT DO NOTHING
--   * 伝票の物理削除（ADMIN）を止めないよう slip 側は ON DELETE CASCADE。来場の行は消えない（soft-finalize）ので work 側は既定
--   * shared_work_core_targets（V134）は流用しない —— 外場の削除の門（FieldWorkDeletionPolicy）が数える表で、意味が変わる
--   * 時刻はアプリが書く（DB DEFAULT を持たない。本番 RDS は UTC）

CREATE TABLE shared_work_slip_links (
    slip_id        BIGINT PRIMARY KEY REFERENCES slips(id) ON DELETE CASCADE,
    work_id        UUID NOT NULL UNIQUE REFERENCES shared_works(id),
    created_at_ms  BIGINT NOT NULL
);

COMMENT ON TABLE shared_work_slip_links IS 'FIELD work -> first slip saved from its PC tab (void of that slip ends the open work; ruling 145 provisional)';
