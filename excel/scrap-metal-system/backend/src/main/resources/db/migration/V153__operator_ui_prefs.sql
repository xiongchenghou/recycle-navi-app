-- V153（規則 A の仮番号。main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 操作員ごとの画面の好み（商品選択の外観・模板・取引履歴の列順など）をアカウントに持たせる通用の表。
--
-- 【なぜ要るか】
--   これまで好みは「その端末・そのブラウザの localStorage」にあり、別の PC・別のブラウザでは消えていた。
--   アカウントに載せれば、どこで開いても同じ画面になる。
--
-- 【形】
--   ・追加だけの表。既存の表・列・制約は 1 つも変えない。
--   ・(operator_id, pref_key) が主キー。value は JSON object だけ（jsonb_typeof で守る）。サイズ上限は応用側で 16KB。
--   ・operator_id に外部キーを付けない（このシステムは operators への外部キーを 1 本も持たない）。
--     操作員を物理削除するときは OperatorDeletionService が一緒に消す。
--   ・updated_at は応用側で JST を明示して書く（DEFAULT CURRENT_TIMESTAMP は DB の時区に依る）。
--   ・どの key を受けるかは応用側の白名単（UiPrefsService）。表は key の形（英小文字始まり）だけ守る。

CREATE TABLE operator_ui_prefs (
    operator_id BIGINT       NOT NULL,
    pref_key    VARCHAR(64)  NOT NULL,
    value       JSONB        NOT NULL,
    updated_at  TIMESTAMP    NOT NULL,
    PRIMARY KEY (operator_id, pref_key),
    CONSTRAINT chk_operator_ui_prefs_key CHECK (pref_key ~ '^[a-z][A-Za-z0-9.]{1,63}$'),
    CONSTRAINT chk_operator_ui_prefs_object CHECK (jsonb_typeof(value) = 'object')
);

COMMENT ON TABLE operator_ui_prefs IS '操作員ごとの画面の好み（key/value=JSON object）。外部キーなし。削除は OperatorDeletionService';
