-- V133: 一時計量票（仮番号・規則 A。合流の瞬間に main の最大 +1 へ振り直す）
--
-- 大王 2026-10-05（Q-20261005-04）: 開単頁に品目が 1 行でもあれば、客・車号・証件・支払方法が空でも
-- 「正式な伝票ではない」計量の紙を出したい。正式伝票の番号は消費せず、後で客が戻ったら正式に開単する。
--
-- 設計判断（V18 slip_drafts と同じ理由）: slips に混ぜない。slips は全社共通の事実表で、
-- 読む mapper/service が 30 個ある（集計・税理士報告・欠番監視・現金出納・法定台帳・在庫・売掛金…）。
-- 「まだ存在しない伝票」をそこへ置くと、全ての読者に除外を覚えさせる契約になり、いずれ必ず漏れる。
-- だから別表・別の番号の序列にする。正式番号 slip_no_seq には一切触らない。
--
-- 紙に出るのは草稿 v3.1（第 10 版）どおり: 品名・正味・単価・金額、全行に単価があるときだけ税額と合計。
-- 正味・金額・税・合計はサーバーが正式伝票と同じ実装（SlipLineCalculator）で出して payload_json に凍結し、
-- 再印刷は凍結内容から描く（再計算しない）。単価の空（null）と 0 は別物（空があれば税額・合計は出さない）。

CREATE SEQUENCE temp_slip_no_seq START WITH 1 INCREMENT BY 1 MINVALUE 1;

CREATE TABLE temp_weigh_slips (
    id                     BIGSERIAL PRIMARY KEY,
    -- 紙の「受付No 仮No. 0042」。独立の序列から取る（跳び番は許す。法定番号ではない）
    temp_no                INT          NOT NULL UNIQUE,
    -- 二重押し・再送で 2 枚目の番号と紙を作らない（同じ鍵の再送は元の行を返す）
    client_request_id      UUID         NOT NULL UNIQUE,
    -- 同じ鍵なのに中身が違う再送を見分ける（黙って古い紙を返さず 409）
    request_digest         VARCHAR(64)  NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
    status                 VARCHAR(12)  NOT NULL CHECK (status IN ('ISSUED', 'CONVERTED', 'VOID')),
    slip_type              VARCHAR(10)  NOT NULL CHECK (slip_type IN ('PURCHASE', 'SALE')),
    -- 打印時点の冻結内容（型付きで検証済みの項目だけ）
    payload_json           JSONB        NOT NULL,
    -- 一覧用の非正規化列（JSON を開かずに描く）
    item_summary           VARCHAR(200) NOT NULL,
    -- 正味の合計(kg)。1 行ごとの正味は 0 より大きいことをアプリが保証する
    total_weight           NUMERIC(12,2) NOT NULL CHECK (total_weight > 0),
    -- 填めなかったときは NULL（空文字にしない）
    customer_name_snapshot VARCHAR(100),
    plate_no_snapshot      VARCHAR(20),
    operator_id            BIGINT       NOT NULL,
    operator_name          VARCHAR(100) NOT NULL,
    -- 時刻列は DB DEFAULT を持たない（本番 RDS は UTC・アプリは JST。値はアプリが JST で書く）
    issued_at              TIMESTAMP    NOT NULL,
    print_count            INT          NOT NULL DEFAULT 0 CHECK (print_count >= 0),
    last_printed_at        TIMESTAMP,
    -- 正式伝票との関連。外部キーは張らない（slips は上線リセットで消える側。V80 と同じ作法）
    converted_slip_id      BIGINT UNIQUE,
    converted_at           TIMESTAMP,
    converted_by           VARCHAR(100),
    convert_source         VARCHAR(12) CHECK (convert_source IN ('AUTO_LINK', 'MANUAL')),
    voided_at              TIMESTAMP,
    voided_by              VARCHAR(100),
    void_reason            VARCHAR(200),
    -- 転記済みの 4 項目は「全部ある」か「全部無い」かのどちらか。部分的に埋まった行を作らせない
    CONSTRAINT ck_temp_weigh_converted_group CHECK (
        (converted_slip_id IS NULL) = (converted_at IS NULL)
        AND (converted_slip_id IS NULL) = (converted_by IS NULL)
        AND (converted_slip_id IS NULL) = (convert_source IS NULL)),
    CONSTRAINT ck_temp_weigh_converted_status CHECK ((status = 'CONVERTED') = (converted_slip_id IS NOT NULL)),
    CONSTRAINT ck_temp_weigh_void_group CHECK (
        (voided_at IS NULL) = (voided_by IS NULL)
        AND (voided_at IS NULL) = (void_reason IS NULL)),
    CONSTRAINT ck_temp_weigh_void_status CHECK ((status = 'VOID') = (voided_at IS NOT NULL))
);

-- 一覧: 状態で絞って新しい順
CREATE INDEX idx_temp_weigh_status_issued ON temp_weigh_slips (status, issued_at DESC);

COMMENT ON TABLE temp_weigh_slips IS '一時計量票（正式伝票ではない・正式番号を消費しない）。slips へは混ぜない（V18 と同じ設計判断）';
