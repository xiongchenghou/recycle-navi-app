-- ============================================================
-- V13: 同期健全性スナップショット（F5）— Excel→Web 取込漏れの可視化
--   背景: excel/vba/SyncToWeb.bas の SyncSlipToWeb() は、伝票番号が空/非数値、
--         重量<=0、金額<=0、明細0行 のいずれかで DLog を書いて Exit Sub する。
--         DLog は DEBUG_ON（既定 False）でしか表示されないため、
--         「Excel に伝票はあるが Web には届いていない」状態が
--         現場に何の合図も出さずに成立する。
--         さらに modManualSync.bas の ManualCheckSync() は
--         「webMax + 1 = localNo Or webMax = localNo」で判定するため、
--         まさにこの黙って落ちたケースで OK と報告してしまう —
--         最も危険な失敗モードだけが不可視になっている。
--         VBA/Excel は開発凍結（オーナー決定）のため .bas には一切触れない。
--         代わりに Web 側だけで被害を検出する。
--   本テーブルは日次の検査結果を1営業日1行で保持する（再生成は UPSERT）。
--   API（日次詳細・range・summary）はすべて常にライブ再計算で返す。
--   本テーブルは「その夜 23:30 に何が見えていたか」の監査証跡専用であり、
--   画面の権威ではない（凍結値を出すと同じ日が詳細とトレンドで食い違う）。
--   走査窓 scan_from/scan_to も保存する — [min,max] ではなく
--   [前日までの高水位+1, 当日の最大] が実際の検査範囲であり、
--   これを残さないと後から「何を検査したのか」が復元できない。
--
--   gap_numbers はカンマ区切りの伝票番号。最大200件で打ち切り、
--   打ち切った場合は notes に「...他N件」を残す（1行を無制限に太らせない）。
-- すべて冪等DDL。
-- ============================================================

CREATE TABLE IF NOT EXISTS sync_health_snapshots (
    id BIGSERIAL PRIMARY KEY,
    business_date DATE NOT NULL,
    generated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    slip_no_min INT,                                   -- 当日伝票の最小番号（VOIDも番号を占有するため含む）
    slip_no_max INT,                                   -- 当日伝票の最大番号
    scan_from INT,                                     -- 実際に走査した窓の下端 = 前日までの高水位 + 1
    scan_to INT,                                       -- 実際に走査した窓の上端 = 当日の最大番号
    scan_skipped BOOLEAN DEFAULT FALSE,                -- 走査省略（幅の上限超過・窓が空）。true なら gap_count=0 は無意味
    gap_count INT DEFAULT 0,                           -- 走査窓内で伝票も有効予約も無い番号の総数
    gap_numbers TEXT,                                  -- 上記番号のカンマ区切り（最大200件。超過分は notes に件数のみ）
    vba_synced_count INT DEFAULT 0,                    -- vba_sync_logs に CREATED 実績のある当日伝票の件数
    web_created_count INT DEFAULT 0,                   -- 当日伝票のうち上記以外（= Web 直接入力とみなせる分）
    vba_error_count INT DEFAULT 0,                     -- 当日の未解消 VBA 同期エラー件数（同日中に再送成功した分は除く）
    last_vba_sync_at TIMESTAMP,                        -- 最後に成功した VBA 同期の時刻（全期間・生成時点）
    stale_minutes INT,                                 -- 上記からの経過分（表示専用。状態判定には使わない）
    sync_lag_minutes INT,                              -- 状態判定に使った同期ラグ = max(0, 当日最終伝票時刻 - last_vba_sync_at)
    status VARCHAR(20) NOT NULL DEFAULT 'OK',          -- OK / WARN / ALERT
    notes TEXT,                                        -- 判定理由・打ち切り件数などの人間向け説明（改行区切り）
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uk_sync_health_business_date UNIQUE (business_date)
);

-- 索引について（レビュー指摘の反映）。書かない索引も VBA 同期の INSERT ごとに
-- 維持コストを払わせるため、実クエリが使うものだけを置く。
--   * business_date … UNIQUE 制約 uk_sync_health_business_date が既に索引を作るため
--     専用の索引は<重複>。作らない。
--   * status … status で絞る問い合わせはもう無い（未解決ALERT日数はスナップショットを
--     読まずライブ再計算する）。作らない。
--   * slips(slip_no) … V1 に UNIQUE 制約 + idx_slip_no が既にある。3本目の同一B-treeは
--     欠番検査を1ミリ秒も速くせず、VBA同期の INSERT を毎回遅くするだけ。作らない。
-- vba_sync_logs は「status='ERROR' かつ created_at が当日」で引く（findErrorStats）。
-- V4 の created_at 単独索引ではなく、この2列の複合が実際に使われる形。
CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_status_created_at
    ON vba_sync_logs(status, created_at);
