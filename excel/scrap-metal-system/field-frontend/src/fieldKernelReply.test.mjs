import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFieldKernelReply, decodeFieldKernelReplyJson } from './fieldKernelReply.mjs';

// Literal fixtures from fixed3fa FIELD kernel (not producer) response contract.
const workId = '11111111-1111-1111-1111-111111111111';
const digest = 'a'.repeat(64);
const expected = { requestKind: 'line', requestId: 'req-1', workId, digest };
const reply = () => ({ wireVersion: 'sw-wire/1', kind: 'line', digestVersion: 'sw-digest/2', digest,
  result: { requestId: 'req-1', workId, outcome: 'accepted', reasonCode: null,
    cursor: { epoch: 2, seq: 7 }, lineVersion: 4, fence: 3 } });

test('FIELD accepted ACK exposes normalized transport fields without wire/digest fields', () => {
  assert.deepEqual(decodeFieldKernelReply(reply(), expected), {
    requestId: 'req-1', workId, outcome: 'accepted', reasonCode: null,
    cursor: { epoch: 2, seq: 7 }, lineVersion: 4, fence: 3,
  });
});
test('query unwraps only original matching request kind and tuple', () => {
  const wire = reply(); wire.kind = 'query'; wire.result = { requestKind: 'line', reply: wire.result };
  assert.equal(decodeFieldKernelReply(wire, expected, true).cursor.seq, 7);
  wire.result.requestKind = 'lease';
  assert.throws(() => decodeFieldKernelReply(wire, expected, true));
});
test('create ACK may reveal its previously unknown workId without line metadata', () => {
  const wire = reply(); wire.kind = 'createWork'; wire.result.lineVersion = null; wire.result.fence = null;
  assert.equal(decodeFieldKernelReply(wire, { ...expected, requestKind: 'createWork', workId: null }).workId, workId);
});
test('absent original create remains unknown with all absent watermarks and digest', () => {
  const wire = { wireVersion: 'sw-wire/1', kind: 'query', digestVersion: null, digest: null,
    result: { requestKind: 'createWork', reply: { requestId: 'req-1', workId: null,
      outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null } } };
  const actual = decodeFieldKernelReply(wire, { ...expected, requestKind: 'createWork', workId: null }, true);
  assert.equal(actual.outcome, 'unknown'); assert.equal(actual.workId, null);
  wire.result.reply.outcome = 'notProcessed';
  assert.throws(() => decodeFieldKernelReply(wire, { ...expected, requestKind: 'createWork', workId: null }, true));
});
test('stored rejected result needs its original digest but no accepted metadata', () => {
  const wire = reply(); Object.assign(wire.result, { outcome: 'rejected', reasonCode: 'VERSION_CONFLICT',
    cursor: null, lineVersion: null, fence: null });
  assert.equal(decodeFieldKernelReply(wire, expected).outcome, 'rejected');
  wire.digestVersion = null; wire.digest = null;
  assert.throws(() => decodeFieldKernelReply(wire, expected));
});
test('lease ACK retains held sidecar with exact nullable rules', () => {
  const wire = reply(); wire.kind = 'lease'; wire.result.lease = { held: true, holderRef: 'terminal-1', expiresAtMs: 1000 };
  assert.deepEqual(decodeFieldKernelReply(wire, { ...expected, requestKind: 'lease' }).lease,
    { held: true, holderRef: 'terminal-1', expiresAtMs: 1000 });
  wire.result.lease = { held: false, holderRef: null, expiresAtMs: null };
  assert.equal(decodeFieldKernelReply(wire, { ...expected, requestKind: 'lease' }).lease.held, false);
  wire.result.lease.holderRef = 'stale';
  assert.throws(() => decodeFieldKernelReply(wire, { ...expected, requestKind: 'lease' }));
});
test('received ACK and nested cursor do not alias response objects', () => {
  const wire = reply(), actual = decodeFieldKernelReply(wire, expected);
  wire.result.cursor.seq = 999; assert.equal(actual.cursor.seq, 7);
});

const badReplies = [
  ['producer success on kernel channel', w => { w.wireVersion = 'field-producer/1'; }],
  ['STAFF digest1 on FIELD channel', w => { w.digestVersion = 'sw-digest/1'; }],
  ['wrong original content digest', w => { w.digest = 'b'.repeat(64); }],
  ['missing digest', w => { delete w.digest; }],
  ['digest spelling uppercase', w => { w.digest = 'A'.repeat(64); }],
  ['wrong requestId', w => { w.result.requestId = 'other'; }],
  ['wrong workId', w => { w.result.workId = '22222222-2222-2222-2222-222222222222'; }],
  ['accepted without cursor', w => { w.result.cursor = null; }],
  ['accepted without version', w => { w.result.lineVersion = null; }],
  ['unsafe cursor', w => { w.result.cursor.seq = 9007199254740992; }],
  ['negative zero cursor', w => { w.result.cursor.seq = -0; }],
  ['numeric string fence', w => { w.result.fence = '3'; }],
  ['unknown outcome', w => { w.result.outcome = 'notProcessed'; }],
  ['accepted with reason', w => { w.result.reasonCode = 'RESULT_UNKNOWN'; }],
  ['extra ACK metadata', w => { w.result.status = 'accepted'; }],
  ['extra envelope field', w => { w.role = 'ADMIN'; }],
  ['error object masquerading as successful response', w => {
    delete w.kind; delete w.result; delete w.digest; delete w.digestVersion; w.error = { code: 'NOT_AUTHORIZED' };
  }],
  ['accessor field without executing getter', w => {
    Object.defineProperty(w.result, 'requestId', { enumerable: true, get() { throw Error('getter must not run'); } });
  }],
];
for (const [name, mutate] of badReplies) test(`reject ${name} rather than acknowledge queue`, () => {
  const wire = reply(); mutate(wire);
  assert.throws(() => decodeFieldKernelReply(wire, expected), TypeError);
});
test('caller may not omit original digest or accept query wrapper as direct ACK', () => {
  assert.throws(() => decodeFieldKernelReply(reply(), { ...expected, digest: null }));
  const wire = reply(); wire.kind = 'query'; wire.result = { requestKind: 'line', reply: wire.result };
  assert.throws(() => decodeFieldKernelReply(wire, expected));
});
test('line recovery may not use missing workId or an invented kind', () => {
  assert.throws(() => decodeFieldKernelReply(reply(), { ...expected, workId: null }));
  assert.throws(() => decodeFieldKernelReply(reply(), { ...expected, requestKind: 'completeReading' }));
});
test('HTTP reply parser accepts canonical numbers and escaped strings without erasing tuple', () => {
  const text = JSON.stringify(reply()).replace('req-1', '\\u0072eq-1');
  assert.equal(decodeFieldKernelReplyJson(text, expected).requestId, 'req-1');
});
for (const [name, change] of [
  ['duplicate top key', s => s.replace('"kind":"line"', '"kind":"query","kind":"line"')],
  ['duplicate escaped nested key', s => s.replace('"seq":7', '"seq":8,"\\u0073eq":7')],
  ['exponent N', s => s.replace('"seq":7', '"seq":7e0')],
  ['decimal N', s => s.replace('"seq":7', '"seq":7.0')],
  ['negative-zero N', s => s.replace('"seq":7', '"seq":-0')],
  ['unsafe N', s => s.replace('"seq":7', '"seq":9007199254740992')],
  ['leading-zero N', s => s.replace('"seq":7', '"seq":07')],
  ['trailing document', s => `${s}{}`],
  ['trailing comma', s => s.replace('"seq":7}', '"seq":7,}')],
]) test(`wire reply rejects ${name} before JSON parsing can normalize it`, () => {
  assert.throws(() => decodeFieldKernelReplyJson(change(JSON.stringify(reply())), expected), TypeError);
});
