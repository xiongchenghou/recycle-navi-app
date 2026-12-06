-- V140（規則 A の仮番号。合流の直前に main の最大 +1 へ振り直す）— 現金補充の累計（負の増分・冪等キー）と結算の下書き（1b・大王 2026-10-08）
--
-- 補充は「今日の累計枚数」。減らす操作は負の増分の 1 行（cash_deposits）として流水に残す。
-- 同じ idempotency_key の再送で二重に増分しない（NULL は旧来の入金で、キーを持たない）。
ALTER TABLE cash_deposits ADD COLUMN idempotency_key VARCHAR(64);
CREATE UNIQUE INDEX uk_cash_deposits_idempotency_key ON cash_deposits (idempotency_key) WHERE idempotency_key IS NOT NULL;

-- 結算の下書き（business_date ごとに 1 行・最後の保存者が見える。上書きは updated_at の楽観比較）。
-- 時刻はアプリが JST で書く（DB DEFAULT を置かない）。
CREATE TABLE cash_settlement_drafts (
    business_date DATE PRIMARY KEY,
    payload JSONB NOT NULL,
    updated_at TIMESTAMP NOT NULL,
    updated_by VARCHAR(100) NOT NULL
);
