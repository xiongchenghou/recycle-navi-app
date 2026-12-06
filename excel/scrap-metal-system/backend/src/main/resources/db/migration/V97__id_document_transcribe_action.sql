-- V97: 「証件の内容を申告として転記した」を監査で名乗れるようにする（裁定 14-2・2026-09-16）
--
-- 【なぜ要るか】
--   V96 で applyOcr は顧客主档を 1 列も書かなくなった（証件セットが税理士 CSV へ
--   漏れていたため）。正しい判断だが、副作用として **証件を読んでも
--   「住所未入力 N 人」が減らなくなった** —— 顧客の住所は実際まだ空だからで、
--   以前減っていたのは画面が嘘をついていた。
--
--   裁定 14-2 は、その数字を**合法に**減らす道を定めている:
--     操作員が「証件の内容を申告として転記」を押す
--     → 客の口頭同意のもとで、証件の値を**申告セットとして** customers へ書く
--     → 来源は「操作員転記」、この経路は**扣税しない**
--
--   つまり同じ値でも、機械が黙って書いたら漏洩、人が同意を取って書いたら申告。
--   **その 2 つを後から見分けられないと、この裁定は成立しない** —— だから
--   OCR_APPLY（証件セットへ書いた）とは別の動作コードを立てる。
--
-- 【なぜ OCR_APPLY を使い回さないか】
--   detail の文言だけで区別すると、件数を数える側が文字列を解釈することになり、
--   文言を直した日に静かに壊れる。役割が違うものに同じ語を当てると語彙が落ちる。
--
-- ⚠️ 監査の動作コードは CHECK 制約なので、足すには DROP CONSTRAINT が要る（V76/V77 と同じ形）。
--    **既存の値を 1 つも落とさずに書き写すこと** —— 落とすと、その動作が二度と記録できなくなり、
--    しかも失敗するのは「その操作をした人」であって、この移行を書いた人ではない。

ALTER TABLE customer_id_document_audit
    DROP CONSTRAINT ck_customer_id_document_audit_action;

ALTER TABLE customer_id_document_audit
    ADD CONSTRAINT ck_customer_id_document_audit_action
    CHECK (action IN (
        'MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY', 'PAPER_ONLY',
        -- V77 で追加
        'INTAKE',        -- 顧客未定の写しを預かった
        'INTAKE_VIEW',   -- 預かりの画像を見た
        'INTAKE_DELETE', -- 預かりを消した（ADMIN のみ）
        'ATTACH',        -- 預かりを顧客へ紐付けた
        'CORRECT',       -- 反映済みの項目を後から人が直した
        'REVIEW',        -- 読み取り結果を確認した（変更不要を含む）
        -- V97 で追加
        'TRANSCRIBE'     -- 証件の内容を、客の口頭同意のもと申告として顧客主档へ転記した（裁定 14-2）
    ));

COMMENT ON CONSTRAINT ck_customer_id_document_audit_action ON customer_id_document_audit IS
    'TRANSCRIBE は OCR_APPLY と別物: OCR_APPLY は証件セット（対外に出さない）へ、TRANSCRIBE は申告セット（税理士 CSV に出る）へ書く';
