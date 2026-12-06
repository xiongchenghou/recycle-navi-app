import { parseFieldReplyJson } from './fieldReplyJson.mjs';
import { decodeFieldJoinReceipt } from './fieldPairingCodec.mjs';
import { decodeFieldKernelReplyJson } from './fieldKernelReply.mjs';
import { normalizeFieldProducerEnvelope } from './fieldProducerCommand.mjs';
import { decodeFieldProducerReplyJson } from './fieldProducerReply.mjs';
import { decodeFieldReadingSourceSnapshotJson } from './fieldReadingSourceSnapshot.mjs';
import { decodeFieldCatalogReplyJson } from './fieldCatalogReply.mjs';
import { decodeFieldWorkListReplyJson } from './fieldWorkListReply.mjs';
import { decodeFieldWorkDiscardEligibilityJson } from './fieldWorkDiscardEligibility.mjs';

// Fixed FIELD write/query and explicit source-v2 readonly snapshot HTTP operations.
// No automatic retry, STAFF proxy, event projection, durable queue, App wiring or server authorization.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fields = new Set(['itemId', 'unitCode', 'weight', 'grossWeight', 'tareWeight', 'deductionWeight', 'garbageWeight', 'dustRate']);
function failure(code, status) {
  const error = new Error(code); error.code = code;
  if (status !== undefined) error.status = status;
  return error;
}
const invalid = () => { throw failure('FIELD_REQUEST_INVALID'); };
function data(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).some(k => typeof k !== 'string' || !Object.getOwnPropertyDescriptor(value, k).enumerable ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value'))) invalid();
}
function keys(value, names) { data(value); if (Object.keys(value).length !== names.length || names.some(k => !Object.hasOwn(value, k))) invalid(); }
function text(value, max, nonempty = false) {
  if (typeof value !== 'string' || (nonempty && !value)) invalid();
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) invalid(); }
    else if (c >= 0xdc00 && c <= 0xdfff) invalid();
  }
  if (new TextEncoder().encode(value).length > max) invalid();
}
function id(value) {
  text(value, 128, true);
  if (!value.trim() || /[\u0000-\u001f\u007f-\u009f]/u.test(value) || ['__proto__', 'constructor', 'prototype'].includes(value)) invalid();
}
function n(value) { if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) invalid(); }
function work(value) { if (typeof value !== 'string' || !uuid.test(value)) invalid(); }
function expectation(requestKind, requestId, workId, digest) {
  if (!['createWork', 'line', 'lease'].includes(requestKind) || typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) invalid();
  id(requestId); if (workId !== null) work(workId); else if (requestKind !== 'createWork') invalid();
  return { requestKind, requestId, workId, digest };
}
function producerExpectation(original) {
  keys(original, ['action', 'requestId', 'workId', 'digest']);
  if (!['completeReading', 'correctReading', 'removeReading', 'removeLine',
    'markFieldPartCompleted', 'discardWork', 'amendPlate', 'reopenFieldPartOnNewGoods'].includes(original.action) ||
    typeof original.digest !== 'string' || !/^[0-9a-f]{64}$/.test(original.digest)) invalid();
  id(original.requestId); work(original.workId); return structuredClone(original);
}
function origin(value) {
  const url = new URL(value), local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) || url.username || url.password ||
    url.search || url.hash || !['/', '/api', '/api/'].includes(url.pathname)) invalid();
  return url.origin;
}
async function replyText(response, budget = 262144, preserveBom = false) {
  // Fixed per-route client budget; not a measurement of server capacity.
  if (response.redirected || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
    !response.body) throw failure('FIELD_REPLY_INVALID');
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength; if (length > budget) { await reader.cancel(); throw failure('FIELD_REPLY_INVALID'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBom }).decode(bytes);
  } finally { reader.releaseLock(); }
}

export function createFieldKernelHttpPorts({ baseUrl, session, clientSessionKey, fetchImpl = globalThis.fetch }) {
  const api = origin(baseUrl), bound = structuredClone(decodeFieldJoinReceipt(session)); id(clientSessionKey);
  if (typeof fetchImpl !== 'function') invalid();
  const context = { wireVersion: 'sw-wire/1', deviceKey: bound.deviceKey, clientSessionKey };
  async function request(route, extra, expected, producer = false) {
    const body = JSON.stringify({ ...context, ...(producer ? { wireVersion: 'field-producer/1' } : {}), ...extra });
    if (new TextEncoder().encode(body).length > 262144) invalid();
    let response;
    try {
      // No cache: 'no-store' on POST: Chromium then skips the CORS preflight cache and sends an OPTIONS before every request
      // (2026-10-22 DT3: 187 POST + 187 OPTIONS a minute). A POST reply is never served from the HTTP cache anyway.
      response = await fetchImpl(`${api}/api/field-agent/shared-work/${route}`, {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Field-Key': bound.credential }, body,
      });
    } catch { throw failure('FIELD_REQUEST_UNKNOWN'); }
    if (response.status !== 200) {
      const error=failure('FIELD_HTTP_REJECTED',response.status);
      if(producer===true&&expected?.action==='discardWork'&&[400,404,405].includes(response.status)){
        const json=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json';
        if(!json&&[404,405].includes(response.status))error.discardDisposition='unsupported';
        else if(json)try{
          const v=parseFieldReplyJson(await replyText(response,2048));keys(v,['wireVersion','error']);keys(v.error,['code']);
          if(v.wireVersion==='field-producer/1'&&v.error.code==='INVALID_SCHEMA'&&response.status===400){error.protocolCode='INVALID_SCHEMA';error.discardDisposition='unsupported';}
          if(v.wireVersion==='field-producer/1'&&v.error.code==='NOT_AUTHORIZED'&&response.status===404){error.protocolCode='NOT_AUTHORIZED';error.discardDisposition='not-authorized';}
        }catch{/* Unknown error body is not a business receipt or a confirmed unsupported route. */}
      }
      try { await response.body?.cancel(); } catch { /* HTTP status already prohibits ACK. */ }
      throw error;
    }
    try {
      const snapshot = route === 'business-snapshot-v2';
      // List's strict byte codec rejects a leading BOM; do not silently remove
      // it before its lexical validator. Other route decoding is unchanged.
      const text = await replyText(response, snapshot ? 1048576 : route === 'discard-eligibility' ? 2048 : 262144, route === 'list');
      if (snapshot) return decodeFieldReadingSourceSnapshotJson(text, expected);
      if (route === 'list') return decodeFieldWorkListReplyJson(text);
      if (route === 'discard-eligibility') return decodeFieldWorkDiscardEligibilityJson(text, expected);
      return producer ? decodeFieldProducerReplyJson(text, expected, route === 'business-query') :
        decodeFieldKernelReplyJson(text, expected, route === 'query');
    }
    catch { throw failure('FIELD_REPLY_INVALID'); }
  }
  return {
    async readWorks(command) {
      keys(command, ['afterToken', 'limit']); n(command.limit);
      if (command.limit < 1 || command.limit > 100) invalid();
      if (command.afterToken !== null) {
        text(command.afterToken, 1024, true);
        if (/^[\u0009-\u000d\u001c-\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/u.test(command.afterToken) ||
          /[\u0000-\u001f\u007f-\u009f]/u.test(command.afterToken) || ['__proto__', 'constructor', 'prototype'].includes(command.afterToken)) invalid();
      }
      // Server checks scoped token/expiry; no write identity or digest is created.
      return request('list', structuredClone(command), null);
    },
    async readCatalog(command) {
      keys(command, ['afterToken', 'limit']); n(command.limit);
      if (command.limit < 1 || command.limit > 100) invalid();
      if (command.afterToken !== null) {
        // Signed scope/expiry are server responsibilities; token is opaque here.
        if (typeof command.afterToken !== 'string' || !command.afterToken.length || command.afterToken.length > 1024) invalid();
        text(command.afterToken, 4096, true);
      }
      const captured = structuredClone(command), query = new URLSearchParams({ limit: String(captured.limit) });
      if (captured.afterToken !== null) query.set('afterToken', captured.afterToken);
      // Ask for the translated product names (#782: only sent when names=true; an older backend ignores it and sends none).
      query.set('names', 'true');
      let response;
      try {
        response = await fetchImpl(`${api}/api/field-agent/catalog?${query}`, {
          method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
          headers: { Accept: 'application/json', 'X-Field-Key': bound.credential },
        });
      } catch { throw failure('FIELD_REQUEST_UNKNOWN'); }
      if (response.status !== 200) {
        try { await response.body?.cancel(); } catch { /* Never interpret errors as empty catalog. */ }
        throw failure('FIELD_HTTP_REJECTED', response.status);
      }
      try { return decodeFieldCatalogReplyJson(await replyText(response)); }
      catch { throw failure('FIELD_REPLY_INVALID'); }
    },
    async readSnapshotV2(command) {
      keys(command, ['workId', 'minCursor']); work(command.workId);
      if (command.minCursor !== null) {
        keys(command.minCursor, ['epoch', 'seq']); n(command.minCursor.epoch); n(command.minCursor.seq);
      }
      const captured = structuredClone(command);
      // This is a read, not a new request identity/receipt. No old-kind fallback.
      return request('business-snapshot-v2', captured, captured, true);
    },
    async readDiscardEligibility(command) {
      keys(command, ['workId']); work(command.workId);
      const captured = structuredClone(command);
      return request('discard-eligibility', captured, captured, true);
    },
    async businessWrite(command, digest) {
      let captured;
      try {
        captured = normalizeFieldProducerEnvelope({ wireVersion: 'field-producer/1',
          deviceKey: bound.deviceKey, clientSessionKey, command }).command;
      } catch { invalid(); }
      const expected = producerExpectation({ action: captured.type, requestId: captured.requestId, workId: captured.workId, digest });
      return request('business-write', { command: captured }, expected, true);
    },
    async queryProducerOutcome(original) {
      const expected = producerExpectation(original);
      // Digest/action are local checks; this route's five-key request has neither
      // requestKind nor digest. Its known reply embeds the full original envelope.
      return request('business-query', { requestId: expected.requestId, workId: expected.workId }, expected, true);
    },
    async lease(command, digest) {
      keys(command, ['requestId', 'workId', 'epoch', 'lineId', 'expectedVersion', 'fence', 'clientSeq', 'action']);
      const expected = expectation('lease', command.requestId, command.workId, digest);
      n(command.epoch); id(command.lineId); n(command.expectedVersion); n(command.fence); n(command.clientSeq);
      // FIELD terminals cannot take over another holder's lease.
      if (!['acquire', 'renew', 'release'].includes(command.action)) invalid();
      return request('lease', structuredClone(command), expected);
    },
    async createWork(command, digest) {
      keys(command, ['requestId', 'plate', 'vehicleHint']); keys(command.plate, ['number', 'region', 'class', 'kana']);
      text(command.plate.number, 32); // 空＝車番未入力（10-26 裁定 140）。送信は車番が入るまで後端が PLATE_REQUIRED で断る（11-08 大王「至少得有一个车号吧」・141 を覆す）
      for (const k of ['region', 'class', 'kana']) if (command.plate[k] !== null) text(command.plate[k], 64, true);
      if (command.vehicleHint !== null) text(command.vehicleHint, 256);
      const expected = expectation('createWork', command.requestId, null, digest);
      return request('create', structuredClone(command), expected);
    },
    async send(command, digest) {
      data(command); const hasStatus = Object.hasOwn(command, 'status');
      keys(command, ['requestId', 'workId', 'epoch', 'lineId', 'readingId', 'expectedVersion', 'fence', 'clientSeq', 'type', 'payload', ...(hasStatus ? ['status'] : [])]);
      if (hasStatus && command.status !== 'pending') invalid();
      const expected = expectation('line', command.requestId, command.workId, digest);
      n(command.epoch); n(command.clientSeq); id(command.lineId); id(command.readingId);
      if (command.type === 'inputChanged') {
        keys(command.payload, ['field', 'value']); if (!fields.has(command.payload.field)) invalid(); text(command.payload.value, 4096);
      } else if (command.type === 'appendReading') {
        keys(command.payload, ['inputs', 'source', 'createLine']); data(command.payload.inputs);
        if (command.payload.source !== 'small' || typeof command.payload.createLine !== 'boolean') invalid();
        for (const [field, raw] of Object.entries(command.payload.inputs)) { if (!fields.has(field)) invalid(); text(raw, 4096); }
      } else invalid();
      if (command.type === 'appendReading' && command.payload.createLine) {
        if (command.expectedVersion !== null || command.fence !== null) invalid();
      } else { n(command.expectedVersion); n(command.fence); }
      const copy = structuredClone(command); delete copy.status;
      return request('line', { command: copy }, expected);
    },
    async queryOutcome(original) {
      keys(original, ['requestKind', 'requestId', 'workId', 'digest']);
      const expected = expectation(original.requestKind, original.requestId, original.workId, original.digest);
      return request('query', { requestId: expected.requestId, workId: expected.workId, requestKind: expected.requestKind }, expected);
    },
  };
}
