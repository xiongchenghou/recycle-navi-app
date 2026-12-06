import {verifyFieldFiveMeasurementSource} from './fieldFiveMeasurement.mjs';
import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// Fixed3fa producer write/query boundary. Keeps the full source/field sidecar,
// but does not synthesize a kernel snapshot, verify authorization or persist it.
const actions = new Set(['completeReading', 'correctReading', 'removeReading', 'removeLine',
  'markFieldPartCompleted', 'discardWork', 'amendPlate', 'reopenFieldPartOnNewGoods']);
const reasons = new Set(['CLIENT_SEQUENCE_CONFLICT', 'STALE_EPOCH', 'VERSION_CONFLICT', 'STALE_FENCE',
  'LEASE_REQUIRED', 'LEASE_EXPIRED', 'TARGET_NOT_FOUND', 'TARGET_DELETED', 'TARGET_EXISTS',
  'WORK_NOT_EDITABLE', 'STALE_BINDING', 'RECONCILIATION_REQUIRED', 'CORE_LOCKED',
  'FIELD_TERMINAL_REQUIRED', 'WORK_ALREADY_SUBMITTED', 'PC_TAB_CREATED', 'WORK_HAS_ASSOCIATIONS', 'LEGACY_HISTORY_UNPROVEN',
  'COUNTER_EXHAUSTED', 'INVALID_READING', 'INVALID_UNIT', 'MASTER_CHANGED', 'PLATE_REQUIRED']);
const gates = new Set(['UNADOPTED', 'EDITABLE_PENDING', 'CORE_LOCKED', 'RECONCILIATION_REQUIRED']);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hashPattern = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const fail = () => { throw new TypeError('field producer: invalid reply'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
function list(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
    Reflect.ownKeys(value).length !== value.length + 1) fail();
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) fail();
  }
}
function scalar(value, max = 128) {
  if (typeof value !== 'string') fail();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = value.charCodeAt(++i); if (!(next >= 0xdc00 && next <= 0xdfff)) fail();
    } else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
  if (encoder.encode(value).length > max) fail();
}
function opaque(value) {
  scalar(value);
  if (!value.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(value) ||
    ['__proto__', 'constructor', 'prototype'].includes(value)) fail();
}
function uuid(value) { if (typeof value !== 'string' || !uuidPattern.test(value)) fail(); }
function n(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum) fail();
}
function cursor(value) { exact(value, ['epoch', 'seq']); n(value.epoch); n(value.seq); }
function atOrBefore(value, cut) {
  cursor(value); if (value.epoch > cut.epoch || value.seq > cut.seq) fail();
}
function pending(value, line) {
  if (value === null) return;
  exact(value, ['sourceId', 'activeAdoptionId', 'pendingRevisionId', 'pendingRawVersion',
    'baseCoreSlipVersion', 'bindingId', 'bindingVersion']);
  opaque(value.sourceId); for (const k of ['activeAdoptionId', 'pendingRevisionId', 'bindingId']) uuid(value[k]);
  n(value.pendingRawVersion); n(value.baseCoreSlipVersion, 0); n(value.bindingVersion);
  if (value.sourceId !== line.lineId || value.pendingRawVersion !== line.rawLineVersion) fail();
}
function state(value, cut) {
  exact(value, ['fieldPart', 'sourceStates']);
  exact(value.fieldPart, ['status', 'version', 'changedAtCursor']);
  if (!['weighing', 'complete'].includes(value.fieldPart.status)) fail();
  n(value.fieldPart.version); atOrBefore(value.fieldPart.changedAtCursor, cut);
  list(value.sourceStates); const lines = new Map();
  for (const s of value.sourceStates) {
    exact(s, ['lineId', 'rawLineVersion', 'latestSourceVersion', 'rawDirty', 'pendingContext', 'coreGate']);
    opaque(s.lineId); n(s.rawLineVersion);
    if (s.latestSourceVersion !== null) { n(s.latestSourceVersion); if (s.latestSourceVersion > cut.seq) fail(); }
    if (typeof s.rawDirty !== 'boolean' || !gates.has(s.coreGate) || lines.has(s.lineId)) fail();
    pending(s.pendingContext, s);
    if ((s.pendingContext === null) !== (s.coreGate === 'UNADOPTED')) fail();
    lines.set(s.lineId, s);
  }
  return lines;
}
// Same closed sidecar is shared by producer ACK and complete business snapshot.
// This is schema validation, not permission or adoption eligibility.
export function decodeFieldProducerState(value, cut) {
  cursor(cut); state(value, cut); return structuredClone(value);
}
// Plain exact decimal strings are validated without binary-double conversion.
// Scale/trailing zeros remain untouched in the returned source document.
function decimal(value) {
  scalar(value, 4096);
  if (!/^[0-9]+(?:\.[0-9]+)?$/.test(value)) fail();
  const [whole, fraction = ''] = value.split('.');
  return { coefficient: BigInt(whole + fraction), scale: fraction.length };
}
function compare(a, b) {
  const scale = Math.max(a.scale, b.scale);
  const left = a.coefficient * 10n ** BigInt(scale - a.scale), right = b.coefficient * 10n ** BigInt(scale - b.scale);
  return left < right ? -1 : left > right ? 1 : 0;
}
function sources(value, cut) {
  list(value); const ids = new Set();
  for (const s of value) {
    exact(s, ['readingId', 'sourceVersion', 'grossDecimal', 'deductionDecimal', 'unitCode',
      ...(s && Object.hasOwn(s, 'measurementVersion') ? ['measurementVersion', 'tareDecimal', 'dustRateDecimal'] : [])]);
    opaque(s.readingId); n(s.sourceVersion); opaque(s.unitCode);
    if (s.sourceVersion > cut.seq || ids.has(s.readingId)) fail(); ids.add(s.readingId);
    if (Object.hasOwn(s, 'measurementVersion')) { verifyFieldFiveMeasurementSource(s); continue; }
    const gross = decimal(s.grossDecimal), deduction = decimal(s.deductionDecimal);
    if (compare(gross, { coefficient: 999999n, scale: 1 }) > 0 || compare(deduction, gross) > 0 ||
      (s.unitCode !== 'kg' && deduction.coefficient !== 0n)) fail();
  }
}
function accepted(result) {
  if (result.reasonCode !== null || typeof result.changed !== 'boolean') fail();
  cursor(result.cursor); const lines = state(result.fieldState, result.cursor);
  list(result.affectedLines); const affected = new Set();
  for (const line of result.affectedLines) {
    exact(line, ['lineId', 'lineVersion', 'fence']); opaque(line.lineId); n(line.lineVersion); n(line.fence);
    if (affected.has(line.lineId) || lines.get(line.lineId)?.rawLineVersion !== line.lineVersion) fail();
    affected.add(line.lineId);
  }
  sources(result.recordedSources, result.cursor);
  const action = result.action, completed = action === 'completeReading' || action === 'correctReading';
  if (completed) {
    if (result.recordedSources.length !== 1 || result.affectedLines.length < 1 ||
      result.affectedLines.length > (action === 'correctReading' ? 2 : 1) || result.tombstones !== null ||
      (result.changed && result.recordedSources[0].sourceVersion !== result.cursor.seq)) fail();
  } else {
    if (result.recordedSources.length !== 0) fail();
    if (action === 'removeLine' || action === 'removeReading') {
      if (!result.changed || result.affectedLines.length !== 1) fail();
      exact(result.tombstones, ['lineId', 'readingId', 'removedReadingsCount']); n(result.tombstones.removedReadingsCount, 0);
      if (action === 'removeLine') {
        if (result.tombstones.lineId !== result.affectedLines[0].lineId || result.tombstones.readingId !== null) fail();
      } else {
        if (result.tombstones.lineId !== null || result.tombstones.removedReadingsCount !== 1) fail();
        opaque(result.tombstones.readingId);
      }
    } else {
      if (result.tombstones !== null) fail();
      if (action === 'discardWork') {
        // 送信済み（complete）の来場も伝票でなければ消せる（大王 2026-10-23）。field part は削除で変わらない
        if (!result.changed || result.affectedLines.length !== 0) fail();
      } else if (action === 'amendPlate') {
        // Work level, no line. A changed plate reopens a sent field part (weighing again, to be sent again), unless the office
        // already took the work: then it stays complete and nothing is asked again (ruling 176 1). An unchanged one moves nothing.
        if (result.affectedLines.length !== 0) fail();
      } else if (action === 'markFieldPartCompleted') {
        if (result.affectedLines.length !== 0 || result.fieldState.fieldPart.status !== 'complete') fail();
      } else if (!result.changed || result.affectedLines.length !== 1 || result.fieldState.fieldPart.status !== 'weighing') fail();
    }
  }
}
function known(value, expected) {
  exact(value, ['wireVersion', 'kind', 'result', 'digestVersion', 'digest']);
  if (value.wireVersion !== 'field-producer/1' || value.kind !== 'write' ||
    value.digestVersion !== 'sw-digest/2' || value.digest !== expected.digest) fail();
  const r = value.result;
  exact(r, ['action', 'requestId', 'workId', 'outcome', 'reasonCode', 'changed', 'cursor',
    'affectedLines', 'recordedSources', 'tombstones', 'fieldState']);
  if (r.action !== expected.action || r.requestId !== expected.requestId || r.workId !== expected.workId) fail();
  if (r.outcome === 'accepted') accepted(r);
  else {
    list(r.affectedLines); list(r.recordedSources);
    if (r.outcome !== 'rejected' || !reasons.has(r.reasonCode) || r.changed !== false || r.cursor !== null ||
      r.affectedLines.length !== 0 || r.recordedSources.length !== 0 || r.tombstones !== null || r.fieldState !== null) fail();
  }
  return structuredClone(r);
}
export function decodeFieldProducerReply(value, expected, queried = false) {
  exact(expected, ['action', 'requestId', 'workId', 'digest']);
  if (!actions.has(expected.action) || typeof expected.digest !== 'string' || !hashPattern.test(expected.digest) ||
    typeof queried !== 'boolean') fail();
  opaque(expected.requestId); uuid(expected.workId);
  if (!queried) return known(value, expected);
  exact(value, ['wireVersion', 'kind', 'result']);
  if (value.wireVersion !== 'field-producer/1' || value.kind !== 'query') fail();
  exact(value.result, ['requestKind', 'reply']); if (value.result.requestKind !== 'producer') fail();
  const r = value.result.reply;
  // The unknown query is a six-key short object, NOT a write envelope/ACK.
  const outcome = r && Object.getOwnPropertyDescriptor(r, 'outcome');
  if (outcome && Object.hasOwn(outcome, 'value') && outcome.value === 'unknown') {
    exact(r, ['requestId', 'workId', 'outcome', 'reasonCode', 'digestVersion', 'digest']);
    if (r.requestId !== expected.requestId || r.workId !== expected.workId || r.reasonCode !== 'RESULT_UNKNOWN' ||
      r.digestVersion !== null || r.digest !== null) fail();
    return structuredClone(r);
  }
  return known(r, expected);
}
export function decodeFieldProducerReplyJson(text, expected, queried = false) {
  return decodeFieldProducerReply(parseFieldReplyJson(text), expected, queried);
}
