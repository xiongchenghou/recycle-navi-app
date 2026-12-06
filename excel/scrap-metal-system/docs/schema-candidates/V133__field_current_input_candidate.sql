-- SOURCE PROPOSAL ONLY: NEVER AUTOMATICALLY EXECUTE OR RESERVE V133.
-- Current assembly base: 49cc8ce5728270238d797f684626e883596cf154 (current immutable V132 transaction profile).
-- FIELD source: e4a5fae4e9889ef18be048541725bf596ac17bc9; original candidate header described an older base.
-- V133 is a Rule A temporary label, already used by other LOCAL candidates.
-- Root + independent review + exclusive synthetic runtime lease required before any DDL.
-- Raw/metadata JSON is escaped TEXT, never jsonb: preserve scalar Unicode including
-- escaped NUL and absent/empty values. Strict application codecs validate shapes.

ALTER TABLE counter_shifts ADD COLUMN purpose TEXT NOT NULL DEFAULT 'OCR';
ALTER TABLE counter_shifts ADD CONSTRAINT ck_counter_shift_purpose CHECK (purpose IN ('OCR','FIELD'));
ALTER TABLE counter_shifts ADD CONSTRAINT uk_counter_shift_id_purpose UNIQUE(id,purpose);
-- uk_counter_shift_open_code stays unchanged: ACTIVE codes cannot cross purposes.
DROP INDEX uk_counter_shift_open_live;
DROP INDEX uk_counter_shift_open_test;
CREATE UNIQUE INDEX uk_counter_shift_open_live ON counter_shifts(purpose,mode) WHERE closed_at IS NULL AND mode='LIVE';
CREATE UNIQUE INDEX uk_counter_shift_open_test ON counter_shifts(purpose,opened_by_operator_id) WHERE closed_at IS NULL AND mode='TEST';

CREATE TABLE field_terminals (
 id UUID PRIMARY KEY, shift_id UUID NOT NULL, shift_purpose TEXT NOT NULL DEFAULT 'FIELD' CHECK(shift_purpose='FIELD'),
 qualification_id UUID NOT NULL UNIQUE, device_key TEXT NOT NULL UNIQUE,
 credential_revision BIGINT NOT NULL CHECK(credential_revision BETWEEN 1 AND 9007199254740991),
 credential_lookup CHAR(64) NOT NULL UNIQUE CHECK(credential_lookup::text ~ '^[0-9a-f]{64}$'),
 credential_salt BYTEA NOT NULL CHECK(octet_length(credential_salt)=32),
 credential_verifier CHAR(64) NOT NULL CHECK(credential_verifier::text ~ '^[0-9a-f]{64}$'),
 terminal_label TEXT NOT NULL CHECK(octet_length(terminal_label) BETWEEN 1 AND 64),
 status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
 issued_at_ms BIGINT NOT NULL CHECK(issued_at_ms BETWEEN 0 AND 9007199254740991),
 revoked_at_ms BIGINT, revoked_reason TEXT,
 CHECK(octet_length(device_key) BETWEEN 1 AND 128),
 CHECK((status='ACTIVE' AND revoked_at_ms IS NULL AND revoked_reason IS NULL) OR
       (status='REVOKED' AND revoked_at_ms IS NOT NULL AND revoked_at_ms BETWEEN issued_at_ms AND 9007199254740991 AND revoked_reason IS NOT NULL)),
 UNIQUE(id,device_key,shift_id), FOREIGN KEY(shift_id,shift_purpose) REFERENCES counter_shifts(id,purpose)
);

CREATE TABLE sw_principals (
 actor_kind TEXT NOT NULL CHECK(actor_kind IN ('STAFF','FIELD_TERMINAL')), actor_id_text TEXT NOT NULL,
 staff_id_snapshot BIGINT, staff_live_id BIGINT REFERENCES operators(id) ON DELETE SET NULL,
 terminal_id UUID REFERENCES field_terminals(id),
 PRIMARY KEY(actor_kind,actor_id_text),
 CHECK((actor_kind='STAFF' AND staff_id_snapshot IS NOT NULL AND actor_id_text=staff_id_snapshot::text AND terminal_id IS NULL)
    OR (actor_kind='FIELD_TERMINAL' AND staff_id_snapshot IS NULL AND staff_live_id IS NULL AND terminal_id IS NOT NULL AND actor_id_text=terminal_id::text)),
 CHECK(staff_live_id IS NULL OR (staff_id_snapshot IS NOT NULL AND staff_live_id=staff_id_snapshot))
);
CREATE TABLE sw_device_bindings (
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL,
 field_terminal_id UUID, shift_id UUID NOT NULL, shift_purpose TEXT NOT NULL DEFAULT 'FIELD' CHECK(shift_purpose='FIELD'),
 created_at_ms BIGINT NOT NULL CHECK(created_at_ms BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(actor_kind,actor_id_text,device_key),
 FOREIGN KEY(actor_kind,actor_id_text) REFERENCES sw_principals(actor_kind,actor_id_text),
 FOREIGN KEY(field_terminal_id,device_key,shift_id) REFERENCES field_terminals(id,device_key,shift_id),
 FOREIGN KEY(shift_id,shift_purpose) REFERENCES counter_shifts(id,purpose),
 CHECK(octet_length(device_key) BETWEEN 1 AND 128),
 CHECK((actor_kind='FIELD_TERMINAL' AND field_terminal_id IS NOT NULL AND actor_id_text=field_terminal_id::text)
    OR (actor_kind='STAFF' AND field_terminal_id IS NULL))
);

CREATE TABLE shared_work_call_counters (
 call_date DATE PRIMARY KEY, last_number BIGINT NOT NULL CHECK(last_number BETWEEN 1 AND 9007199254740991)
);
CREATE TABLE shared_works (
 id UUID PRIMARY KEY, scope_shift_id UUID NOT NULL, shift_purpose TEXT NOT NULL DEFAULT 'FIELD' CHECK(shift_purpose='FIELD'),
 call_date DATE NOT NULL, call_number BIGINT NOT NULL CHECK(call_number BETWEEN 1 AND 9007199254740991),
 epoch BIGINT NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991), seq BIGINT NOT NULL CHECK(seq BETWEEN 1 AND 9007199254740991),
 lifecycle TEXT NOT NULL CHECK(lifecycle IN ('open','reviewing','final')),
 metadata_json_text TEXT NOT NULL CHECK(octet_length(metadata_json_text)<=262144),
 events_retained_from_seq BIGINT NOT NULL CHECK(events_retained_from_seq BETWEEN 0 AND 9007199254740991),
 producer_checkpoint_seen BOOLEAN NOT NULL DEFAULT FALSE,
 created_actor_kind TEXT NOT NULL, created_actor_id_text TEXT NOT NULL, created_device_key TEXT NOT NULL, created_request_id TEXT NOT NULL,
 created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL,
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991 AND updated_at_ms BETWEEN created_at_ms AND 9007199254740991),
 CHECK(events_retained_from_seq<=seq), UNIQUE(call_date,call_number),
 FOREIGN KEY(scope_shift_id,shift_purpose) REFERENCES counter_shifts(id,purpose),
 FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);

CREATE TABLE shared_work_lines (
 work_id UUID NOT NULL REFERENCES shared_works(id), line_id TEXT NOT NULL,
 version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991), fence BIGINT NOT NULL CHECK(fence BETWEEN 1 AND 9007199254740991),
 lease_actor_kind TEXT, lease_actor_id_text TEXT, lease_device_key TEXT, lease_holder_ref TEXT, lease_expires_at_ms BIGINT,
 created_seq BIGINT NOT NULL CHECK(created_seq BETWEEN 1 AND 9007199254740991), deleted_seq BIGINT,
 created_actor_kind TEXT NOT NULL, created_actor_id_text TEXT NOT NULL, created_device_key TEXT NOT NULL, created_request_id TEXT NOT NULL,
 created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,line_id), UNIQUE(work_id,line_id,version),
 CHECK(octet_length(line_id) BETWEEN 1 AND 128), CHECK(deleted_seq IS NULL OR deleted_seq BETWEEN created_seq AND 9007199254740991),
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991 AND updated_at_ms BETWEEN created_at_ms AND 9007199254740991),
 CHECK((lease_actor_kind IS NULL AND lease_actor_id_text IS NULL AND lease_device_key IS NULL AND lease_holder_ref IS NULL AND lease_expires_at_ms IS NULL)
    OR (lease_actor_kind IS NOT NULL AND lease_actor_id_text IS NOT NULL AND lease_device_key IS NOT NULL AND lease_holder_ref IS NOT NULL AND lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms BETWEEN 0 AND 9007199254740991)),
 FOREIGN KEY(lease_actor_kind,lease_actor_id_text,lease_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key),
 FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);
CREATE TABLE shared_work_readings (
 work_id UUID NOT NULL, reading_id TEXT NOT NULL, line_id TEXT NOT NULL,
 inputs_json_text TEXT NOT NULL CHECK(octet_length(inputs_json_text)<=262144), source TEXT NOT NULL CHECK(source IN ('small','truck')),
 recorded_value DOUBLE PRECISION, recorded_unit_code TEXT, recorded_source TEXT,
 current_source_version BIGINT, created_seq BIGINT NOT NULL, deleted_seq BIGINT,
 created_actor_kind TEXT NOT NULL, created_actor_id_text TEXT NOT NULL, created_device_key TEXT NOT NULL, created_request_id TEXT NOT NULL,
 created_at_ms BIGINT NOT NULL, updated_at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,reading_id), FOREIGN KEY(work_id,line_id) REFERENCES shared_work_lines(work_id,line_id),
 CHECK(octet_length(reading_id) BETWEEN 1 AND 128), CHECK(created_seq BETWEEN 1 AND 9007199254740991),
 CHECK(deleted_seq IS NULL OR deleted_seq BETWEEN created_seq AND 9007199254740991),
 CHECK(current_source_version IS NULL OR current_source_version BETWEEN 1 AND 9007199254740991),
 CHECK((recorded_value IS NULL AND recorded_unit_code IS NULL AND recorded_source IS NULL) OR
       (recorded_value IS NOT NULL AND recorded_value>=0 AND recorded_value NOT IN ('NaN'::float8,'Infinity'::float8,'-Infinity'::float8) AND recorded_unit_code IS NOT NULL AND recorded_source IS NOT NULL AND recorded_source IN ('small','truck'))),
 CHECK(recorded_unit_code IS NULL OR octet_length(recorded_unit_code) BETWEEN 1 AND 128),
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991 AND updated_at_ms BETWEEN created_at_ms AND 9007199254740991),
 FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key)
);

CREATE TABLE shared_work_requests (
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL,
 wire_version TEXT NOT NULL CHECK(wire_version IN ('sw-wire/1','field-producer/1','field-server/1')),
 kind TEXT NOT NULL CHECK(kind IN ('createWork','line','lease','producer','adopt','review','bind','internalLeaseCleanup')),
 action TEXT NOT NULL, work_id UUID REFERENCES shared_works(id) DEFERRABLE INITIALLY DEFERRED,
 client_seq BIGINT, sequence_claimed BOOLEAN NOT NULL,
 digest_version TEXT NOT NULL CHECK(digest_version IN ('sw-digest/1','sw-digest/2','field-server-digest/1')),
 digest CHAR(64) NOT NULL CHECK(digest::text ~ '^[0-9a-f]{64}$'),
 outcome TEXT NOT NULL CHECK(outcome IN ('accepted','rejected')), reason_code TEXT,
 reply_utf8 BYTEA NOT NULL CHECK(octet_length(reply_utf8) BETWEEN 1 AND 65536),
 originating_client_session TEXT NOT NULL, created_at_ms BIGINT NOT NULL,
 PRIMARY KEY(actor_kind,actor_id_text,device_key,request_id),
 FOREIGN KEY(actor_kind,actor_id_text,device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key),
 CHECK(octet_length(request_id) BETWEEN 1 AND 128 AND octet_length(originating_client_session) BETWEEN 1 AND 128),
 CHECK(client_seq IS NULL OR client_seq BETWEEN 0 AND 9007199254740991), CHECK(NOT sequence_claimed OR (work_id IS NOT NULL AND client_seq IS NOT NULL)),
 CHECK((outcome='accepted' AND reason_code IS NULL) OR (outcome='rejected' AND reason_code IS NOT NULL)),
 -- Candidate-only increment approved by root 2026-10-03: distinct server namespace.
 CONSTRAINT sw_request_internal_cleanup CHECK(
    (wire_version='field-server/1' AND digest_version='field-server-digest/1' AND kind='internalLeaseCleanup'
     AND action='terminalLeaveRevoke' AND actor_kind='FIELD_TERMINAL' AND work_id IS NOT NULL
     AND client_seq IS NULL AND NOT sequence_claimed AND outcome='accepted' AND reason_code IS NULL
     AND originating_client_session='field-server/1')
    OR (wire_version<>'field-server/1' AND digest_version<>'field-server-digest/1' AND kind<>'internalLeaseCleanup' AND action<>'terminalLeaveRevoke')),
 CHECK(wire_version<>'field-producer/1' OR (kind='producer' AND digest_version='sw-digest/2')),
 CHECK(kind<>'producer' OR (wire_version='field-producer/1' AND digest_version='sw-digest/2' AND action IN ('completeReading','correctReading','removeReading','removeLine','markFieldPartCompleted','reopenFieldPartOnNewGoods'))),
 CHECK(created_at_ms BETWEEN 0 AND 9007199254740991)
);
CREATE UNIQUE INDEX sw_request_sequence_claim ON shared_work_requests(actor_kind,actor_id_text,device_key,work_id,client_seq) WHERE sequence_claimed;

CREATE TABLE shared_work_recorded_sources (
 work_id UUID NOT NULL, reading_id TEXT NOT NULL, source_version BIGINT NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740991),
 line_id_snapshot TEXT NOT NULL, epoch BIGINT NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991), line_version_snapshot BIGINT NOT NULL CHECK(line_version_snapshot BETWEEN 1 AND 9007199254740991),
 product_id_snapshot BIGINT NOT NULL, product_live_id BIGINT REFERENCES products(id) ON DELETE SET NULL,
 unit_code TEXT NOT NULL CHECK(octet_length(unit_code) BETWEEN 1 AND 128), master_revision CHAR(64) NOT NULL CHECK(master_revision::text ~ '^[0-9a-f]{64}$'),
 source TEXT NOT NULL CHECK(source='small'), raw_inputs_json_text TEXT NOT NULL CHECK(octet_length(raw_inputs_json_text)<=262144),
 gross NUMERIC NOT NULL CHECK(gross BETWEEN 0 AND 99999.9), deduction NUMERIC NOT NULL CHECK(deduction BETWEEN 0 AND gross),
 original_actor_kind TEXT NOT NULL, original_actor_id_text TEXT NOT NULL, original_device_key TEXT NOT NULL,
 committed_actor_kind TEXT NOT NULL, committed_actor_id_text TEXT NOT NULL, committed_device_key TEXT NOT NULL, committed_request_id TEXT NOT NULL, committed_at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,reading_id,source_version),
 FOREIGN KEY(work_id,reading_id) REFERENCES shared_work_readings(work_id,reading_id),
 FOREIGN KEY(work_id,line_id_snapshot) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(original_actor_kind,original_actor_id_text,original_device_key) REFERENCES sw_device_bindings(actor_kind,actor_id_text,device_key),
 FOREIGN KEY(committed_actor_kind,committed_actor_id_text,committed_device_key,committed_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(product_live_id IS NULL OR product_live_id=product_id_snapshot), CHECK(unit_code='kg' OR deduction=0),
 CHECK(committed_at_ms BETWEEN 0 AND 9007199254740991)
);
ALTER TABLE shared_work_readings ADD CONSTRAINT sw_reading_current_source_fk FOREIGN KEY(work_id,reading_id,current_source_version) REFERENCES shared_work_recorded_sources(work_id,reading_id,source_version) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE shared_work_field_part (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id), status TEXT NOT NULL CHECK(status IN ('weighing','complete')),
 version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991), changed_epoch BIGINT NOT NULL, changed_seq BIGINT NOT NULL,
 CHECK(changed_epoch BETWEEN 1 AND 9007199254740991 AND changed_seq BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE shared_work_core_bindings (
 binding_id UUID NOT NULL, binding_version BIGINT NOT NULL CHECK(binding_version BETWEEN 1 AND 9007199254740991), work_id UUID NOT NULL REFERENCES shared_works(id),
 pc_tab_key TEXT NOT NULL CHECK(octet_length(pc_tab_key) BETWEEN 1 AND 128),
 counter_session_snapshot UUID NOT NULL, counter_session_live UUID REFERENCES counter_sessions(id) ON DELETE SET NULL,
 current_customer_snapshot BIGINT, current_customer_live BIGINT REFERENCES customers(id) ON DELETE SET NULL,
 target_customer_snapshot BIGINT, target_customer_live BIGINT REFERENCES customers(id) ON DELETE SET NULL,
 created_seq BIGINT NOT NULL CHECK(created_seq BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(binding_id,binding_version), UNIQUE(work_id,binding_id,binding_version), UNIQUE(work_id,binding_id,binding_version,counter_session_snapshot),
 CHECK(counter_session_live IS NULL OR counter_session_live=counter_session_snapshot),
 CHECK(current_customer_live IS NULL OR (current_customer_snapshot IS NOT NULL AND current_customer_live=current_customer_snapshot)),
 CHECK(target_customer_live IS NULL OR (target_customer_snapshot IS NOT NULL AND target_customer_live=target_customer_snapshot))
);
CREATE TABLE shared_work_binding_heads (
 work_id UUID PRIMARY KEY REFERENCES shared_works(id), binding_id UUID NOT NULL, binding_version BIGINT NOT NULL, counter_session_snapshot UUID NOT NULL UNIQUE,
 FOREIGN KEY(work_id,binding_id,binding_version,counter_session_snapshot) REFERENCES shared_work_core_bindings(work_id,binding_id,binding_version,counter_session_snapshot)
);
CREATE TABLE shared_work_core_targets (
 target_id UUID PRIMARY KEY, work_id UUID NOT NULL REFERENCES shared_works(id),
 slip_id_snapshot BIGINT NOT NULL, item_id_snapshot BIGINT NOT NULL, core_version_snapshot BIGINT NOT NULL CHECK(core_version_snapshot BETWEEN 0 AND 9007199254740991),
 slip_live_id BIGINT REFERENCES slips(id) ON DELETE SET NULL, item_live_id BIGINT REFERENCES slip_items(id) ON DELETE SET NULL,
 segment_index BIGINT NOT NULL CHECK(segment_index BETWEEN 1 AND 9007199254740991),
 CHECK(slip_live_id IS NULL OR slip_live_id=slip_id_snapshot), CHECK(item_live_id IS NULL OR item_live_id=item_id_snapshot),
 UNIQUE(work_id,target_id)
);
CREATE TABLE shared_work_adoptions (
 adoption_id UUID PRIMARY KEY, work_id UUID NOT NULL REFERENCES shared_works(id), epoch BIGINT NOT NULL,
 binding_id UUID NOT NULL, binding_version BIGINT NOT NULL, source_cursor_seq BIGINT NOT NULL,
 manifest_json_text TEXT NOT NULL CHECK(octet_length(manifest_json_text)<=262144),
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL,
 retired_seq BIGINT, created_at_ms BIGINT NOT NULL,
 UNIQUE(work_id,adoption_id), FOREIGN KEY(work_id,binding_id,binding_version) REFERENCES shared_work_core_bindings(work_id,binding_id,binding_version),
 FOREIGN KEY(actor_kind,actor_id_text,device_key,request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(epoch BETWEEN 1 AND 9007199254740991 AND source_cursor_seq BETWEEN 1 AND 9007199254740991),
 CHECK(retired_seq IS NULL OR retired_seq BETWEEN source_cursor_seq AND 9007199254740991), CHECK(created_at_ms BETWEEN 0 AND 9007199254740991)
);
CREATE TABLE shared_work_adoption_sources (
 adoption_id UUID NOT NULL, work_id UUID NOT NULL, reading_id TEXT NOT NULL, source_version BIGINT NOT NULL,
 line_id_snapshot TEXT NOT NULL, target_id UUID NOT NULL, active BOOLEAN NOT NULL,
 PRIMARY KEY(adoption_id,work_id,reading_id,source_version),
 FOREIGN KEY(work_id,adoption_id) REFERENCES shared_work_adoptions(work_id,adoption_id),
 FOREIGN KEY(work_id,reading_id,source_version) REFERENCES shared_work_recorded_sources(work_id,reading_id,source_version),
 FOREIGN KEY(work_id,line_id_snapshot) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(work_id,target_id) REFERENCES shared_work_core_targets(work_id,target_id)
);
-- Active mapping cannot adopt the same reading twice under different source versions.
CREATE UNIQUE INDEX sw_active_reading_adoption ON shared_work_adoption_sources(work_id,reading_id) WHERE active;

CREATE TABLE shared_work_pending_revisions (
 pending_revision_id UUID PRIMARY KEY, work_id UUID NOT NULL, source_line_id TEXT NOT NULL,
 active_adoption_id UUID NOT NULL, binding_id UUID NOT NULL, binding_version BIGINT NOT NULL,
 pending_raw_version BIGINT NOT NULL CHECK(pending_raw_version BETWEEN 1 AND 9007199254740991),
 active_line_version BIGINT,
 base_core_slip_version BIGINT NOT NULL CHECK(base_core_slip_version BETWEEN 0 AND 9007199254740991),
 core_gate TEXT NOT NULL CHECK(core_gate IN ('EDITABLE_PENDING','CORE_LOCKED','RECONCILIATION_REQUIRED')), ended_seq BIGINT,
 FOREIGN KEY(work_id,source_line_id,active_line_version) REFERENCES shared_work_lines(work_id,line_id,version) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(work_id,active_adoption_id) REFERENCES shared_work_adoptions(work_id,adoption_id),
 FOREIGN KEY(work_id,binding_id,binding_version) REFERENCES shared_work_core_bindings(work_id,binding_id,binding_version),
 CHECK(ended_seq IS NULL OR ended_seq BETWEEN 1 AND 9007199254740991),
 CHECK((ended_seq IS NULL AND active_line_version IS NOT NULL AND active_line_version=pending_raw_version)
    OR (ended_seq IS NOT NULL AND active_line_version IS NULL))
);
CREATE UNIQUE INDEX sw_active_pending_line ON shared_work_pending_revisions(work_id,source_line_id) WHERE ended_seq IS NULL;

CREATE TABLE shared_work_mutations (
 mutation_id UUID PRIMARY KEY, work_id UUID NOT NULL REFERENCES shared_works(id), cursor_epoch BIGINT NOT NULL, cursor_seq BIGINT NOT NULL,
 action TEXT NOT NULL, reading_id TEXT, before_line_id TEXT, after_line_id TEXT,
 before_json_text TEXT NOT NULL, after_json_text TEXT NOT NULL, reason_json_text TEXT NOT NULL,
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL, at_ms BIGINT NOT NULL,
 FOREIGN KEY(work_id,reading_id) REFERENCES shared_work_readings(work_id,reading_id),
 FOREIGN KEY(work_id,before_line_id) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(work_id,after_line_id) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(actor_kind,actor_id_text,device_key,request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(cursor_epoch BETWEEN 1 AND 9007199254740991 AND cursor_seq BETWEEN 1 AND 9007199254740991 AND at_ms BETWEEN 0 AND 9007199254740991),
 CHECK(octet_length(before_json_text)<=262144 AND octet_length(after_json_text)<=262144 AND octet_length(reason_json_text)<=24578)
);
CREATE TABLE shared_work_events (
 work_id UUID NOT NULL REFERENCES shared_works(id), epoch BIGINT NOT NULL, seq BIGINT NOT NULL,
 event_type TEXT NOT NULL, line_id TEXT, line_version BIGINT, reading_id TEXT,
 payload_json_text TEXT NOT NULL CHECK(octet_length(payload_json_text)<=262144),
 field_state_patch_json_text TEXT NOT NULL CHECK(octet_length(field_state_patch_json_text)<=262144),
 actor_kind TEXT NOT NULL, actor_id_text TEXT NOT NULL, device_key TEXT NOT NULL, request_id TEXT NOT NULL, at_ms BIGINT NOT NULL,
 PRIMARY KEY(work_id,seq), UNIQUE(work_id,epoch,seq),
 FOREIGN KEY(work_id,line_id) REFERENCES shared_work_lines(work_id,line_id),
 FOREIGN KEY(work_id,reading_id) REFERENCES shared_work_readings(work_id,reading_id),
 FOREIGN KEY(actor_kind,actor_id_text,device_key,request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(epoch BETWEEN 1 AND 9007199254740991 AND seq BETWEEN 1 AND 9007199254740991 AND at_ms BETWEEN 0 AND 9007199254740991),
 CHECK(line_version IS NULL OR line_version BETWEEN 1 AND 9007199254740991)
);

ALTER TABLE shared_works ADD CONSTRAINT sw_work_origin_request_fk FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key,created_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE shared_work_lines ADD CONSTRAINT sw_line_origin_request_fk FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key,created_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE shared_work_readings ADD CONSTRAINT sw_reading_origin_request_fk FOREIGN KEY(created_actor_kind,created_actor_id_text,created_device_key,created_request_id) REFERENCES shared_work_requests(actor_kind,actor_id_text,device_key,request_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE shared_work_recorded_sources ADD CONSTRAINT sw_source_event_fk FOREIGN KEY(work_id,epoch,source_version) REFERENCES shared_work_events(work_id,epoch,seq) DEFERRABLE INITIALLY DEFERRED;

-- Service invariants under prescribed locks, checked again on read/replay:
-- creator/cursor/source version <= authoritative work seq; fieldPart changed cursor
-- <=snapshot cut; sourceSnapshot lineId historical, current reading lineId may move;
-- live target item actually belongs to live slip (validated holding both core locks);
-- active adoption source sets disjoint and exactly equal frozen manifest; switching
-- retires old rows and inserts complete new mapping atomically before core commit;
-- ended pending rows retain historical pending_raw_version but active_line_version=NULL;
-- events, source/history, sidecar and original final reply all commit or all roll back.
