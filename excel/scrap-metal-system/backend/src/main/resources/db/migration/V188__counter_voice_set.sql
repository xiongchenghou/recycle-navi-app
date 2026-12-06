-- OCR の声の人を後台で選ぶ（大王 2026-10-28 問答卡「引导配音也能 11 声后台切换・只换日语」＋10-29「老虎机默认日英都用 Poppy」）。
-- 規則 A の仮番号。合流する瞬間の main の最大 +1 へ振り直す。
-- 1 行だけ。行が無ければ既定（案内＝bp_bonnie・スロット日本語＝bp_poppy・スロット英語＝bp_poppy）。
-- 選べる声の一覧はアプリ（CounterVoiceSetService.VOICES）が持つ。ここでは形だけ確かめる（一覧を CHECK に写すと、声を足すたびに移行が要る）。
-- ⚠️ updated_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。reset では KEEP（管理者が決めた設定）。
CREATE TABLE counter_voice_set (
    id            SMALLINT    PRIMARY KEY CHECK (id = 1),
    guide_voice   VARCHAR(40) NOT NULL CHECK (guide_voice ~ '^[a-z0-9_]{1,40}$'),
    slot_voice    VARCHAR(40) NOT NULL CHECK (slot_voice ~ '^[a-z0-9_]{1,40}$'),
    slot_voice_en VARCHAR(40) NOT NULL CHECK (slot_voice_en ~ '^[a-z0-9_]{1,40}$'),
    updated_at    TIMESTAMP,
    updated_by    VARCHAR(50)
);
