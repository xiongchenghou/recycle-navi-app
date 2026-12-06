-- 裁定 280〔仮番〕谷歌评价引导（iPad 流程改版 ④b・大王 11-10／11-13 問答卡・規則 A で合流時に番号を確定）
-- ・会社設定に Google の「口コミを書く」リンク（店のリンクはコードに書かない・空＝評価の画面を一切出さない）
-- ・顧客ごとに「大きい画面で頼んだ回数／最後に頼んだ時刻」（最多 3 回・30 日空ける。満了後は角の小さい QR だけ）
-- ・受付ごとに「この受付で大きい画面を出した時刻」（同じ受付で二度数えない・出した受付は最後まで同じ画面）
-- 時刻はアプリが JST で書く（DEFAULT は置かない）。既存の行は 0 回・未依頼＝次の来店で 1 回目を頼む。
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS google_review_url VARCHAR(500);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS google_review_full_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS google_review_last_full_at TIMESTAMP;
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS review_full_shown_at TIMESTAMP;
