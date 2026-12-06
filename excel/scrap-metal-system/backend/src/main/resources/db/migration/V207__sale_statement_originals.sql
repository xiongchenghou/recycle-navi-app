-- V207〔仮番・規則 A：main へ合流するときに main の最大 +1 へ振り直す〕
-- 売鉄記録 第 3 便 D: 買主の仕切書の原本（FAX の走査・写真・PDF）を仕切に付ける
--
-- 【なぜ】仕切書は紙（FAX）が正本だが、後で「この額はどの紙から来たか」を調べるとき（入金の食い違い・税務調査）に
--   紙の束を探さずに済むよう、走査した写しを仕切の横へ置く（大王 11-11 問答卡:「纸是正本・系统存扫描件为便利・
--   但按电子取引也能过的方式做＝存后不可改删・sha256・可检索」）。将来 PDF で届くようになっても作り直さない。
--
-- 【作り】
--   sale_statement_originals        … 原本 1 枚（1 ファイル）。中身は BYTEA（このリポジトリの画像は一律 DB・V73/V74 と同じ）。
--   sale_statement_original_slips   … その原本を取り込んだ時にその仕切に居た伝票。
--     仕切（日 × 買主）ではなく<b>伝票</b>へ結ぶ: 顧客統合・買主や日付の訂正で仕切の鍵が変わっても、原本は伝票に付いて行く
--     （sale_statements は鍵が日 × 買主なので統合で付け替えられない —— 同じ轍を踏まない）。
--     画面は「仕切の伝票のどれかに結ばれた原本」を見せる。
--   slip_id に FK を張らない: 伝票の物理削除の門を増やさない／消えた伝票の原本も証拠として残す（消す経路を作らない）。
--
-- 【書き換えられない】応用の約束ではなく DB で止める（V119・V198 と同じ流儀）:
--   ・原本の行は DELETE できない。中身・sha256・誰がいつ、は UPDATE できない。
--   ・できるのは「取り下げ」（retired_at / retired_by / retire_reason を<b>一度だけ</b>書く）。取り下げた行も残り、灰色で見せる。
--   ・差し替え＝新しい行（replaces_id が旧い行を指す）を足して旧い行を取り下げる。
--   ・結びの行は UPDATE も DELETE もできない。
--   TRUNCATE は止めない（正式運用のリセットは伝票ごと archive へ退避してから public を空にする・ResetKeepListGuardTest）。
--
-- 【時刻】DEFAULT CURRENT_TIMESTAMP は DB の時区（本番 RDS=UTC）なので使わない。応用側が JST で書く。
-- 【大きさ】1 枚 5MB まで（nginx の client_max_body_size 10M の下・base64 で約 6.7MB）。毎晩の DB バックアップに乗るので欲張らない。

CREATE TABLE sale_statement_originals (
    id             BIGSERIAL    PRIMARY KEY,
    file_name      VARCHAR(200),
    mime           VARCHAR(40)  NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'application/pdf')),
    byte_size      INTEGER      NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
    sha256         CHAR(64)     NOT NULL,
    content        BYTEA        NOT NULL,
    -- 一覧に出す小さい絵（画像だけ・前端が作る）。PDF は NULL
    thumb_mime     VARCHAR(40),
    thumb_bytes    BYTEA,
    created_at     TIMESTAMP    NOT NULL,
    created_by     VARCHAR(64),
    replaces_id    BIGINT       REFERENCES sale_statement_originals (id),
    retired_at     TIMESTAMP,
    retired_by     VARCHAR(64),
    retire_reason  VARCHAR(200),
    CONSTRAINT ck_sale_original_retire_whole CHECK (
        (retired_at IS NULL AND retired_by IS NULL AND retire_reason IS NULL)
        OR (retired_at IS NOT NULL AND retire_reason IS NOT NULL AND btrim(retire_reason) <> '')
    )
);

CREATE TABLE sale_statement_original_slips (
    original_id  BIGINT NOT NULL REFERENCES sale_statement_originals (id),
    slip_id      BIGINT NOT NULL,
    PRIMARY KEY (original_id, slip_id)
);
CREATE INDEX idx_sale_original_slips_slip ON sale_statement_original_slips (slip_id);

CREATE FUNCTION sale_statement_original_immutable() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'sale_statement_originals は削除できません。取り下げてください (id=%)', OLD.id;
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
       OR NEW.mime IS DISTINCT FROM OLD.mime
       OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
       OR NEW.sha256 IS DISTINCT FROM OLD.sha256
       OR NEW.content IS DISTINCT FROM OLD.content
       OR NEW.thumb_mime IS DISTINCT FROM OLD.thumb_mime
       OR NEW.thumb_bytes IS DISTINCT FROM OLD.thumb_bytes
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.replaces_id IS DISTINCT FROM OLD.replaces_id THEN
        RAISE EXCEPTION 'sale_statement_originals の中身は書き換えられません (id=%)', OLD.id;
    END IF;
    IF OLD.retired_at IS NOT NULL THEN
        RAISE EXCEPTION 'sale_statement_originals は取り下げ済みです。取り下げは一度だけです (id=%)', OLD.id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sale_statement_original_immutable BEFORE UPDATE OR DELETE ON sale_statement_originals
    FOR EACH ROW EXECUTE FUNCTION sale_statement_original_immutable();

CREATE FUNCTION sale_statement_original_slip_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'sale_statement_original_slips は書き換え・削除できません (original_id=%)', OLD.original_id;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sale_statement_original_slip_immutable BEFORE UPDATE OR DELETE ON sale_statement_original_slips
    FOR EACH ROW EXECUTE FUNCTION sale_statement_original_slip_immutable();
