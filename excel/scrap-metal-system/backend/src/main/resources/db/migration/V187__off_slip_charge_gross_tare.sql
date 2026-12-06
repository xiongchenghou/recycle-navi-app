-- V187: 別収費用の行に総重量・皮重（規則 A の仮番号。合流の瞬間に main の最大 +1 へ振り直す）
--
-- 大王 2026-10-30（D 草稿 3DUeBkSRfLW89pU7cvmnpo 案 1 点頭）: 外場はゴミを貨物と同じく「総重量・皮重」で入れ、
-- 正味は自動で出す（車で入って 1 回・下ろして 1 回量る）。PC のゴミ行は外場から来た皮重を見せる。
--
-- 設計判断:
--   * 2 列とも NULL 可。PC で手打ちしたゴミ行と既存行は NULL のまま（数量＝正味だけ）。
--   * 入っているときは quantity = gross_weight - tare_weight（サーバーが計算する。CHECK で縛る）。
--   * 重さで数える種類（KG）だけ。件で数える種類（PIECE）は NULL。
--   * 金額・合計・税・紙・出納帳は変わらない（金額は従来どおり floor(quantity × 単価)）。

ALTER TABLE slip_off_charges ADD COLUMN gross_weight NUMERIC(8,1);
ALTER TABLE slip_off_charges ADD COLUMN tare_weight  NUMERIC(8,1);
ALTER TABLE slip_off_charges ADD CONSTRAINT ck_slip_off_charge_gross_tare CHECK (
    (gross_weight IS NULL AND tare_weight IS NULL)
    OR (gross_weight IS NOT NULL AND tare_weight IS NOT NULL
        AND unit_kind = 'KG' AND tare_weight >= 0 AND quantity = gross_weight - tare_weight)
);
