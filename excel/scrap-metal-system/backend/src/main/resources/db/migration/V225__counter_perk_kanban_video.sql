-- ============================================================
-- V225〔仮番・規則 A で合流時に main の最大＋1・V222→V223→V224→V225 へ振替〕: 特典の開場に「看板娘」（K）を足し、既定にする
-- ============================================================
-- 大王 2026-11-21 問答卡（全部推荐）: 8 万以上の飲み物の盆は看板娘（大王夫人の和服の映像）が迎える。
-- 「看板娘を既定にし、A・B・C は残して管理頁で切り替えられる」。
--
-- V181 の CHECK は名前を付けずに作ったので（PostgreSQL が自動で名付ける）、名前を当てずに
-- open_video を見る CHECK を探して落とし、名前つきで作り直す（V173 と同じ作り）。
-- 既存の 1 行（id=1）は K へ。誰がいつ変えたかは updated_by / updated_at に残す（時刻はアプリと同じ JST の壁時計）。
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT con.conname
          FROM pg_constraint con
          JOIN pg_class rel ON rel.oid = con.conrelid
         WHERE rel.relname = 'counter_perk_settings'
           AND con.contype = 'c'
           AND pg_get_constraintdef(con.oid) LIKE '%open_video%'
    LOOP
        EXECUTE format('ALTER TABLE counter_perk_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;

ALTER TABLE counter_perk_settings
    ADD CONSTRAINT ck_counter_perk_settings_open_video CHECK (open_video IN ('A', 'B', 'C', 'K'));

UPDATE counter_perk_settings
   SET open_video = 'K',
       updated_at = (now() AT TIME ZONE 'Asia/Tokyo'),
       updated_by = 'V225'
 WHERE id = 1;
