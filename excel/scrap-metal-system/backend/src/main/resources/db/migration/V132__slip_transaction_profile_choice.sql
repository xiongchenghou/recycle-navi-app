-- 仮番号: main 合流直前に規則Aで確定する。既存伝票・主档・法定台帳は埋め戻さない。
ALTER TABLE slips ADD COLUMN transaction_address VARCHAR(300);
ALTER TABLE slips ADD COLUMN transaction_profile_choice TEXT;
ALTER TABLE slips ADD CONSTRAINT ck_slips_transaction_profile_choice CHECK (
    transaction_profile_choice IS NULL OR jsonb_typeof(transaction_profile_choice::jsonb) = 'object'
);
COMMENT ON COLUMN slips.transaction_address IS '伝票の取引表示住所。主档や本人確認住所と独立';
COMMENT ON COLUMN slips.transaction_profile_choice IS 'サーバー検証済みの取引表示選択・四版・操作者・選択時刻のJSON控え';
