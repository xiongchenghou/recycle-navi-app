-- V103: 情報未提供の仕入れで差し引いた分を、伝票そのものへ控える（裁定 E-6 / 1-1 / 11-1 / 20-3）。
--
-- 【なぜ伝票に控えるのか】
-- 税理士の表は<b>伝票の控えを読む</b>（裁定 1-1）。主档の現値を読むと、客が引っ越した後に
-- 先月分を作り直したとき住所が今のものに化ける。差し引きも同じで、
-- 「そのとき幾ら引いたか」は後から計算し直してはいけない —— 割合は取引日で決まり
-- （裁定 65-3）、紙にはもう印刷され、現金はもう渡っているから。
--
-- 【🔴 printed_at では固められない（実測 2026-09-17）】
-- 裁定 61-2 は「印刷した瞬間に固め、以後は作廃して起こし直すだけ」。一見 slips.printed_at で
-- 足りそうだが、<b>印刷取消が printed_at を null に戻す</b>（SlipService.java:3148
-- `slip.setPrintedAt(null)`）。そこに寄せると「印刷 → 現金を渡す → 印刷取消 → 差し引きを変える」が
-- 通ってしまい、紙と現金箱と帳簿が食い違う。だから<b>一度立てたら二度と降りない</b>専用の時刻を持つ。
-- ⚠️ 額が 0（＝引かないと決めた）でも立てる —— 固めるのは金額ではなく<b>決定</b>。
--    印刷して金を渡した後に「やっぱり引く」が通ると、紙の数字と渡した現金が合わなくなる。
--
-- 【新しい列を作らなかったもの】
-- 🔴 <b>「引く前の合計」は持たない</b>。slips.total_amount は<b>引いた後＝実際に渡した額</b>
--    （裁定 68-1 / 49-3。現金箱・出納帳・買掛金・税理士 CSV・粗利が全部同じ数を見る）。
--    引く前は total_amount + deduction_amount で戻せる。
--
-- 【既存行は NULL のまま。嘘の「提供済み」を書かない】
-- 補完機能より前に切った伝票は、提供状況を<b>記録していない</b>のであって
-- 「提供された」のではない。NULL ＝ 未記録。税理士 CSV 側はこれを見て
-- 「主档現値（伝票時点未記録）」と書く（裁定 33-2）。
-- ⚠️ Excel 経由の行も遡って埋めない —— どちらだったか誰も知らないため。
--    これから来る Excel の行にはアプリが 'EXCEL' を書く（裁定 18）。

ALTER TABLE slips
    ADD COLUMN info_provision_status VARCHAR(24),
    ADD COLUMN not_provided_reason   VARCHAR(32),
    ADD COLUMN not_provided_note     VARCHAR(200),
    ADD COLUMN transitional_rate     INTEGER,
    ADD COLUMN deduction_amount      BIGINT,
    ADD COLUMN deduction_locked_at   TIMESTAMP;

-- 語彙を固定する。画面・帳簿・CSV の 3 か所が同じ語を使う保証になる
ALTER TABLE slips ADD CONSTRAINT ck_slips_info_provision_status
    CHECK (info_provision_status IS NULL OR info_provision_status IN (
        'PROVIDED',        -- 氏名と住所が揃っている
        'NOT_PROVIDED',    -- 揃っていない（差し引きの対象）
        'NOT_APPLICABLE',  -- 買家、または登録番号を持っている（裁定 62-3 / 63-3）
        'EXCEL'            -- Excel 経由・未確認（裁定 18）
    ));

-- 🔴 理由は「客の側」と「当店の都合」を混ぜない（裁定 44-3）。
--    当店都合は既定で差し引かない＝会社が負担する。その件数と金額を単独で数えられることが、
--    「iPad をもう 1 台買うか」の判断材料になる。混ぜると永久に分からなくなる。
ALTER TABLE slips ADD CONSTRAINT ck_slips_not_provided_reason
    CHECK (not_provided_reason IS NULL OR not_provided_reason IN (
        -- 客の側（既定で差し引く）
        'CUSTOMER_REFUSED', 'NO_ID_ON_HAND', 'CANNOT_WRITE', 'CUSTOMER_OTHER',
        -- 当店の都合（既定で差し引かない）
        'SHOP_BUSY', 'SYSTEM_DOWN', 'SHOP_OTHER'
    ));

ALTER TABLE slips ADD CONSTRAINT ck_slips_transitional_rate
    CHECK (transitional_rate IS NULL OR (transitional_rate BETWEEN 0 AND 100));

-- 差し引いた額は負にならない（引くのであって足すのではない）
ALTER TABLE slips ADD CONSTRAINT ck_slips_deduction_not_negative
    CHECK (deduction_amount IS NULL OR deduction_amount >= 0);

-- 🔴 「幾ら引いたか」と「何 % で引いたか」は必ず対で入る。
--    片方だけだと、税務調査で「この 2,635 円は何ですか」に答えられない。
ALTER TABLE slips ADD CONSTRAINT ck_slips_deduction_needs_rate
    CHECK (deduction_amount IS NULL OR deduction_amount = 0
           OR transitional_rate IS NOT NULL);

-- 🔴 差し引いた伝票は「未提供」を名乗っていなければならない。
--    提供済みの客から引いた記録が作れてしまうと、紙・現金・帳簿の三者が食い違う。
-- ⚠️ <b>COALESCE を外してはいけない。</b>素直に `info_provision_status = 'NOT_PROVIDED'` と書くと、
--    状況が NULL のとき比較結果も NULL になり、CHECK は FALSE のときしか拒まないので<b>素通りする</b>。
--    実際に空の容器へ流して確かめたら、この形だけが漏れた（2026-09-17）。
ALTER TABLE slips ADD CONSTRAINT ck_slips_deduction_needs_not_provided
    CHECK (deduction_amount IS NULL OR deduction_amount = 0
           OR COALESCE(info_provision_status, '') = 'NOT_PROVIDED');

-- 未提供の一覧（裁定 11-3 の「経過措置適用一覧」と、Dashboard の当店都合の件数）が引く形。
-- 部分索引にするのは、揃っている伝票のほうが圧倒的に多くなる想定だから
CREATE INDEX idx_slips_not_provided ON slips (transaction_date)
    WHERE info_provision_status = 'NOT_PROVIDED';

COMMENT ON COLUMN slips.info_provision_status IS
    '氏名と住所が揃っていたか。NULL=未記録（補完機能より前の伝票）。'
    '税理士 CSV はこれを見て「主档現値（伝票時点未記録）」と書き分ける（裁定 33-2）';
COMMENT ON COLUMN slips.not_provided_reason IS
    '🔴 客の側（CUSTOMER_*・既定で差し引く）と当店の都合（SHOP_*・既定で差し引かない）を'
    '混ぜないこと（裁定 44-3）。当店都合の件数と金額は単独で数えられる必要がある';
COMMENT ON COLUMN slips.transitional_rate IS
    '経過措置の控除割合（%）。🔴 取引日で決まる —— 作廃して起こし直しても元の日の割合を使う（裁定 65-3）';
-- 🔴 固めたなら、何をどう決めたかが残っていなければならない。
--    「固まっているのに何も書いていない」伝票は、後から誰にも説明できない
ALTER TABLE slips ADD CONSTRAINT ck_slips_locked_needs_decision
    CHECK (deduction_locked_at IS NULL OR info_provision_status IS NOT NULL);

COMMENT ON COLUMN slips.deduction_locked_at IS
    '差し引くか否かの決定を固めた時刻（初回印刷）。🔴 <b>一度立てたら二度と降りない</b> —— '
    'printed_at は印刷取消で null に戻る（SlipService.java:3148）ので、あちらには寄せられない。'
    '額が 0 でも立てる（固めるのは金額ではなく決定）。変えるには作廃して起こし直す（裁定 61-2）';
COMMENT ON COLUMN slips.deduction_amount IS
    '差し引いた額（円・0 以上）。slips.total_amount は既に<b>引いた後</b>なので、'
    '引く前へ戻すには total_amount + deduction_amount（裁定 68-1）';
