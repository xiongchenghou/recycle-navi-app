-- ============================================================
-- V238〔仮番・規則 A で合流時に main の最大＋1〕: 特典の表示を「新版／旧版／関」で切り替える
-- ============================================================
-- 大王 2026-12-09 問答卡（特典ドリンク画面 改版草稿 v2・L65Kr8nUgmfBqTKuzMHghP）⑬:
-- 「後台は旧版を残し、新版／旧版／関を一鍵で切り替える」。
--   NEW     … 新版（署名の後に全面・夫人の 3 秒・2 本＋今日は結構です・選んだら同じ画面で口コミの QR）
--   CLASSIC … 旧版（今まで通り：開場→盆→大きく→下の帯。open_video の A/B/C/K もそのまま効く）
--   OFF     … 特典を出さない（5 万以上でも #1103 のふだんの飲み物の帯へ退く）
--
-- 既定と既存の 1 行は CLASSIC＝上線した瞬間は何も変わらない。切り替えは ADMIN だけ（CounterPerkController）。
-- 平板は盆と一緒に読む —— 読めなければ前端も CLASSIC で動く。

ALTER TABLE counter_perk_settings
    ADD COLUMN display_mode VARCHAR(8) NOT NULL DEFAULT 'CLASSIC'
        CONSTRAINT ck_counter_perk_settings_display_mode CHECK (display_mode IN ('NEW', 'CLASSIC', 'OFF'));
