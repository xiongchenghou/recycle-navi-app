-- V204（1.0 の指示で合流時に V204→V204 へ振替・規則 A：#1510 の V204・#1515 の V203 が先に main へ入った）
-- 売鉄記録の検収訂正（裁定 258〔仮番〕・大王 2026-11-10「你自己看着办吧，先上新吧，回头不行再改」・草稿 SJ3DKyWhvkspX2sf9KkXjX v6）
--
-- 【なぜ】売りは買主が量り直した重量・品名・単価で決まり、紙の伝票（当社の計量）とずれる。
--   これまで売鉄記録は見るだけで、直すには印刷取消→開単で直す→刷り直し（十数手）だった。
--   直した数は伝票そのものへ書く（売掛金・統計・税理士 CSV が同じ数を読むため）。そのうえで
--   「当社の計量」を別に一度だけ残し、どこを直したかを画面で示せるようにする。
--
-- 【4 つ】
--   slip_items.split_of_line_no … 「うち」の行（買主が別品名として抜いた分）が、どの行から抜いたか（同じ伝票の行番号）。
--                                  抜いた公斤は元の行の重量引（weight_deduction）に入っている（Excel と同じ書き方）。
--                                  開単の保存経路は知らない列なので、そちらで保存し直すと NULL に戻る（重量引は残る）。
--   sale_record_baselines       … 初めて訂正したときの明細（当社の計量）を 1 回だけ写す（INSERT … ON CONFLICT DO NOTHING・応用側は UPDATE しない）。
--   sale_record_checks          … 「確認済」の印（1 伝票 1 行）。修正するで行ごと消す（消した事実は slip_audit_logs に残る）。
--   sale_statements             … 買主の仕切書の合計（日 × 買主）。画面の合計と並べて差を出すためだけに使う。
--                                  customer_id に FK を張らない: 顧客統合・削除の門を増やさないため（参考の数字で、金の経路には入らない）。
--
-- 【誰が】*_by は login_code の文字列（FK を張らない・V44 の先例）。
-- 【時刻】DEFAULT CURRENT_TIMESTAMP は DB の時区（本番 RDS=UTC）なので使わない。応用側が JST で書く。

ALTER TABLE slip_items ADD COLUMN split_of_line_no INTEGER;
ALTER TABLE slip_items ADD CONSTRAINT slip_items_split_of_line_no_positive
    CHECK (split_of_line_no IS NULL OR (split_of_line_no >= 1 AND split_of_line_no <> line_no));

CREATE TABLE sale_record_baselines (
    slip_id      BIGINT        PRIMARY KEY REFERENCES slips (id),
    items_json   TEXT          NOT NULL,
    total_amount NUMERIC(14,0),
    tax_amount   NUMERIC(14,0),
    captured_at  TIMESTAMP     NOT NULL,
    captured_by  VARCHAR(64)
);

CREATE TABLE sale_record_checks (
    slip_id    BIGINT       PRIMARY KEY REFERENCES slips (id),
    checked_at TIMESTAMP    NOT NULL,
    checked_by VARCHAR(64)
);

CREATE TABLE sale_statements (
    transaction_date DATE          NOT NULL,
    customer_id      BIGINT        NOT NULL,
    statement_total  NUMERIC(14,0) NOT NULL,
    updated_at       TIMESTAMP     NOT NULL,
    updated_by       VARCHAR(64),
    PRIMARY KEY (transaction_date, customer_id)
);
