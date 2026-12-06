import { decodeFieldReadingSourceSnapshot } from './fieldReadingSourceSnapshot.mjs';

// One qualified client's in-memory, readonly whole-work view. No queue replay,
// storage, credential changes, adoption policy or inference from raw inputs.
const failure = code => Object.assign(new Error(code), { code });
const n = value => Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
function observed(value) {
  const names = ['epoch', 'seq', 'lifecycle'];
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(key => {
      const d = Object.getOwnPropertyDescriptor(value, key);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    }) || !n(value.epoch) || !n(value.seq) || ![null, 'open', 'reviewing', 'final'].includes(value.lifecycle)) {
    throw failure('FIELD_CURSOR_INVALID');
  }
}
function freeze(value) {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function equal(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}
function timeless(view) {
  // Only lease expiration materialization may change without advancing this cut — and rawDirty, which the server derives live
  // (the raw item against the recorded master revision): when the office edits a product it flips without a new cut.
  return { ...view, kernel: { ...view.kernel, result: { ...view.kernel.result, leases: null, leaseAsOfMs: null } },
    fieldState: { ...view.fieldState, sourceStates: view.fieldState.sourceStates.map(s => ({ ...s, rawDirty: null })) } };
}
export function createFieldWorkReceiver({ client, workId }) {
  if (!client || typeof client.readSnapshotV2 !== 'function' || typeof workId !== 'string' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(workId)) throw failure('FIELD_RECEIVER_INVALID');
  let state = freeze({ workId, view: null, needsResync: true, loading: false, error: '' });
  let active = true, flight = null, floor = null, reviewEpoch = null, finalSeen = false;
  const listeners = new Set(), deletedLines = new Set(), deletedReadings = new Set();
  function publish(patch) {
    state = freeze({ ...state, ...patch });
    for (const listener of [...listeners]) { try { listener(); } catch { /* Consumer errors cannot undo a validated cut. */ } }
  }
  function checkActive() { if (!active) throw failure('FIELD_RECEIVER_INACTIVE'); }
  function remember(cursor, lifecycle) {
    floor = floor ? { epoch: Math.max(floor.epoch, cursor.epoch), seq: Math.max(floor.seq, cursor.seq) } : { ...cursor };
    if (lifecycle === 'final') finalSeen = true;
    if (lifecycle === 'reviewing') reviewEpoch = Math.max(reviewEpoch ?? 0, cursor.epoch);
  }
  function guard(view) {
    const k = view.kernel.result, previous = state.view?.kernel.result;
    if ((finalSeen && k.state.lifecycle !== 'final') ||
      (k.state.lifecycle === 'open' && reviewEpoch !== null && view.atCursor.epoch <= reviewEpoch)) throw failure('FIELD_SNAPSHOT_FAILED');
    for (const [lineId, line] of Object.entries(k.state.lines)) {
      const old = previous?.state.lines[lineId];
      if (deletedLines.has(lineId) || (old && (line.version < old.version || line.fence < old.fence)) ||
        Object.keys(line.readings).some(readingId => deletedReadings.has(readingId))) throw failure('FIELD_SNAPSHOT_FAILED');
    }
    if (previous && (view.fieldState.fieldPart.version < state.view.fieldState.fieldPart.version ||
      (view.atCursor.epoch === previous.cursor.epoch && view.atCursor.seq === previous.cursor.seq &&
        k.leaseAsOfMs < previous.leaseAsOfMs))) throw failure('FIELD_SNAPSHOT_FAILED');
    if (previous) {
      const sources = new Map(state.view.readingSources.map(row => [row.readingId, row.recordedSource]));
      for (const row of view.readingSources) {
        const old = sources.get(row.readingId);
        if (old && row.recordedSource && (row.recordedSource.sourceVersion < old.sourceVersion ||
          (row.recordedSource.sourceVersion === old.sourceVersion && !equal(old, row.recordedSource)))) throw failure('FIELD_SNAPSHOT_FAILED');
      }
    }
    if (previous && view.atCursor.epoch === previous.cursor.epoch && view.atCursor.seq === previous.cursor.seq) {
      if (!equal(timeless(view), timeless(state.view))) throw failure('FIELD_SNAPSHOT_FAILED');
      const oldLeases = new Map(previous.leases.map(lease => [lease.lineId, lease]));
      for (const lease of k.leases) {
        const old = oldLeases.get(lease.lineId);
        if ((lease.held && (!old.held || !equal(lease, old))) ||
          (old.held && !lease.held && k.leaseAsOfMs < old.expiresAtMs)) throw failure('FIELD_SNAPSHOT_FAILED');
      }
    }
  }
  function refresh() {
    if (!active) return Promise.reject(failure('FIELD_RECEIVER_INACTIVE'));
    if (flight) return flight;
    const minCursor = floor && { ...floor };
    const operation = Promise.resolve().then(async () => {
      try {
        checkActive();
        const result = await client.readSnapshotV2({ workId, minCursor });
        checkActive();
        // Recheck the CURRENT floor, which may have advanced while this read waited.
        const view = decodeFieldReadingSourceSnapshot({ wireVersion: 'field-producer/1', kind: 'snapshotV2', result }, { workId, minCursor: floor });
        guard(view);
        for (const id of view.kernel.result.state.deletedLineIds) deletedLines.add(id);
        for (const id of view.kernel.result.state.deletedReadingIds) deletedReadings.add(id);
        remember(view.atCursor, view.kernel.result.state.lifecycle);
        publish({ view, needsResync: false, error: '' }); checkActive();
      } catch {
        checkActive();
        publish({ needsResync: true, error: 'FIELD_SNAPSHOT_FAILED' });
        throw failure('FIELD_SNAPSHOT_FAILED');
      }
    });
    flight = operation.finally(() => { flight = null; if (active) publish({ loading: false }); });
    publish({ loading: true, error: '' }); return flight;
  }
  return {
    refresh,
    getSnapshot: () => state,
    subscribe(listener) {
      if (typeof listener !== 'function') throw failure('FIELD_LISTENER_INVALID');
      listeners.add(listener); return () => listeners.delete(listener);
    },
    // Trusted composition supplies an already-validated ACK/event cursor, not an
    // authorization decision. This barrier never mutates raw or recorded values.
    observeCursor(value) {
      checkActive(); observed(value); remember({ epoch: value.epoch, seq: value.seq }, value.lifecycle);
      const view = state.view;
      publish({ needsResync: !view || view.atCursor.epoch < floor.epoch || view.atCursor.seq < floor.seq ||
        (finalSeen && view.kernel.result.state.lifecycle !== 'final') ||
        (view.kernel.result.state.lifecycle === 'open' && reviewEpoch !== null && view.atCursor.epoch <= reviewEpoch) });
    },
    // One-way fence on exit/requalification. Does not revoke the server terminal,
    // delete external drafts/unknown queues, or let old callbacks attach elsewhere.
    invalidate() { active = false; publish({ view: null, needsResync: true, loading: false, error: '' }); },
  };
}
