-- V145（規則 A の仮番号。V144 は #709 が先に取ったので振り直した。main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 取引履歴の「証件」列の小図を出したことを、既存の証件の監査表へ 1 頁 1 行で残す（大王 2026-10-10 R2）。
--
-- 【なぜ要るか】
--   取引履歴（/history）の各行に、その伝票で使った証件の小図を出す（大王 2026-10-10「要命」・v8 草稿）。
--   拡大して原図を見るのは従来どおり 1 枚ずつ VIEW / INTAKE_VIEW が残る。
--   小図も個人情報の画像なので、大王の裁定 R2 は「1 頁を出すたびに 1 行（誰が・いつ・どの伝票）」。
--   1 枚ずつ書くと 1 頁 50 行が 50 行の監査になり、顧客の時系列が小図の閲覧で埋まる。
--
-- 【なぜ VIEW を使い回さないか】
--   V97 / V110 と同じ判断: detail の文言で区別すると、数える側が文字列を解釈することになり、文言を直した日に壊れる。
--   「1 枚の原図を見た」と「1 頁ぶんの小図を出した」は対象の単位が違う（顧客 1 人 対 伝票 N 枚）。
--
-- ⚠️ 既存の値を 1 つも落とさないこと。下の 16 個は 2026-10-10 15:07 JST に**本番の pg_get_constraintdef を
--    読み取り専用で直接読んで**書き写した（ファイルからの推測ではない）。同日 02:00 の本番写し（flyway 141）でも同じ 16 個。
--    落とすと、その動作が二度と記録できなくなる（監査が書けない＝操作ごと失敗する設計）。

ALTER TABLE customer_id_document_audit
    DROP CONSTRAINT ck_customer_id_document_audit_action;

ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_action
    CHECK (action IN (
        'MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY', 'PAPER_ONLY',
        'INTAKE', 'INTAKE_VIEW', 'INTAKE_DELETE', 'ATTACH', 'CORRECT', 'REVIEW',
        'TRANSCRIBE', 'FORCE_ATTACH',
        -- V145 で追加
        'THUMB_VIEW'     -- 取引履歴の「証件」列で 1 頁ぶんの小図を出した。対象は slip_ids
    ));

-- 「どの伝票の証件を出したか」。detail は VARCHAR(300) で 100 件の id は入らないので列を足す。
-- THUMB_VIEW 以外の行は NULL のまま（既存の行は 1 行も触らない）。
ALTER TABLE customer_id_document_audit ADD COLUMN slip_ids BIGINT[];

-- THUMB_VIEW は対象の伝票が 1 件以上無ければならない（何を見たか書いていない閲覧の記録を作らない）
ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_thumb_target
    CHECK (action <> 'THUMB_VIEW' OR (slip_ids IS NOT NULL AND cardinality(slip_ids) > 0));

-- 「誰がこの伝票の証件を見たか」を引くため（slip_ids @> ARRAY[id]）。THUMB_VIEW の行だけ
CREATE INDEX idx_cida_thumb_slips ON customer_id_document_audit USING GIN (slip_ids)
    WHERE action = 'THUMB_VIEW';

COMMENT ON COLUMN customer_id_document_audit.slip_ids IS
    'THUMB_VIEW（取引履歴の小図・1 頁 1 行）の対象の伝票 id。他の動作では NULL';

-- V77 の注記（customer_id が NULL なら intake_id が対象を指す）に、THUMB_VIEW の例外を足して書き直す
COMMENT ON COLUMN customer_id_document_audit.customer_id IS
    'NULL = 顧客が決まる前の操作（預かりへの取り込み・閲覧・削除）。intake_id が対象を指す。'
    '例外: THUMB_VIEW（V145・取引履歴の小図）は customer_id・intake_id・document_id の 3 つとも NULL で、対象は slip_ids が指す';

-- 制約を作り直すと V110 の注記も消えるので、V110 の文を残したまま足す
COMMENT ON CONSTRAINT ck_customer_id_document_audit_action ON customer_id_document_audit IS
    'FORCE_ATTACH は ATTACH と別物: ATTACH は条件を満たした普通の紐付け、FORCE_ATTACH は接客が成立していない写しを人が責任を持って越えた紐付け。detail に理由書が入る。'
    'THUMB_VIEW は VIEW と別物: VIEW / INTAKE_VIEW は原図 1 枚の閲覧、THUMB_VIEW は取引履歴の 1 頁ぶんの小図（対象は slip_ids）';
