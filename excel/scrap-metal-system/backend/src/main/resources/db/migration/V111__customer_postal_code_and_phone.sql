-- 便6 E-3: 顧客主档に「郵便番号」と「電話」の置き場所を作る。
--
-- 🔴 2026-09-19 の実測でわかったこと: **どちらも系統のどこにも無い**。
--    `customers` に電話の列は 1 本も無く（`address` だけ）、郵便番号に至っては
--    `postal_code` / `zip` のいずれの名前でも存在しない。
--    受付 iPad は電話を<b>必須で聞いている</b>のに、その値は台帳（`slip_legal_ledger`）へ
--    控えるだけで、主档には一度も戻っていなかった —— 次に来たとき誰も掛けられない。
--
-- 大王裁定 2026-09-19（E-3 の相談の場で）:「加到客户主档」。
--
-- ⚠️ 既定値を入れない。NULL = 聞いていない。空文字と区別する
--    （空文字を入れると「聞いたが無かった」に化け、催促の対象から静かに外れる）。

ALTER TABLE customers ADD COLUMN IF NOT EXISTS postal_code VARCHAR(8);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone       VARCHAR(20);

COMMENT ON COLUMN customers.postal_code IS
    '郵便番号（ハイフン無し 7 桁を想定・便6 E-3）。NULL = 未申告';
COMMENT ON COLUMN customers.phone IS
    '電話番号。受付 iPad で客が申告した値が入る（便6 E-3）。NULL = 未申告。'
    '⚠️ 法人の担当者の携帯は customer_contacts 側 —— 会社の代表番号とは別物';
