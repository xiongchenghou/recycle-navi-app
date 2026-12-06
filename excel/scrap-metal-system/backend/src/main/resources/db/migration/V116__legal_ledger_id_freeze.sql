-- ============================================================================
-- V116 : 本人確認記録のために、台帳の 1 行へ「その取引で読んだ証件」を凍結する
--        （大王 2026-09-26 11:3x 問答卡で本人確認書の草稿 B を確定・0 窓経由・当窓 1.1）
--
-- <h2>なぜ要るか</h2>
-- 金属盗対策法 施行規則 7 条・8 条: 本人確認記録には<b>本人確認書類の写し</b>と
-- <b>生年月日・書類の記号番号</b>を残す。これまで台帳は
--   ・証件の写しを指していなかった（顧客側の写しは 1 客 1 面 1 枚で、次に来た日に上書きされる）
--   ・生年月日と番号を持っていなかった（V101 の「証件セットは 1 列も置かない」方針）
-- ので、<b>「この取引のとき、どの証件を見たか」を後から出せなかった</b>。
--
-- <h2>V101 の方針との関係</h2>
-- V101 は「台帳は社外へ出す器なので証件セットを置かない」とした。大王は本人確認書（1 取引 1 枚の A4）で
-- 生年月日・番号・証件の写しを刷ることを確定した（法が要求する記録そのもの）。
-- ただし<b>既存の台帳の印刷・CSV には出さない</b> —— 読むのは本人確認書だけ。
-- 列名を frozen_* にして、読む場所を `LedgerIdFreezeColumnScopeTest` が固定する。
-- <b>証件の氏名・住所は引き続き置かない</b>（本人確認書は写しの画像で見せる）。
--
-- <h2>列</h2>
--   id_front_intake_id … この取引の受付で iPad に読ませた証件（表）の預かり。
--                        <b>ON DELETE RESTRICT</b> —— 単据に使われた写しは消させない（形で守る）
--   frozen_birth_date  … その写しから読んだ生年月日（OCR の読み。取引時点で凍結）
--   frozen_id_doc_no   … その写しの記号番号。<b>マイナンバーカードは入れない</b>（番号法 20 条）
--
-- <h2>回填</h2>
-- 受付（counter_sessions）に伝票と預かりの両方が結び付いている取引だけ。
-- 伝票 1 枚に受付が複数あれば、完了した・署名の新しい 1 件（台帳の書き込みと同じ選び方）。
-- Excel/VBA 由来や証件を読ませていない取引は NULL のまま（推測で埋めない）。
-- 壊れた ocr_json の行があっても移行ごと落とさない（生年月日だけ NULL にする）。
--
-- ⚠️ リセット時は KEEP（親表 slip_legal_ledger と同じ）。預かり表も KEEP なので外部キーの向きは安全。
-- ============================================================================

ALTER TABLE slip_legal_ledger
    ADD COLUMN id_front_intake_id BIGINT
        REFERENCES customer_id_document_intake (id) ON DELETE RESTRICT,
    ADD COLUMN frozen_birth_date  DATE,
    ADD COLUMN frozen_id_doc_no   VARCHAR(40);

CREATE INDEX idx_sll_front_intake ON slip_legal_ledger (id_front_intake_id)
    WHERE id_front_intake_id IS NOT NULL;

COMMENT ON COLUMN slip_legal_ledger.id_front_intake_id IS
    'この取引の受付で読んだ証件（表）の預かり。本人確認書が写しを刷る。消させない（ON DELETE RESTRICT・V116）';
COMMENT ON COLUMN slip_legal_ledger.frozen_birth_date IS
    '本人確認記録の生年月日（その写しの読み・取引時点で凍結）。本人確認書だけが読む（V116）';
COMMENT ON COLUMN slip_legal_ledger.frozen_id_doc_no IS
    '本人確認記録の書類の記号番号。マイナンバーカードの個人番号は絶対に入れない（V116）';

DO $$
DECLARE
    r        RECORD;
    birth    DATE;
BEGIN
    FOR r IN
        SELECT DISTINCT ON (l.id)
               l.id AS ledger_id, i.id AS intake_id, i.side, i.doc_type, i.doc_no,
               i.id_birth_date, i.ocr_json
          FROM slip_legal_ledger l
          JOIN counter_sessions s ON s.slip_id = l.slip_id AND s.status = 'COMPLETED'
          JOIN customer_id_document_intake i ON i.id = s.intake_id
         WHERE l.id_front_intake_id IS NULL
         ORDER BY l.id, s.signed_at DESC NULLS LAST, s.updated_at DESC
    LOOP
        CONTINUE WHEN r.side <> 'FRONT';
        birth := r.id_birth_date;
        IF birth IS NULL AND r.ocr_json IS NOT NULL THEN
            BEGIN
                IF (r.ocr_json::jsonb ->> 'birthDate') ~ '^\d{4}-\d{2}-\d{2}$' THEN
                    birth := (r.ocr_json::jsonb ->> 'birthDate')::date;
                END IF;
            EXCEPTION WHEN others THEN
                birth := NULL;   -- 壊れた JSON・在り得ない日付。推測しない
            END;
        END IF;
        UPDATE slip_legal_ledger
           SET id_front_intake_id = r.intake_id,
               frozen_birth_date  = birth,
               frozen_id_doc_no   = CASE WHEN r.doc_type = 'マイナンバーカード' THEN NULL
                                         ELSE left(nullif(btrim(r.doc_no), ''), 40) END
         WHERE id = r.ledger_id;
    END LOOP;
END $$;
