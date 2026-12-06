-- V192: 個人事業主の屋号と、伝票ごとの名義（規則 A の仮番号。合流の瞬間に main の最大 +1 へ振り直す）
--
-- 大王 2026-10-30 問答卡＋10-31 D 草稿 v2（K6t6ZYrWzBgCeAp5Jvw8Ma）点頭:
--   個人事業主（customer_kind='SOLE_PROPRIETOR'）は個人の档案に「屋号」を持つ。伝票の宛名は既定で屋号＋登録番号、
--   開単でその伝票だけ「個人名義」（本人の名前・番号なし）に切り替えられる。
--
-- 設計判断:
--   * slips.customer_name は今までどおり<b>本人の名前</b>（古物台帳・本人確認記録・検索は来た人を記録する）。
--     紙の宛名に屋号を使う伝票だけ printed_trade_name に屋号の写しを持つ（档案の屋号を後で変えても刷った名は変わらない）。
--   * invoice_number_suppressed: この伝票に登録番号を刷らない理由。NULL＝従来どおり（番号があれば刷る）。
--     PERSONAL＝開単で個人名義に切り替えた／CUSTOMER_DENIED＝客が iPad で「番号が違います」を押した（次の便で使う）。
--   * 登録番号を誰がいつ登録したか（customers.invoice_registration_entered_*）は番号が変わったときだけ応用側で書く。
--   * 既存行はすべて NULL のまま（紙・台帳・CSV は何も変わらない）。

ALTER TABLE customers ADD COLUMN trade_name VARCHAR(100);
ALTER TABLE customers ADD COLUMN invoice_registration_entered_at TIMESTAMP;
ALTER TABLE customers ADD COLUMN invoice_registration_entered_by VARCHAR(100);
-- 客が iPad「資料の確認」で答えた登録番号（PR-B2）。confirmed_number＝客が「合っています」と言った番号（今の番号と違えば次の来店で号码块を出す）
ALTER TABLE customers ADD COLUMN invoice_registration_confirmed_number VARCHAR(14);
ALTER TABLE customers ADD COLUMN invoice_registration_answer VARCHAR(20);
ALTER TABLE customers ADD COLUMN invoice_registration_answered_at TIMESTAMP;
ALTER TABLE customers ADD CONSTRAINT ck_customers_invoice_registration_answer
    CHECK (invoice_registration_answer IS NULL OR invoice_registration_answer IN ('CONFIRMED', 'DENIED'));

ALTER TABLE slips ADD COLUMN printed_trade_name VARCHAR(100);
ALTER TABLE slips ADD COLUMN invoice_number_suppressed VARCHAR(20);
ALTER TABLE slips ADD CONSTRAINT ck_slips_invoice_number_suppressed
    CHECK (invoice_number_suppressed IS NULL OR invoice_number_suppressed IN ('PERSONAL', 'CUSTOMER_DENIED'));
-- 個人名義の伝票は屋号を刷らない（両方が立つと紙の宛名と番号の扱いが食い違う）
ALTER TABLE slips ADD CONSTRAINT ck_slips_personal_has_no_trade_name
    CHECK (invoice_number_suppressed IS DISTINCT FROM 'PERSONAL' OR printed_trade_name IS NULL);

COMMENT ON COLUMN customers.trade_name IS '屋号（個人事業主だけ・伝票の宛名に使う）';
COMMENT ON COLUMN customers.invoice_registration_confirmed_number IS '客が iPad で「合っています」と答えた登録番号';
COMMENT ON COLUMN customers.invoice_registration_answer IS '客の最後の答え: CONFIRMED / DENIED';
COMMENT ON COLUMN slips.printed_trade_name IS '紙の宛名に刷る屋号の写し（NULL なら customer_name を刷る）';
COMMENT ON COLUMN slips.invoice_number_suppressed IS 'この伝票に登録番号を刷らない理由: PERSONAL / CUSTOMER_DENIED';
