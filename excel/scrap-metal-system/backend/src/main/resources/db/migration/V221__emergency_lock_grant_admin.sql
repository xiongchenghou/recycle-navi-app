-- ============================================================
-- V221〔仮番・規則 A で合流時に main の最大＋1〕: 緊急ロックの特別アカウントを決める（裁定 300）
-- ============================================================
-- 大王 2026-11-21 問答卡「就用老的 admin」: 特別アカウントは既存の login_code「admin」。
-- 付与は V51（makoto の PIN_RESET）と同じ作り —— 鍵は login_code（operators.id は上線リセットで
-- 振り直されるので id で授けない）。画面からは付与できない。
--
-- 付けるのは「有効な ADMIN の admin」が居るときだけ。居ない環境（開発ミラー・試験 DB）、
-- 停止中・ADMIN でない admin には 1 行も入らない（空振りするだけで移行は落ちない）。
-- 一度外した（revoked_at あり）付与は生き返らせない（ON CONFLICT DO NOTHING）。
--
-- ⚠️ 配布の門（コードでは守れない・PR に明記）: 大王が admin のパスワードを
--    自分だけが知るものへ変えたと言うまで、この移行を本番へ出さない。付与した瞬間から
--    他の管理者は admin のパスワードを再設定できなくなる（OperatorController 403）。
--    パスワードは大王本人が設定し、AI は触らない。
INSERT INTO operator_capabilities (login_code, capability, note)
SELECT o.login_code, 'EMERGENCY_LOCK', 'V221: 大王 2026-11-21 問答卡 — 緊急ロックの特別アカウントは admin（裁定 300）'
  FROM operators o
 WHERE o.login_code = 'admin'
   AND o.role = 'ADMIN'
   AND o.active = TRUE
ON CONFLICT (login_code, capability) DO NOTHING;
