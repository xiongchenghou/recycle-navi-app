-- V179: 二回計量の合算（「⏸ 第2回待ち」）と自動の控え（規則 A の仮番号。合流の瞬間に main の最大 +1 へ振り直す）
--
-- 大王 2026-10-24（問答卡 2 問＋D 草稿 v1 点頭）: 客が 1 回目を量って精算せずに戻り、2 回目を積んで来て
-- 1 枚で精算する。その間の伝票は開単頁のただのタブで、閉じる・PC を換えると消える。
--   ① 保護 =「⏸ 第2回待ち」で即サーバーへ置く＋品目が 1 行あれば数秒ごとに黙って控えを取る
--   ② つなぐ = どの PC でも同じ車号を入れると「この車に 1 回目があります」。待ちは全員に見える
--
-- 設計判断: 新しい表を作らず slip_drafts（V18）に列を足す。待ちの伝票も「まだ存在しない伝票」であり、
-- slips に混ぜない理由（集計・税理士報告・欠番監視・在庫・売掛金が全部除外を覚えさせられる）は V18 と同じ。
-- 下書きの保存・開く・確定で消す（discardServerDraft）の経路をそのまま使えるのも同じ表だから。
--
-- 列の意味:
--   kind            MANUAL = 人が「下書き保存／下書きにして閉じる」を押した。AUTO = 黙って取った控え。
--                   AUTO は MANUAL を上書きしない（一度人が保存した下書きは自動の控えに格下げしない）
--   plate_detail    一覧・知らせ用の車牌詳細（湘南 432 せ）。本体は payload_json
--   pending_round   NULL = 待ちではない。2 以上 =「第 N 回待ち」（次に量る回）
--   pending_*       待ちにした時刻・人
--   resumed_*       誰かが「続けて入れる」で開いた時刻・人（待ちは消さない：開いたタブを閉じても一覧に残る）
--   holder_*        いまこの伝票を持っているタブ（PC）。別の PC が続けて入れると替わり、元のタブは書けなくなる
--   cancelled_*     「取りやめ」。行は消さずに誰がいつ押したかを残す（大王 10-24 ②）
--   finalized_*     伝票になった（誰が・いつ・何番）。行は消さずに残す —— 別の PC の古いタブへ「誰が何時に伝票にしたか」を
--                   言い、その後の保存・伝票の作成を断る（総司令 10-24・A 審査 #1088 ②：同じ 1 回目を二度買い取らない）
--   auto_of_draft_id このタブが人の保存（MANUAL）を持っているときの、そのタブ自身の自動の控え（AUTO）の親。
--                   控えは別の行へ取り、人の保存の中身を上書きしない（総司令 10-24 ③）。外部キーなし（親を消しても控えは残る）
--
-- 時刻列は DB DEFAULT を持たない（本番 RDS は UTC・アプリは JST。値はアプリが JST で書く）。

ALTER TABLE slip_drafts ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'MANUAL'
    CHECK (kind IN ('MANUAL', 'AUTO'));
ALTER TABLE slip_drafts ADD COLUMN plate_detail VARCHAR(60);
ALTER TABLE slip_drafts ADD COLUMN pending_round INT CHECK (pending_round IS NULL OR pending_round BETWEEN 2 AND 99);
ALTER TABLE slip_drafts ADD COLUMN pending_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN pending_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN resumed_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN resumed_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN holder_token VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN holder_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN holder_seen_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN cancelled_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN cancelled_by_id BIGINT;
ALTER TABLE slip_drafts ADD COLUMN cancelled_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN finalized_at TIMESTAMP;
ALTER TABLE slip_drafts ADD COLUMN finalized_by_name VARCHAR(100);
ALTER TABLE slip_drafts ADD COLUMN finalized_slip_id BIGINT;
ALTER TABLE slip_drafts ADD COLUMN finalized_slip_no INT;
ALTER TABLE slip_drafts ADD COLUMN auto_of_draft_id BIGINT;

-- 待ちは「待ちにした時刻・人」が必ず揃う
ALTER TABLE slip_drafts ADD CONSTRAINT ck_slip_drafts_pending_complete
    CHECK (pending_round IS NULL OR pending_at IS NOT NULL);

-- 全員の待ちの一覧・車号の知らせ（取りやめ・伝票済みを除く）
CREATE INDEX idx_slip_drafts_pending ON slip_drafts(plate_no, pending_at)
    WHERE pending_round IS NOT NULL AND cancelled_at IS NULL AND finalized_at IS NULL;

-- 人の保存が伝票になった／破棄されたときに、そのタブの自動の控えを片付ける
CREATE INDEX idx_slip_drafts_auto_of ON slip_drafts(auto_of_draft_id) WHERE auto_of_draft_id IS NOT NULL;
