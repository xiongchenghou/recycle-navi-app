import { enqueueSharedWorkCommand } from './sharedWorkOutbox.mjs';
import { applySharedWorkEvent } from './sharedWorkState.mjs';

// Capture is input intent, not a request, authoritative reading, lease or durable store.
const fields = new Set(['itemId', 'unitCode', 'weight', 'grossWeight', 'tareWeight', 'deductionWeight', 'garbageWeight', 'dustRate']);
const statuses = ['waiting', 'materialized', 'accepted', 'held'];
const id = value => typeof value === 'string' && value.trim() !== '' && !['__proto__', 'constructor', 'prototype'].includes(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const fail = message => { throw new TypeError(`shared work capture: ${message}`); };
function keys(value, required) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    required.some(key => !Object.hasOwn(value, key)) || Reflect.ownKeys(value).length !== required.length ||
    Reflect.ownKeys(value).some(key => !required.includes(key) || !Object.getOwnPropertyDescriptor(value, key).enumerable ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'))) fail('unexpected or missing data field');
}
function partition(value) {
  keys(value, ['accountId', 'deviceId', 'workId']);
  if (!Object.values(value).every(id)) fail('invalid partition');
}
const samePartition = (a, b) => ['accountId', 'deviceId', 'workId'].every(key => a[key] === b[key]);
function validateCapture(value) {
  keys(value, ['captureId', 'partition', 'order', 'lineId', 'readingId', 'field', 'raw', 'status', 'requestId']);
  partition(value.partition);
  if (![value.captureId, value.lineId, value.readingId].every(id) || !integer(value.order) ||
    !fields.has(value.field) || typeof value.raw !== 'string' || !statuses.includes(value.status) ||
    (value.status === 'waiting' ? value.requestId !== null :
      !(id(value.requestId) || (value.status === 'held' && value.requestId === null)))) fail('invalid capture');
}
function validateStore(store) {
  keys(store, ['partition', 'captures']); partition(store.partition);
  if (!Array.isArray(store.captures) || Object.keys(store.captures).length !== store.captures.length) fail('expected dense captures');
  const captures = new Set(), orders = new Set(), requests = new Set();
  for (const capture of store.captures) {
    validateCapture(capture);
    if (!samePartition(store.partition, capture.partition) || captures.has(capture.captureId) || orders.has(capture.order) ||
      (capture.requestId !== null && requests.has(capture.requestId))) fail('mixed partition or duplicate identity/sequence');
    captures.add(capture.captureId); orders.add(capture.order);
    if (capture.requestId !== null) requests.add(capture.requestId);
  }
}
const content = c => JSON.stringify([c.captureId, c.partition.accountId, c.partition.deviceId, c.partition.workId,
  c.order, c.lineId, c.readingId, c.field, c.raw]);

export function createCaptureStore(value) {
  partition(value);
  return { partition: { ...value }, captures: [] };
}

export function captureInput(store, capture) {
  validateStore(store); validateCapture(capture);
  if (!samePartition(store.partition, capture.partition)) fail('partition mismatch');
  if (capture.status !== 'waiting' || capture.requestId !== null) fail('capture must start waiting');
  const existing = store.captures.find(c => c.captureId === capture.captureId);
  if (existing) {
    if (content(existing) !== content(capture)) fail('captureId reused with different content');
    return structuredClone(store);
  }
  if (store.captures.some(c => c.order === capture.order)) fail('capture order reused');
  return { partition: { ...store.partition }, captures: [...structuredClone(store.captures), structuredClone(capture)] };
}

// Caller MUST also establish the accepted projection barrier before invoking this function.
export function materializeNextCapture(store, workState, identity) {
  validateStore(store); keys(identity, ['lineId', 'requestId', 'clientSeq']);
  if (!id(identity.lineId) || !id(identity.requestId) || !integer(identity.clientSeq)) fail('invalid request identity');
  // A duplicate normalized event validates state without installing a stale snapshot.
  applySharedWorkEvent(workState, { workId: workState.snapshot.workId, epoch: workState.snapshot.epoch,
    seq: workState.snapshot.seq, type: 'lifecycleChanged', payload: { lifecycle: workState.snapshot.lifecycle } });
  if (workState.snapshot.workId !== store.partition.workId) fail('work partition mismatch');
  const next = structuredClone(store), snapshot = workState.snapshot;
  const first = next.captures.filter(c => c.lineId === identity.lineId && c.status !== 'accepted').sort((a, b) => a.order - b.order)[0];
  if (!first || first.status !== 'waiting' || workState.needsResync || snapshot.lifecycle !== 'open') return { store: next, command: null };
  if (next.captures.some(c => c.requestId === identity.requestId)) fail('request identity reused');
  const line = Object.hasOwn(snapshot.lines, first.lineId) ? snapshot.lines[first.lineId] : null;
  if (!line || !Object.hasOwn(line.readings, first.readingId) || workState.tombstones.lineIds.includes(first.lineId) ||
    workState.tombstones.readingIds.includes(first.readingId)) return { store: next, command: null };
  const command = { requestId: identity.requestId, workId: snapshot.workId, epoch: snapshot.epoch,
    lineId: first.lineId, readingId: first.readingId, expectedVersion: line.version, fence: line.fence,
    clientSeq: identity.clientSeq, type: 'inputChanged', payload: { field: first.field, value: first.raw } };
  const checked = enqueueSharedWorkCommand([], command, workState, { online: true })[0];
  first.status = 'materialized'; first.requestId = identity.requestId;
  return { store: next, command: checked };
}

export function markCaptureOutcome(store, requestId, outcome) {
  validateStore(store);
  if (!id(requestId) || !['accepted', 'rejected', 'unknown'].includes(outcome)) fail('invalid outcome');
  const next = structuredClone(store), capture = next.captures.find(c => c.requestId === requestId);
  if (capture && capture.status !== 'accepted') {
    if (outcome === 'accepted') capture.status = 'accepted';
    if (outcome === 'rejected') capture.status = 'held';
  }
  return next;
}
