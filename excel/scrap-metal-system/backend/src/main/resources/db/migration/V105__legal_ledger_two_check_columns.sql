-- ============================================================================
-- V105 : 台帳の「確認」を<b>2 欄に割る</b>（便6 段6・大王裁定 2026-09-17）
--
-- <h2>なぜ 1 欄では駄目か</h2>
-- V101 は `check_outcome` 1 本だけを持っていた。しかし二つの法律が要求しているのは
-- <b>別々のこと</b>で、合わせて 1 欄に書くと、本来<b>合法な</b>取引まで不備に見える:
--
--   ・古物営業法 施行規則 15 条 1 項     「確認の方法」を記録せよ。
--     方法は 4 種あり、第④種＝<b>住所・氏名・職業・年齢の申出を受け、面前で電子タブレットに
--     氏名を筆記させる</b>。カウンターの iPad の流れは<b>これそのもの</b>なので、
--     証明書を出せない客でも<b>この欄は合規で埋まる</b>。
--   ・金属盗対策法（銅・被覆線を含む便だけ）「顔写真付き本人確認書類の提示」しか認めない。
--     出せない客は<b>この欄だけ</b>が未了になる。
--
-- 1 欄に混ぜると、①が合規に埋まっている取引まで「未確認」と印字され、
-- 警察・税務署に出す紙の上で<b>自分から不備を名乗る</b>ことになる。
--
-- <h2>🔴 記録は「実際に起きたこと」しか書かない</h2>
-- 写しが手元に在るだけの日を `PRESENTED`（提示を受けた）と書かない。虚偽記載になる。
-- そのための値が `PRIOR_COPY_NO_PRESENTATION_TODAY`（既往の写しによる確認・本日提示なし）。
-- 大王は銅について「拿不出证件でも照買う」と裁定しており（法的リスクは告知済み・受諾済み）、
-- <b>いちばん見られて困らない形</b>＝起きたことを正確に書く、を選ぶ。
--
-- ⚠️ `check_outcome` は<b>この便から使わない</b>（本番でも 1 行も書かれていない。
--    2026-09-18 に SSM で確認）。列を落とすのは不可逆なので、参照を全部外した次の便で。
-- ⚠️ リセット時は KEEP（親表 slip_legal_ledger と同じ・7 年保存）。
-- ============================================================================

ALTER TABLE slip_legal_ledger
    -- 古物営業法 施行規則 15 条 1 項の「確認の方法」。NULL = 不明（Excel 経由の過去分）
    ADD COLUMN antique_check_method VARCHAR(28)
        CONSTRAINT ck_sll_antique_method CHECK (antique_check_method IS NULL
            OR antique_check_method IN (
                'ID_PRESENTED',               -- ①〜③相当: 証件の提示を受けた
                'DECLARATION_AND_SIGNATURE'   -- ④: 申告および署名（規則 15 条 1 項 4 号）
            )),

    -- 金属盗対策法の本人確認。NULL = <b>銅を含まない便＝この法律の対象外</b>（未了ではない）
    ADD COLUMN theft_law_check VARCHAR(36)
        CONSTRAINT ck_sll_theft_check CHECK (theft_law_check IS NULL
            OR theft_law_check IN (
                'PRESENTED',                         -- 顔写真付き本人確認書類の提示を受けた
                'PRIOR_COPY_NO_PRESENTATION_TODAY',  -- 既往の写しによる確認（本日提示なし）
                'NOT_COMPLETED'                      -- 未了
            ));

-- 「銅なのに提示を受けていない」行だけを数える（0 件を黙って隠さないため・裁定 21）
CREATE INDEX idx_sll_theft_unmet ON slip_legal_ledger (transacted_on)
    WHERE copper_line AND theft_law_check IS DISTINCT FROM 'PRESENTED';
