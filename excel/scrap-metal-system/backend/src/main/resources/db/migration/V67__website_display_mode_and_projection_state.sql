-- V67: 官网価格センター 展示方式 + 区間価格 + 商品級投影明細（wire v1.1, 2026-08-30）
--
-- 大王裁定: 展示方式は4種（reference=参考¥X / highest=最高¥X / range=¥低–¥高 / quote=要相談）
-- を商品ごとに選ぶ。単価モードの公開価格は従来どおり unit_price（受控価格）に追随し、
-- range の上下限だけが専用列を持つ。unit_price は伝票計算・price_history が使う取引列
-- なので、公開表示のために 1 文字も触らない。
--
-- 併せて「1 商品の同期失敗が全商品を『待重试』にする」単行 sync_state の病灶を根治する
-- ための商品級投影明細列を回執キャッシュ（V54 の website_price_center_product_status）へ足す。
-- 全局状態機（SYNCING/CONFIRMED/RETRYING）には値を足さない — RETRYING は「快照が届いて
-- いない/検証できていない」伝送障害専用で、逐品の失配は商品級 projection_state が持つ。

ALTER TABLE products
    ADD COLUMN IF NOT EXISTS website_display_mode VARCHAR(16) NOT NULL DEFAULT 'reference',
    ADD COLUMN IF NOT EXISTS website_price_low BIGINT,
    ADD COLUMN IF NOT EXISTS website_price_high BIGINT;

-- DEFAULT 'reference' の回填は既存行にとって業務上の真値（存量 18 項は全て単価表示で
-- 公開してきた）。V50 の「DEFAULT で嘘を書かない」原則には抵触しない。
ALTER TABLE products
    ADD CONSTRAINT ck_products_website_display_mode
        CHECK (website_display_mode IN ('reference','highest','range','quote'));

-- range ⟺ 上下限が両方あり 1 ≤ low ≤ high ≤ 99,999,999（受控価格と同じ上界）。
-- 非 range は両方 NULL を強制 — 表の中に「表示されない幽霊区間」を残さない fail-closed。
-- モードを range から切り替えると区間値は失われるが、それは「表示に使わない値を
-- 持ち続けない」ことの対価として受け入れる（切り替え直し時は入力し直す）。
ALTER TABLE products
    ADD CONSTRAINT ck_products_website_range_price
        CHECK ( (website_display_mode = 'range'
                   AND website_price_low IS NOT NULL AND website_price_high IS NOT NULL
                   AND website_price_low >= 1 AND website_price_high >= website_price_low
                   AND website_price_high <= 99999999)
             OR (website_display_mode <> 'range'
                   AND website_price_low IS NULL AND website_price_high IS NULL) );

-- 商品級の回執キャッシュへ、官网が投影した展示方式と逐品検証の結果を持たせる。
-- PENDING = まだ一度も逐品検証されていない（V67 適用直後の既存行を含む）。
ALTER TABLE website_price_center_product_status
    ADD COLUMN IF NOT EXISTS display_mode VARCHAR(16),
    ADD COLUMN IF NOT EXISTS projection_state VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS mismatch_code VARCHAR(64),
    ADD COLUMN IF NOT EXISTS mismatch_summary VARCHAR(240);

ALTER TABLE website_price_center_product_status
    ADD CONSTRAINT ck_website_price_center_product_projection
        CHECK (projection_state IN ('PENDING','MATCHED','MISMATCH'));

-- V54 の公開表示属性トリガーを、新しい 3 列も監視する形へ丸ごと差し替える。
-- ⚠️ 列リストを足し忘れると「展示方式だけ変えた保存が官网へ同期されない」静かな事故になる
-- （V54 のリネーム失効と同じ理屈: 同期が確認する快照世代が動かない）。
CREATE OR REPLACE FUNCTION price_center_invalidate_product_public_presentation() RETURNS trigger AS $$
BEGIN
    IF NEW.website_display_name_ja IS DISTINCT FROM OLD.website_display_name_ja
       OR NEW.website_category IS DISTINCT FROM OLD.website_category
       OR NEW.website_sort_order IS DISTINCT FROM OLD.website_sort_order
       OR NEW.website_display_mode IS DISTINCT FROM OLD.website_display_mode
       OR NEW.website_price_low IS DISTINCT FROM OLD.website_price_low
       OR NEW.website_price_high IS DISTINCT FROM OLD.website_price_high THEN
        PERFORM price_center_mark_snapshot_stale();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_price_center_invalidate_product_public_presentation ON products;
CREATE TRIGGER trg_price_center_invalidate_product_public_presentation
    AFTER UPDATE OF website_display_name_ja, website_category, website_sort_order,
                    website_display_mode, website_price_low, website_price_high ON products
    FOR EACH ROW EXECUTE FUNCTION price_center_invalidate_product_public_presentation();
