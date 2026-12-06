-- OCR 端末の音声案内を頁（声の句）ごとに入れたり切ったりする（大王 2026-10-18「可以配置哪一页出配音，哪一页不出…要后台可以自由设置」・
-- 2026-10-19 草稿 v1 承認）。1 行 = 1 句。日本語・英語は 1 本の開関で両方に効く（言語の列は持たない）。
-- 🔴 行が無い句は「オン」。既定は全部オン（設定したことの無い店がある日突然黙らないように）・
--    後から句を足しても、この表に何も書かずにオンで始まる。
-- cue は前端の句の名前（p03 / p10_check / takeBack …）。名前の一覧は前端が持つ（声の実体が前端に在るため）。
-- ⚠️ updated_at に DB DEFAULT を置かない（RDS は UTC。アプリが JST を書く）。
-- reset では残す（KEEP）：管理者が決めた設定なので。
CREATE TABLE counter_voice_cue_settings (
    cue         VARCHAR(40)  PRIMARY KEY CHECK (cue ~ '^[A-Za-z0-9_]{1,40}$'),
    enabled     BOOLEAN      NOT NULL,
    updated_at  TIMESTAMP,
    updated_by  VARCHAR(50)
);
