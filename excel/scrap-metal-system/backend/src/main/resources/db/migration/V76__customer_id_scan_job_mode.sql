-- V76: スキャン作業に「画像を残すか」を持たせる（複合機の 3 通りの使い分け）。
--
-- 【何が足りなかったか】
-- V74 の作業行が持っていたのは print_copy（紙を出すか）だけだった。大王の要求は
-- 「場面によって出し方を選ばせろ」で、要るのは次の 3 通り:
--
--   紙  画像   呼び名             これまで
--   ●   ●     SCAN_AND_COPY      print_copy = TRUE
--   ×   ●     SCAN_ONLY          print_copy = FALSE（既に出せた）
--   ●   ×     COPY_ONLY          ← 表現できなかった。この移行で足す
--
-- 【なぜ列挙型の列を 1 本足さないのか】
-- 「紙を出すか」は print_copy が既に持っている。そこへ mode 列を足すと、
-- 同じ 1 つの事実を 2 か所が持つことになり、食い違った日にどちらが正か決められない
-- （このリポジトリが繰り返し焼かれてきた形 — 出納帳の口径・作廃の防護）。
-- だから DB は<b>直交する 2 つの事実</b>だけを持ち、線の上と画面が話す 1 語の
-- mode は、その 2 つから<b>1 か所の関数で</b>導く（ScanJobMode.of）。
--
-- 【NOT NULL DEFAULT TRUE を既存行にも書くのは、ここでは嘘にならない】
-- V50 の created_at では「移行を流した瞬間」が全員の作成日として記録され監査上の嘘に
-- なるので DEFAULT を後から付けた。ここは逆で、既存の作業行は<b>実際に画像を保存する
-- 便だった</b>（それしか作れなかった）。TRUE は観測された事実そのもの。
-- そのうえこの表は 3 分で失効する一時的な作業行なので、本番に生きた行はまず無い。

ALTER TABLE customer_id_scan_jobs
    ADD COLUMN IF NOT EXISTS store_image BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN customer_id_scan_jobs.store_image IS
    'FALSE = 紙のコピーだけを出し、画像は事務所 PC から出さない（COPY_ONLY）。'
    '/result は FALSE の依頼の画像を 409 で拒む — 「上げてから消す」ではなく、そもそも保存しない';

-- 紙も出さず画像も残さないなら、複合機を動かす理由が無い。
-- その組み合わせは「コピー済にする（紙のみ）」＝作業行を作らない別の入口が担う。
ALTER TABLE customer_id_scan_jobs
    ADD CONSTRAINT ck_customer_id_scan_jobs_outcome CHECK (print_copy OR store_image);

-- 監査に PAPER_ONLY を足す。
-- 【なぜ detail の文章で済ませないか】
-- 監査する人が知りたいのは「紙は出したが画像は意図して残していない」と
-- 「画像を保管している」の区別で、それは<b>件数を数えられる形</b>で無ければ役に立たない。
-- 動作コードなら WHERE action = 'PAPER_ONLY' で数えられる（document_id が NULL なのも
-- 同じ事実の裏づけになる）。文章に埋めると、書き方を変えた日に数えられなくなる。
ALTER TABLE customer_id_document_audit
    DROP CONSTRAINT ck_customer_id_document_audit_action;
ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_action
    CHECK (action IN ('MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY', 'PAPER_ONLY'));
