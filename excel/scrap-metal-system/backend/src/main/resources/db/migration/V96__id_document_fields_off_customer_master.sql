-- V96: 証件セットの置き場を作り、顧客主档の対外列から引き剥がす
--
-- 🔴 直す穴（2026-09-16 実測）
--   `CustomerIdDocumentService.applyOcr` は OCR の
--     ・氏名 → customers.name
--     ・住所 → customers.address
--     ・生年月日 → customers.birth_date
--     ・証件番号 → customers.id_document_no
--   へ書いていた。ところが `customers.address` は仕入税額根拠 CSV が
--   そのまま 1 欄として出力しており（TaxReportService.java:422、:773）、
--   <b>証件に書かれた住所が税理士（社外）へ出て行っていた</b>。
--   氏名はもっと広く、customers.name は伝票・印刷・通知・候補一覧の全部が読む。
--
--   裁定 C-0（二組分存）と G4b（証件セットは対外に出さない）に真正面から反する。
--   新機能の副作用ではなく<b>今この瞬間も漏れている</b>ので先に塞ぐ。
--
-- 🔴 なぜ列を分けるのか（同じ列に入れて「印」で区別しない理由）
--   customers.address には<b>人が顧客編集画面で打った住所</b>（＝申告セット・対外に出してよい）も
--   入る。1 本の列に 2 つの出どころが同居していると、CSV の側からは見分けられない。
--   出どころを列で分ける以外に、機械で止める方法が無い。
--
-- 置き場は既存の customer_id_documents（＝写しの表・KEEP）に足す。
-- 新しい表を建てないのは、1 枚の証件に付随する値だから ——
-- 番号・有効期限は既にこの表に在り、氏名・住所・生年月日だけが行き場を失っていた。
--
-- ⚠️ 時刻列は足さない（この便で必要な列は値だけ）。既存列の DEFAULT も触らない。
-- ⚠️ UNIQUE(customer_id, side) は変更しない（1 顧客 1 枚の制約は別便の課題）。

ALTER TABLE customer_id_documents ADD COLUMN id_name       VARCHAR(100);
ALTER TABLE customer_id_documents ADD COLUMN id_name_kana  VARCHAR(100);
ALTER TABLE customer_id_documents ADD COLUMN id_address    VARCHAR(200);
ALTER TABLE customer_id_documents ADD COLUMN id_birth_date DATE;

COMMENT ON COLUMN customer_id_documents.id_name       IS '証件に書かれた氏名。対外に出さない（裁定 C-0 / G4b）';
COMMENT ON COLUMN customer_id_documents.id_name_kana  IS '証件のフリガナ。OCR 契約に無いので当面 NULL';
COMMENT ON COLUMN customer_id_documents.id_address    IS '証件に書かれた住所。税理士 CSV へは出さない';
COMMENT ON COLUMN customer_id_documents.id_birth_date IS '証件に書かれた生年月日';

-- 預かり（顧客未定）の側にも同じ受け皿を用意する。
-- こちらへ入った値は attach() で顧客が決まったときに上の列へ移る。
ALTER TABLE customer_id_document_intake ADD COLUMN id_name       VARCHAR(100);
ALTER TABLE customer_id_document_intake ADD COLUMN id_name_kana  VARCHAR(100);
ALTER TABLE customer_id_document_intake ADD COLUMN id_address    VARCHAR(200);
ALTER TABLE customer_id_document_intake ADD COLUMN id_birth_date DATE;
