-- 外場上線前の 4 件（大王 2026-10-18 問答卡で全選・内場草稿 v1 同日点頭）。仮番号（規則 A: 合流の瞬間に main の最大 +1）。
-- 既存の表・既存の応答の形は変えない（配布済みの PC／外場の閉じた解読器が落ちないよう、新しい事実は新しい表と新しい口だけで出す）。

-- ① 外場メモ: 外場が書き、内場は読むだけ。伝票には刷らない・内場の備考へも写さない。1 作業 1 行・最後に書いた値が残る。
CREATE TABLE shared_work_field_remarks (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id),
 remark_text TEXT NOT NULL CHECK(char_length(remark_text) <= 500),
 version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
 updated_actor_kind TEXT NOT NULL CHECK(updated_actor_kind='FIELD_TERMINAL'),
 updated_actor_id_text TEXT NOT NULL, updated_device_key TEXT NOT NULL,
 updated_at_ms BIGINT NOT NULL CHECK(updated_at_ms BETWEEN 0 AND 9007199254740991),
 FOREIGN KEY(updated_actor_kind,updated_actor_id_text,updated_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);

-- ② 内場→外場「戻す」。同じ作業を何度でも戻せるので行は積む。開いている（終わっていない）戻しは 1 作業に 1 本だけ。
--    終わり方: RESENT＝外場が送り直した / CANCELLED＝内場が「戻すを取り消す」 / PRINTED＝戻したまま内場が印刷した。
CREATE TABLE shared_work_field_returns (
 return_id UUID PRIMARY KEY,
 work_id UUID NOT NULL REFERENCES shared_works(id),
 returned_seq BIGINT NOT NULL CHECK(returned_seq BETWEEN 1 AND 9007199254740991),
 returned_actor_kind TEXT NOT NULL CHECK(returned_actor_kind='STAFF'),
 returned_actor_id_text TEXT NOT NULL, returned_device_key TEXT NOT NULL,
 returned_at_ms BIGINT NOT NULL CHECK(returned_at_ms BETWEEN 0 AND 9007199254740991),
 ended_kind TEXT CHECK(ended_kind IN ('RESENT','CANCELLED','PRINTED')),
 ended_seq BIGINT CHECK(ended_seq IS NULL OR ended_seq BETWEEN 1 AND 9007199254740991),
 ended_at_ms BIGINT CHECK(ended_at_ms IS NULL OR ended_at_ms BETWEEN 0 AND 9007199254740991),
 CHECK((ended_kind IS NULL AND ended_seq IS NULL AND ended_at_ms IS NULL) OR (ended_kind IS NOT NULL AND ended_seq IS NOT NULL AND ended_at_ms IS NOT NULL)),
 FOREIGN KEY(returned_actor_kind,returned_actor_id_text,returned_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);
CREATE UNIQUE INDEX uk_sw_field_return_open ON shared_work_field_returns(work_id) WHERE ended_kind IS NULL;
CREATE INDEX idx_sw_field_return_work ON shared_work_field_returns(work_id,returned_at_ms);

-- ③ 内場の初回印刷で外場の作業を閉じる（lifecycle='final'）。どの伝票になったかの写し。
--    slips への外部キーは張らない（テスト伝票の掃除で伝票を消す手順を止めないため）。番号は印刷した時点の写し。
CREATE TABLE shared_work_print_finals (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id),
 slip_id BIGINT NOT NULL CHECK(slip_id BETWEEN 1 AND 9007199254740991),
 slip_no BIGINT CHECK(slip_no IS NULL OR slip_no BETWEEN 0 AND 9007199254740991),
 finalized_seq BIGINT NOT NULL CHECK(finalized_seq BETWEEN 1 AND 9007199254740991),
 actor_kind TEXT NOT NULL CHECK(actor_kind='STAFF'), actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL,
 printed_at_ms BIGINT NOT NULL CHECK(printed_at_ms BETWEEN 0 AND 9007199254740991),
 FOREIGN KEY(actor_kind,actor_id_text,device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);

-- ④ 按日期の履歴を引くための索引（call_date は既にある列）。
CREATE INDEX IF NOT EXISTS idx_shared_works_call_date ON shared_works(call_date,call_number);

-- ⑤ 内場の 3 操作は監査の要求行（kind='producer'）を残す（mutations / events が requests へ外部キーを持つため・admin-end と同じ形）。
--    V147 が作った producer の action 制約を 1 本だけ見つけて広げる。V134 の元の制約は V147 で既に外れている。
DO $$
DECLARE item record; matched integer := 0;
BEGIN
  FOR item IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='shared_work_requests'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%markFieldPartCompleted%'
      AND pg_get_constraintdef(oid) LIKE '%amendPlate%'
  LOOP
    EXECUTE format('ALTER TABLE shared_work_requests DROP CONSTRAINT %I',item.conname);
    matched := matched+1;
  END LOOP;
  IF matched<>1 THEN RAISE EXCEPTION 'Expected exactly one producer action constraint, found %',matched; END IF;
  ALTER TABLE shared_work_requests ADD CONSTRAINT sw_request_producer_actions_launch CHECK(
    kind<>'producer' OR (wire_version='field-producer/1' AND digest_version='sw-digest/2'
      AND action IN ('completeReading','correctReading','removeReading','removeLine',
        'markFieldPartCompleted','reopenFieldPartOnNewGoods','discardWork','amendPlate',
        'staffReturnToField','staffCancelReturn','staffMarkPrinted')));
END $$;
