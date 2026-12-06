-- V77: 受付の順序を業務へ合わせ直す（第 2 便・データ層）
--
-- 現場の順序は「証件を受け取る → まず複合機に載せる（顧客名はまだ空）→ 証件を即返す
-- → 見た氏名を打つ」。系はその逆（顧客が決まってからでないとスキャンできない）だった。
--
-- 🔴 この移行は 2026-09-04 の実測調査（docs/DESIGN-binbin2-gaps-2026-09-04.md、
--    140 エージェント・56 件が反証を生き残った）と、それを受けた大王の裁定 4 件で形が決まった。
--    各セクションの冒頭にどの裁定から来たかを書いてある。
--
-- ⚠️ 計画 §5.1 は「V77 は UPDATE/DELETE/DROP を含まない」と書いていたが、**両立しない**。
--    監査の動作コードは CHECK 制約なので、動作を足すには DROP CONSTRAINT が要る（V76 と同じ形）。
--    🔴 既存の値を 1 つでも落とすと本番で静かに壊れるので、**必ず全部書き写してから足す**。

-- ════════════════════════════════════════════════════════════════
-- 1) 顧客がまだ決まっていない写しの預かり
-- ════════════════════════════════════════════════════════════════
-- 大王の裁定 §2.5「顧客未登録でのスキャン: できる。サーバーで預かり、顧客登録時に紐付ける」
-- 「成約せず帰った客の画像は預かりに残す（次回来たとき紐付け）」
--
-- ⚠️ **`customer_id_documents` を NULL 可にして流用しない。** あちらは
--    `UNIQUE(customer_id, side)` + `ON CONFLICT` で「同じ面は上書き」を実現しているが、
--    Postgres は NULL を互いに別物と見なすので、NULL 可にした瞬間 ON CONFLICT が
--    **顧客未定の行に対して永久に発火しなくなる**（＝撮り直すたびに行が増える）。
--    表を分けるのはそのため。
--
-- ⚠️ 外部キーを張らない（`scan_job_id`）。理由は V74 と同じ —— 作業表は 9/1 リセットで
--    消える側、この表は**残す側**（下の RESET 登記を見よ）。残す表が消す表を参照すると
--    reset-for-golive.sh の向き検査で止まる。
CREATE TABLE customer_id_document_intake (
    id                      BIGSERIAL PRIMARY KEY,
    -- 紙の見出しと預かり一覧の識別。顧客名はこの時点でまだ無いので、車号が唯一の手掛かり
    plate_no                VARCHAR(32),
    side                    VARCHAR(8) NOT NULL,
    doc_type                VARCHAR(30),
    mime                    VARCHAR(32) NOT NULL,
    byte_size               INTEGER NOT NULL,
    sha256                  CHAR(64) NOT NULL,
    image_bytes             BYTEA NOT NULL,
    source                  VARCHAR(16) NOT NULL,
    scan_job_id             BIGINT,
    -- OCR の結果。紐付けのときに customer_id_documents へそのまま引き継ぐ
    doc_no                  VARCHAR(40),
    expires_on              DATE,
    ocr_status              VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    ocr_json                TEXT,
    ocr_error               VARCHAR(300),
    ocr_extracted_at        TIMESTAMP,
    -- 紐付け済みの行は残す（監査の足跡）。誰へ・いつ付けたか
    attached_customer_id    BIGINT REFERENCES customers(id) ON DELETE SET NULL,
    attached_at             TIMESTAMP,
    attached_by_name        VARCHAR(100),
    created_by_operator_id  BIGINT,
    created_by_login_code   VARCHAR(100),
    created_by_name         VARCHAR(100),
    created_at              TIMESTAMP NOT NULL,
    CONSTRAINT ck_cid_intake_side CHECK (side IN ('FRONT', 'BACK')),
    CONSTRAINT ck_cid_intake_mime CHECK (mime IN ('image/jpeg', 'image/png')),
    CONSTRAINT ck_cid_intake_size CHECK (byte_size BETWEEN 1 AND 3145728),
    CONSTRAINT ck_cid_intake_source CHECK (source IN ('SCANNER', 'UPLOAD')),
    CONSTRAINT ck_cid_intake_ocr_status CHECK (ocr_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    -- 付けた先と付けた時刻は必ず一対（片方だけ在る行を作らせない）
    CONSTRAINT ck_cid_intake_attached_pair
        CHECK ((attached_customer_id IS NULL) = (attached_at IS NULL))
);
COMMENT ON TABLE customer_id_document_intake IS
    '顧客がまだ決まっていない身分証の写し（預かり）。顧客が決まったら customer_id_documents へ移して attached_* を刻む。行は消さない（監査の足跡）';
COMMENT ON COLUMN customer_id_document_intake.plate_no IS
    '車号。受付の時点で分かっている唯一の手掛かり（顧客名はまだ空）。紙の見出しと預かり一覧の識別に使う';
COMMENT ON COLUMN customer_id_document_intake.attached_customer_id IS
    'NULL = まだ預かり中。値が入っている行は紐付け済みで、一覧には出ない';

-- 未紐付けだけを引く一覧の索引（最古の経過日数を出すので created_at 順）
CREATE INDEX idx_cid_intake_pending ON customer_id_document_intake (created_at)
    WHERE attached_customer_id IS NULL;
-- OCR の掃除（IdDocumentOcrService.recoverStalled と同じ形）
CREATE INDEX idx_cid_intake_ocr_pending ON customer_id_document_intake (id)
    WHERE ocr_status = 'PENDING';

-- ════════════════════════════════════════════════════════════════
-- 2) スキャン作業を「顧客未定でも作れる」形へ
-- ════════════════════════════════════════════════════════════════
-- ⚠️ 🔴 **NULL 可にすると壊れる所が後端に 4 つある**（実測調査より）。この移行だけでは足りない:
--    ① `ClaimedJob.customerId` が primitive long —— NULL が **0** に化けて
--       「顧客 0 番」として代理へ届く（JDBC の getLong は NULL を 0 で返す）
--    ② 完了経路 2 本（result / print-result）が customer_id を素で参照して NPE
--    ③ 占用門（requireScannerFree）の顧客横断チェックが片側だけ開く
--    ④ 第 1 便で入れた「動作中の新規依頼は 409」の門が、顧客 ID 比較に依存していて無音で外れる
--    どれも同じ便のコードで塞いである。**この移行だけを先に当てないこと。**
ALTER TABLE customer_id_scan_jobs ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE customer_id_scan_jobs ADD COLUMN IF NOT EXISTS plate_no VARCHAR(32);
ALTER TABLE customer_id_scan_jobs ADD COLUMN IF NOT EXISTS intake_id BIGINT;
COMMENT ON COLUMN customer_id_scan_jobs.customer_id IS
    'NULL = 顧客未定の受付（預かりへ入る）。値が在れば従来どおりその顧客の写しになる';
COMMENT ON COLUMN customer_id_scan_jobs.intake_id IS
    '顧客未定の便で、どの預かり行になったか。外部キーは張らない（この表は消える側・預かりは残る側）';

-- 顧客未定の作業も「いま動いているか」の判定に入れる。
-- ⚠️ 既存の部分索引は customer_id が NULL の行を含まないので、作り直すのではなく足す。
CREATE INDEX idx_customer_id_scan_jobs_active_any ON customer_id_scan_jobs (created_at)
    WHERE status IN ('REQUESTED', 'CLAIMED', 'SCANNING');

-- ════════════════════════════════════════════════════════════════
-- 3) 監査を「顧客がまだ居ない操作」にも対応させる
-- ════════════════════════════════════════════════════════════════
ALTER TABLE customer_id_document_audit ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE customer_id_document_audit ADD COLUMN IF NOT EXISTS intake_id BIGINT;
COMMENT ON COLUMN customer_id_document_audit.customer_id IS
    'NULL = 顧客が決まる前の操作（預かりへの取り込み・閲覧・削除）。intake_id が対象を指す';
COMMENT ON COLUMN customer_id_document_audit.intake_id IS
    '預かり行への参照。外部キーは張らない（KEEP 表が別の KEEP 表を参照するのは可だが、V74 の作法に揃える）';

-- 🔴 **既存の 8 値を 1 つも落とさない。** PAPER_ONLY を落とすと、V76 で入れた
--    「紙だけ出した便」の記録が本番で静かに書けなくなる（監査が書けない＝操作ごと失敗する設計）。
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
        'REVIEW'         -- 読み取り結果を確認した（変更不要を含む）
    ));

-- ════════════════════════════════════════════════════════════════
-- 4) 個人 / 法人（大王の裁定 2026-09-04: 推定を既定にし、人が上書きできる）
-- ════════════════════════════════════════════════════════════════
-- 🔴 **既定は NULL のまま。移行で埋めない。**
--    NULL のときだけ `CustomerCategoryResolver` の推定（社名の正規表現）を使い、
--    値が入っている行は**二度と自動で変わらない**。移行で推定を焼き込むと、
--    V42 が「推定を記録に見せかけるな」と書いて避けた形そのものになる
--    （しかも実測で 86.9% が消去法の「個人」に落ちるので、8 割方が嘘の記録になる）。
--
-- ⚠️ 3 値なのは推定器（CustomerCategoryResolver）に合わせるため。
--    計画 §2.2 の 2 分法（個人 / 法人）に潰さない —— 個体户（SOLE_PROPRIETOR）は
--    インボイスの扱いが法人と違うので、潰すと第 4 便で戻せなくなる。
ALTER TABLE customers ADD COLUMN IF NOT EXISTS customer_kind VARCHAR(20);
ALTER TABLE customers
    ADD CONSTRAINT ck_customers_customer_kind
    CHECK (customer_kind IS NULL OR customer_kind IN ('CORPORATE', 'SOLE_PROPRIETOR', 'INDIVIDUAL'));
COMMENT ON COLUMN customers.customer_kind IS
    '人が明示した顧客区分。NULL = 未指定で CustomerCategoryResolver の推定を使う。値が入ったら自動では変わらない（第 4 便が登録番号を書き始めても動かない）';

-- ════════════════════════════════════════════════════════════════
-- 5) 「読んだが未確認」を消せるようにする（大王の裁定 2026-09-04）
-- ════════════════════════════════════════════════════════════════
-- 裁定:「人が『反映』か『変更不要』を押したら確認済み」。
--
-- 🔴 いまは「見比べたが顧客マスタが既に正しいので 1 件も反映しない」を記録できない
--    （applyOcr が applied.isEmpty() で NOTHING_TO_APPLY を投げる）。だから
--    正しくて何も直す必要が無い顧客が**永久に琥珀のまま残り**、待办の件数がゼロにならない。
--    §5.3b が「介入感は消えないことで作る」と言っている当の仕掛けが、常時鳴る警報に化ける。
ALTER TABLE customer_id_documents ADD COLUMN IF NOT EXISTS ocr_reviewed_at TIMESTAMP;
ALTER TABLE customer_id_documents ADD COLUMN IF NOT EXISTS ocr_reviewed_by VARCHAR(100);
ALTER TABLE customer_id_document_intake ADD COLUMN IF NOT EXISTS ocr_reviewed_at TIMESTAMP;
ALTER TABLE customer_id_document_intake ADD COLUMN IF NOT EXISTS ocr_reviewed_by VARCHAR(100);
COMMENT ON COLUMN customer_id_documents.ocr_reviewed_at IS
    '人が読み取り結果を確認した時刻。「反映した」と「変更不要と判断した」の両方を含む。NULL = 未確認（琥珀の小札・待办一覧に出る）';

-- 未確認だけを引く（待办一覧）。DONE だけが対象 —— PENDING は「まだ読んでいる」、
-- FAILED/SKIPPED は確認する中身が無い。
CREATE INDEX idx_customer_id_documents_unreviewed ON customer_id_documents (customer_id)
    WHERE ocr_status = 'DONE' AND ocr_reviewed_at IS NULL;

-- ════════════════════════════════════════════════════════════════
-- 6) 顧客の住所（帳簿要件）を待办一覧で数えられるように
-- ════════════════════════════════════════════════════════════════
-- §2.11: 古物商特例・特定金属くず特例の帳簿要件が「相手の住所」なので、
-- customers.address は「あると便利な欄」ではなく控除の要件になった。
-- 列は V74 で足してある。ここでは**空を数えるための索引だけ**。
CREATE INDEX idx_customers_address_missing ON customers (last_transaction_at DESC)
    WHERE address IS NULL OR address = '';
