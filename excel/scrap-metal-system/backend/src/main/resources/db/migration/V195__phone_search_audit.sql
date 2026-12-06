-- V195（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 電話番号で探したことの監査（裁定 210〔仮番〕「電話で探したら誰がいつを監査へ・番号の原文は残さない・90 日」）。
--
-- 【なぜ要るか】
--   取引履歴と顧客管理の一覧は電話番号で客を引ける。番号を知っている人が客を割り出せる入口なので、誰がいつ使ったかを残す。
--
-- 【なぜ番号の列が無いか】
--   🔴 原文はもちろん、ハッシュ・下数桁・桁数も持たない。10〜11 桁の数字のハッシュは総当たりで元に戻せる。
--   検索結果の件数も持たない。この表が答えるのは「誰が・いつ・どの画面で」だけ。
--
-- 時刻はアプリが JST で書く（DB の DEFAULT は RDS で UTC になるので置かない）。
-- operator_id に外部キーを張らない（操作員を消しても監査は残す。login_code は書いた時点の控え）。

CREATE TABLE phone_search_audit (
    id                  BIGSERIAL    PRIMARY KEY,
    -- 共有鍵の通路など、操作員を特定できない呼び出しでは NULL（無記名でも「探された」事実は残す）
    operator_id         BIGINT,
    operator_login_code VARCHAR(50),
    screen              VARCHAR(16)  NOT NULL CHECK (screen IN ('HISTORY', 'CUSTOMER_LIST')),
    searched_at         TIMESTAMP    NOT NULL
);

-- 90 日を過ぎた行を消す（PhoneSearchAuditService.purgeExpired）
CREATE INDEX idx_phone_search_audit_searched_at ON phone_search_audit (searched_at);

COMMENT ON TABLE phone_search_audit IS
    '電話番号で探した監査（誰が・いつ・どの画面で）。番号の原文・ハッシュ・下数桁・桁数・件数は持たない。90 日で自動削除';
COMMENT ON COLUMN phone_search_audit.screen IS
    'HISTORY = 取引履歴 / CUSTOMER_LIST = 顧客管理の一覧';
COMMENT ON COLUMN phone_search_audit.searched_at IS
    'アプリが書く JST の壁時計（DB の DEFAULT は置かない）';
