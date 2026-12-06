-- V139（規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す。V139 は 1.1 の台帳迁移が暫取）: 現金日結 新口径（大王 2026-10-07/08）
--
-- ① 初期資金は手填のみ・面額×枚数（前日の実測を自動で承継しない）。daily_cash_openings に面額列を足す。
--    面額があるときは amount＝Σ 面額×額面を DB の CHECK で固定する（二つの「開始残高」を作らない）。
--    面額なし（has_denominations=false）＝V122 時代の「合計だけ」の旧行。そのまま読める。
-- ② 結算（daily_cash_counts）に式の版と組成項を残す。既存の行は formula_version=1（旧式: 手定 or 前回実測の承継、
--    買掛現金支払を引く、印紙なし）。新しい結算は 2（初期資金＋中途の補充−実付額）。組成項は新式の行だけに入る。
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC）。このファイルは時刻列を足さない。
-- ⚠️ 面額の列名は yen_10000（数字の前にアンダースコア）。エンティティ側は @TableField で明示する。

ALTER TABLE daily_cash_openings
    ADD COLUMN has_denominations BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN yen_10000 INT NOT NULL DEFAULT 0 CHECK (yen_10000 BETWEEN 0 AND 999999),
    ADD COLUMN yen_5000  INT NOT NULL DEFAULT 0 CHECK (yen_5000  BETWEEN 0 AND 999999),
    ADD COLUMN yen_1000  INT NOT NULL DEFAULT 0 CHECK (yen_1000  BETWEEN 0 AND 999999),
    ADD COLUMN yen_500   INT NOT NULL DEFAULT 0 CHECK (yen_500   BETWEEN 0 AND 999999),
    ADD COLUMN yen_100   INT NOT NULL DEFAULT 0 CHECK (yen_100   BETWEEN 0 AND 999999),
    ADD COLUMN yen_50    INT NOT NULL DEFAULT 0 CHECK (yen_50    BETWEEN 0 AND 999999),
    ADD COLUMN yen_10    INT NOT NULL DEFAULT 0 CHECK (yen_10    BETWEEN 0 AND 999999),
    ADD COLUMN yen_5     INT NOT NULL DEFAULT 0 CHECK (yen_5     BETWEEN 0 AND 999999),
    ADD COLUMN yen_1     INT NOT NULL DEFAULT 0 CHECK (yen_1     BETWEEN 0 AND 999999),
    ADD CONSTRAINT ck_daily_cash_opening_denom_total CHECK (
        NOT has_denominations
        OR amount = yen_10000 * 10000::numeric + yen_5000 * 5000 + yen_1000 * 1000 + yen_500 * 500
                  + yen_100 * 100 + yen_50 * 50 + yen_10 * 10 + yen_5 * 5 + yen_1);

ALTER TABLE daily_cash_counts
    ADD COLUMN formula_version SMALLINT NOT NULL DEFAULT 1 CHECK (formula_version IN (1, 2)),
    ADD COLUMN opening_amount  NUMERIC(12,0),
    ADD COLUMN mid_deposits    NUMERIC(12,0),
    ADD COLUMN purchase_spent  NUMERIC(12,0);

COMMENT ON COLUMN daily_cash_counts.formula_version IS '1＝旧式（承継・買掛現金を引く・印紙なし）／2＝新式（手填の初期資金＋中途の補充−実付額）。組成項は 2 の行だけ';
COMMENT ON COLUMN daily_cash_openings.has_denominations IS 'true のとき amount は面額×枚数の合計（CHECK で固定）。false は合計だけの旧行';
