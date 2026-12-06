-- V148（規則 A の仮番号・#744 合流後に V146 から振り直し。main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 顧客を消したら、誰が・いつ・どこから・誰を消したかを残す（大王 2026-10-10 P0 ⑤「删除不禁止但记操作者」・A 案）。
--
-- 【なぜ要るか】
--   顧客の削除（ADMIN・DELETE /customers/{id}）は止めない。だが今は消した痕跡がサーバのログ 1 行しか無く、
--   顧客の行と一緒に身分証の写し・監査行も ON DELETE CASCADE で消える。「誰がいつ誰を消したか」を DB に残す。
--
-- 【形】
--   ・追加だけの表。既存の表・列・制約は 1 つも変えない。
--   ・customer_id に外部キーを付けない —— 付けると顧客を消した瞬間に控えも消える（それでは意味が無い）。
--   ・控えるのは顧客 ID・氏名・車号・区分と、操作員・時刻・IP だけ（A 案。住所・電話・証件は控えない）。
--   ・削除と同じトランザクションで書く（CustomerService.delete）。
--   ・deleted_at は応用側で JST を明示して書く（DEFAULT CURRENT_TIMESTAMP は DB の時区に依る）。
--   ・控えの列は TEXT —— 長さ制限で INSERT が落ちると削除ごと巻き戻る（控えのせいで業務を止めない）。

CREATE TABLE customer_deletion_audit (
    id            BIGSERIAL PRIMARY KEY,
    customer_id   BIGINT       NOT NULL,
    customer_name TEXT,
    plate_no      TEXT,
    customer_kind TEXT,
    operator_id   BIGINT,
    operator_name TEXT,
    client_ip     TEXT,
    deleted_at    TIMESTAMP    NOT NULL
);

CREATE INDEX idx_customer_deletion_audit_customer ON customer_deletion_audit (customer_id);
CREATE INDEX idx_customer_deletion_audit_deleted_at ON customer_deletion_audit (deleted_at);

COMMENT ON TABLE customer_deletion_audit IS '顧客削除の控え（誰が・いつ・どこから・誰を）。外部キーなし・追加のみ（大王 2026-10-10 P0 ⑤）';
