-- V194（規則 A の仮番号・main の V181〔5 万以上の特典〕・#1155 の V182〔外場の来場↔伝票〕・#1167 の V183〔証件の氏名の掃除〕・#1149 の V184〔別収費用〕・#1183 の V185〔特典の最低額〕・V186〔OCR の熟練モード〕・#1214 の V187〔別収費用の総重量・皮重〕・#1222 の V188〔OCR の声の人〕・#1237 の V189〔司機の収起・合併〕・#1235 の V190〔明細待ちスロット〕・#1256 の V191〔署名し直しの控えの付け替え〕・#1257 の V192〔個人事業主の屋号〕・V193〔取り残された司机の写しを戻す〕が先に入ったので 181→182→183→184→185→186→187→188→189→190→191→192→193→194。main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 顧客管理の一覧の「証明書」列で小図を出したことを、既存の証件の監査表へ 1 頁 1 行で残す（大王 2026-10-25）。
--
-- 【なぜ要るか】
--   顧客管理の一覧の写真列を、特徴写真（customers.photo）から証明書の表の小図へ替える（大王 2026-10-25 問答卡②・草稿 MZ4YWvvcz6ZBP1NsjRMAeu）。
--   監査は「取引履歴と同じ＝1 頁 1 行」（同じ問答卡）。拡大して原図を見るのは従来どおり 1 枚ずつ VIEW が残る。
--
-- 【なぜ THUMB_VIEW を使い回さないか】
--   V145 と同じ判断: THUMB_VIEW の対象は伝票（slip_ids・CHECK で必須）。こちらの対象は顧客 N 人で単位が違う。
--   detail の文言で区別すると、数える側が文字列を解釈することになり、文言を直した日に壊れる。
--
-- ⚠️ 既存の 17 個を 1 つも落とさないこと（V145 が本番の pg_get_constraintdef から写した 16 個＋THUMB_VIEW）。
--    V145 以降この制約を触った移行は無い（2026-10-25 に V146〜V179 を grep して確認）。

ALTER TABLE customer_id_document_audit
    DROP CONSTRAINT ck_customer_id_document_audit_action;

ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_action
    CHECK (action IN (
        'MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY', 'PAPER_ONLY',
        'INTAKE', 'INTAKE_VIEW', 'INTAKE_DELETE', 'ATTACH', 'CORRECT', 'REVIEW',
        'TRANSCRIBE', 'FORCE_ATTACH', 'THUMB_VIEW',
        -- V194 で追加
        'CUSTOMER_THUMB_VIEW'   -- 顧客管理の一覧で 1 頁ぶんの証明書の小図を出した。対象は customer_ids
    ));

-- 「どの顧客の証明書を出したか」。detail は VARCHAR(300) で 100 件の id は入らないので列を足す。
-- CUSTOMER_THUMB_VIEW 以外の行は NULL のまま（既存の行は 1 行も触らない）。
ALTER TABLE customer_id_document_audit ADD COLUMN customer_ids BIGINT[];

-- CUSTOMER_THUMB_VIEW は対象の顧客が 1 人以上無ければならない（何を見たか書いていない閲覧の記録を作らない）
ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_customer_thumb_target
    CHECK (action <> 'CUSTOMER_THUMB_VIEW' OR (customer_ids IS NOT NULL AND cardinality(customer_ids) > 0));

-- 「誰がこの顧客の証明書を一覧で見たか」を引くため（customer_ids @> ARRAY[id]）。CUSTOMER_THUMB_VIEW の行だけ
CREATE INDEX idx_cida_thumb_customers ON customer_id_document_audit USING GIN (customer_ids)
    WHERE action = 'CUSTOMER_THUMB_VIEW';

COMMENT ON COLUMN customer_id_document_audit.customer_ids IS
    'CUSTOMER_THUMB_VIEW（顧客管理の一覧の小図・1 頁 1 行）の対象の顧客 id。他の動作では NULL';

-- V145 の注記に CUSTOMER_THUMB_VIEW の例外を足して書き直す
COMMENT ON COLUMN customer_id_document_audit.customer_id IS
    'NULL = 顧客が決まる前の操作（預かりへの取り込み・閲覧・削除）。intake_id が対象を指す。'
    '例外: THUMB_VIEW（V145・取引履歴の小図）は customer_id・intake_id・document_id の 3 つとも NULL で、対象は slip_ids が指す。'
    'CUSTOMER_THUMB_VIEW（V194・顧客管理の一覧の小図）も 3 つとも NULL で、対象は customer_ids が指す';

-- 制約を作り直すと V110・V145 の注記も消えるので、その文を残したまま足す
COMMENT ON CONSTRAINT ck_customer_id_document_audit_action ON customer_id_document_audit IS
    'FORCE_ATTACH は ATTACH と別物: ATTACH は条件を満たした普通の紐付け、FORCE_ATTACH は接客が成立していない写しを人が責任を持って越えた紐付け。detail に理由書が入る。'
    'THUMB_VIEW は VIEW と別物: VIEW / INTAKE_VIEW は原図 1 枚の閲覧、THUMB_VIEW は取引履歴の 1 頁ぶんの小図（対象は slip_ids）。'
    'CUSTOMER_THUMB_VIEW は顧客管理の一覧の 1 頁ぶんの小図（対象は customer_ids）';
