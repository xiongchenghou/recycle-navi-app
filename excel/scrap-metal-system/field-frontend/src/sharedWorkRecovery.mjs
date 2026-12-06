import { createSharedWorkState } from './sharedWorkState.mjs';
import { ackSharedWorkCommand, pendingSharedWorkCommands } from './sharedWorkOutbox.mjs';

const fail = message => { throw new TypeError(`shared work recovery: ${message}`); };
const id = value => typeof value === 'string' && value.trim() !== '' && !['__proto__', 'constructor', 'prototype'].includes(value);
const own = (value, key) => Object.hasOwn(value, key);
function validateLocal(local) {
  if (!local || Object.keys(local).length !== 2 || !own(local, 'state') || !own(local, 'queue')) fail('expected state and queue');
  const state = local.state, checked = createSharedWorkState(state?.snapshot);
  if (Object.keys(state).length !== 4 || !own(state, 'resyncCursor') || typeof state.needsResync !== 'boolean' || !state.tombstones || Object.keys(state.tombstones).length !== 2 ||
    JSON.stringify(state.tombstones.lineIds) !== JSON.stringify(checked.tombstones.lineIds) ||
    JSON.stringify(state.tombstones.readingIds) !== JSON.stringify(checked.tombstones.readingIds)) fail('invalid local state/tombstones');
  if (state.resyncCursor !== null) {
    const cursor = state.resyncCursor;
    if (!state.needsResync || !cursor || Object.keys(cursor).length !== 3 ||
      !Number.isSafeInteger(cursor.epoch) || cursor.epoch < state.snapshot.epoch ||
      !Number.isSafeInteger(cursor.seq) || cursor.seq < state.snapshot.seq ||
      ![null, 'reviewing', 'final'].includes(cursor.lifecycle)) fail('invalid resync cursor');
  }
  pendingSharedWorkCommands(local.queue); // Also validates held/accepted commands and queue identity.
  if (local.queue.some(command => command.workId !== state.snapshot.workId)) fail('queue workId mismatch');
}
function canReplay(command, state) {
  const snapshot = state.snapshot;
  if (command.status !== 'pending' || command.epoch !== snapshot.epoch || snapshot.lifecycle !== 'open') return false;
  if (state.tombstones.lineIds.includes(command.lineId) || state.tombstones.readingIds.includes(command.readingId)) return false;
  const line = own(snapshot.lines, command.lineId) ? snapshot.lines[command.lineId] : null;
  if (command.type === 'appendReading') {
    if (Object.values(snapshot.lines).some(row => own(row.readings, command.readingId))) return false;
    if (command.payload.createLine) return line === null;
  } else if (!line || !own(line.readings, command.readingId)) return false;
  return !!line && line.version === command.expectedVersion && line.fence === command.fence;
}

/** Reconcile only against an authoritative normalized snapshot and trusted request results.
 * Pending raw input never overlays recorded values or changes server versions/leases.
 * @param {{state:import('./sharedWorkState.mjs').State,queue:import('./sharedWorkOutbox.mjs').Command[]}} local
 * @param {import('./sharedWorkState.mjs').Snapshot} authoritative
 * @param {string[]} acceptedRequestIds
 * @returns {{state:import('./sharedWorkState.mjs').State,queue:import('./sharedWorkOutbox.mjs').Command[],replay:import('./sharedWorkOutbox.mjs').Command[],review:import('./sharedWorkOutbox.mjs').Command[]}} */
export function reconcileSharedWork(local, authoritative, acceptedRequestIds) {
  validateLocal(local);
  const state = createSharedWorkState(authoritative), previous = local.state.snapshot;
  if (authoritative.workId !== previous.workId) fail('snapshot workId mismatch');
  if (authoritative.epoch < previous.epoch || authoritative.seq < previous.seq) fail('regressing snapshot epoch/seq');
  const observed = local.state.resyncCursor;
  if (observed && (authoritative.epoch < observed.epoch || authoritative.seq < observed.seq)) fail('snapshot behind observed cursor');
  if ((previous.lifecycle === 'final' || observed?.lifecycle === 'final') && authoritative.lifecycle !== 'final') fail('final lifecycle cannot reopen');
  if (authoritative.lifecycle === 'open' && ((previous.lifecycle === 'reviewing' && authoritative.epoch === previous.epoch) ||
    (observed?.lifecycle === 'reviewing' && authoritative.epoch === observed.epoch))) fail('reviewing lifecycle requires a newer epoch to reopen');
  if (!Array.isArray(acceptedRequestIds) || Object.keys(acceptedRequestIds).length !== acceptedRequestIds.length ||
    acceptedRequestIds.some(value => !id(value)) || new Set(acceptedRequestIds).size !== acceptedRequestIds.length) fail('invalid accepted request IDs');
  for (const [lineId, line] of Object.entries(authoritative.lines)) {
    const old = own(previous.lines, lineId) ? previous.lines[lineId] : null;
    if (old && (line.version < old.version || line.fence < old.fence)) fail('regressing line version/fence');
  }
  // An adapter may omit older tombstones; local known deletions still cannot be resurrected.
  state.snapshot.deletedLineIds = [...new Set([...local.state.tombstones.lineIds, ...authoritative.deletedLineIds])];
  state.snapshot.deletedReadingIds = [...new Set([...local.state.tombstones.readingIds, ...authoritative.deletedReadingIds])];
  const merged = createSharedWorkState(state.snapshot); // Rejects any authoritative resurrection.
  let queue = structuredClone(local.queue);
  const accepted = new Set(acceptedRequestIds);
  for (const command of queue) {
    const line = own(authoritative.lines, command.lineId) ? authoritative.lines[command.lineId] : null;
    const target = line && own(line.readings, command.readingId) ? line.readings[command.readingId] : null;
    const created = command.type === 'appendReading' && target?.createdByRequestId === command.requestId;
    if (accepted.has(command.requestId) || created) {
      queue = ackSharedWorkCommand(queue, { requestId: command.requestId, outcome: 'accepted', seq: authoritative.seq });
    }
  }
  // Known acceptance remains terminal even if its record was later deleted or finalized.
  queue = queue.map(command => command.status === 'accepted' || canReplay(command, merged)
    ? command : { ...command, status: 'held' });
  return { state: merged, queue, replay: pendingSharedWorkCommands(queue),
    review: structuredClone(queue.filter(command => command.status === 'held').sort((a, b) => a.clientSeq - b.clientSeq)) };
}
