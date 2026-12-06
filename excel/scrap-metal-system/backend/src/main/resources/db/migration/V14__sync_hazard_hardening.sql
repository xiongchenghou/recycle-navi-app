-- ============================================================
-- V14: 同期ハザードの実効化（F5 追補）— 検出を「速く・うるさく・直せる」ようにする
--
--   背景（V13 と同じ危険源）: excel/vba/SyncToWeb.bas の SyncSlipToWeb() は
--   伝票番号が空/非数値、重量<=0、金額<=0、明細0行、および HTTP 失敗の各条件で
--   DLog を書いて Exit Sub する。DLog は DEBUG_ON（既定 False）でしか表示されないため、
--   「Excel に伝票はあるが Web には届いていない」状態が現場に何の合図も出さずに成立する。
--   VBA/Excel は開発凍結（オーナー決定）のため .bas には一切触れず、Web 側だけで対処する。
--
--   V13 は「翌営業日以降に事後検出する」ところまで作った。V14 が足すのは3つ:
--     1) push 時点の欠番検出の記録先（vba_sync_logs の2列）
--        — V13 が自ら盲点と認めた「最新日の先端」を塞ぐ。伝票が届いた瞬間こそ
--          「より大きい番号が来た」瞬間なので、その場で飛ばされた番号を判定できる。
--     2) 通知の重複抑止（sync_health_snapshots の2列）
--        — 15分おきの営業時間ポーリングを足すと、同じ欠番で毎回 LINE が飛ぶ。
--          「悪化したときだけ / クールダウンを超えたときだけ」に絞るための状態。
--     3) VBA 経路の生存ハートビート（新テーブル1行）
--        — V13 時点では「経路が生きている証拠」が DB に一切無く、同期ラグで
--          近似するしかなかった。読み取り系 VBA エンドポイントの到達を1行に上書き記録する。
--
--   すべて冪等DDL。V1〜V13 には触れない。
-- ============================================================

-- ------------------------------------------------------------
-- 1) push 時点の欠番検出（B1）
--
--   vba_sync_logs の該当同期行に「この push で判明した飛ばされた番号」を刻む。
--   件数と番号を別列に分けるのは、番号列が打ち切られても件数は実数を保つため
--   （sync_health_snapshots.gap_count / gap_numbers と同じ方針）。
--
--   NULL の意味に注意: 「0件だった」ではなく「評価していない」。
--   評価しないのは (a) 新規作成(CREATED)以外、(b) 後追いの穴埋め push
--   （既存の最大番号より下に着地した push）、(c) 走査幅が異常に広い場合。
--   0 と NULL を区別できないと、後から「検出が動いていたのか」が分からなくなる。
-- ------------------------------------------------------------
ALTER TABLE vba_sync_logs ADD COLUMN IF NOT EXISTS gap_detected_count INT;
ALTER TABLE vba_sync_logs ADD COLUMN IF NOT EXISTS gap_detected_numbers TEXT;

COMMENT ON COLUMN vba_sync_logs.gap_detected_count IS
    'push時点で判明した欠番の件数。NULL=評価していない（穴埋めpush・非CREATED・幅超過）';
COMMENT ON COLUMN vba_sync_logs.gap_detected_numbers IS
    '上記番号のカンマ区切り（先頭N件で打ち切り。件数は gap_detected_count が実数）';

-- ------------------------------------------------------------
-- 2) 通知の重複抑止（B2）
--
--   sync_health_snapshots は1営業日1行。そこに「最後にこの日について通知した時刻」と
--   「そのとき通知した状態」を持たせる。1日1行なので専用テーブルは要らない。
--
--   なぜ status とは別に notified_status が要るか: status は毎回の再検査で
--   上書きされる「今の状態」であり、通知済みかどうかとは別物。
--   WARN で通知した日が ALERT に悪化したら、クールダウン中でも即通知したい
--   （悪化は握り潰さない）。その判定に「前回<通知した>状態」が要る。
--
--   既存行は NULL のまま = 一度も通知していない → 次の非OK判定で必ず1回鳴る。
--   スナップショットの UPSERT はこの2列を更新対象に含めないため、
--   夜間ジョブが日中の通知履歴を消してしまうことはない。
-- ------------------------------------------------------------
ALTER TABLE sync_health_snapshots ADD COLUMN IF NOT EXISTS notified_at TIMESTAMP;
ALTER TABLE sync_health_snapshots ADD COLUMN IF NOT EXISTS notified_status VARCHAR(20);

COMMENT ON COLUMN sync_health_snapshots.notified_at IS
    'この業務日について最後にアラート通知した時刻。NULL=未通知';
COMMENT ON COLUMN sync_health_snapshots.notified_status IS
    '最後に通知したときの状態（WARN/ALERT）。悪化判定に使う。NULL=未通知';

-- ------------------------------------------------------------
-- 3) VBA 経路の生存ハートビート（B3）
--
--   POST /slips/vba-sync だけが vba_sync_logs に行を残す。読み取り系
--   （/slips/vba-pull, /slips/vba-max-slip-no, /slips/vba-today-count,
--    /slips/vba-slip-numbers）は痕跡を一切残さないため、
--   「経路は生きているが今日はまだ伝票が無い」と「経路が死んでいる」を区別できない。
--
--   これらはポーリング対象なので<b>行を追記しない</b> — 1行を上書きする。
--   追記にすると（将来 VBA のプルタイマーが動き出した場合）10分ごとに
--   1行ずつ増え、掃除の要る表が1つ増えるだけで得るものが無い。
--
--   正直な限界（コード側コメントにも書く）: 現状 VBA のプルタイマーは
--   誰も起動していない（StartWebPull/StartFullSync を呼ぶ箇所が無く、
--   Workbook_Open() は空）。したがって今日この表に入るのは
--   ユーザー操作起点のアクセスだけで、定期的な鼓動ではない。
--   この列の価値は将来 VBA 側が定期プルを有効にするかどうかに依存する。
--   そのため同期健全性の判定では<b>補助信号</b>に留め、
--   ハートビートが無ければ従来の同期ラグ判定にそのままフォールバックする。
--
--   id は必ず 1（CHECK で単一行を強制）。UPSERT の衝突先として PRIMARY KEY を使う。
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vba_channel_heartbeat (
    id INT PRIMARY KEY,
    last_seen_at TIMESTAMP NOT NULL,                   -- 最後に VBA 読み取り経路が到達した時刻
    last_endpoint VARCHAR(100),                        -- 最後に叩かれたエンドポイント（診断用）
    hit_count BIGINT NOT NULL DEFAULT 0,               -- 累計到達回数（記録は間引かれ得る = 実アクセス数の下限）
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_vba_channel_heartbeat_single_row CHECK (id = 1)
);

COMMENT ON TABLE vba_channel_heartbeat IS
    'VBA読み取り経路の生存痕跡（単一行・上書き）。VBAの定期プルは未起動のため現状はユーザー操作起点のみ';

-- 索引について: 単一行の表なので索引は一切不要（PRIMARY KEY で十分）。
-- sync_health_snapshots(notified_at) にも索引は作らない —
-- 参照は必ず business_date（UNIQUE 索引あり）で1行を引いてから見るため。
