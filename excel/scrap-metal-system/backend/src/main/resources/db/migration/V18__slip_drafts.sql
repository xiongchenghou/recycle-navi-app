-- V18: 伝票の下書き（草稿）
--
-- 背景: 現場の入力順は「車が来る → 計量 → 値決め → 最後に取引先名を確認」であり、
-- 情報は後から揃う。しかし保存には車号・顧客名・品目が揃っている必要があり、
-- 揃うまでの受け皿がブラウザの localStorage しか無かった
-- （端末を変えると見えない、キャッシュを消すと失われる）。
--
-- 設計判断: 下書きを slips に status='DRAFT' として混ぜるのではなく、別テーブルにする。
-- slips は集計・税理士報告・欠番監視・顧客カルテ・在庫・売掛金・VBA 連携が
-- 全て参照する「全社の共通事実テーブル」であり、「まだ存在しない伝票」を
-- そこへ置くと、全ての参照者に除外を覚えさせる契約になる（実測 26 本の SQL）。
-- 参照者は F1〜F6 で増え続けており、いずれ必ず漏れる。
-- さらに slips 経由だと下書きの保存が
--   * 品目マスタへ打鍵途中の名前を登録し（products.auto_created）
--   * SALE なら売掛金 awaiting_payment と出荷番号と在庫 OUTBOUND を実際に作る
-- という副作用を伴う。下書きを別テーブルの JSON にすれば、これらは構造的に起こらない。
--
-- 確定は既存の POST /slips（createInternal）をそのまま通す。
-- 採番・検証・副作用の順序（V17 までに整えた「検証 → 採番 → insert」）を再利用でき、
-- 確定経路で番号を焼く新たな穴を作らない。

CREATE TABLE IF NOT EXISTS slip_drafts (
    id           BIGSERIAL PRIMARY KEY,

    -- 誰の下書きか。一覧は基本的に本人のものだけを出す
    operator_id  BIGINT,
    operator_name VARCHAR(100),

    -- 一覧表示・絞り込み用の非正規化列（本体は payload_json）。
    -- customers.total_transactions と同じ手法。JSON を開かずに一覧を描ける。
    plate_no      VARCHAR(20),
    customer_name VARCHAR(255),
    item_count    INT NOT NULL DEFAULT 0,
    total_amount  DECIMAL(12, 0),

    -- 入力途中のタブ内容をそのまま保持する。検証しない＝どんな中途半端さでも受け取る。
    -- slip_print_snapshots.snapshot_json と同じ「DTO を JSON で凍らせる」既存パターン。
    payload_json  TEXT NOT NULL,

    -- 楽観ロック（同じ下書きを 2 端末で開いた場合）。slips と同じ @Version 方式
    version       INT NOT NULL DEFAULT 0,

    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 一覧は「自分の、更新が新しい順」
CREATE INDEX IF NOT EXISTS idx_slip_drafts_operator ON slip_drafts(operator_id, updated_at DESC);
-- 期限切れ掃除ジョブ用
CREATE INDEX IF NOT EXISTS idx_slip_drafts_updated ON slip_drafts(updated_at);
