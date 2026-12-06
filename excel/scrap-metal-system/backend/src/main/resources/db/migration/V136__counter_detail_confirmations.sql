-- ============================================================================
-- V135 : 明細の確認（販売＝確認＋署名・買取＝確認のみ）と「PC が閉じるまで iPad に残す」印
--
-- 大王 2026-10-06（Q-20260926-05・総司令 10-06 転達）:
--   ・販売の iPad は「販売明細のご確認」。客は確認し、署名する。<b>印刷は止めない</b>
--   ・確認後、iPad は PC の係員が「iPad を閉じる」を押すまで明細を出し続ける
--     （印刷・出納帳へ記入では閉じない・無操作 3 分では閉じない）
--   ・買取は本人確認の署名が前の段で済んでいるので、明細後は「確認しました」だけ
--
-- 🔴 これは「販売明細の確認」の記録で、<b>本人確認の法定列ではない</b>。
--    counter_signatures（法定台帳 V101 が参照）には入れず、counter_sessions の
--    signed_at / details_confirmed_at も販売では書かない（架空の時刻を作らない）。
--
-- 1 受付に有効な行は 1 つ（部分一意索引）。PC が明細を直して版が変わると invalidated_at を刻み、
-- 客が新しい合計で確認し直したら新しい行ができる（履歴は残る）。
--
-- ⚠️ 時刻列に DB DEFAULT を置かない（本番 RDS は UTC・ローカルは JST。値はアプリが JST で書く）。
-- ⚠️ 消える側（counter_sessions）にだけぶら下がる作業記録なので ResetKeepListGuardTest では ephemeral。
-- ============================================================================

CREATE TABLE counter_detail_confirmations (
    id              UUID PRIMARY KEY,
    session_id      UUID        NOT NULL REFERENCES counter_sessions(id) ON DELETE CASCADE,
    device_id       UUID        NOT NULL,
    kind            VARCHAR(16) NOT NULL CHECK (kind IN ('SALE', 'PURCHASE')),
    confirmed_at    TIMESTAMP   NOT NULL,
    -- 客が見た明細の版と合計（金額は SlipTaxCalculator が出して detailsSync に控えた値のまま）
    confirmed_rev   VARCHAR(64) NOT NULL,
    confirmed_total BIGINT,
    -- 販売だけ署名を持つ。買取は NULL
    signature_png    BYTEA,
    signature_sha256 VARCHAR(64),
    signature_width  INTEGER,
    signature_height INTEGER,
    signature_points INTEGER,
    signature_strokes INTEGER,
    -- PC が閉じた（または営業日の終わりに自動で閉じた）
    closed_at       TIMESTAMP,
    closed_by       VARCHAR(100),
    closed_reason   VARCHAR(32),
    -- 明細が直されて、この確認が古くなった
    invalidated_at  TIMESTAMP,
    CONSTRAINT counter_detail_confirmations_sale_signed
        CHECK (kind <> 'SALE' OR signature_png IS NOT NULL),
    CONSTRAINT counter_detail_confirmations_closed_pair
        CHECK ((closed_at IS NULL) = (closed_reason IS NULL))
);

-- 有効（閉じておらず・古くなっていない）な確認は 1 受付に 1 行
CREATE UNIQUE INDEX uk_counter_detail_confirmations_active
    ON counter_detail_confirmations (session_id)
    WHERE closed_at IS NULL AND invalidated_at IS NULL;

CREATE INDEX idx_counter_detail_confirmations_session
    ON counter_detail_confirmations (session_id, confirmed_at DESC);
