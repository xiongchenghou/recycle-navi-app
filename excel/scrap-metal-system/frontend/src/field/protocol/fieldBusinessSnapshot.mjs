import { parseFieldReplyJson } from './fieldReplyJson.mjs';
import { decodeFieldProducerState } from './fieldProducerReply.mjs';

// Fixed3fa complete v1 read view. V1 has no per-reading immutable source document:
// preserve the view, never infer sourceVersion/gross/deduction from line max/raw/net.
const fields = new Set(['itemId', 'unitCode', 'weight', 'grossWeight', 'tareWeight', 'deductionWeight', 'garbageWeight', 'dustRate']);
const encoder = new TextEncoder();
const fail = () => { throw new TypeError('field business: invalid snapshot'); };
function data(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).some(k => typeof k !== 'string' || !Object.getOwnPropertyDescriptor(value, k).enumerable ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value'))) fail();
}
function exact(value, names) { data(value); if (Object.keys(value).length !== names.length || names.some(k => !Object.hasOwn(value, k))) fail(); }
function list(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
    Reflect.ownKeys(value).length !== value.length + 1) fail();
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) fail();
  }
}
function text(value, max, controls = false) {
  if (typeof value !== 'string') fail();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail(); }
    else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
  if (encoder.encode(value).length > max || (controls && /[\u0000-\u001f\u007f-\u009f]/u.test(value))) fail();
}
function id(value) {
  text(value, 128, true);
  if (!value.trim() || ['__proto__', 'constructor', 'prototype'].includes(value)) fail();
}
function work(value) { if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) fail(); }
function n(value) { if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) fail(); }
function cursor(value) { exact(value, ['epoch', 'seq']); n(value.epoch); n(value.seq); }
function sameCut(value, cut) { cursor(value); if (value.epoch !== cut.epoch || value.seq !== cut.seq) fail(); }
function date(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) fail();
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (month < 1 || month > 12 || day < 1 || day > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]) fail();
}
function tombstones(value, live) {
  list(value); const seen = new Set();
  for (const key of value) { id(key); if (seen.has(key) || live.has(key)) fail(); seen.add(key); }
  return seen;
}
export function decodeFieldBusinessSnapshot(value, expected) {
  exact(expected, ['workId', 'minCursor']); work(expected.workId);
  if (expected.minCursor !== null) cursor(expected.minCursor);
  exact(value, ['wireVersion', 'kind', 'result']);
  if (value.wireVersion !== 'field-producer/1' || value.kind !== 'snapshot') fail();
  const r = value.result; exact(r, ['workId', 'atCursor', 'kernel', 'fieldState']);
  if (r.workId !== expected.workId) fail(); cursor(r.atCursor);
  if (expected.minCursor && (r.atCursor.epoch < expected.minCursor.epoch || r.atCursor.seq < expected.minCursor.seq)) fail();
  exact(r.kernel, ['wireVersion', 'kind', 'result']);
  if (r.kernel.wireVersion !== 'sw-wire/1' || r.kernel.kind !== 'snapshot') fail();
  const k = r.kernel.result; exact(k, ['workId', 'cursor', 'state', 'summary', 'leases', 'leaseAsOfMs']);
  sameCut(k.cursor, r.atCursor); if (k.workId !== r.workId) fail();
  const s = k.state; exact(s, ['workId', 'epoch', 'seq', 'lifecycle', 'lines', 'deletedLineIds', 'deletedReadingIds']);
  sameCut({ epoch: s.epoch, seq: s.seq }, r.atCursor);
  if (s.workId !== r.workId || !['open', 'reviewing', 'final'].includes(s.lifecycle)) fail();
  const q = k.summary; exact(q, ['workId', 'callDate', 'callNumber', 'plate', 'vehicleHint', 'lifecycle', 'epoch', 'seq']);
  sameCut({ epoch: q.epoch, seq: q.seq }, r.atCursor);
  if (q.workId !== r.workId || q.lifecycle !== s.lifecycle) fail(); date(q.callDate); n(q.callNumber);
  exact(q.plate, ['number', 'region', 'class', 'kana']); text(q.plate.number, 32); // 空＝車番未入力（10-26 裁定 140）
  for (const key of ['region', 'class', 'kana']) if (q.plate[key] !== null) {
    text(q.plate[key], 64); if (!q.plate[key]) fail();
  }
  if (q.vehicleHint !== null) text(q.vehicleHint, 256);
  data(s.lines); const readingIds = new Set(), lineIds = new Set(Object.keys(s.lines));
  for (const [lineId, line] of Object.entries(s.lines)) {
    id(lineId); exact(line, ['lineId', 'version', 'fence', 'readings']);
    if (line.lineId !== lineId) fail(); n(line.version); n(line.fence); data(line.readings);
    for (const [readingId, reading] of Object.entries(line.readings)) {
      id(readingId); if (readingIds.has(readingId)) fail(); readingIds.add(readingId);
      exact(reading, ['inputs', 'recorded', 'createdByRequestId']); data(reading.inputs);
      for (const [key, raw] of Object.entries(reading.inputs)) { if (!fields.has(key)) fail(); text(raw, 4096); }
      if (reading.createdByRequestId !== null) id(reading.createdByRequestId);
      if (reading.recorded !== null) {
        const v = reading.recorded; exact(v, ['readingId', 'value', 'unitCode', 'source']);
        if (v.readingId !== readingId || typeof v.value !== 'number' || !Number.isFinite(v.value) || v.value < 0 ||
          !['small', 'truck'].includes(v.source)) fail(); id(v.unitCode);
      }
    }
  }
  const deletedLines = tombstones(s.deletedLineIds, lineIds); tombstones(s.deletedReadingIds, readingIds);
  n(k.leaseAsOfMs); list(k.leases); const leased = new Set();
  for (const lease of k.leases) {
    exact(lease, ['lineId', 'held', 'holderRef', 'expiresAtMs']); id(lease.lineId);
    if (!lineIds.has(lease.lineId) || leased.has(lease.lineId) || typeof lease.held !== 'boolean') fail();
    leased.add(lease.lineId);
    if (lease.held) { id(lease.holderRef); n(lease.expiresAtMs); if (lease.expiresAtMs <= k.leaseAsOfMs) fail(); }
    else if (lease.holderRef !== null || lease.expiresAtMs !== null) fail();
  }
  if (leased.size !== lineIds.size) fail();
  const fieldState = decodeFieldProducerState(r.fieldState, r.atCursor);
  const states = new Map(fieldState.sourceStates.map(line => [line.lineId, line]));
  if (states.size !== lineIds.size + deletedLines.size) fail();
  for (const lineId of lineIds) if (states.get(lineId)?.rawLineVersion !== s.lines[lineId].version) fail();
  for (const lineId of deletedLines) if (!states.has(lineId)) fail();
  return structuredClone(r);
}
export function decodeFieldBusinessSnapshotJson(text, expected) {
  return decodeFieldBusinessSnapshot(parseFieldReplyJson(text, { snapshot: true }), expected);
}
