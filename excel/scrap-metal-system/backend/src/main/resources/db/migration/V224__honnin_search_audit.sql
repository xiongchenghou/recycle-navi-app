-- V224（規則 A の仮番号・合流時に V223→V224 へ振替・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 本人確認書を「探して選ぶ」で探したことの監査（大王 2026-11-21 問答卡「要记」）。
--
-- 【なぜ要るか】
--   法定台帳の本人確認書は電話・生年月日・証明書の番号・氏名で人を引ける。人を割り出せる入口なので、
--   誰が・いつ・どの種類の条件で・何件当たったかを残す。
--
-- 【なぜ値の列が無いか】（裁定 210 と同じ向き）
--   🔴 探した値（電話・生年月日・番号・氏名）は原文もハッシュも下数桁も持たない。持つのは条件の「種類」だけ
--   （例: PHONE,BIRTH）。phone_search_audit（V195）は件数を持たない約束なので相乗りせず、別の表にした。
--
-- 時刻はアプリが JST で書く（DB の DEFAULT は RDS で UTC になるので置かない）。
-- operator_id に外部キーを張らない（操作員を消しても監査は残す。login_code は書いた時点の控え）。

CREATE TABLE honnin_search_audit (
    id                  BIGSERIAL    PRIMARY KEY,
    operator_id         BIGINT,
    operator_login_code VARCHAR(50),
    -- 使った条件の種類をカンマで（DATE,SLIP_NO,NAME,PHONE,BIRTH,DOC_NO,DOC_KIND,PARTY,PRINTED,NO_IMAGE,CUSTOMER,PERSON）
    fields              VARCHAR(200) NOT NULL,
    hits                INTEGER      NOT NULL,
    searched_at         TIMESTAMP    NOT NULL
);

-- 90 日を過ぎた行を消す（HonninSearchAuditService.purgeExpired）
CREATE INDEX idx_honnin_search_audit_searched_at ON honnin_search_audit (searched_at);

COMMENT ON TABLE honnin_search_audit IS
    '本人確認書を探した監査（誰が・いつ・条件の種類・当たった件数）。探した値・ハッシュ・下数桁は持たない。90 日で自動削除';
COMMENT ON COLUMN honnin_search_audit.fields IS
    '使った条件の種類（値ではない）。HonninKakuninSearchService.fields の名前';
COMMENT ON COLUMN honnin_search_audit.searched_at IS
    'アプリが書く JST の壁時計（DB の DEFAULT は置かない）';
