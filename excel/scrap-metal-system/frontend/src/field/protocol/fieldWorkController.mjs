import { createFieldWorkReceiver } from './fieldWorkReceiver.mjs';
import { decodeFieldKernelReply } from './fieldKernelReply.mjs';
import { decodeFieldWorkListReply } from './fieldWorkListReply.mjs';

// A qualified client's in-memory create/read lifecycle. No durable outbox,
// automatic retry, credential rebinding or adoption/financial policy.
const failure = code => Object.assign(new Error(code), { code });
const blankParts = Object.freeze({ region: '', kind: '', kana: '' });
const orNull = value => (typeof value === 'string' && value !== '' ? value : null);
export function createFieldWorkController({ client, allocateRequestId = () => crypto.randomUUID(), canStartNewWork = () => true, canOpenWork = canStartNewWork }) {
  if (!client || ['prepare', 'send', 'queryOutcome', 'readSnapshotV2'].some(key => typeof client[key] !== 'function') ||
    typeof allocateRequestId !== 'function' || typeof canStartNewWork !== 'function' || typeof canOpenWork !== 'function') throw failure('FIELD_WORK_CLIENT_INVALID');
  let state = Object.freeze({ status: 'idle', plate: '', plateParts: blankParts, error: '', view: null, workId: null, unknownQueries: 0, readFailed: false });
  let active = true, flight = null, original = null, receiver = null, unsubscribe = null, quiet = null, writeFloor = false;
  const knownReceivers = new Map(); // Qualification-lifetime cuts; no durable restoration or permission cache.
  const listeners = new Set();
  function publish(patch) {
    state = Object.freeze({ ...state, ...patch });
    for (const listener of [...listeners]) { try { listener(); } catch { /* A consumer cannot undo an outcome. */ } }
  }
  function checkActive() { if (!active) throw failure('FIELD_WORK_INACTIVE'); }
  function start(status, operation) {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if (flight) return flight;
    // Establish the flight before notifying listeners or invoking application ports.
    const pending = Promise.resolve().then(() => { checkActive(); return operation(); }).finally(() => { if (flight === pending) flight = null; });
    flight = pending;
    publish({ status, error: '' }); return flight;
  }
  function syncReceiver(bound) {
    if (!active || receiver !== bound) return;
    const s = bound.getSnapshot();
    // A background re-read of a held view is not something the person asked for: it must not flip the work to loading.
    // Nor may its failure take the work away (DT3 2026-10-12: one failed poll with the connection gone replaced the whole live page
    // by 「この作業を開けませんでした」 and the yard could not go on). A failed background read of the verified view this terminal holds
    // keeps the work ready on that view and says so (readFailed) until a read succeeds. That view only ever was a verified cut; every
    // write still carries its version/fence to the server and the reading barrier re-reads before it trusts anything. A read the
    // person (or a write's barrier) asked for still shows its error, and so does a view known to be behind this terminal's own writes
    // (those reads are never background: the status is then loading, not ready).
    if (!s.error && !s.loading && !s.needsResync) writeFloor = false;
    const holding = !!s.view && !writeFloor && state.status === 'ready' && (quiet !== null || state.readFailed);
    if (s.error && holding) { publish({ view: s.view, status: 'ready', error: '', readFailed: true }); return; }
    if (s.loading && quiet && state.readFailed) return; // the next background try runs on the same held view
    publish({ view: s.view, status: s.loading && !quiet ? 'loading' : s.error ? 'error' : s.needsResync ? 'loading' : 'ready', error: s.error,
      readFailed: false });
  }
  function watchReceiver(bound) { unsubscribe = bound.subscribe(() => syncReceiver(bound)); }
  function detachQuietRead() {
    if (!quiet || flight !== quiet.promise) return;
    // Explicit navigation leaves only this readonly operation behind. Its bound receiver may still finish validating its own cut,
    // but none of its notifications/finally may update this navigation or release a newer foreground operation.
    quiet.detached = true;
    unsubscribe?.(); unsubscribe = null;
    flight = null; quiet = null;
  }
  function bind(workId, cursor, selected = null) {
    clearReceiver();
    receiver = selected || createFieldWorkReceiver({ client, workId });
    if (cursor) receiver.observeCursor({ ...cursor, lifecycle: null });
    knownReceivers.set(workId, receiver);
    const bound = receiver;
    watchReceiver(bound);
    const s = receiver.getSnapshot();
    publish({ workId, view: s.view, plate: s.view?.kernel.result.summary.plate.number ?? state.plate,
      status: s.view && !s.needsResync ? 'ready' : 'loading', error: '', readFailed: false });
  }
  async function consume(value) {
    checkActive();
    // The client already verified the wire envelope/digest. Recheck its normalized
    // result against the original tuple; this does not authenticate a new envelope.
    const result = decodeFieldKernelReply({ wireVersion: 'sw-wire/1', kind: 'createWork', result: value,
      digestVersion: 'sw-digest/2', digest: original.digest }, {
      requestKind: 'createWork', requestId: original.requestId, workId: null, digest: original.digest,
    });
    if (result.outcome === 'unknown') { publish({ status: 'create-unknown', error: 'FIELD_CREATE_UNKNOWN' }); return; }
    if (result.outcome === 'rejected') { original = null; publish({ status: 'error', error: 'FIELD_CREATE_REJECTED' }); return; }
    // Remember the accepted identity BEFORE reading. A failed read cannot create a second work.
    original = null; bind(result.workId, result.cursor); await receiver.refresh(); checkActive();
  }
  function refresh(options) {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    // A caller's re-read (e.g. right after its own accepted write) never settles on a background read already on the wire: that read
    // may predate the write, and its stale view stopped a new reading before its lease (8606 2026-10-25). Wait it out, then read.
    if (flight && quiet && flight === quiet.promise && options?.background !== true) return flight.catch(() => undefined).then(() => refresh(options));
    if (flight) return flight;
    if (!receiver) return Promise.reject(failure('FIELD_WORK_UNAVAILABLE'));
    const bound = receiver;
    // Background (the poller's re-read): while a verified view is held and ready, the status stays ready; a failure still shows.
    if (options?.background === true && state.status === 'ready' && state.view) {
      const read = { promise: null, detached: false };
      quiet = read;
      read.promise = Promise.resolve().then(async () => { await bound.refresh(); checkActive(); })
        .catch(error => { checkActive(); throw error; }).finally(() => {
          if (flight === read.promise) {
            quiet = null; flight = null; syncReceiver(bound);
          } else if (read.detached && active && receiver === bound && !unsubscribe) {
            // A target open may have failed, retaining the old work. Reattach for future reads, without publishing this late cut.
            watchReceiver(bound);
          }
        });
      flight = read.promise;
      return flight;
    }
    return start('loading', async () => {
      try { await bound.refresh(); checkActive(); }
      finally { syncReceiver(bound); }
    });
  }
  function create() {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if (flight) return flight;
    if (state.workId) return refresh();
    if (original) return Promise.reject(failure('FIELD_CREATE_UNKNOWN'));
    if (!/^[0-9]{0,4}$/.test(state.plate)) return Promise.reject(failure('FIELD_PLATE_INVALID'));
    const plate = state.plate, parts = state.plateParts;
    publish({ unknownQueries: 0 });
    return start('creating', async () => {
      try {
        original = await client.prepare('createWork', { requestId: allocateRequestId(),
          plate: { number: plate, region: orNull(parts.region), class: orNull(parts.kind), kana: orNull(parts.kana) }, vehicleHint: null });
        checkActive();
      } catch {
        checkActive(); original = null; publish({ status: 'error', error: 'FIELD_CREATE_PREPARE_FAILED' });
        throw failure('FIELD_CREATE_PREPARE_FAILED');
      }
      try { await consume(await client.send(original)); }
      catch (error) {
        checkActive();
        // The dispatch gate refused before the network (e.g. the journal could not take the original): nothing is outstanding.
        if (error?.code === 'FIELD_CREATE_NOT_SENT') { original = null; publish({ status: 'error', error: 'FIELD_CREATE_NOT_SENT' }); throw failure('FIELD_CREATE_NOT_SENT'); }
        if (state.workId) throw failure('FIELD_SNAPSHOT_FAILED');
        publish({ status: 'create-unknown', error: 'FIELD_CREATE_UNKNOWN' }); throw failure('FIELD_CREATE_UNKNOWN');
      }
    });
  }
  // After a reload: re-adopt the create original recovered from the journal (query-only). A result already known is consumed,
  // otherwise the original stays unknown and queryCreate asks the server about exactly that request.
  // After a confirmed abandon of an unknown create (the journal released and recorded it): forget the original, back to idle.
  function discardCreate() {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if (flight || !original || state.status !== 'create-unknown' || state.workId) return Promise.reject(failure('FIELD_WORK_BUSY'));
    original = null; publish({ status: 'idle', error: '' }); return Promise.resolve();
  }
  function resumeCreate(prepared, known = null) {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if (flight || original || state.workId) return Promise.reject(failure('FIELD_WORK_BUSY'));
    original = prepared;
    return start('create-unknown', async () => {
      if (!known) { publish({ status: 'create-unknown', error: 'FIELD_CREATE_UNKNOWN' }); return; }
      try { await consume(known); }
      catch {
        checkActive();
        if (state.workId) throw failure('FIELD_SNAPSHOT_FAILED');
        publish({ status: 'create-unknown', error: 'FIELD_CREATE_UNKNOWN' }); throw failure('FIELD_CREATE_UNKNOWN');
      }
    });
  }
  function queryCreate() {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if (flight) return flight;
    if (!original) return Promise.reject(failure('FIELD_CREATE_QUERY_UNAVAILABLE'));
    return start('create-unknown', async () => {
      try {
        const r = await client.queryOutcome(original);
        // Only a definite "cannot tell" counts (it is what allows the replay); an outage neither counts nor resets.
        const cannotTell = r?.outcome === 'unknown' && ['RESULT_UNKNOWN', 'RESULT_EXPIRED'].includes(r.reasonCode);
        await consume(r); if (cannotTell) publish({ unknownQueries: state.unknownQueries + 1 });
      }
      catch {
        checkActive();
        if (state.workId) throw failure('FIELD_SNAPSHOT_FAILED');
        publish({ status: 'create-unknown', error: 'FIELD_CREATE_UNKNOWN' }); throw failure('FIELD_CREATE_UNKNOWN');
      }
    });
  }
  // After a query still cannot tell: send the same original again (same requestId, same bytes). The server answers with
  // the stored result, or processes it once if it never arrived. Nothing new is prepared.
  function replayCreate() {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if (flight) return flight;
    if (!original || state.status !== 'create-unknown' || typeof client.replay !== 'function') return Promise.reject(failure('FIELD_CREATE_REPLAY_UNAVAILABLE'));
    publish({ unknownQueries: 0 }); // a resend restarts the count
    return start('create-unknown', async () => {
      try { await consume(await client.replay(original)); }
      catch {
        checkActive();
        if (state.workId) throw failure('FIELD_SNAPSHOT_FAILED');
        publish({ status: 'create-unknown', error: 'FIELD_CREATE_UNKNOWN' }); throw failure('FIELD_CREATE_UNKNOWN');
      }
    });
  }
  function openWork(value) {
    if (!active) return Promise.reject(failure('FIELD_WORK_INACTIVE'));
    if ((flight && !quiet) || original) return Promise.reject(failure('FIELD_WORK_BUSY'));
    let selected;
    try { selected = decodeFieldWorkListReply({ wireVersion: 'sw-wire/1', kind: 'list', result: { items: [value], nextToken: null } }).items[0]; }
    catch { return Promise.reject(failure('FIELD_WORK_SELECTION_INVALID')); }
    const cursor = { epoch: selected.epoch, seq: selected.seq, lifecycle: null };
    if (selected.workId === state.workId) {
      receiver.observeCursor(cursor); return refresh();
    }
    if (!canOpenWork()) return Promise.reject(failure('FIELD_WORK_BUSY'));
    detachQuietRead();
    const candidate = knownReceivers.get(selected.workId) || createFieldWorkReceiver({ client, workId: selected.workId });
    candidate.observeCursor(cursor);
    return start('loading', async () => {
      try {
        // Summary is only a read floor, never a whole view, lease or editing permission.
        await candidate.refresh(); checkActive();
        if (!canOpenWork()) throw failure('FIELD_WORK_BUSY');
        bind(selected.workId, null, candidate);
      } catch {
        if (!knownReceivers.has(selected.workId)) candidate.invalidate();
        checkActive(); publish({ status: 'error', error: 'FIELD_WORK_OPEN_FAILED' });
        throw failure('FIELD_WORK_OPEN_FAILED');
      }
    });
  }
  function clearReceiver() { unsubscribe?.(); unsubscribe = null; receiver = null; }
  return {
    create, queryCreate, replayCreate, resumeCreate, discardCreate, refresh, openWork,
    observeWriteCursor(cursor) {
      checkActive(); if (!receiver) throw failure('FIELD_WORK_UNAVAILABLE');
      // This terminal's own accepted write: until a read reaches it, the held view is known to be behind and is never kept as ready.
      const bound = receiver; writeFloor = true; bound.observeCursor(cursor); syncReceiver(bound);
    },
    getSnapshot: () => state,
    subscribe(listener) {
      if (typeof listener !== 'function') throw failure('FIELD_LISTENER_INVALID');
      listeners.add(listener); return () => listeners.delete(listener);
    },
    setPlate(plate) {
      checkActive();
      if (!flight && !state.workId && !original && typeof plate === 'string') publish({ plate, error: '' });
    },
    // Region / class number / kana picked on the arrival screen; they travel in the create (blank = null).
    setPlateParts(parts) {
      checkActive();
      if (flight || state.workId || original || !parts || typeof parts !== 'object') return;
      const text = value => (typeof value === 'string' ? value : '');
      publish({ plateParts: Object.freeze({ region: text(parts.region), kind: text(parts.kind), kana: text(parts.kana) }), error: '' });
    },
    newWork() {
      checkActive(); if ((flight && !quiet) || original || !canStartNewWork()) throw failure('FIELD_WORK_BUSY');
      detachQuietRead();
      clearReceiver(); publish({ status: 'idle', plate: '', plateParts: blankParts, error: '', view: null, workId: null, unknownQueries: 0, readFailed: false });
    },
    invalidate() {
      active = false; clearReceiver();
      for (const known of knownReceivers.values()) known.invalidate();
      knownReceivers.clear(); publish({ status: 'idle', plate: '', plateParts: blankParts, error: '', view: null, workId: null, unknownQueries: 0, readFailed: false });
    },
  };
}
