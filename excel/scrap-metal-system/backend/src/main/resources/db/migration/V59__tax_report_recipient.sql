-- 税理士提出資料の正式送付先。
-- 一般通知 email_to（管理者・社内通知）とは用途も変更頻度も異なるため共有しない。
-- 既存 email_to からの自動コピーは行わない。意図しない相手への送付を防ぐため、
-- デプロイ後に管理者が税理士報告の核对画面で明示的に設定する。
ALTER TABLE notification_settings
    ADD COLUMN IF NOT EXISTS tax_report_email_to VARCHAR(320);
