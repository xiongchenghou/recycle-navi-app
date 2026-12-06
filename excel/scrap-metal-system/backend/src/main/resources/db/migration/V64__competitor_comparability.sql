-- V64__competitor_comparability.sql
-- ============================================================================
-- 「その数字を自社価格の根拠にしてよいか」を行ごとに判定できるようにする
-- ============================================================================
--
-- これまで competitor_prices は「どこの、何が、いくら」しか持っておらず、
-- 大阪（大畑商事）の価格と神奈川（新栄通商）の価格が同じ「価格差」列に
-- 並び、同じ「自社有利／不利」カードに集計されていた。
-- 大阪は電炉メーカーに近く相場が高い（2026-08-29 実測でピカ線が ¥170〜220/kg 高い）。
-- これは同業がより強気なのではなく地域差であり、それを根拠に自社が安すぎると
-- 判断すると逆方向へ値段を動かす。
--
-- 税基も揃っていない。サンビーム（相模原）は税抜、新栄・大畑は税込。
-- 換算せずに並べると 10% の嘘がそのまま価格差になる。
--
-- さらに「45〜」のような下限表示を確定値として読み、
-- 相手サイトが自称する更新日（サンビームは週 1 回更新）を見ずに
-- 取得日で記帳していた。
--
-- 以下 6 列は、その 4 つの歪みを行ごとに識別可能にするためのもの。
-- 既存列の意味は変えない（price_date は「こちらが取得した日」のまま）。

ALTER TABLE competitor_prices
    ADD COLUMN prefecture        VARCHAR(16),
    ADD COLUMN tax_basis         VARCHAR(16),
    ADD COLUMN price_form        VARCHAR(16),
    ADD COLUMN source_updated_at DATE,
    ADD COLUMN unit              VARCHAR(8) DEFAULT 'kg',
    ADD COLUMN normalized_price  NUMERIC(12,2);

COMMENT ON COLUMN competitor_prices.prefecture IS
    '取得元の所在都道府県。神奈川県以外はアラート対象外（地域差は実在するため）';
COMMENT ON COLUMN competitor_prices.tax_basis IS
    'INCLUSIVE / EXCLUSIVE。自社 Product.unitPrice は INCLUSIVE（2026-08-29 オーナー確認）';
COMMENT ON COLUMN competitor_prices.price_form IS
    'EXACT / LOWER_BOUND / RANGE。新栄は全品「45〜」の LOWER_BOUND';
COMMENT ON COLUMN competitor_prices.source_updated_at IS
    '相手サイトが自称する更新日。price_date（こちらの取得日）とは別物。
     混同すると、週 1 更新のサンビームの 7 日前の価格が今日の価格として扱われる';
COMMENT ON COLUMN competitor_prices.unit IS
    '円/kg か 円/本 か。自社のタイヤ 2 品目は「本」建てで、大畑の
     タイヤ付アルミホイールも「本」建て。単位を見ずに比べると
     ¥2,500/本 と ¥400/kg が同じ百分率に入る';
COMMENT ON COLUMN competitor_prices.normalized_price IS
    '税込へ換算後の比較用価格。画面もアラートもこの列だけを見る';

-- 既存行の遡及設定。新栄・大畑は取得元が固定なので確定できる。
UPDATE competitor_prices SET
    prefecture = '神奈川県', tax_basis = 'INCLUSIVE',
    price_form = 'LOWER_BOUND', normalized_price = price
WHERE competitor_code = 'SHINEI';

UPDATE competitor_prices SET
    prefecture = '大阪府', tax_basis = 'INCLUSIVE',
    price_form = 'EXACT', normalized_price = price
WHERE competitor_code = 'OHATA';

-- source_updated_at は遡及して埋めない。過去の取得時には記録していないので、
-- 今 NOW() や price_date を入れると「相手がその日に更新したことにする」嘘になる。
-- NULL のままにし、ゲート 4 は NULL を「不明＝アラート対象外」として扱う。

-- ============================================================================
-- 対照関係を Java の定数から DB へ出す
-- ============================================================================
-- PRODUCT_MAPPING は今まで CompetitorPriceScraperService の static 初期化子にあり、
-- 1 件直すたびにデプロイが要った。2026-08-08 に作った確認依頼表は
-- 3 週間返事が無いままで、対照は放っておくと必ず腐る。
--
-- 自社側を name ではなく product_id で持つ。名前で持つと品目を改名した瞬間に
-- 対照が黙って切れる（相手側は品名しか無いので文字列で持つほかない）。

CREATE TABLE competitor_product_mappings (
    id                      BIGSERIAL PRIMARY KEY,
    competitor_code         VARCHAR(32)  NOT NULL,
    competitor_product_name VARCHAR(255) NOT NULL,
    our_product_id          BIGINT       REFERENCES products(id),
    confirmation_status     VARCHAR(16)  NOT NULL DEFAULT 'UNCONFIRMED',
    confirmed_by            VARCHAR(64),
    confirmed_at            TIMESTAMP,
    note                    TEXT,
    created_at              TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMP    NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_competitor_mapping UNIQUE (competitor_code, competitor_product_name),
    CONSTRAINT ck_confirmation_status
        CHECK (confirmation_status IN ('CONFIRMED','UNCONFIRMED','NOT_APPLICABLE'))
);

COMMENT ON COLUMN competitor_product_mappings.confirmation_status IS
    'CONFIRMED のみアラート対象。「銅A/B/C」は日本の業界に存在せず、
     春日商会の「ピカ銅B」＝錆、神田重量金属の「ピカB」＝メッキと同じ字で逆の意味になる。
     文字列の近さでは判断できないので、人が確認した印だけを根拠にする';

CREATE INDEX idx_competitor_mapping_lookup
    ON competitor_product_mappings (competitor_code, competitor_product_name);

-- 既存 40 件の移送。確認状態は UNCONFIRMED で入れる——
-- これらは実装者の当て推量で作られた対照であり、オーナーが見たことは一度も無い。
-- CONFIRMED へ上げるのは worksheet の回答が返ってきてから（Task 9）。
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, note)
SELECT DISTINCT cp.competitor_code, cp.product_name, p.id, 'UNCONFIRMED',
       'V64 で Java の PRODUCT_MAPPING から移送。オーナー未確認'
  FROM competitor_prices cp
  LEFT JOIN products p ON p.name = cp.mapped_product_name
 WHERE cp.mapped_product_name IS NOT NULL
ON CONFLICT (competitor_code, competitor_product_name) DO NOTHING;
