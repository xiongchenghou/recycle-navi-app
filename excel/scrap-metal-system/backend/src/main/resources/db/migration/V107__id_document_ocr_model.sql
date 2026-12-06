-- V107: 身分証 OCR の<b>モデル</b>も画面から選べるようにする（2026-09-18）
--
-- 大王裁定 2026-09-18:
--   「claude opus を既定に設定してよい。ただし費用を抑えるため、
--     いつでも他のモデルや他社の API へ切り替えられるよう柔軟にしておくこと」
--
-- V92 で<b>エンジン</b>（anthropic / google）は画面から切り替わるようになったが、
-- <b>モデル</b>は `app.id-document.ocr.model`（env `ID_DOC_OCR_MODEL`）にしか無く、
-- 変えるには配布と再起動が要った。実際の運用では「今日は安いモデルで回す」が
-- 起きうるので、エンジンと同じ所に置く。
--
-- ⚠️ **CHECK を付けない。** エンジン名（2 つ・滅多に増えない）と違い、モデル名は
--    提供側の都合で増減する。CHECK にすると<b>モデルを 1 つ足すたびに移行が要る</b> ——
--    「柔軟に」という裁定と正面から衝突する。
--    代わりに、選べる一覧はアプリ側（`AnthropicIdDocumentOcrClient.KNOWN_MODELS`）が持ち、
--    画面はそこからしか選ばせない。知らない値が入っていたら既定へ退がってログに残す。
--    つまり<b>打ち間違いは画面からは入らない</b>し、入っていても読み取りは止まらない。
--
-- NULL = 「まだ誰も選んでいない」＝ 設定ファイルの既定（claude-opus-5）を使う。
-- 空文字と NULL を混ぜないため、空文字は入れない（下の CHECK）。

ALTER TABLE id_document_ocr_provider ADD COLUMN model VARCHAR(64);

ALTER TABLE id_document_ocr_provider ADD CONSTRAINT ck_id_doc_ocr_model_not_blank
    CHECK (model IS NULL OR length(btrim(model)) > 0);

COMMENT ON COLUMN id_document_ocr_provider.model IS
    'エンジンの中でどのモデルを使うか（例: claude-opus-5）。NULL = 設定ファイルの既定。'
    ' 選べる一覧はアプリが持つ（CHECK を付けるとモデルを足すたびに移行が要るため）';
