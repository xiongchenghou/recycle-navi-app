import { createSharedWorkState, applySharedWorkEvent } from './sharedWorkState.mjs';

// Deterministic synthetic test ports, not a backend, authentication or durable browser store.
const clone = value => structuredClone(value);
function gate() { let release; const wait = new Promise(resolve => { release = resolve; }); return { wait, release }; }
export function createTransportFixture({ snapshot }) {
  let server = createSharedWorkState(snapshot), offered = null, stored = null, counter = 0, persistGate = null, persistFailure = null;
  const results = new Map(), queries = new Map(), failures = new Map(), sendGates = new Map();
  const history = { sends: [], allocations: [], queries: [], snapshots: [], persists: [], events: [] };
  function unresolved(requestId, outcome = 'unknown') {
    return { workId: server.snapshot.workId, requestId, outcome, reasonCode: outcome === 'unknown' ? 'synthetic-unresolved' : 'synthetic-conflict',
      cursor: null, lineVersion: null, fence: null };
  }
  function accept(requestId) {
    if (results.has(requestId)) return clone(results.get(requestId));
    const command = history.sends.find(c => c.requestId === requestId);
    if (!command) throw new Error('synthetic request was not sent');
    const s = clone(server.snapshot), line = s.lines[command.lineId];
    if (command.epoch !== s.epoch || s.lifecycle !== 'open' ||
      (command.expectedVersion !== null && (!line || line.version !== command.expectedVersion || line.fence !== command.fence))) {
      const result = unresolved(requestId, 'rejected'); results.set(requestId, result); return clone(result);
    }
    s.seq++;
    if (command.type === 'inputChanged') {
      const event = { workId: s.workId, epoch: s.epoch, seq: s.seq, lineId: command.lineId, readingId: command.readingId,
        version: line.version + 1, type: 'inputChanged', payload: clone(command.payload) };
      server = applySharedWorkEvent(server, event); history.events.push(clone(event));
    } else {
      if (command.payload.createLine) s.lines[command.lineId] = { lineId: command.lineId, version: 0, fence: 0, readings: {} };
      const target = s.lines[command.lineId]; target.version++;
      target.readings[command.readingId] = { inputs: clone(command.payload.inputs), recorded: null, createdByRequestId: requestId };
      server = createSharedWorkState(s);
    }
    const target = server.snapshot.lines[command.lineId];
    const result = { workId: s.workId, requestId, outcome: 'accepted', reasonCode: null,
      cursor: { epoch: server.snapshot.epoch, seq: server.snapshot.seq }, lineVersion: target.version, fence: target.fence };
    results.set(requestId, result); return clone(result);
  }
  const ports = {
    allocateIdentity(partition, capture) {
      const identity = { requestId: `synthetic-request-${++counter}`, clientSeq: counter };
      history.allocations.push(clone({ partition, capture, identity })); return clone(identity);
    },
    async send(command) {
      history.sends.push(clone(command));
      if (sendGates.has(command.requestId)) await sendGates.get(command.requestId).wait;
      const failure = failures.get(command.requestId);
      if (failure?.afterCommit) accept(command.requestId);
      if (failure) throw new Error('synthetic lost send/reply');
      return accept(command.requestId);
    },
    async queryOutcome(identity) {
      history.queries.push(clone(identity));
      const configured = queries.get(identity.requestId);
      if (configured && typeof configured === 'object') return clone(configured);
      if (configured) return unresolved(identity.requestId, configured === 'expired' ? 'unknown' : configured);
      return results.has(identity.requestId) ? clone(results.get(identity.requestId)) : unresolved(identity.requestId);
    },
    async readSnapshot(workId, minCursor) {
      history.snapshots.push(clone({ workId, minCursor })); return clone(offered || server.snapshot);
    },
    async persist(state) {
      const copy = clone(state); history.persists.push(copy);
      if (persistGate) await persistGate.wait;
      if (persistFailure && persistFailure(copy)) throw new Error('synthetic quota/storage failure');
      stored = copy;
    },
  };
  return { ports, history, accept,
    failSend(requestId, mode = true) { if (mode === false) failures.delete(requestId); else failures.set(requestId, mode); },
    failPersist(when = () => true) { persistFailure = when === false ? null : when; },
    deliverSnapshot(value) { offered = clone(value); },
    setQueryResult(requestId, result) { queries.set(requestId, clone(result)); },
    holdSend(requestId) { sendGates.set(requestId, gate()); },
    releaseSend(requestId) { const g = sendGates.get(requestId); sendGates.delete(requestId); g?.release(); },
    holdPersist() { persistGate = gate(); },
    releasePersist() { const g = persistGate; persistGate = null; g?.release(); },
    readStoredState() { return clone(stored); },
  };
}
