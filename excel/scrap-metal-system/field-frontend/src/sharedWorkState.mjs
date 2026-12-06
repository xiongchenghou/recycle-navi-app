// Internal normalized contract, not an order DTO or an authorization boundary.
/** @typedef {{inputs: Object<string,string>, recorded: null|{readingId:string,value:number,unitCode:string,source:'small'|'truck'}, createdByRequestId:string|null}} Reading */
/** @typedef {{workId:string,epoch:number,seq:number,lifecycle:'open'|'reviewing'|'final',lines:Object<string,{lineId:string,version:number,fence:number,readings:Object<string,Reading>}>,deletedLineIds:string[],deletedReadingIds:string[]}} Snapshot */
/** @typedef {{epoch:number,seq:number,lifecycle:null|'reviewing'|'final'}} ResyncCursor */
/** @typedef {{snapshot:Snapshot,tombstones:{lineIds:string[],readingIds:string[]},needsResync:boolean,resyncCursor:ResyncCursor|null}} State */
/** @typedef {{workId:string,epoch:number,seq:number,type:string,lineId?:string,readingId?:string,version?:number,payload:object}} Event */

const fields = new Set(['itemId', 'unitCode', 'weight', 'grossWeight', 'tareWeight', 'deductionWeight', 'garbageWeight', 'dustRate']);
const lifecycles = new Set(['open', 'reviewing', 'final']);
const forbiddenIds = new Set(['__proto__', 'constructor', 'prototype']);
const fail = message => { throw new TypeError(`shared work: ${message}`); };
const id = value => typeof value === 'string' && value.trim() !== '' && !forbiddenIds.has(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const own = (object, key) => Object.hasOwn(object, key);
function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('expected plain object');
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string' || !Object.getOwnPropertyDescriptor(value, key).enumerable ||
    !own(Object.getOwnPropertyDescriptor(value, key), 'value'))) fail('expected plain data fields');
}
function keys(value, required, optional = []) {
  record(value);
  if (required.some(key => !own(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail('unexpected or missing field');
}
function inputs(value) {
  record(value);
  for (const [field, raw] of Object.entries(value)) if (!fields.has(field) || typeof raw !== 'string') fail('invalid raw input field/value');
}
function recorded(value, readingId) {
  if (value === null) return;
  keys(value, ['readingId', 'value', 'unitCode', 'source']);
  if (value.readingId !== readingId || !id(value.unitCode) || !Number.isFinite(value.value) || value.value < 0 ||
    !['small', 'truck'].includes(value.source)) fail('invalid recorded reading');
}
function ids(value) {
  if (!Array.isArray(value) || Object.keys(value).length !== value.length || value.some(v => !id(v)) || new Set(value).size !== value.length) fail('invalid tombstone IDs');
}
function validateSnapshot(value) {
  keys(value, ['workId', 'epoch', 'seq', 'lifecycle', 'lines', 'deletedLineIds', 'deletedReadingIds']);
  if (!id(value.workId) || !integer(value.epoch) || !integer(value.seq) || !lifecycles.has(value.lifecycle)) fail('invalid snapshot identity/cursor/lifecycle');
  ids(value.deletedLineIds); ids(value.deletedReadingIds); record(value.lines);
  const seen = new Set();
  for (const [lineId, line] of Object.entries(value.lines)) {
    keys(line, ['lineId', 'version', 'fence', 'readings']);
    if (!id(lineId) || line.lineId !== lineId || !integer(line.version) || !integer(line.fence) || value.deletedLineIds.includes(lineId)) fail('invalid line identity/version/fence');
    record(line.readings);
    for (const [readingId, reading] of Object.entries(line.readings)) {
      keys(reading, ['inputs', 'recorded', 'createdByRequestId']);
      if (!id(readingId) || seen.has(readingId) || value.deletedReadingIds.includes(readingId) ||
        (reading.createdByRequestId !== null && !id(reading.createdByRequestId))) fail('invalid reading identity');
      seen.add(readingId); inputs(reading.inputs); recorded(reading.recorded, readingId);
    }
  }
}
function validateState(state) {
  keys(state, ['snapshot', 'tombstones', 'needsResync', 'resyncCursor']); validateSnapshot(state.snapshot);
  keys(state.tombstones, ['lineIds', 'readingIds']); ids(state.tombstones.lineIds); ids(state.tombstones.readingIds);
  if (typeof state.needsResync !== 'boolean' || JSON.stringify(state.tombstones.lineIds) !== JSON.stringify(state.snapshot.deletedLineIds) ||
    JSON.stringify(state.tombstones.readingIds) !== JSON.stringify(state.snapshot.deletedReadingIds)) fail('invalid state/tombstones');
  if (state.resyncCursor !== null) {
    keys(state.resyncCursor, ['epoch', 'seq', 'lifecycle']);
    if (!state.needsResync || !integer(state.resyncCursor.epoch) || !integer(state.resyncCursor.seq) ||
      state.resyncCursor.epoch < state.snapshot.epoch || state.resyncCursor.seq < state.snapshot.seq ||
      ![null, 'reviewing', 'final'].includes(state.resyncCursor.lifecycle)) fail('invalid resync cursor');
  }
}
function validateEvent(event) {
  const row = ['inputChanged', 'readingCommitted', 'readingRemoved'].includes(event?.type);
  const line = row || ['lineRemoved', 'leaseChanged'].includes(event?.type);
  keys(event, ['workId', 'epoch', 'seq', 'type', 'payload', ...(line ? ['lineId', 'version'] : []), ...(row ? ['readingId'] : [])]);
  if (!id(event.workId) || !integer(event.epoch) || !integer(event.seq) || (line && (!id(event.lineId) || !integer(event.version))) ||
    (row && !id(event.readingId))) fail('invalid event identity/version/cursor');
  switch (event.type) {
    case 'inputChanged':
      keys(event.payload, ['field', 'value']);
      if (!fields.has(event.payload.field) || typeof event.payload.value !== 'string') fail('invalid raw input field/value');
      break;
    case 'readingCommitted':
      keys(event.payload, ['recorded']);
      if (event.payload.recorded === null) fail('commit requires recorded reading');
      recorded(event.payload.recorded, event.readingId); break;
    case 'readingRemoved': case 'lineRemoved': keys(event.payload, []); break;
    case 'lifecycleChanged':
      keys(event.payload, ['lifecycle']);
      if (!lifecycles.has(event.payload.lifecycle)) fail('invalid lifecycle'); break;
    case 'leaseChanged':
      keys(event.payload, ['fence']);
      if (!integer(event.payload.fence)) fail('invalid fence'); break;
    default: fail('unknown event type');
  }
}

/** Accept only a complete, authoritative normalized snapshot. Never infer weights from inputs.
 * @param {Snapshot} snapshot @returns {State} */
export function createSharedWorkState(snapshot) {
  validateSnapshot(snapshot);
  // structuredClone preserves aliases. Normalize each mutable target separately instead,
  // so an adapter's shared template cannot link two readings or the two tombstone arrays.
  const copy = { ...snapshot, deletedLineIds: [...snapshot.deletedLineIds], deletedReadingIds: [...snapshot.deletedReadingIds],
    lines: Object.fromEntries(Object.entries(snapshot.lines).map(([lineId, line]) => [lineId, { ...line,
      readings: Object.fromEntries(Object.entries(line.readings).map(([readingId, reading]) => [readingId, {
        ...reading, inputs: { ...reading.inputs }, recorded: reading.recorded === null ? null : { ...reading.recorded },
      }])),
    }])) };
  return { snapshot: copy, tombstones: {
    lineIds: [...snapshot.deletedLineIds], readingIds: [...snapshot.deletedReadingIds],
  }, needsResync: false, resyncCursor: null };
}

/** A gap or unsafe transition freezes application until reconcile receives a snapshot.
 * @param {State} state @param {Event} event @returns {State} */
export function applySharedWorkEvent(state, event) {
  validateState(state); validateEvent(event);
  if (event.workId !== state.snapshot.workId) fail('event workId mismatch');
  const next = createSharedWorkState(state.snapshot), snapshot = next.snapshot;
  next.needsResync = state.needsResync; next.resyncCursor = structuredClone(state.resyncCursor);
  if (event.epoch < snapshot.epoch) return next;
  const resync = () => {
    const previous = next.resyncCursor;
    let lifecycle = previous?.lifecycle ?? null;
    if (event.epoch > (previous?.epoch ?? snapshot.epoch) && lifecycle !== 'final') lifecycle = null;
    if (event.type === 'lifecycleChanged' && lifecycle !== 'final' &&
      (event.payload.lifecycle === 'final' || (event.payload.lifecycle === 'reviewing' && event.epoch >= (previous?.epoch ?? snapshot.epoch)))) lifecycle = event.payload.lifecycle;
    next.needsResync = true;
    next.resyncCursor = { epoch: Math.max(event.epoch, previous?.epoch ?? snapshot.epoch),
      seq: Math.max(event.seq, previous?.seq ?? snapshot.seq), lifecycle };
    return next;
  };
  if (event.epoch > snapshot.epoch) return resync();
  if (event.seq <= snapshot.seq) return next;
  if (next.needsResync || event.seq !== snapshot.seq + 1) return resync();
  const line = event.lineId && own(snapshot.lines, event.lineId) ? snapshot.lines[event.lineId] : null;
  const reading = line && event.readingId && own(line.readings, event.readingId) ? line.readings[event.readingId] : null;
  if (event.lineId && (!line || event.version < line.version)) return resync();
  if (event.readingId && !reading) return resync();
  if (snapshot.lifecycle !== 'open' && ['inputChanged', 'readingCommitted', 'readingRemoved', 'lineRemoved'].includes(event.type)) return resync();
  if (event.type === 'leaseChanged' && event.payload.fence < line.fence) return resync();
  if (event.type === 'lifecycleChanged' && snapshot.lifecycle !== 'open' && event.payload.lifecycle === 'open') return resync();
  if (event.type === 'lifecycleChanged' && snapshot.lifecycle === 'final' && event.payload.lifecycle !== 'final') return resync();
  switch (event.type) {
    case 'inputChanged': reading.inputs[event.payload.field] = event.payload.value; break;
    case 'readingCommitted': reading.recorded = structuredClone(event.payload.recorded); break;
    case 'readingRemoved':
      delete line.readings[event.readingId]; snapshot.deletedReadingIds.push(event.readingId); break;
    case 'lineRemoved':
      snapshot.deletedReadingIds.push(...Object.keys(line.readings)); snapshot.deletedLineIds.push(event.lineId);
      delete snapshot.lines[event.lineId]; break;
    case 'lifecycleChanged': snapshot.lifecycle = event.payload.lifecycle; break;
    case 'leaseChanged': line.fence = event.payload.fence; break;
  }
  if (line && event.type !== 'lineRemoved') line.version = event.version;
  snapshot.seq = event.seq;
  next.tombstones = { lineIds: [...snapshot.deletedLineIds], readingIds: [...snapshot.deletedReadingIds] };
  return next;
}
