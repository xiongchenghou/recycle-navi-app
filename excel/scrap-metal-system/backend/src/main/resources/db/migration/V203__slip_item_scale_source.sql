-- V203（規則 A：1.0 が 2026-11-11 の合流で V202→V203 へ振替。V202 は #1510 counter_confirmation_auto_close）
-- 伝票明細の 総重量／皮重 が大秤から来たかを伝票と一緒に残す（大秤データ活用 第 3 条・裁定 251〔仮番〕・大王 2026-11-10 問答卡）
--
-- 【なぜ】取り入れの印（画面の「秤」の札）は今まで画面のメモリにしか無く、保存すると消えた。
--   開き直した伝票では札も保存前の対比行（第 4 条）も出ず、「秤 → 手」も言えない。
--   scale_takes.target_slip_id から逆に引く手は使えない: 取り入れた時点では伝票がまだ無く可空で、外場の取り入れには付かない。
--   だから「保存の瞬間に、画面が持っている印を明細へ写す」。
--
-- 【列】格ごとに 3 つ（gross_ / tare_）
--   *_scale_source   'TRUCK' ＝大秤から取り入れた（手で直した後も TRUCK のまま・値は直す前の読み値）
--                    'COPY'  ＝「上の皮重と同じ」の複写（秤の数は上の行を辿る）
--   *_scale_value    TRUCK: 秤の読み値（手で直していれば直す前の値）／COPY: 複写した数（複写の後で手で直したら NULL）
--   *_scale_take_id  scale_takes.id（取り入れた直後のまま保存した時だけ。手で直した・履歴なしなら NULL）。
--                    FK は張らない: 取り入れの記録は「未反映」へ印を付けるだけで消さないが、記録の掃除で伝票の保存を止めないため
-- 【旧い行】全部 NULL ＝札を出さない。埋め戻しはしない（D 交接「老订单显示为空，不补」）
-- 【紙・PDF・客の iPad】この列を読まない（印刷の DTO・快照は逐字段で組むので自然に載らない）

ALTER TABLE slip_items
    ADD COLUMN gross_scale_source  VARCHAR(8),
    ADD COLUMN gross_scale_value   DECIMAL(10,2),
    ADD COLUMN gross_scale_take_id BIGINT,
    ADD COLUMN tare_scale_source   VARCHAR(8),
    ADD COLUMN tare_scale_value    DECIMAL(10,2),
    ADD COLUMN tare_scale_take_id  BIGINT;

ALTER TABLE slip_items
    ADD CONSTRAINT ck_slip_items_gross_scale_source CHECK (gross_scale_source IS NULL OR gross_scale_source IN ('TRUCK', 'COPY')),
    ADD CONSTRAINT ck_slip_items_tare_scale_source  CHECK (tare_scale_source  IS NULL OR tare_scale_source  IN ('TRUCK', 'COPY'));
