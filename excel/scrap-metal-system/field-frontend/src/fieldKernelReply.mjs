import { parseFieldReplyJson } from './fieldReplyJson.mjs';

// Fixed3fa FIELD kernel ACK/query object-shape boundary. Not a JSON token parser,
// authentication verifier or producer/snapshot decoder. Caller supplies the original digest.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
const rejected = new Set(['CLIENT_SEQUENCE_CONFLICT', 'STALE_EPOCH', 'VERSION_CONFLICT', 'STALE_FENCE',
  'LEASE_REQUIRED', 'LEASE_HELD', 'LEASE_EXPIRED', 'TARGET_NOT_FOUND', 'TARGET_DELETED', 'TARGET_EXISTS',
  'WORK_NOT_EDITABLE', 'STALE_BINDING', 'RECONCILIATION_REQUIRED', 'COUNTER_EXHAUSTED']);
const unknown = new Set(['RESULT_UNKNOWN', 'RESULT_EXPIRED', 'TEMPORARILY_UNAVAILABLE']);
const kinds = new Set(['createWork', 'line', 'lease']);
const fail = () => { throw new TypeError('field kernel: invalid reply'); };
function exact(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== names.length || names.some(name => {
      const d = Object.getOwnPropertyDescriptor(value, name);
      return !d || !d.enumerable || !Object.hasOwn(d, 'value');
    })) fail();
}
function n(value) { if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) fail(); }
function work(value) { if (typeof value !== 'string' || !uuid.test(value)) fail(); }
function opaque(value) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(value) ||
    ['__proto__', 'constructor', 'prototype'].includes(value)) fail();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail();
    } else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
  if (new TextEncoder().encode(value).length > 128) fail();
}
function cursor(value) { exact(value, ['epoch', 'seq']); n(value.epoch); n(value.seq); }
function lease(value) {
  exact(value, ['held', 'holderRef', 'expiresAtMs']);
  if (typeof value.held !== 'boolean') fail();
  if (value.held) { opaque(value.holderRef); n(value.expiresAtMs); }
  else if (value.holderRef !== null || value.expiresAtMs !== null) fail();
}

export function decodeFieldKernelReply(value, expected, queried = false) {
  exact(expected, ['requestKind', 'requestId', 'workId', 'digest']);
  if (!kinds.has(expected.requestKind) || typeof queried !== 'boolean' ||
    typeof expected.digest !== 'string' || !hash.test(expected.digest)) fail();
  opaque(expected.requestId);
  if (expected.workId !== null) work(expected.workId);
  else if (expected.requestKind !== 'createWork') fail();
  exact(value, ['wireVersion', 'kind', 'result', 'digestVersion', 'digest']);
  if (value.wireVersion !== 'sw-wire/1' || value.kind !== (queried ? 'query' : expected.requestKind)) fail();
  let result = value.result;
  if (queried) {
    exact(result, ['requestKind', 'reply']);
    if (result.requestKind !== expected.requestKind) fail();
    result = result.reply;
  }
  const isLease = expected.requestKind === 'lease', isCreate = expected.requestKind === 'createWork';
  exact(result, ['requestId', 'workId', 'outcome', 'reasonCode', 'cursor', 'lineVersion', 'fence', ...(isLease ? ['lease'] : [])]);
  if (result.requestId !== expected.requestId || (expected.workId !== null && result.workId !== expected.workId)) fail();
  if (result.workId !== null) work(result.workId);
  else if (!isCreate) fail();
  if (result.outcome === 'accepted') {
    if (result.reasonCode !== null || result.workId === null) fail();
    cursor(result.cursor);
    if (!isCreate) { n(result.lineVersion); n(result.fence); }
    if (isLease) lease(result.lease);
  } else {
    if (!(result.outcome === 'rejected' ? rejected : result.outcome === 'unknown' ? unknown : new Set()).has(result.reasonCode) ||
      result.cursor !== null || result.lineVersion !== null || result.fence !== null ||
      (isCreate && result.outcome === 'rejected' && result.workId !== null) || (isLease && result.lease !== null)) fail();
  }
  if (isCreate && (result.lineVersion !== null || result.fence !== null)) fail();
  const absent = value.digestVersion === null && value.digest === null;
  if (absent ? result.outcome !== 'unknown' : value.digestVersion !== 'sw-digest/2' ||
    typeof value.digest !== 'string' || !hash.test(value.digest) || value.digest !== expected.digest) fail();
  return structuredClone(result);
}

export function decodeFieldKernelReplyJson(text, expected, queried = false) {
  // Ordinary mode keeps safe-N-only tokens. Array support does not relax the
  // complete ACK/query shape validator; snapshot decimals are explicitly opt-in.
  return decodeFieldKernelReply(parseFieldReplyJson(text), expected, queried);
}
