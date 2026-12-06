-- 便4: 住所を「打つ」から「選ぶ」へ —— 郵便番号データの置き場所。
--
-- ## なぜ要るか（大王裁定 G-2, 2026-09-19）
--
-- 「住所は IME で一括入力させない」。郵便番号 7 桁を打てば都道府県・市区町村・町域が
-- 自動で入り、知らなければ 都道府県 → 市区町村 → 町名 を 3 タップで選ぶ。
-- 客が打つのは番地と建物名だけ ＝ **漢字ゼロ**。
-- そのためには日本郵便のデータを自分で持つしかない（外部 API に毎回聞くと、
-- 回線が切れた日にカウンターが止まる —— §0.0 冗余原則に反する）。
--
-- ## データの出所と実測値（2026-09-20 に自分で落として数えた）
--
-- 日本郵便「読み仮名データの促音・拗音を小書きで表記するファイル（zip 形式）」
--   https://www.post.japanpost.jp/service/search/zipcode/download/kogaki/zip/ken_all.zip
--   ⚠️ 旧 URL（.../zipcode/dl/kogaki/zip/ken_all.zip）は 404。**HEAD も 404 を返す**ので GET で確かめる
--
-- | 測ったもの | 実測 |
-- |---|---|
-- | 元データの行数 | 124,837 |
-- | 清掃後（括弧落とし＋重複排除）| **124,496** |
-- | 郵便番号のユニーク数 | 120,717（うち 1,546 個は複数の町域を持つ・最大 66 件） |
-- | 都道府県 | 47 |
-- | 市区町村が最多の県 | **北海道 188 件**（東京 62・大阪 72・神奈川 58）|
-- | 町名が最多の市区町村 | **富山県富山市 1,122 件**（中央値 34・平均 62.2）|
--
-- → 市区町村の層も町名の層も、**五十音の絞りが無いと使い物にならない**（裁定 G-8）。
--
-- ## 設計の判断
--
-- 1. **五十音の行は列に持つ**（`city_row` / `town_row`）。SQL で毎回 1 文字目を切り出して
--    判定すると索引が効かない。取り込みのときに 1 度だけ決めて列へ置く。
-- 2. **CHAR(n) は使わない**。回読が補白つきで戻り、DB 内の比較は正しいのに Java 側で失配する
--    （この仓库で実際に踏んだ）。郵便番号も `VARCHAR(7)`。
-- 3. **「以下に掲載がない場合」は町名から外す**（元データに 1,870 行）。
--    ただし行ごと捨てない —— それはその市区町村の代表郵便番号なので、
--    郵便番号→住所の経路では要る。`town_listable = FALSE` で区別する。
-- 4. **町名の括弧書きは落とす**（元データに 6,479 行）。「大通西（１〜１９丁目）」を
--    客に見せても選べない。落とすと同名が重なるので取り込み側で重複排除する。
--
-- ## データ本体は移行に書かない
--
-- 12 万行を INSERT で書くと移行ファイルが 15MB になり、checksum の計算にも時間がかかる。
-- 実体は `resources/postal/ken_all.csv.gz`（1.9MB）に置き、`PostalAddressImporter` が
-- **空のときだけ**取り込む（冪等）。移行はここで器だけ作る。

CREATE TABLE IF NOT EXISTS postal_addresses (
    id               BIGSERIAL    PRIMARY KEY,
    postal_code      VARCHAR(7)   NOT NULL,
    prefecture       VARCHAR(16)  NOT NULL,
    city             VARCHAR(48)  NOT NULL,
    town             VARCHAR(96)  NOT NULL DEFAULT '',
    prefecture_kana  VARCHAR(24)  NOT NULL DEFAULT '',
    city_kana        VARCHAR(72)  NOT NULL DEFAULT '',
    town_kana        VARCHAR(144) NOT NULL DEFAULT '',
    city_row         VARCHAR(3)   NOT NULL DEFAULT '他',
    town_row         VARCHAR(3)   NOT NULL DEFAULT '他',
    town_listable    BOOLEAN      NOT NULL DEFAULT TRUE
);

-- 郵便番号 7 桁からの引き当て（客が番号を知っている経路）
CREATE INDEX IF NOT EXISTS idx_postal_addresses_code
    ON postal_addresses (postal_code);

-- 都道府県 → 市区町村（五十音の絞りつき）。町名の層でも前半が効く
CREATE INDEX IF NOT EXISTS idx_postal_addresses_pref_city
    ON postal_addresses (prefecture, city_row, city);

-- 都道府県＋市区町村 → 町名（五十音の絞りつき）
CREATE INDEX IF NOT EXISTS idx_postal_addresses_town
    ON postal_addresses (prefecture, city, town_row, town);

COMMENT ON TABLE postal_addresses IS
    '日本郵便の郵便番号データ（便4）。取り込みは PostalAddressImporter が空のときだけ行う';
COMMENT ON COLUMN postal_addresses.city_row IS
    '市区町村の読みの五十音の行（あ/か/さ/た/な/は/ま/や/ら/わ/他）。取り込み時に決める';
COMMENT ON COLUMN postal_addresses.town_row IS
    '町域の読みの五十音の行。町名が無い行（以下に掲載がない場合）は「他」';
COMMENT ON COLUMN postal_addresses.town_listable IS
    'FALSE = 「以下に掲載がない場合」の行。町名の選択肢には出さないが、郵便番号からは引ける';
