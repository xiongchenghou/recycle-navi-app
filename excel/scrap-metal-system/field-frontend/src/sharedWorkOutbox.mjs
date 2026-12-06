import { createSharedWorkState } from './sharedWorkState.mjs';

/** @typedef {{requestId:string,workId:string,epoch:number,lineId:string,readingId:string,expectedVersion:number|null,fence:number|null,clientSeq:number,type:'inputChanged'|'appendReading',payload:object,status:'pending'|'accepted'|'held'}} Command */
/** @typedef {{requestId:string,outcome:'accepted'|'rejected'|'unknown',seq?:number}} Reply */
// Commands must be partitioned by authenticated account/device and work by the future adapter.
// These checks neither acquire a server lease nor prove server authorization/persistence.
const fields = new Set(['itemId', 'unitCode', 'weight', 'grossWeight', 'tareWeight', 'deductionWeight', 'garbageWeight', 'dustRate']);
const fail = message => { throw new TypeError(`shared work outbox: ${message}`); };
const id = value => typeof value === 'string' && value.trim() !== '' && !['__proto__', 'constructor', 'prototype'].includes(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('expected plain object');
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string' || !Object.getOwnPropertyDescriptor(value, key).enumerable ||
    !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'))) fail('expected plain data fields');
}
function keys(value, required, optional = []) {
  record(value);
  if (required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail('unexpected or missing field');
}
function inputs(value) {
  record(value);
  for (const [field, raw] of Object.entries(value)) if (!fields.has(field) || typeof raw !== 'string') fail('invalid raw input field/value');
}
function validateCommand(command, queued = false) {
  keys(command, ['requestId', 'workId', 'epoch', 'lineId', 'readingId', 'expectedVersion', 'fence', 'clientSeq', 'type', 'payload', ...(queued ? ['status'] : [])], queued ? [] : ['status']);
  if (['requestId', 'workId', 'lineId', 'readingId'].some(key => !id(command[key])) || !integer(command.epoch) || !integer(command.clientSeq)) fail('invalid command identity/sequence');
  if (queued ? !['pending', 'accepted', 'held'].includes(command.status) : (Object.hasOwn(command, 'status') && command.status !== 'pending')) fail('invalid command status');
  if (command.type === 'inputChanged') {
    keys(command.payload, ['field', 'value']);
    if (!fields.has(command.payload.field) || typeof command.payload.value !== 'string') fail('invalid raw input field/value');
  } else if (command.type === 'appendReading') {
    keys(command.payload, ['inputs', 'source', 'createLine']); inputs(command.payload.inputs);
    if (!['small', 'truck'].includes(command.payload.source) || typeof command.payload.createLine !== 'boolean') fail('invalid append payload');
  } else fail('unknown command type');
  if (command.type === 'appendReading' && command.payload.createLine) {
    if (command.expectedVersion !== null || command.fence !== null) fail('new line requires null version/fence');
  } else if (!integer(command.expectedVersion) || !integer(command.fence)) fail('existing line requires version/fence');
}
function validateQueue(queue) {
  if (!Array.isArray(queue) || Object.keys(queue).length !== queue.length) fail('expected dense queue');
  const requests = new Set(), sequences = new Set(), creations = new Set(), newLines = new Set();
  for (const command of queue) {
    validateCommand(command, true);
    if (command.workId !== queue[0].workId) fail('queue workId mismatch');
    if (requests.has(command.requestId)) fail('duplicate requestId');
    if (sequences.has(command.clientSeq)) fail('duplicate clientSeq');
    requests.add(command.requestId); sequences.add(command.clientSeq);
    if (command.type === 'appendReading') {
      if (creations.has(command.readingId)) fail('duplicate reading creation');
      creations.add(command.readingId);
      if (command.payload.createLine) {
        if (newLines.has(command.lineId)) fail('duplicate line creation');
        newLines.add(command.lineId);
      }
    }
  }
}
function validateState(state) {
  keys(state, ['snapshot', 'tombstones', 'needsResync', 'resyncCursor']);
  const checked = createSharedWorkState(state.snapshot);
  keys(state.tombstones, ['lineIds', 'readingIds']);
  if (typeof state.needsResync !== 'boolean' || JSON.stringify(state.tombstones) !== JSON.stringify(checked.tombstones)) fail('invalid state/tombstones');
  if (state.resyncCursor !== null) {
    keys(state.resyncCursor, ['epoch', 'seq', 'lifecycle']);
    if (!state.needsResync || !integer(state.resyncCursor.epoch) || !integer(state.resyncCursor.seq) ||
      state.resyncCursor.epoch < state.snapshot.epoch || state.resyncCursor.seq < state.snapshot.seq ||
      ![null, 'reviewing', 'final'].includes(state.resyncCursor.lifecycle)) fail('invalid resync cursor');
  }
}
// Structural comparison is key-order independent; status is a local acknowledgment, not request content.
function signature(command) {
  const sort = value => value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])])) : value;
  const { status, ...content } = command;
  return JSON.stringify(sort(content));
}

/** Keep every edit, including invalid intermediate strings. No debounce/field coalescing here.
 * @param {Command[]} queue @param {Command} command @param {import('./sharedWorkState.mjs').State} state
 * @param {{online:boolean}} options @returns {Command[]} */
export function enqueueSharedWorkCommand(queue, command, state, options) {
  validateQueue(queue); validateCommand(command); validateState(state); keys(options, ['online']);
  if (typeof options.online !== 'boolean') fail('invalid online flag');
  if (command.workId !== state.snapshot.workId || (queue.length && queue[0].workId !== command.workId)) fail('command workId mismatch');
  const existing = queue.find(c => c.requestId === command.requestId);
  if (existing) {
    if (signature(existing) !== signature(command)) fail('requestId reused with different content');
    return structuredClone(queue);
  }
  if (queue.some(c => c.clientSeq === command.clientSeq)) fail('clientSeq reused');
  if (state.needsResync || state.snapshot.lifecycle !== 'open' || command.epoch !== state.snapshot.epoch) fail('work not editable or stale epoch');
  if (!options.online && command.type !== 'appendReading') fail('offline permits only new readings');
  const line = Object.hasOwn(state.snapshot.lines, command.lineId) ? state.snapshot.lines[command.lineId] : null;
  if (command.type === 'appendReading' && command.payload.createLine) {
    if (line || state.tombstones.lineIds.includes(command.lineId) || queue.some(c => c.type === 'appendReading' && c.payload.createLine && c.lineId === command.lineId)) fail('line creation target occupied/deleted');
  } else if (!line || command.expectedVersion !== line.version || command.fence !== line.fence) fail('missing line or stale version/fence');
  if (command.type === 'inputChanged') {
    if (!Object.hasOwn(line.readings, command.readingId) || state.tombstones.readingIds.includes(command.readingId)) fail('missing/deleted reading');
  } else if (state.tombstones.readingIds.includes(command.readingId) || Object.values(state.snapshot.lines).some(row => Object.hasOwn(row.readings, command.readingId)) ||
    queue.some(c => c.type === 'appendReading' && c.readingId === command.readingId)) fail('reading creation target occupied/deleted');
  return [...structuredClone(queue), { ...structuredClone(command), status: 'pending' }];
}

/** Only a validated, matching trusted reply can confirm a command; unknown never means success.
 * @param {Command[]} queue @param {Reply} reply @returns {Command[]} */
export function ackSharedWorkCommand(queue, reply) {
  validateQueue(queue); keys(reply, ['requestId', 'outcome'], ['seq']);
  if (!id(reply.requestId) || !['accepted', 'rejected', 'unknown'].includes(reply.outcome) ||
    (Object.hasOwn(reply, 'seq') && !integer(reply.seq)) || (reply.outcome === 'accepted' && !integer(reply.seq))) fail('invalid acknowledgment');
  const next = structuredClone(queue), command = next.find(c => c.requestId === reply.requestId);
  if (command && command.status !== 'accepted') {
    if (reply.outcome === 'accepted') command.status = 'accepted';
    if (reply.outcome === 'rejected') command.status = 'held';
  }
  return next;
}

/** Validate the entire work-scoped queue, then return pending commands only, in input order.
 * @param {Command[]} queue @returns {Command[]} */
export function pendingSharedWorkCommands(queue) {
  validateQueue(queue);
  return structuredClone(queue.filter(command => command.status === 'pending').sort((a, b) => a.clientSeq - b.clientSeq));
}
