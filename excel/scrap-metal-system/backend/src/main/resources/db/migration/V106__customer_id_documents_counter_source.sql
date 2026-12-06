-- V106: カウンターで読んだ写しを、お客様の写しへ移せるようにする（2026-09-18）
--
-- 🔴 V102 は<b>出発地にだけ</b> 'COUNTER' を足して、目的地を忘れていた。
--
--   customer_id_document_intake（預かり・出発地）… V102 で 'COUNTER' 追加済み
--   customer_id_documents      （お客様の写し・目的地）… 'SCANNER','UPLOAD' のまま ← ここ
--
-- 移す処理（`CustomerIdDocumentIntakeService.attach`）は source をそのまま書き写すので、
-- カウンター由来の写しは<b>必ず</b> CHECK に当たって落ちる。
-- しかも `CounterController.handOverIdDocument` は例外を握って WARN だけ残す設計なので
-- （伝票の紐付けを巻き戻さないため。あの判断自体は正しい）、
-- <b>操作員の画面はまったく正常に見えたまま、写しだけが 100% 移らない</b>。
--
-- 本番実測（2026-09-18・稼働開始から）:
--   4 回の受付 → 4 回とも DataIntegrityViolationException
--   intake=1 customer=43825 / intake=5 customer=45435
--   intake=8 customer=44828 / intake=9 customer=38420
--   預かり 9 件の attached_at / ocr_reviewed_at / id_name / id_address / id_birth_date は全て NULL。
--   一方で ocr_json には中身が揃っている ＝「読めなかった」のではなく「読めたのに置けなかった」。
--
-- ⚠️ 'SCANNER' へ写し替えて逃げない。<b>来歴が違う</b> ——
--    SCANNER は事務所の複合機（職員が操作）、COUNTER は柜台の iPad に挿した CZUR（客が自分で置く）。
--    金属盗対策法・古物営業法の台帳は「どの方法で本人確認したか」を問われる場面があり、
--    一度混ぜると二度と分けられない（V102 のコメントと同じ判断）。
--
-- ⚠️ CHECK は差し替えになるので、既存の 2 値を<b>1 つも落とさずに</b>書き写す
--    （V76 の PAPER_ONLY を V77 が落としかけたのと同じ形）。

ALTER TABLE customer_id_documents DROP CONSTRAINT ck_customer_id_documents_source;
ALTER TABLE customer_id_documents ADD CONSTRAINT ck_customer_id_documents_source
    CHECK (source IN ('SCANNER', 'UPLOAD', 'COUNTER'));
