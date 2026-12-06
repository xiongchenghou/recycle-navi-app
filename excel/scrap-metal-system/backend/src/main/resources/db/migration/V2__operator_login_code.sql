-- ============================================================
-- V2: 操作員に login_code(ログインID)を追加
-- 目的: ログイン画面での氏名一覧公開を廃止し、ID+パスワード方式へ移行
-- 暫定コードを回填(本番反映前に各操作員へ通知・必要なら変更)
-- ============================================================

ALTER TABLE operators ADD COLUMN IF NOT EXISTS login_code VARCHAR(50);

-- 既存操作員への暫定コード回填(name 基準、既に値がある行は触らない)
UPDATE operators SET login_code = 'rika'    WHERE name = '四本松 里佳' AND login_code IS NULL;
UPDATE operators SET login_code = 'ryui'    WHERE name = '塚田 龍偉'   AND login_code IS NULL;
UPDATE operators SET login_code = 'makoto'  WHERE name = '四本松 誠'   AND login_code IS NULL;
UPDATE operators SET login_code = 'tanaka'  WHERE name = '田中 太郎'   AND login_code IS NULL;
UPDATE operators SET login_code = 'li'      WHERE name = '李 明'       AND login_code IS NULL;
UPDATE operators SET login_code = 'nguyen'  WHERE name = 'グエン・ヴァン' AND login_code IS NULL;

-- 回填漏れ(将来追加された未知の操作員)には op<id> を採番
UPDATE operators SET login_code = 'op' || id WHERE login_code IS NULL;

-- 一意制約(部分インデックスではなく通常UNIQUE。NULLは上で全て解消済み)
CREATE UNIQUE INDEX IF NOT EXISTS uk_operators_login_code ON operators (login_code);
