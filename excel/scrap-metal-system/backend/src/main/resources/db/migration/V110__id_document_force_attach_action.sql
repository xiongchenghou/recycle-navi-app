-- V110: 宙に浮いた写しを「押し切って」渡したことを、監査で名乗れるようにする（大王裁定 2026-09-18）
--
-- 【なぜ要るか】
--   2026-09-17〜18、受付の写しが顧客へ渡る経路が CHECK 制約で毎回落ちており、
--   本番に 19 件が宙に浮いたまま残った（V106 で修正済み）。拾い直す画面を作るにあたり、
--   「受付が取消・期限切れ」の 3 件をどう扱うかが問題になった。
--
--   取消・期限切れの受付は**取引が成立していない**ので、そこへ写しを結ぶと
--   「起きなかった取引の法定記録」が出来る。だから既定では拾えない。
--   一方で大王の定めた規矩に「拦住一个人，就得告诉他接下来怎么办」がある ——
--   接客条を誤って取り消した／閉め忘れて期限が切れた、という取り違えは現に起こり、
--   実際に取引が成立したかを知っているのは画面ではなく**その場に居た人**である。
--
--   そこで ADMIN が理由書を添えて押し切れる出口を作る。その代わり
--   **押し切った事実そのものが後から数えられる**必要がある（でなければ出口が抜け道になる）。
--
-- 【なぜ ATTACH を使い回さないか】
--   V97 が同じ判断を既に書いている:「detail の文言だけで区別すると、件数を数える側が
--   文字列を解釈することになり、文言を直した日に静かに壊れる」。
--   普通に渡した ATTACH と、安全条件を人が越えた FORCE_ATTACH は**役割が違う**。
--   「押し切りは何件あったか」は監査の問いとして必ず来るので、語彙を分けておく。
--
-- ⚠️ 既存の値を 1 つも落とさないこと。下の 15 個は 2026-09-18 に
--    **本番の pg_get_constraintdef を直接読んで**書き写した（ファイルからの推測ではない）。
--    落とすと、その動作が二度と記録できなくなり、失敗するのは
--    「その操作をした人」であって、この移行を書いた人ではない。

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
        'TRANSCRIBE',    -- 証件の内容を、客の口頭同意のもと申告として顧客主档へ転記した（裁定 14-2）
        -- V110 で追加
        'FORCE_ATTACH'   -- 受付が取消・期限切れの写しを、ADMIN が理由書を添えて押し切って渡した
    ));

COMMENT ON CONSTRAINT ck_customer_id_document_audit_action ON customer_id_document_audit IS
    'FORCE_ATTACH は ATTACH と別物: ATTACH は条件を満たした普通の紐付け、FORCE_ATTACH は接客が成立していない写しを人が責任を持って越えた紐付け。detail に理由書が入る';
