import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
import { producerBusinessArray } from './fieldProducerCommand.mjs';

// 送出 (send to the office) = one work-level markFieldPartCompleted request. It only records that the field part is complete; the
// server still takes new, corrected and removed readings afterwards. The request names no line or reading, carries the work seq the
// terminal just read (the server refuses a stale one with VERSION_CONFLICT) and takes the work's client sequence number.
// Durable mode (host supplied): `sequenceTurn(operation)` holds the work sequence lane through prepare, original, answer and view
// settlement; `persistence.markResolved/settle` record the answer and settle it against the whole view.
// 補改車牌 (amendPlate, backend PR #762) is the other work-level request: it travels the same lane, journal row and
// unknown → 結果を確認 recovery as 送出 (one at a time), and the state names which one it was (`action`). A changed plate on a
// sent work reopens the field part on the server, so the work has to be sent again.
const AMEND = 'amendPlate', SUBMIT = 'markFieldPartCompleted';
const plateKeys = ['number', 'region', 'class', 'kana'];
const failure = code => Object.assign(new Error(code), { code });
export function createFieldSubmitController({ client, workController, allocateId = () => crypto.randomUUID(), allocateClientSeq, sequenceTurn = null, persistence = null }) {
  if (!client || ['prepare', 'send', 'queryOutcome'].some(k => typeof client[k] !== 'function') ||
    !workController || ['getSnapshot', 'refresh', 'observeWriteCursor'].some(k => typeof workController[k] !== 'function') ||
    typeof allocateId !== 'function' || typeof allocateClientSeq !== 'function' ||
    (persistence !== null && (typeof sequenceTurn !== 'function' || ['markResolved', 'settle'].some(k => typeof persistence[k] !== 'function'))) ||
    (sequenceTurn !== null && typeof sequenceTurn !== 'function')) throw failure('FIELD_SUBMIT_CLIENT_INVALID');
  let state = Object.freeze({ status: 'idle', error: '', action: SUBMIT, changed: null });
  let active = true, flight = null, original = null, epoch = null, workId = null, floor = null, pendingKnown = null;
  const listeners = new Set();
  function publish(patch) {
    state = Object.freeze({ ...state, ...patch });
    for (const listener of [...listeners]) { try { listener(); } catch { /* A consumer cannot undo a known outcome. */ } }
  }
  const check = () => { if (!active) throw failure('FIELD_SUBMIT_INACTIVE'); };
  function view(requireOpen = true) {
    const parent = workController.getSnapshot(), v = parent.view, k = v?.kernel?.result;
    if (!v || parent.status !== 'ready' || parent.workId !== (workId ?? parent.workId) || (requireOpen && k.state.lifecycle !== 'open')) throw failure('FIELD_SUBMIT_UNAVAILABLE');
    return v;
  }
  function expected(p) { return { action: p.command.type, requestId: p.requestId, workId, digest: p.digest }; }
  function decode(p, value) {
    if (value?.outcome === 'unknown') return decodeFieldProducerReply({ wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply: value } }, expected(p), true);
    return decodeFieldProducerReply({ wireVersion: 'field-producer/1', kind: 'write', result: value, digestVersion: 'sw-digest/2', digest: p.digest }, expected(p));
  }
  function validate(result) {
    if (result.outcome === 'accepted' && (result.cursor.epoch !== epoch || (floor && result.cursor.seq < floor.seq))) throw failure('FIELD_SUBMIT_REPLY_INVALID');
  }
  async function consume(p, result) {
    const action = p.command.type;
    if (result.outcome === 'unknown') { publish({ status: 'unknown', error: 'FIELD_SUBMIT_UNKNOWN', action }); return false; }
    // Keep the exact confirmed answer and original until local settlement also succeeds.
    // A display/storage failure is a read-only recovery, never permission to send again.
    pendingKnown = result;
    if (persistence) {
      try { await persistence.markResolved(p, structuredClone(result)); check(); }
      catch { check(); publish({ status: 'blocked', error: 'FIELD_SUBMIT_PERSISTENCE_FAILED' }); throw failure('FIELD_SUBMIT_PERSISTENCE_FAILED'); }
    }
    if (result.outcome === 'rejected') {
      // A refusal created nothing: the journal lets go of the original so the next send is not parked behind it.
      if (persistence?.releaseRejected) { try { await persistence.releaseRejected(p); check(); } catch { check(); publish({ status: 'blocked', error: 'FIELD_SUBMIT_PERSISTENCE_FAILED' }); throw failure('FIELD_SUBMIT_PERSISTENCE_FAILED'); } }
      original = null; pendingKnown = null;
      // The work moved on (another seq / epoch): read it again first, so the person retries on the current plate and seq.
      if (action === AMEND && ['VERSION_CONFLICT', 'STALE_EPOCH'].includes(result.reasonCode)) { try { await workController.refresh(); } catch { /* the work shows its own read state */ } check(); }
      publish({ status: 'rejected', error: `FIELD_${result.reasonCode}`, action }); throw failure(`FIELD_${result.reasonCode}`); }
    floor = { ...result.cursor };
    workController.observeWriteCursor({ ...floor, lifecycle: null });
    try {
      await workController.refresh({ background: true }); check();
      const v = view(false);
      if (v.atCursor.epoch < epoch || v.atCursor.seq < floor.seq) throw failure('FIELD_SUBMIT_SNAPSHOT_FAILED');
      if (action === SUBMIT && v.fieldState.fieldPart.status !== 'complete' && v.atCursor.seq <= floor.seq) throw failure('FIELD_SUBMIT_SNAPSHOT_FAILED');
      if (action === AMEND && v.atCursor.seq <= floor.seq && plateKeys.some(k => v.kernel.result.summary.plate?.[k] !== p.command.payload.plate[k])) throw failure('FIELD_SUBMIT_SNAPSHOT_FAILED');
      if (persistence) { await persistence.settle(p, structuredClone(v)); check(); }
    } catch (error) {
      check(); publish({ status: 'blocked', error: error?.code === 'FIELD_SUBMIT_PERSISTENCE_FAILED' ? error.code : 'FIELD_SUBMIT_SNAPSHOT_FAILED', action });
      throw failure(state.error);
    }
    original = null; pendingKnown = null;
    publish(action === AMEND ? { status: 'amended', error: '', action, changed: result.changed } : { status: 'sent', error: '', action, changed: null });
    return true;
  }
  async function step(turnSeq, plate = null) {
    const v = view(), k = v.kernel.result;
    epoch = v.atCursor.epoch; workId = workController.getSnapshot().workId; floor = null;
    const command = { requestId: allocateId(), workId, epoch, expectedWorkSeq: k.state.seq, clientSeq: turnSeq ?? allocateClientSeq(),
      ...(plate ? { type: AMEND, payload: { plate: { ...plate } } } : { type: SUBMIT, payload: { pendingContext: null } }) };
    try { producerBusinessArray(command); original = await client.prepare('producer', command); check(); }
    catch { check(); original = null; publish({ status: 'rejected', error: 'FIELD_SUBMIT_PREPARE_FAILED' }); throw failure('FIELD_SUBMIT_PREPARE_FAILED'); }
    const p = original; let result;
    try { result = decode(p, await client.send(p)); check(); validate(result); }
    catch (error) {
      check();
      if (error?.code === 'FIELD_SUBMIT_NOT_SENT') { original = null; publish({ status: 'rejected', error: 'FIELD_SUBMIT_NOT_SENT', action: command.type }); throw failure('FIELD_SUBMIT_NOT_SENT'); }
      publish({ status: 'unknown', error: 'FIELD_SUBMIT_UNKNOWN', action: command.type }); throw failure('FIELD_SUBMIT_UNKNOWN');
    }
    return consume(p, result);
  }
  function start(operation, action = SUBMIT) {
    flight = Promise.resolve().then(operation).catch(error => {
      if (active && !['unknown', 'rejected', 'blocked'].includes(state.status)) publish({ status: 'rejected', error: error?.code?.startsWith?.('FIELD_SUBMIT') ? error.code : 'FIELD_SUBMIT_UNAVAILABLE' });
      throw error;
    }).finally(() => { flight = null; if (active) publish({}); });
    publish({ status: 'sending', error: '', action, changed: null }); return flight;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) { if (typeof listener !== 'function') throw failure('FIELD_LISTENER_INVALID'); listeners.add(listener); return () => listeners.delete(listener); },
    submit() {
      if (!active) return Promise.reject(failure('FIELD_SUBMIT_INACTIVE'));
      if (flight || original) return Promise.reject(failure('FIELD_SUBMIT_BUSY'));
      return start(async () => { await workController.refresh({ background: true }); check(); return sequenceTurn ? sequenceTurn(step) : step(); });
    },
    // 補改車牌: plate = { number, region, class, kana } as on the wire (blank parts null). The caller sends only a real change.
    amendPlate(plate) {
      if (!active) return Promise.reject(failure('FIELD_SUBMIT_INACTIVE'));
      if (flight || original) return Promise.reject(failure('FIELD_SUBMIT_BUSY'));
      let wire;
      try { wire = Object.fromEntries(plateKeys.map(k => [k, plate?.[k] ?? null])); if (Object.keys(plate || {}).some(k => !plateKeys.includes(k))) throw failure('x'); }
      catch { return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE')); }
      return start(async () => { await workController.refresh({ background: true }); check();
        return sequenceTurn ? sequenceTurn(seq => step(seq, wire)) : step(undefined, wire); }, AMEND);
    },
    // After a reload: re-adopt a mark original recovered from the journal. Query-only; a result the journal already holds
    // (`known`) is consumed without asking the network again.
    adopt(prepared, known = null) {
      if (!active) return Promise.reject(failure('FIELD_SUBMIT_INACTIVE'));
      if (flight || original || state.status !== 'idle') return Promise.reject(failure('FIELD_SUBMIT_BUSY'));
      const parent = workController.getSnapshot(), c = prepared?.command;
      if (prepared?.requestKind !== 'producer' || ![SUBMIT, AMEND].includes(c?.type) || prepared.workId !== parent.workId) return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE'));
      workId = parent.workId; epoch = c.epoch; floor = null;
      try { pendingKnown = known === null ? null : decode(prepared, known); } catch { return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE')); }
      original = prepared;
      publish({ status: known ? 'blocked' : 'unknown', error: known ? 'FIELD_SUBMIT_SNAPSHOT_FAILED' : 'FIELD_SUBMIT_UNKNOWN', action: c.type });
      return Promise.resolve();
    },
    queryPending() {
      if (!active) return Promise.reject(failure('FIELD_SUBMIT_INACTIVE'));
      if (flight) return flight;
      if (!original || !(state.status === 'unknown' || (pendingKnown && state.status === 'blocked'))) return Promise.reject(failure('FIELD_SUBMIT_QUERY_UNAVAILABLE'));
      return start(async () => {
        const p = original; let result;
        try { result = pendingKnown ?? decode(p, await client.queryOutcome(p)); check(); validate(result); }
        catch { check(); publish({ status: 'unknown', error: 'FIELD_SUBMIT_UNKNOWN', action: p.command.type }); throw failure('FIELD_SUBMIT_UNKNOWN'); }
        return consume(p, result);
      }, original.command.type);
    },
    hasPending: () => !!(flight || original),
    invalidate() { active = false; publish({ status: 'inactive', error: 'FIELD_SUBMIT_INACTIVE' }); },
  };
}
