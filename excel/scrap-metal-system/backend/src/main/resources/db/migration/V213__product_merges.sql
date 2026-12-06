-- V213（〔仮番〕・規則 A で合流時に確定）: 商品の「統合（並入）」と「元に戻す」の記録。
--
-- 【大王 2026-11-16 の裁定（草稿 NB7L2YDeM9utF8ShHiA9ve・問答卡 4 問とも推荐）】
--   伝票入力の打ち間違いで自動作成された商品（例:「真鍮」）は伝票 1 枚に使われているので削除できない（裁定 113）。
--   その出口として「正しい商品へ統合」を作る:
--     ・その商品を使った伝票明細の品名・分類（と在庫の行の品目）を正しい商品へ付け替える。重量・単価・金額は動かさない
--     ・印刷済みの伝票も付け替える。紙は刷り直さない。法定台帳は「お客様の付け替え」と同じく組み直す（前の内容は V119 のトリガーが追記で残す）
--     ・誤った商品は消す。変更記録の「元に戻す」で、商品・価格履歴・お気に入りと明細の品名を元へ戻せる
--   裁定 113「使った商品は削除できない」は変えない（統合は削除ではなく、付け替えてから空になった商品を消す）。
--
-- 【誤った商品の行は丸ごと JSON で持つ】戻すときに同じ id・同じ列で置き直すため（products の列が増えても書き換え不要）。
-- 【明細の元の値は 1 行ずつ持つ】戻すときに「統合した時のまま」かを 1 行ずつ確かめ、誰かが後から直した行を黙って上書きしない。
-- 【時刻列に DEFAULT を置かない】RDS の now() は UTC。アプリが JST を明示的に書く。
-- 【source 側に外部キーを張らない】誤った商品は統合と同時に消えるので。target 側は RESTRICT（統合先は記録が在る間は消せない）。

CREATE TABLE product_merges (
    id                 BIGSERIAL PRIMARY KEY,
    source_product_id  BIGINT       NOT NULL,
    source_name        VARCHAR(100) NOT NULL,
    -- {"product": {...products の 1 行...}, "priceHistory": [...], "favorites": [...]}
    source_snapshot    JSONB        NOT NULL,
    target_product_id  BIGINT       NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    target_name        VARCHAR(100) NOT NULL,
    slip_count         INT          NOT NULL,
    item_count         INT          NOT NULL,
    -- 統合先の変更記録（price_history の MERGE 行）。変更記録の画面がこの行に「元に戻す」を付ける
    history_id         BIGINT,
    merged_by          VARCHAR(100),
    merged_at          TIMESTAMP    NOT NULL,
    restored_by        VARCHAR(100),
    restored_at        TIMESTAMP
);

CREATE INDEX idx_product_merges_target ON product_merges(target_product_id);
CREATE INDEX idx_product_merges_merged_at ON product_merges(merged_at);

CREATE TABLE product_merge_items (
    id                BIGSERIAL PRIMARY KEY,
    merge_id          BIGINT       NOT NULL REFERENCES product_merges(id) ON DELETE CASCADE,
    -- 'slip_items' | 'inventory_transactions'
    row_table         VARCHAR(40)  NOT NULL,
    row_id            BIGINT       NOT NULL,
    slip_id           BIGINT,
    old_product_id    BIGINT,
    old_product_name  VARCHAR(200),
    old_category      VARCHAR(50),
    CONSTRAINT ck_product_merge_items_table CHECK (row_table IN ('slip_items', 'inventory_transactions'))
);

CREATE INDEX idx_product_merge_items_merge ON product_merge_items(merge_id);
