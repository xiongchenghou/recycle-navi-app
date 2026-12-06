import {verifyFieldFiveMeasurementSource} from './fieldFiveMeasurement.mjs';
import { parseFieldReplyJson } from './fieldReplyJson.mjs';
import { decodeFieldBusinessSnapshot } from './fieldBusinessSnapshot.mjs';
export const UNASSIGNED_REVISION = '0'.repeat(64);
// ゴミ（外場ゴミ 案 1・契約 field-gomi-contract §1）: productId 'gomi'・masterRevision は 0 が 63 個＋'1'（後端 FieldCatalogService.GARBAGE_REVISION）
export const GARBAGE_ID = 'gomi';
export const GARBAGE_REVISION = '0'.repeat(63) + '1';

// Fixed e4a5 field-business-snapshot/2 consumer. No source inference, HTTP,
// authorization or adoption-button policy. Caller receives one fully validated cut.
const fail = () => { throw new TypeError('field reading source: invalid snapshot'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(k => {
      const d = Object.getOwnPropertyDescriptor(value, k);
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
function id(value) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(value) ||
    ['__proto__', 'constructor', 'prototype'].includes(value) || new TextEncoder().encode(value).length > 128) fail();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail(); }
    else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
}
function positive(value) { if (!Number.isSafeInteger(value) || value <= 0) fail(); }
function decimal(value) {
  if (typeof value !== 'string' || value.length > 128 || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value)) fail();
  const [whole, fraction = ''] = value.split('.');
  return { coefficient: BigInt(whole + fraction), scale: fraction.length };
}
function measured(source, recorded) {
  if (Object.hasOwn(source, 'measurementVersion')) { verifyFieldFiveMeasurementSource(source, recorded.value); return; }
  const gross = decimal(source.grossDecimal), deduction = decimal(source.deductionDecimal);
  const scale = Math.max(gross.scale, deduction.scale);
  const g = gross.coefficient * 10n ** BigInt(scale - gross.scale);
  const d = deduction.coefficient * 10n ** BigInt(scale - deduction.scale);
  if (g * 10n > 999999n * 10n ** BigInt(scale) || d > g || (source.unitCode !== 'kg' && d !== 0n)) fail();
  // Java compares BigDecimal.subtract(...).doubleValue() with recorded net.
  // Subtract exact integers first, then round once; do not subtract two Doubles.
  if (!Object.is(Number(`${g - d}e-${scale}`), recorded.value)) fail();
}
export function decodeFieldReadingSourceSnapshot(value, expected) {
  exact(value, ['wireVersion', 'kind', 'result']);
  if (value.wireVersion !== 'field-producer/1' || value.kind !== 'snapshotV2') fail();
  const r = value.result; exact(r, ['workId', 'atCursor', 'kernel', 'fieldState', 'readingSources']);
  const view = decodeFieldBusinessSnapshot({ wireVersion: value.wireVersion, kind: 'snapshot', result: {
    workId: r.workId, atCursor: r.atCursor, kernel: r.kernel, fieldState: r.fieldState,
  } }, expected);
  const k = view.kernel.result; positive(k.summary.callNumber);
  const live = new Map();
  for (const [lineId, line] of Object.entries(k.state.lines)) {
    positive(line.version); positive(line.fence);
    for (const [readingId, reading] of Object.entries(line.readings)) live.set(readingId, { lineId, line, reading });
  }
  list(r.readingSources); const seen = new Set(); let previous = null;
  for (const row of r.readingSources) {
    exact(row, ['lineId', 'readingId', 'currentLineVersion', 'sourceStatus', 'recordedSource']);
    const target = live.get(row.readingId);
    if (!target || row.lineId !== target.lineId || seen.has(row.readingId)) fail();
    positive(row.currentLineVersion); if (row.currentLineVersion !== target.line.version) fail();
    // JS string comparisons and Java String.compareTo both use UTF-16 code units.
    if (previous && !(previous.lineId < row.lineId ||
      (previous.lineId === row.lineId && previous.readingId < row.readingId))) fail();
    previous = row; seen.add(row.readingId);
    const recorded = target.reading.recorded, s = row.recordedSource;
    if (row.sourceStatus === 'UNRECORDED') { if (recorded !== null || s !== null) fail(); continue; }
    if (row.sourceStatus === 'UNAVAILABLE') { if (recorded === null || s !== null) fail(); continue; }
    if (row.sourceStatus !== 'AUTHORITATIVE' || recorded === null) fail();
    exact(s, ['sourceVersion', 'sourceEpoch', 'sourceLineId', 'sourceLineVersion', 'productId', 'source',
      'unitCode', 'masterRevision', 'grossDecimal', 'deductionDecimal',
      ...(Object.hasOwn(s, 'measurementVersion') ? ['measurementVersion', 'tareDecimal', 'dustRateDecimal'] : [])]);
    positive(s.sourceVersion); positive(s.sourceEpoch); positive(s.sourceLineVersion);
    if (s.sourceVersion > view.atCursor.seq || s.sourceEpoch > view.atCursor.epoch) fail(); id(s.sourceLineId); id(s.unitCode);
    // 品名未入力（10-26 晚 裁定 141）: productId null ⇔ masterRevision が 0×64・単位は kg だけ
    const unassigned = s.productId === null;
    if (unassigned !== (s.masterRevision === UNASSIGNED_REVISION) || (unassigned && s.unitCode !== 'kg')) fail();
    // ゴミ: productId 'gomi' ⇔ masterRevision が GARBAGE_REVISION・単位は kg だけ
    const garbage = s.productId === GARBAGE_ID;
    if (garbage !== (s.masterRevision === GARBAGE_REVISION) || (garbage && s.unitCode !== 'kg')) fail();
    if ((!unassigned && !garbage && (typeof s.productId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(s.productId) || BigInt(s.productId) > 9223372036854775807n)) ||
      s.source !== 'small' || typeof s.masterRevision !== 'string' || !/^[0-9a-f]{64}$/.test(s.masterRevision) ||
      recorded.source !== s.source || recorded.unitCode !== s.unitCode) fail();
    measured(s, recorded);
  }
  if (seen.size !== live.size) fail();
  return { ...view, readingSources: structuredClone(r.readingSources) };
}
export function decodeFieldReadingSourceSnapshotJson(text, expected) {
  return decodeFieldReadingSourceSnapshot(parseFieldReplyJson(text, { snapshot: true }), expected);
}
