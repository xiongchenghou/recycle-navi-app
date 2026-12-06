-- Temporary number for this isolated batch; 1.0 assigns the release number.
-- Extend the installed producer CHECK only. Preserve old requests and V134.
DO $$
DECLARE item record; matched integer := 0;
BEGIN
  FOR item IN
    SELECT conname FROM pg_constraint
    WHERE conrelid='shared_work_requests'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%markFieldPartCompleted%'
      AND pg_get_constraintdef(oid) LIKE '%reopenFieldPartOnNewGoods%'
  LOOP
    EXECUTE format('ALTER TABLE shared_work_requests DROP CONSTRAINT %I',item.conname);
    matched := matched+1;
  END LOOP;
  IF matched<>1 THEN RAISE EXCEPTION 'Expected exactly one producer action constraint, found %',matched; END IF;
  ALTER TABLE shared_work_requests ADD CONSTRAINT sw_request_producer_actions_discard CHECK(
    kind<>'producer' OR (wire_version='field-producer/1' AND digest_version='sw-digest/2'
      AND action IN ('completeReading','correctReading','removeReading','removeLine',
        'markFieldPartCompleted','reopenFieldPartOnNewGoods','discardWork','amendPlate')));
  -- amendPlate is allowed here only so a later batch needs no third migration; the codec still rejects it (not implemented).
END $$;

-- Do NOT mark existing arrivals as deletable: their legacy PC TAB history is unknowable.
ALTER TABLE shared_works ADD COLUMN discard_protocol_version SMALLINT
 CHECK(discard_protocol_version IS NULL OR discard_protocol_version=1);
ALTER TABLE shared_works ALTER COLUMN discard_protocol_version SET DEFAULT 1;

-- PC browser TAB creation is a trusted, irreversible fact even before a formal order ID exists.
CREATE TABLE shared_work_pc_tab_registrations (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id),
 actor_kind TEXT NOT NULL CHECK(actor_kind='STAFF'), actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL,
 client_session_key TEXT NOT NULL CHECK(octet_length(client_session_key) BETWEEN 1 AND 128),
 cursor_epoch BIGINT NOT NULL CHECK(cursor_epoch BETWEEN 1 AND 9007199254740991),
 cursor_seq BIGINT NOT NULL CHECK(cursor_seq BETWEEN 1 AND 9007199254740991),
 registered_at_ms BIGINT NOT NULL CHECK(registered_at_ms BETWEEN 0 AND 9007199254740991),
 FOREIGN KEY(actor_kind,actor_id_text,device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);
