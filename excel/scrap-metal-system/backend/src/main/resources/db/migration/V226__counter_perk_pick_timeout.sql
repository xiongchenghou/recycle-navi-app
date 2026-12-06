-- ============================================================
-- V226〔仮番・規則 A で合流時に main の最大＋1〕: 特典の盆で待つ秒数を後台で選べるように
-- ============================================================
-- 大王 2026-11-23 問答卡「下拉选秒数（推荐）」: 盆（飲み物を選ぶ画面）を出しておく長さは 10 秒固定だった（#1833・裁定 314）。
-- 「10 秒够…现在觉得不够了，要让我能自己设置跳转时间」。管理頁「特典」の下拉で 10/15/20/30/45/60 秒から選ぶ。
--
-- V181 の counter_perk_settings（1 行）に列を 1 つ足すだけ。既定も既存の 1 行も 10 秒＝今の動きのまま（上線した瞬間は何も変わらない）。
-- 選べる値は CounterPerkService.PICK_TIMEOUT_CHOICES が決める。CHECK は 5〜120 秒の幅で止めるだけ（選択肢を足すたびに移行を書かない）。
-- 変えるのは ADMIN だけ（CounterPerkController）。平板は盆と一緒に読む —— 読めなければ前端も 10 秒で動く。

ALTER TABLE counter_perk_settings
    ADD COLUMN pick_timeout_sec INTEGER NOT NULL DEFAULT 10
        CONSTRAINT ck_counter_perk_settings_pick_timeout CHECK (pick_timeout_sec BETWEEN 5 AND 120);
