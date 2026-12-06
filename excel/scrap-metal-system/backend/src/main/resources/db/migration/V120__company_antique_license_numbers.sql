-- ============================================================================
-- V120 : 本人確認書の見出しに刷る「古物商許可番号」「金属くず買受業の届出番号」
--        （大王 2026-09-26 11:3x 問答卡・本人確認書 ④・0 窓経由・当窓 1.1）
--
-- 会社設定（設定→会社情報）で入れる。<b>値は移行に書かない</b> —— 本番の値は大王か 0 が画面で入れる
-- （移行に直書きすると開発環境にも本番の番号が入り、別の会社の環境では嘘になる）。
-- NULL = まだ入れていない。本人確認書はその欄を空欄で刷る（埋まったように見せない）。
-- ============================================================================

ALTER TABLE company_settings
    ADD COLUMN antique_dealer_license_no    VARCHAR(40),
    ADD COLUMN metal_scrap_notification_no  VARCHAR(40);

COMMENT ON COLUMN company_settings.antique_dealer_license_no IS
    '古物商許可番号（公安委員会の許可証の番号）。本人確認書の見出しに刷る（V120）';
COMMENT ON COLUMN company_settings.metal_scrap_notification_no IS
    '金属くず買受業の届出番号（金属盗対策法の届出）。本人確認書の見出しに刷る（V120）';
