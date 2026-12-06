-- ============================================================================
-- V99 : 便4「二冊の台帳」の器 —— 伝票 1 枚 = 1 行
--
-- <h2>何のための表か</h2>
-- 万一のとき<b>紙に印刷して警察・税務署へ出す</b>ための台帳（裁定 §0.1「紙が正本」）。
-- 二つの法律と消費税帳簿が要求する列の<b>和集合</b>を 1 枚に収める（裁定 18）:
--   ・金属盗対策法 取引記録   → 相手方氏名、買受けの日付<b>と時刻</b>、量、価額、支払方法、本人確認書類の提示日
--   ・金属盗対策法 本人確認記録 → 氏名・住居・生年月日（法人は名称・本店所在地＋担当者）
--   ・古物営業法 古物台帳     → 取引年月日、品目・数量・特徴、相手方の<b>住所・氏名・職業・年齢</b>、確認方法
--   ・消費税帳簿             → 氏名又は名称＋住所又は所在地＋年月日＋内容＋対価＋<b>特例に該当する旨</b>
--   ・裁定 21 追加           → 書類種別・期限状態・銅該当・確認結果
--   ・裁定 14 追加           → capture_source / skip_reason（指紋は採らない。接口だけ残す）
--
-- <h2>🔴 ここに入れてはいけないもの</h2>
-- <b>証件セット（証件上の氏名・住所・生年月日・番号）は 1 列も置かない。</b>
-- 裁定 C-0 / G4b: 証件セットは社外へ出さない。この表は「印刷して外へ出す」ための器なので、
-- 置いた瞬間に漏れる。相手方の氏名・住所は<b>申告セット</b>（客が自分で確認／入力した側）から取る。
-- 例外は年齢だけ —— 古物営業法が年齢を要求し、裁定 22 が「客には見せず当社が証件から確認する」
-- と決めたので、<b>生年月日そのものではなく取引当日に計算した年齢を凍結して</b>持つ。
--
-- <h2>書き込み点</h2>
-- 🔴 <b>{@code SlipService} の保存点</b>であって印刷点ではない（裁定 18）。
-- Excel 経路は毎日 50〜90 件あるが Web の印刷を 1 度も通らない。印刷点に挂けると
-- 台帳にはカウンターで通した数十件しか載らず、<b>画面は全部緑のまま</b>になる。
-- Excel から来た行は origin='EXCEL' として「Excel経由・未確認」と印字する。
--
-- <h2>伝票が物理削除されたら</h2>
-- 行は<b>残す</b>（ON DELETE SET NULL）。slip_no を控えてあるので台帳としては読める。
-- 法定保存の対象なので、伝票を消したから台帳も消える、という形にはしない。
--
-- ⚠️ DB DEFAULT で時刻を入れない（本番 RDS は UTC・ローカル PG は JST）。値はアプリが JST で書く。
-- ⚠️ リセット時は <b>KEEP</b>（7 年保存の対象）。scripts/reset-for-golive.sh の KEEP へ同便で足す。
-- ============================================================================

CREATE TABLE slip_legal_ledger (
    id                       BIGSERIAL PRIMARY KEY,

    -- ── 伝票との紐付け（伝票が消えても台帳は残る）──
    slip_id                  BIGINT REFERENCES slips(id) ON DELETE SET NULL,
    slip_no                  INTEGER NOT NULL,
    origin                   VARCHAR(8)  NOT NULL
                             CONSTRAINT ck_sll_origin CHECK (origin IN ('WEB', 'EXCEL', 'VBA')),

    -- ── 取引記録（金属盗対策法 第八条 / 古物営業法）──
    transacted_on            DATE        NOT NULL,          -- 取引年月日
    transacted_at            TIMESTAMP,                      -- 買受けの日付と「時刻」。JST をアプリが書く
    total_amount             BIGINT      NOT NULL,           -- 価額（税込・扣税後＝実際に渡した額）
    payment_method           VARCHAR(16),                    -- 支払方法
    net_weight_total         NUMERIC(12,1),                  -- 量
    item_summary             VARCHAR(300),                   -- 品目・数量・特徴

    -- ── 相手方（申告セットのみ。証件セットは絶対に入れない）──
    customer_id              BIGINT REFERENCES customers(id) ON DELETE SET NULL,
    counterparty_kind        VARCHAR(12) NOT NULL DEFAULT 'INDIVIDUAL'
                             CONSTRAINT ck_sll_kind CHECK (counterparty_kind IN ('INDIVIDUAL', 'CORPORATE')),
    counterparty_name        VARCHAR(100),                   -- 氏名又は名称
    counterparty_address     VARCHAR(200),                   -- 住所又は所在地
    counterparty_occupation  VARCHAR(40),                    -- 職業（古物営業法）
    counterparty_age         INTEGER                         -- 年齢。裁定 22: 取引当日に計算して凍結
                             CONSTRAINT ck_sll_age CHECK (counterparty_age IS NULL
                                                          OR (counterparty_age BETWEEN 0 AND 130)),
    counterparty_phone       VARCHAR(20),

    -- ── 車号四項（紙だけで引けるようにする。裁定 59-1）──
    plate_region             VARCHAR(20),
    plate_class              VARCHAR(8),
    plate_kana               VARCHAR(4),
    plate_no                 VARCHAR(8),

    -- ── 本人確認（裁定 21）──
    id_doc_type              VARCHAR(30),                    -- 書類種別
    id_doc_expires_on        DATE,
    id_doc_expiry_state      VARCHAR(8)  NOT NULL DEFAULT 'NONE'
                             CONSTRAINT ck_sll_expiry CHECK (id_doc_expiry_state
                                 IN ('VALID', 'EXPIRED', 'UNKNOWN', 'NONE')),
    id_doc_presented_on      DATE,                           -- 本人確認書類の提示日
    copper_line              BOOLEAN     NOT NULL DEFAULT FALSE,   -- 銅該当（明細のいずれかが銅類）
    check_outcome            VARCHAR(24),                    -- 確認結果
    check_reason_code        VARCHAR(32),
    check_reason_text        VARCHAR(200),

    -- ── 署名（署名別冊の材料。counter_signatures は KEEP なので FK を張ってよい）──
    signature_id             UUID REFERENCES counter_signatures(id) ON DELETE SET NULL,

    -- ── 指紋（裁定 14: 機器は入れない。接口だけ残す）──
    capture_source           VARCHAR(24) NOT NULL DEFAULT 'DEVICE_NOT_INSTALLED',
    skip_reason              VARCHAR(200),

    -- ── 消費税（裁定 40-2 / 11-4）──
    tax_special_basis        VARCHAR(32),                    -- 特例に該当する旨
    transitional_rate        INTEGER                         -- 経過措置の控除割合（%）
                             CONSTRAINT ck_sll_rate CHECK (transitional_rate IS NULL
                                                           OR (transitional_rate BETWEEN 0 AND 100)),

    -- ── 監査 ──
    operator_id              BIGINT,
    operator_name            VARCHAR(100),
    created_at               TIMESTAMP   NOT NULL,
    updated_at               TIMESTAMP   NOT NULL,

    CONSTRAINT uk_slip_legal_ledger_slip UNIQUE (slip_id)
);

-- 抽印画面の検索軸（裁定 18: 日付 / 伝票番号 / 氏名 / 車号 / 金額）
CREATE INDEX idx_sll_transacted_on ON slip_legal_ledger (transacted_on DESC);
CREATE INDEX idx_sll_slip_no       ON slip_legal_ledger (slip_no);
CREATE INDEX idx_sll_name          ON slip_legal_ledger (counterparty_name);
CREATE INDEX idx_sll_plate_no      ON slip_legal_ledger (plate_no);
CREATE INDEX idx_sll_amount        ON slip_legal_ledger (total_amount);
-- 「署名がまだ無い行」を数えるため（署名別冊が 0 件なのを黙って隠さない）
CREATE INDEX idx_sll_unsigned      ON slip_legal_ledger (transacted_on) WHERE signature_id IS NULL;


-- ============================================================================
-- 抽印した PDF を「そのままのバイト列 + sha256」で凍結する（裁定 18）
--
-- なぜ要るか: 後から「あのとき出した台帳」を再現できないと、再生成のたびに
-- 中身が変わり得る（顧客名の訂正・作廃など）。出したものそのものを残す。
-- 頁頭に印字した抽出条件・母数・時刻・操作員も一緒に持つ。
--
-- ⚠️ 大王 2026-09-16 裁定「証件画像は S3 へ」に合わせ、将来この PDF も外へ出せるよう
--    storage_key を先に空けておく（NULL = まだ DB 内、非 NULL = 外部）。列を後から足すより安い。
-- ⚠️ リセット時は KEEP。
-- ============================================================================
CREATE TABLE ledger_print_archives (
    id             BIGSERIAL PRIMARY KEY,
    book_kind      VARCHAR(16) NOT NULL
                   CONSTRAINT ck_lpa_kind CHECK (book_kind IN ('TEXT_LEDGER', 'SIGNATURE_BOOK')),
    criteria_json  TEXT        NOT NULL,       -- 抽出条件。頁頭に印字したものと同じ
    row_count      INTEGER     NOT NULL,       -- 母数。0 件でも記録する（0 を隠さない）
    page_count     INTEGER     NOT NULL,
    sha256         CHAR(64)    NOT NULL,
    pdf_bytes      BYTEA,                      -- storage_key が NULL のときはここに実体
    storage_key    VARCHAR(200),               -- 将来 S3 へ出すときの置き場
    printed_by     VARCHAR(100),
    printed_at     TIMESTAMP   NOT NULL,       -- JST をアプリが書く
    CONSTRAINT ck_lpa_body CHECK (pdf_bytes IS NOT NULL OR storage_key IS NOT NULL)
);

CREATE INDEX idx_lpa_printed_at ON ledger_print_archives (printed_at DESC);
