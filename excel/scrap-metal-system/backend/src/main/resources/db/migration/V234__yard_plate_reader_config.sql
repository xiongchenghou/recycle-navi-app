-- 「看车牌」・F8（来場カメラのナンバー読み取り）で使うモデルを、会社設定の画面で選べるようにする
-- （大王 2026-12-05 問答卡「先做开关，Vision 过关再放（推荐）」「照这版做（推荐）」）。
--
-- なぜ表に持つのか: 環境変数 YARD_READ_MODEL だと切り替えに .env の書き換えと再起動が要り、
-- 「今どれが動いているか」を画面から確かめられない。V92 id_document_ocr_provider と同じ「単一行 + CHECK」の型。
--
-- model が NULL ＝ 画面ではまだ誰も選んでいない → 設定ファイルの既定（app.yard.read.model＝YARD_READ_MODEL）のまま。
-- この移行を当てただけでは挙動は変わらない。
-- 選べる名前は DB の CHECK ではなくアプリが持つ（YardPlateReaderConfigService.CHOICES）——
-- Google Cloud Vision を後で足すときに移行を増やさないため（V107 と同じ判断）。
CREATE TABLE yard_plate_reader_config (
    id          INTEGER      PRIMARY KEY,
    model       VARCHAR(64),
    -- ⚠️ DB の DEFAULT を持たせない（本番 RDS は UTC・ローカル PG は JST）。値はアプリが JST で書く。
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(64),
    CONSTRAINT ck_yard_plate_reader_config_single CHECK (id = 1),
    CONSTRAINT ck_yard_plate_reader_config_touch  CHECK (
        (updated_at IS NULL AND updated_by IS NULL)
     OR (updated_at IS NOT NULL AND updated_by IS NOT NULL))
);

INSERT INTO yard_plate_reader_config (id, model, updated_at, updated_by)
VALUES (1, NULL, NULL, NULL);

COMMENT ON TABLE  yard_plate_reader_config IS '「看车牌」・F8 のナンバー読み取りモデルの選択。単一行。再起動なしで切り替わる';
COMMENT ON COLUMN yard_plate_reader_config.model      IS 'claude-haiku-5-5 / claude-sonnet-5-5 など。NULL = 設定ファイルの既定（YARD_READ_MODEL）';
COMMENT ON COLUMN yard_plate_reader_config.updated_at IS '最後に切り替えた時刻（JST・アプリが書く）。NULL = 初期値のまま';
COMMENT ON COLUMN yard_plate_reader_config.updated_by IS '最後に切り替えた操作員の login_code。氏名などの個人情報は入れない';
