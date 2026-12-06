-- 身分証 OCR のエンジンを設定で選べるようにする（大王裁定 2026-09-14）。
--
-- なぜ表に持つのか: 環境変数だと切り替えに再起動が要り、
-- 「今どちらが動いているか」を画面から確かめられない。
-- V84 scanner_agent_config と同じ「単一行 + CHECK」の型を踏襲する。
--
-- 既定は現行と同じ anthropic —— この移行を当てただけでは挙動が変わらない。
--
-- ⚠️ 版番号の経緯: 当初 V91 として書いたが、2026-09-14 に取号して push しなかった間に
-- codex/excel-web-sync-20260913 が V91 を先に push したため V92 へ振り替えた。
-- V91 はこのリポジトリには無い（移行表に予約者を明記してある）。
CREATE TABLE id_document_ocr_provider (
    id          INTEGER      PRIMARY KEY,
    provider    VARCHAR(32)  NOT NULL DEFAULT 'anthropic',
    -- ⚠️ DB の DEFAULT を持たせない。本番 RDS は UTC・ローカル PG は JST なので、
    --    DB 側で時刻を作ると環境ごとに 9 時間ずれた値が同じ列に同居する。
    --    値を入れるのは切り替えを実行したアプリ側（JST を明示的に書く）。
    --    NULL = 「初期値のまま、まだ誰も切り替えていない」——
    --    移行が流れた瞬間を「人が切り替えた時刻」として記録するほうが嘘になる。
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(64),
    CONSTRAINT ck_id_doc_ocr_provider_single CHECK (id = 1),
    CONSTRAINT ck_id_doc_ocr_provider_name   CHECK (provider IN ('anthropic', 'google')),
    -- 切り替えたなら「誰が・いつ」は対で残る。片方だけは許さない
    CONSTRAINT ck_id_doc_ocr_provider_touch  CHECK (
        (updated_at IS NULL AND updated_by IS NULL)
     OR (updated_at IS NOT NULL AND updated_by IS NOT NULL))
);

INSERT INTO id_document_ocr_provider (id, provider, updated_at, updated_by)
VALUES (1, 'anthropic', NULL, NULL);

COMMENT ON TABLE  id_document_ocr_provider IS '身分証 OCR エンジンの選択。単一行。再起動なしで切り替わる';
COMMENT ON COLUMN id_document_ocr_provider.provider   IS 'anthropic = Claude（既定）／google = Cloud Vision。増やすときは CHECK も直す';
COMMENT ON COLUMN id_document_ocr_provider.updated_at IS '最後に切り替えた時刻（JST・アプリが書く）。NULL = 初期値のまま';
COMMENT ON COLUMN id_document_ocr_provider.updated_by IS '最後に切り替えた操作員の login_code。氏名などの個人情報は入れない';
