-- V125（規則 A の仮番号）: 既存の法人客の社名を国税庁で裏から点検した控え（BOARD #55/#61 ④・草稿 v2）
--
-- 大王 2026-09-26 問答卡: 一覧は「先只读，给大王看」—— このリポジトリの誰も顧客マスタを書き換えない。
-- 1 顧客 1 行。点検したときの名前（checked_name）を持ち、顧客名が変わったら点検し直す。
-- 国税庁への問い合わせは車道 BATCH（8/分・200/日）。ジョブは既定で止めてある（app.company-lookup.batch.enabled）。
--
-- grade: HIGH（ほぼ確実）/ MEDIUM（たぶん）/ CHECK（要確認：同名が複数・閉鎖・似ているだけ）/
--        NOT_FOUND（見つからない）/ NOT_CORPORATE（法人格の表記が無いので問い合わせていない）
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC。値はアプリが JST で書く）。
-- ⚠️ reset の KEEP には入れない（国税庁から取り直せる点検の控え。ResetKeepListGuardTest に理由を書いた）。
CREATE TABLE company_name_reviews (
    customer_id          BIGINT        PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
    checked_name         VARCHAR(200)  NOT NULL,
    grade                VARCHAR(16)   NOT NULL
        CHECK (grade IN ('HIGH', 'MEDIUM', 'CHECK', 'NOT_FOUND', 'NOT_CORPORATE')),
    -- 当たった段（NUMBER / AS_IS / CORE / SIMPLIFIED / ENGLISH / AI）。見つからなければ NULL
    hit_step             VARCHAR(16),
    official_name        VARCHAR(300),
    corporate_number     VARCHAR(13),
    registration_number  VARCHAR(14),
    -- 登録状況。引けなかったら NULL（不明 —— 09-07 裁定: 推し量らない）
    invoice_registered   BOOLEAN,
    address              VARCHAR(500),
    closed               BOOLEAN       NOT NULL,
    candidate_count      INTEGER       NOT NULL CHECK (candidate_count >= 0),
    -- 理由の符号（カンマ区切り。例: CORE,NAME_EXACT,REGION）。画面が日本語へ直す
    reasons              VARCHAR(200),
    -- 試した検索（段:件数 の並び。例: AS_IS:0,CORE:3）
    attempts             VARCHAR(500),
    nta_calls            INTEGER       NOT NULL CHECK (nta_calls >= 0),
    checked_at           TIMESTAMP     NOT NULL
);

CREATE INDEX idx_company_name_reviews_grade ON company_name_reviews (grade);

COMMENT ON TABLE company_name_reviews IS '法人客の社名を国税庁で点検した控え（BOARD #55/#61 ④）。読むだけ —— 顧客マスタは書き換えない';
