-- V208〔仮番・規則 A：main へ合流するときに main の最大 +1 へ振り直す〕
-- 売鉄記録 第 3 便 A: 売上明細書（買主用・社内用）の版の写し
--
-- 【なぜ】確定した仕切（日 × 買主）を 1 枚の紙にして渡す・綴じる（大王 11-11 承認の草稿 9DNZzCg4mJ3kcT26gh5TJy）。
--   後で「あの時どの数字の紙を出したか」を答えられるよう、<b>確定した数字で初めて出した時に中身を写して版にする</b>。
--   同じ中身のまま刷り直せば同じ版の写しから出し、直してもう一度確定すれば次の版（第 2 版・訂正）になる。
--   確定前に刷った紙（角に「未確定」）は写しを作らない・版も付けない。
--   この紙は請求書ではない（裁定 261: 請求書を作らず・錠しない）。この表のどの行も伝票を直せなくしない。
--
-- 【作り】
--   sale_statement_documents        … 版 1 つ。snapshot_json に買主へ見せる中身（明細・税・合計）と、その時の自社の名前・登録番号・
--                                      仕切書の合計を写す。content_sha256 は「買主へ見せる中身」だけの指紋（刷り直しか次の版かを決める）。
--   sale_statement_document_slips   … その版を作った時にその仕切に居た伝票。
--     仕切（日 × 買主）ではなく<b>伝票</b>へ結ぶ（V207 の原本と同じ理由: 顧客統合・買主や日付の訂正で仕切の鍵が変わっても付いて行く）。
--   slip_id に FK を張らない: 伝票の物理削除の門を増やさない／消えた伝票の版も出した紙の控えとして残す。
--
-- 【書き換えられない】応用の約束ではなく DB で止める（V119・V198・V207 と同じ流儀）: 版の行も結びの行も UPDATE・DELETE できない。
--   TRUNCATE は止めない（正式運用のリセットは伝票ごと archive へ退避してから public を空にする・ResetKeepListGuardTest）。
--
-- 【時刻】DEFAULT CURRENT_TIMESTAMP は DB の時区（本番 RDS=UTC）なので使わない。応用側が JST で書く。

CREATE TABLE sale_statement_documents (
    id                BIGSERIAL     PRIMARY KEY,
    version           INTEGER       NOT NULL CHECK (version >= 1),
    transaction_date  DATE          NOT NULL,
    customer_id       BIGINT,
    customer_name     VARCHAR(200)  NOT NULL,
    total_amount      NUMERIC(14,0) NOT NULL,
    content_sha256    CHAR(64)      NOT NULL,
    snapshot_json     TEXT          NOT NULL,
    created_at        TIMESTAMP     NOT NULL,
    created_by        VARCHAR(64)
);

CREATE TABLE sale_statement_document_slips (
    document_id  BIGINT NOT NULL REFERENCES sale_statement_documents (id),
    slip_id      BIGINT NOT NULL,
    PRIMARY KEY (document_id, slip_id)
);
CREATE INDEX idx_sale_document_slips_slip ON sale_statement_document_slips (slip_id);

CREATE FUNCTION sale_statement_document_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'sale_statement_documents は書き換え・削除できません。直したら次の版を出してください (id=%)', OLD.id;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sale_statement_document_immutable BEFORE UPDATE OR DELETE ON sale_statement_documents
    FOR EACH ROW EXECUTE FUNCTION sale_statement_document_immutable();

CREATE FUNCTION sale_statement_document_slip_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'sale_statement_document_slips は書き換え・削除できません (document_id=%)', OLD.document_id;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sale_statement_document_slip_immutable BEFORE UPDATE OR DELETE ON sale_statement_document_slips
    FOR EACH ROW EXECUTE FUNCTION sale_statement_document_slip_immutable();
