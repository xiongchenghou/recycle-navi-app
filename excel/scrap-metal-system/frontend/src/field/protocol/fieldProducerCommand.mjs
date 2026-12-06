// Frozen producer object boundary, not authentication, business adoption or a JSON-token parser.
// No actor derivation, HTTP, digest framing/hash, numeric raw conversion or defaulted inputs.
const encoder = new TextEncoder();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^[0-9a-f]{64}$/;
const inputNames = ['itemId', 'unitCode', 'weight', 'deductionWeight'];
const optionalInputNames = ['tareWeight', 'dustRate'];
const pendingNames = ['sourceId', 'activeAdoptionId', 'pendingRevisionId', 'pendingRawVersion', 'baseCoreSlipVersion', 'bindingId', 'bindingVersion'];
const lineNames = ['requestId', 'workId', 'epoch', 'lineId', 'readingId', 'expectedVersion', 'fence', 'clientSeq', 'type', 'payload'];
const payloadNames = {
  completeReading: ['masterRevision', 'pendingContext'],
  correctReading: ['inputs', 'reason', 'masterRevision', 'target', 'pendingContext'],
  removeReading: ['reason', 'pendingContext'],
  removeLine: ['reason', 'pendingContext'],
  markFieldPartCompleted: ['pendingContext'],
  discardWork: ['pendingContext'],
  amendPlate: ['plate'],
  reopenFieldPartOnNewGoods: ['inputs', 'source', 'createLine', 'masterRevision', 'pendingContext'],
};
const fail = () => { throw new TypeError('field producer: invalid object shape'); };
// 補改車牌 (amendPlate, backend PR #762): the same rules as the PC plateValidation / the server's FieldBusinessCodec. A blank
// part is null on the wire and "" in the canonical array; the number (車番) is 0–4 digits ("" = 未入力, 10-26 ruling 134).
const PLATE_KANA = 'あいうえかきくけこさすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるれろわを';
export const WORK_LEVEL_TYPES = Object.freeze(['markFieldPartCompleted', 'discardWork', 'amendPlate']);
function plate(value) {
  exact(value, ['number', 'region', 'class', 'kana']);
  if (typeof value.number !== 'string' || !/^[0-9]{0,4}$/.test(value.number)) fail();
  for (const key of ['region', 'class', 'kana']) if (value[key] !== null && (typeof value[key] !== 'string' || value[key] === '')) fail();
  if (value.region !== null && (value.region.length > 12 || !/^[\p{L}\p{N}ー・]+$/u.test(value.region))) fail();
  if (value.class !== null && !/^[0-9][0-9ACFHKLMPXY]{0,2}$/.test(value.class)) fail();
  if (value.kana !== null && (value.kana.length !== 1 || !PLATE_KANA.includes(value.kana))) fail();
}
function plain(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail();
}
function exact(value, names) {
  plain(value);
  if (Reflect.ownKeys(value).length !== names.length || names.some(name => {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    return !descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value');
  })) fail();
}
function scalar(value, maxBytes) {
  if (typeof value !== 'string') fail();
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail();
    } else if (code >= 0xdc00 && code <= 0xdfff) fail();
  }
  if (encoder.encode(value).length > maxBytes) fail();
}
function opaque(value) {
  scalar(value, 128);
  if (value === '' || /[\s\p{White_Space}\p{Cc}]/u.test(value) || ['__proto__', 'constructor', 'prototype'].includes(value)) fail();
}
function uuid(value) { if (typeof value !== 'string' || !uuidPattern.test(value)) fail(); }
function number(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < minimum) fail();
}
function inputs(value) {
  plain(value);
  const names = [...inputNames, ...optionalInputNames.filter(key => Object.hasOwn(value, key))];
  exact(value, names); for (const key of names) scalar(value[key], 4096);
}
function pending(value, lineId, expectedVersion) {
  if (value === null) return;
  exact(value, pendingNames); opaque(value.sourceId);
  for (const key of ['activeAdoptionId', 'pendingRevisionId', 'bindingId']) uuid(value[key]);
  number(value.pendingRawVersion); number(value.baseCoreSlipVersion, 0); number(value.bindingVersion);
  if (value.sourceId !== lineId || value.pendingRawVersion !== expectedVersion) fail();
}
function lineTuple(version, fence, context, createLine, lineId) {
  if (typeof createLine !== 'boolean') fail();
  if (createLine) { if (version !== null || fence !== null || context !== null) fail(); }
  else { number(version); number(fence); pending(context, lineId, version); }
}
function target(value) {
  if (value === null) return;
  exact(value, ['lineId', 'expectedVersion', 'fence', 'createLine', 'pendingContext']);
  opaque(value.lineId); lineTuple(value.expectedVersion, value.fence, value.pendingContext, value.createLine, value.lineId);
}
function command(value) {
  // Validate discriminant as an own data property before accessing it.
  plain(value);
  const descriptor = Object.getOwnPropertyDescriptor(value, 'type');
  if (!descriptor || !Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'string' || !Object.hasOwn(payloadNames, descriptor.value)) fail();
  const type = descriptor.value;
  const signal = WORK_LEVEL_TYPES.includes(type), reopen = type === 'reopenFieldPartOnNewGoods';
  exact(value, signal ? ['requestId', 'workId', 'epoch', 'expectedWorkSeq', 'clientSeq', 'type', 'payload'] :
    [...lineNames, ...(reopen ? ['expectedWorkSeq'] : [])]);
  opaque(value.requestId); uuid(value.workId); number(value.epoch); number(value.clientSeq, 0);
  exact(value.payload, payloadNames[type]);
  const p = value.payload;
  if (signal || reopen) number(value.expectedWorkSeq);
  if (type === 'amendPlate') plate(p.plate);
  else if (signal) { if (p.pendingContext !== null) fail(); }
  else {
    opaque(value.lineId);
    if (type === 'removeLine') { if (value.readingId !== null) fail(); } else opaque(value.readingId);
    if (reopen) {
      if (p.source !== 'small') fail();
      lineTuple(value.expectedVersion, value.fence, p.pendingContext, p.createLine, value.lineId);
    } else { number(value.expectedVersion); number(value.fence); pending(p.pendingContext, value.lineId, value.expectedVersion); }
  }
  if (Object.hasOwn(p, 'inputs')) inputs(p.inputs);
  if (Object.hasOwn(p, 'reason') && p.reason !== null) scalar(p.reason, 4096);
  if (Object.hasOwn(p, 'masterRevision') && (typeof p.masterRevision !== 'string' || !revisionPattern.test(p.masterRevision))) fail();
  if (Object.hasOwn(p, 'target')) target(p.target);
  return structuredClone(value);
}
export function normalizeFieldProducerEnvelope(value) {
  exact(value, ['wireVersion', 'deviceKey', 'clientSessionKey', 'command']);
  if (value.wireVersion !== 'field-producer/1') fail();
  opaque(value.deviceKey); opaque(value.clientSessionKey);
  const normalized = { wireVersion: value.wireVersion, deviceKey: value.deviceKey, clientSessionKey: value.clientSessionKey, command: command(value.command) };
  // Bounds the canonical object encoding only; original whitespace/duplicate tokens are a wire-parser concern.
  if (encoder.encode(JSON.stringify(normalized)).length > 262144) fail();
  return normalized;
}
const pendingArray = value => value === null ? null : pendingNames.map(key => value[key]);
const targetArray = value => value === null ? null : [value.lineId, value.expectedVersion, value.fence, value.createLine, pendingArray(value.pendingContext)];
const inputArray = value => Object.keys(value).sort().map(key => [key, value[key]]);
export function producerBusinessArray(value) {
  const c = command(value), p = c.payload;
  if (['markFieldPartCompleted','discardWork'].includes(c.type)) return [c.workId, c.epoch, c.expectedWorkSeq, c.clientSeq, c.type, null];
  if (c.type === 'amendPlate') return [c.workId, c.epoch, c.expectedWorkSeq, c.clientSeq, c.type, [p.plate.number, p.plate.region ?? '', p.plate.class ?? '', p.plate.kana ?? '']];
  const base = [c.workId, c.epoch, c.lineId, c.readingId, c.expectedVersion, c.fence, c.clientSeq, c.type];
  switch (c.type) {
    case 'completeReading': return [...base, p.masterRevision, pendingArray(p.pendingContext)];
    case 'correctReading': return [...base, p.reason, p.masterRevision, inputArray(p.inputs), targetArray(p.target), pendingArray(p.pendingContext)];
    case 'removeReading':
    case 'removeLine': return [...base, p.reason, pendingArray(p.pendingContext)];
    case 'reopenFieldPartOnNewGoods': return [...base, c.expectedWorkSeq, p.source, p.createLine, p.masterRevision, inputArray(p.inputs), pendingArray(p.pendingContext)];
    default: fail();
  }
}
