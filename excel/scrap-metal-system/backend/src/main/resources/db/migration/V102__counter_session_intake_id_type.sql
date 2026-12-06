-- counter_sessions.intake_id を UUID → BIGINT へ直す（V93 の型違い）
--
-- 何が起きていたか:
--   customer_id_document_intake.id は BIGSERIAL（V77）。ところが V93 はこの列を
--   UUID で宣言したので、預かりの id を<b>一度も入れられなかった</b>。
--   兄弟の customer_id_scan_jobs.intake_id と customer_id_document_audit.intake_id は
--   どちらも BIGINT で、食い違っているのはここだけ。
--
-- なぜ今まで誰も気づかなかったか:
--   この列は宣言されただけで<b>一度も読み書きされていない</b>
--   （2026-09-17 に backend/frontend の全ソースを走査して確認）。
--   使われない列は、型が間違っていても何も壊さないので静かに残る。
--
-- 🔴 出す順番:
--   V101（便4 の法定台帳・PR #129）が<b>先</b>に本番へ当たること。
--   この枝は main から出ており V101 を含まないので、V102 を先に当てると
--   後から現れる V101 が乱序になり後端が起動しない（V78・V99 と同じ形）。
--   #129 は 2026-09-17 に出す予定で、便6 はそれより後になる ——
--   もし順番が入れ替わりそうなら、出す前にこの枝へ V101 を取り込むこと。
--
-- 安全である根拠:
--   値は全行 NULL のはずだが、「はず」で型を変えない。NULL 以外が 1 行でも在れば止める。

DO $$
DECLARE stray INT;
BEGIN
    SELECT count(*) INTO stray FROM counter_sessions WHERE intake_id IS NOT NULL;
    IF stray > 0 THEN
        RAISE EXCEPTION
            'counter_sessions.intake_id に値が % 行入っている。型を変える前に中身を確かめること', stray;
    END IF;
END $$;

ALTER TABLE counter_sessions ALTER COLUMN intake_id TYPE BIGINT USING NULL::BIGINT;

COMMENT ON COLUMN counter_sessions.intake_id IS
    '客が iPad で読ませた証件の預かり id（customer_id_document_intake.id）。'
    '顧客が決まるまで写しはあちらに居る。顧客が決まったら attach で正式な写しへ移る';


-- ================================================================
-- 預かりの出どころに 'COUNTER' を足す
-- ================================================================
-- なぜ分けるか:
--   これまでの 2 つは SCANNER（事務所の複合機が送ってきた）と
--   UPLOAD（操作員が画面でファイルを選んだ）。便6 で増えるのは
--   <b>客が自分でカウンターの台に置いた</b>という 3 つ目で、
--   これは「誰が証件を扱ったか」が違う —— 台帳の確認方法にも、
--   事故が起きたときの説明にも効く。UPLOAD に混ぜると二度と分けられない。
--
-- ⚠️ CHECK は差し替えになるので、既存の 2 値を<b>1 つも落とさずに</b>書き写す
--    （V76 の PAPER_ONLY を V77 が落としかけたのと同じ形）。

ALTER TABLE customer_id_document_intake DROP CONSTRAINT ck_cid_intake_source;
ALTER TABLE customer_id_document_intake ADD CONSTRAINT ck_cid_intake_source
    CHECK (source IN ('SCANNER', 'UPLOAD', 'COUNTER'));
