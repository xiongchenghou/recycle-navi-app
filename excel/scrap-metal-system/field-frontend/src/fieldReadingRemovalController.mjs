import { decodeFieldKernelReply } from './fieldKernelReply.mjs';
import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
import { producerBusinessArray } from './fieldProducerCommand.mjs';

// One explicit, existing UNADOPTED small-reading removal in memory. The parent
// owns validated whole cuts and the host supplies the shared per-work sequence.
// No local history erasure, automatic retry/rebase, durable recovery or adoption.
const failure = code => Object.assign(new Error(code), { code });
// Durable mode (host supplied): `sequenceTurn(operation)` holds the per-work sequence lane through one request's prepare,
// original, answer and view settlement and hands `operation` its sequence number; `persistence.markResolved/settle` record
// the answer and settle it against the whole view. Without them the in-memory allocator is used, as before.
export function createFieldReadingRemovalController({ client, workController, allocateId = () => crypto.randomUUID(), allocateClientSeq, sequenceTurn = null, persistence = null }) {
  if (!client || ['prepare', 'send', 'queryOutcome'].some(k => typeof client[k] !== 'function') ||
    !workController || ['getSnapshot', 'refresh', 'observeWriteCursor'].some(k => typeof workController[k] !== 'function') ||
    typeof allocateId !== 'function' || typeof allocateClientSeq !== 'function' ||
    (persistence !== null && (typeof sequenceTurn !== 'function' || ['markResolved', 'settle'].some(k => typeof persistence[k] !== 'function'))) ||
    (sequenceTurn !== null && typeof sequenceTurn !== 'function')) throw failure('FIELD_REMOVAL_CLIENT_INVALID');
  let state = Object.freeze({ status: 'idle', error: '', lineId: null, readingId: null });
  let active = true, flight = null, original = null, intent = null, stage = null, floor = null, effect = null, leaseFloor = null, pendingKnown = null;
  const listeners = new Set();
  function publish(patch) {
    state = Object.freeze({ ...state, ...patch });
    for (const listener of [...listeners]) { try { listener(); } catch { /* Consumer cannot undo a known outcome. */ } }
  }
  function check() { if (!active) throw failure('FIELD_REMOVAL_INACTIVE'); }
  function current(removal = false) {
    check(); const parent = workController.getSnapshot(), view = parent.view, k = view?.kernel?.result;
    if (parent.workId !== intent.workId || !view || (removal ? view.atCursor.epoch < intent.epoch : view.atCursor.epoch !== intent.epoch) ||
      (floor && view.atCursor.seq < floor.seq) || parent.status !== 'ready') throw failure('FIELD_REMOVAL_SNAPSHOT_FAILED');
    const line = k.state.lines[intent.lineId];
    if (removal) {
      if (!k.state.deletedReadingIds.includes(intent.readingId) || (line && Object.hasOwn(line.readings, intent.readingId)) ||
        view.readingSources.some(row => row.readingId === intent.readingId) ||
        (line ? line.version < effect.lineVersion || line.fence < effect.fence : !k.state.deletedLineIds.includes(intent.lineId))) throw failure('FIELD_REMOVAL_SNAPSHOT_FAILED');
      return line;
    }
    if (!line || (leaseFloor && (line.version < leaseFloor.lineVersion || line.fence < leaseFloor.fence))) throw failure('FIELD_REMOVAL_SNAPSHOT_FAILED');
    const source = view.fieldState.sourceStates.find(row => row.lineId === intent.lineId);
    const reading = view.readingSources.find(row => row.lineId === intent.lineId && row.readingId === intent.readingId);
    if (k.state.lifecycle !== 'open' || !Object.hasOwn(line.readings, intent.readingId) ||
      !reading || reading.sourceStatus !== 'AUTHORITATIVE' || reading.recordedSource?.source !== 'small' ||
      !source || source.coreGate !== 'UNADOPTED' || source.pendingContext !== null) throw failure('FIELD_REMOVAL_UNAVAILABLE');
    return line;
  }
  async function barrier(removal = false) { await workController.refresh(); check(); return current(removal); }
  function command(kind, turnSeq) {
    const line = current();
    const common = { requestId: allocateId(), workId: intent.workId, epoch: intent.epoch, lineId: intent.lineId,
      expectedVersion: line.version, fence: line.fence, clientSeq: turnSeq ?? allocateClientSeq() };
    if (kind === 'lease') return { ...common, action: 'acquire' };
    const c = { ...common, readingId: intent.readingId, type: 'removeReading', payload: { reason: null, pendingContext: null } };
    producerBusinessArray(c); return c;
  }
  function decode(p, value) {
    if (p.requestKind === 'producer') {
      const expected = { action: 'removeReading', requestId: p.requestId, workId: intent.workId, digest: p.digest };
      if (value?.outcome === 'unknown') return decodeFieldProducerReply({ wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply: value } }, expected, true);
      return decodeFieldProducerReply({ wireVersion: 'field-producer/1', kind: 'write', result: value, digestVersion: 'sw-digest/2', digest: p.digest }, expected);
    }
    return decodeFieldKernelReply({ wireVersion: 'sw-wire/1', kind: 'lease', result: value, digestVersion: 'sw-digest/2', digest: p.digest },
      { requestKind: 'lease', requestId: p.requestId, workId: intent.workId, digest: p.digest });
  }
  function validate(p, result) {
    if (result.outcome !== 'accepted') return;
    if (result.cursor.epoch !== intent.epoch || (floor && result.cursor.seq < floor.seq)) throw failure('FIELD_REMOVAL_REPLY_INVALID');
    // The current read may already include this write or a later cut. Validate
    // the response against the immutable request, not a live-row assumption.
    if (p.requestKind === 'lease') {
      if (!result.lease.held || result.lineVersion < p.command.expectedVersion || result.fence < p.command.fence) throw failure('FIELD_REMOVAL_REPLY_INVALID');
    } else {
      const affected = result.affectedLines[0];
      if (affected.lineId !== intent.lineId || result.tombstones.readingId !== intent.readingId ||
        affected.lineVersion <= p.command.expectedVersion || affected.fence < p.command.fence) throw failure('FIELD_REMOVAL_REPLY_INVALID');
    }
  }
  async function consume(p, result, queried) {
    if (result.outcome === 'unknown') { publish({ status: 'unknown', error: 'FIELD_REMOVAL_UNKNOWN' }); return false; }
    if (persistence) {
      try { await persistence.markResolved(p, structuredClone(result)); check(); }
      catch { check(); publish({ status: 'unknown', error: 'FIELD_REMOVAL_PERSISTENCE_FAILED' }); throw failure('FIELD_REMOVAL_PERSISTENCE_FAILED'); }
    }
    original = null;
    if (result.outcome === 'rejected') {
      if (persistence?.releaseRejected) { try { await persistence.releaseRejected(p); check(); } catch { check(); publish({ status: 'blocked', error: 'FIELD_REMOVAL_PERSISTENCE_FAILED' }); throw failure('FIELD_REMOVAL_PERSISTENCE_FAILED'); } }
      stage = null; publish({ status: 'rejected', error: `FIELD_${result.reasonCode}` }); throw failure(`FIELD_${result.reasonCode}`);
    }
    floor = { ...result.cursor };
    if (p.requestKind === 'producer') { effect = { ...result.affectedLines[0] }; stage = 'verify'; }
    else { leaseFloor = { lineVersion: result.lineVersion, fence: result.fence }; stage = queried ? 'acquire' : 'remove'; }
    workController.observeWriteCursor({ ...floor, lifecycle: null });
    const verified = stage === 'verify';
    await barrier(verified);
    if (persistence) {
      try { await persistence.settle(p, structuredClone(workController.getSnapshot().view)); check(); }
      catch { check(); publish({ status: 'blocked', error: 'FIELD_REMOVAL_PERSISTENCE_FAILED' }); throw failure('FIELD_REMOVAL_PERSISTENCE_FAILED'); }
    }
    if (verified) { stage = null; publish({ status: 'removed', error: '' }); }
    return true;
  }
  async function run(queried = false) {
    check();
    if (queried) {
      const p = original; let result;
      try { result = pendingKnown ?? decode(p, await client.queryOutcome(p)); check(); validate(p, result); }
      catch { check(); publish({ status: 'unknown', error: 'FIELD_REMOVAL_UNKNOWN' }); throw failure('FIELD_REMOVAL_UNKNOWN'); }
      pendingKnown = null;
      if (!await consume(p, result, true)) return;
    } else if (stage !== 'verify') await barrier();
    if (stage === 'verify') { await barrier(true); stage = null; publish({ status: 'removed', error: '' }); return; }
    while (stage) {
      const kind = stage === 'acquire' ? 'lease' : 'producer';
      const step = async turnSeq => {
        try { original = await client.prepare(kind, command(kind, turnSeq)); check(); }
        catch { check(); original = null; stage = null; publish({ status: 'rejected', error: 'FIELD_REMOVAL_PREPARE_FAILED' }); throw failure('FIELD_REMOVAL_PREPARE_FAILED'); }
        const p = original; let result;
        try { result = decode(p, await client.send(p)); check(); validate(p, result); }
        catch (error) {
          check();
          // The dispatch gate refused before the network (journal, owner or state): nothing is outstanding, nothing is unknown.
          if (error?.code === 'FIELD_REMOVAL_NOT_SENT') { original = null; stage = null; publish({ status: 'rejected', error: 'FIELD_REMOVAL_NOT_SENT' }); throw failure('FIELD_REMOVAL_NOT_SENT'); }
          publish({ status: 'unknown', error: 'FIELD_REMOVAL_UNKNOWN' }); throw failure('FIELD_REMOVAL_UNKNOWN');
        }
        return consume(p, result, false);
      };
      if (!await (sequenceTurn ? sequenceTurn(step) : step())) return;
    }
  }
  function start(operation) {
    flight = Promise.resolve().then(operation).catch(error => {
      if (active && !['unknown', 'rejected'].includes(state.status)) {
        // A known lease whose cut failed is not fresh authority after later read
        // recovery. Obtain a new server decision before creating the producer.
        if (stage === 'remove') stage = 'acquire';
        publish({ status: 'blocked', error: 'FIELD_REMOVAL_SNAPSHOT_FAILED' });
      }
      throw error;
    }).finally(() => { flight = null; if (active) publish({}); });
    publish({ status: 'removing', error: '', lineId: intent.lineId, readingId: intent.readingId }); return flight;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) { if (typeof listener !== 'function') throw failure('FIELD_LISTENER_INVALID'); listeners.add(listener); return () => listeners.delete(listener); },
    removeReading(lineId, readingId) {
      if (!active) return Promise.reject(failure('FIELD_REMOVAL_INACTIVE'));
      if (flight || original || stage || state.status === 'removed') return Promise.reject(failure('FIELD_REMOVAL_BUSY'));
      try {
        const parent = workController.getSnapshot();
        if (typeof lineId !== 'string' || typeof readingId !== 'string') throw failure('FIELD_REMOVAL_UNAVAILABLE');
        intent = Object.freeze({ workId: parent.workId, epoch: parent.view?.atCursor.epoch, lineId, readingId });
        floor = null; effect = null; leaseFloor = null; current(); stage = 'acquire';
        return start(() => run());
      } catch { intent = null; return Promise.reject(failure('FIELD_REMOVAL_UNAVAILABLE')); }
    },
    // After a reload: re-adopt a removeReading original recovered from the journal. It stays query-only (never re-sent);
    // a result the journal already holds (`known`, decoded by the host) is consumed without asking the network again.
    // `identity.readingId` is needed for a lease (its command carries no reading); a removeReading carries its own.
    adopt(prepared, known = null, identity = null) {
      if (!active) return Promise.reject(failure('FIELD_REMOVAL_INACTIVE'));
      if (flight || original || stage || state.status !== 'idle') return Promise.reject(failure('FIELD_REMOVAL_BUSY'));
      const parent = workController.getSnapshot(), c = prepared?.command;
      const isRemoval = prepared?.requestKind === 'producer' && c?.type === 'removeReading', isLease = prepared?.requestKind === 'lease' && c?.action === 'acquire';
      const readingId = isRemoval ? c?.readingId : identity?.readingId;
      if ((!isRemoval && !isLease) || prepared.workId !== parent.workId || typeof readingId !== 'string' || !readingId) return Promise.reject(failure('FIELD_REMOVAL_UNAVAILABLE'));
      intent = Object.freeze({ workId: parent.workId, epoch: c.epoch, lineId: c.lineId, readingId });
      try { pendingKnown = known === null ? null : decode(prepared, known); } catch { intent = null; return Promise.reject(failure('FIELD_REMOVAL_UNAVAILABLE')); }
      original = prepared; stage = isRemoval ? 'remove' : 'acquire';
      publish({ status: known ? 'blocked' : 'unknown', error: known ? 'FIELD_REMOVAL_SNAPSHOT_FAILED' : 'FIELD_REMOVAL_UNKNOWN', lineId: c.lineId, readingId });
      return Promise.resolve();
    },
    queryPending() {
      if (!active) return Promise.reject(failure('FIELD_REMOVAL_INACTIVE'));
      if (flight) return flight;
      if (!original || !(state.status === 'unknown' || (pendingKnown && state.status === 'blocked'))) return Promise.reject(failure('FIELD_REMOVAL_QUERY_UNAVAILABLE'));
      return start(() => run(true));
    },
    refresh() {
      if (!active) return Promise.reject(failure('FIELD_REMOVAL_INACTIVE'));
      if (flight) return flight;
      if (original || state.status !== 'blocked' || !stage) return Promise.reject(failure('FIELD_REMOVAL_REFRESH_UNAVAILABLE'));
      return start(() => run());
    },
    // A refusal the person has read (and re-read the work after) can be put away; nothing else can.
    dismiss() { if (active && state.status === 'rejected' && !flight && !original && !stage) publish({ status: 'idle', error: '', lineId: null, readingId: null }); },
    hasPending: () => !!(flight || original || stage),
    invalidate() { active = false; publish({ status: 'inactive', error: 'FIELD_REMOVAL_INACTIVE' }); },
  };
}
