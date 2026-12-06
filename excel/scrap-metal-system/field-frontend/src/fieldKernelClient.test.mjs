import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createFieldKernelClient } from './fieldKernelClient.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const workId = id(5);
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`,
  terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: {
    wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(1),
    deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const line = () => ({ requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', readingId: 'read-1',
  expectedVersion: 3, fence: 3, clientSeq: 8, type: 'inputChanged', payload: { field: 'weight', value: '1000.' }, status: 'pending' });
const create = () => ({ requestId: 'req-1', plate: { number: '0', region: null, class: null, kana: null }, vehicleHint: null });
const lease = () => ({ requestId: 'lease-1', workId, epoch: 2, lineId: 'line-1', expectedVersion: 3, fence: 3, clientSeq: 9, action: 'renew' });
function client(options = {}) { return createFieldKernelClient({ baseUrl: 'https://example.test', session: receipt(), clientSessionKey: 'session-1', ...options }); }
function result(kind, digest, requestId = 'req-1') { return { wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest,
  result: { requestId, workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 7 },
    lineVersion: kind === 'createWork' ? null : 4, fence: kind === 'createWork' ? null : 3,
    ...(kind === 'lease' ? { lease: { held: true, holderRef: 'FIELD-1', expiresAtMs: 1000 } } : {}) } }; }
async function local(t, handle) {
  const requests = [];
  const server = createServer(async (req, res) => { let raw = ''; for await (const b of req) raw += b;
    requests.push({ url: req.url, body: JSON.parse(raw), headers: req.headers }); handle(req, res, requests.at(-1)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { requests, client: client({ baseUrl: `http://127.0.0.1:${server.address().port}` }) };
}
function respond(res, wire) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(wire)); }

test('prepare captures original raw and exposes frozen recovery identity before a write', async () => {
  let dispatches = 0;
  const instance = client({ fetchImpl: async () => { dispatches++; throw Error('must not dispatch during prepare'); } });
  const command = line(), prepared = await instance.prepare('line', command);
  assert.ok(prepared);
  assert.equal(prepared.digest, '520622be41e9c8aed6f512e59815f06dd0b76c7ea2935f2657756a0753c153c6');
  assert.equal(prepared.requestKind, 'line'); assert.equal(prepared.workId, workId); assert.equal(prepared.requestId, 'req-1');
  assert.match(prepared.digest, /^[0-9a-f]{64}$/); assert.equal(prepared.command.payload.value, '1000.');
  assert.equal(Object.hasOwn(prepared.command, 'status'), false); assert.equal(command.status, 'pending');
  assert.ok(Object.isFrozen(prepared) && Object.isFrozen(prepared.command.payload));
  command.payload.value = 'edited later'; assert.equal(prepared.command.payload.value, '1000.'); assert.equal(dispatches, 0);
});
test('signed line sends exactly captured command with server digest acknowledgement', async t => {
  let prepared;
  const { client: instance, requests } = await local(t, (_, res) => respond(res, result('line', prepared.digest)));
  prepared = await instance.prepare('line', line());
  assert.equal((await instance.send(prepared)).outcome, 'accepted');
  assert.equal(requests[0].url, '/api/field-agent/shared-work/line');
  assert.deepEqual(requests[0].body.command, prepared.command);
  assert.equal(requests[0].headers['x-field-key'], receipt().credential);
  assert.equal(Object.hasOwn(requests[0].body, 'digest'), false);
});
test('lost create response queries its original null-work key, never a second create', async t => {
  let prepared;
  const { client: instance, requests } = await local(t, (req, res) => {
    if (req.url.endsWith('/create')) { req.socket.destroy(); return; }
    const wire = result('createWork', prepared.digest); wire.kind = 'query'; wire.result = { requestKind: 'createWork', reply: wire.result }; respond(res, wire);
  });
  prepared = await instance.prepare('createWork', create()); assert.ok(prepared); assert.equal(prepared.workId, null);
  assert.equal(prepared.digest, 'b0c104ceb5a6f0d8d7175eed83ab179afb9cf594e09db2e427949c60cb7c7a44');
  await assert.rejects(instance.send(prepared), e => e.code === 'FIELD_REQUEST_UNKNOWN');
  assert.equal((await instance.queryOutcome(prepared)).workId, workId);
  assert.deepEqual(requests.map(r => r.url.split('/').at(-1)), ['create', 'query']);
  assert.deepEqual(requests[1].body, { wireVersion: 'sw-wire/1', deviceKey: receipt().deviceKey,
    clientSessionKey: 'session-1', requestId: 'req-1', workId: null, requestKind: 'createWork' });
});
test('lease uses same signed preparation and retains eight-field sidecar', async t => {
  let prepared;
  const { client: instance, requests } = await local(t, (_, res) => respond(res, result('lease', prepared.digest, 'lease-1')));
  prepared = await instance.prepare('lease', lease());
  assert.equal((await instance.send(prepared)).lease.held, true);
  assert.equal(requests[0].url, '/api/field-agent/shared-work/lease');
});
test('different instance or copied metadata cannot rebind prepared original request', async () => {
  let calls = 0; const fetchImpl = async () => { calls++; throw Error('must not dispatch'); };
  const original = client({ fetchImpl }), other = client({ fetchImpl });
  const prepared = await original.prepare('line', line());
  for (const value of [prepared, structuredClone(prepared), { ...prepared, digest: 'a'.repeat(64) }]) {
    await assert.rejects(other.send(value)); await assert.rejects(other.queryOutcome(value));
  }
  await assert.rejects(original.send(structuredClone(prepared))); assert.equal(calls, 0);
});
test('awaiting hash does not allow external session/command mutation to change wire', async () => {
  let release, wire; const session = receipt(), command = line();
  const subtle = { digest(name, bytes) { return new Promise(resolve => { release = () => resolve(webcrypto.subtle.digest(name, bytes)); }); } };
  const instance = client({ session, subtle, fetchImpl: async (_, init) => { wire = JSON.parse(init.body);
    return new Response(JSON.stringify(result('line', prepared.digest)), { headers: { 'Content-Type': 'application/json' } }); } });
  const pending = instance.prepare('line', command); command.payload.value = '999'; session.deviceKey = `fd_${id(9)}`;
  release(); const prepared = await pending; await instance.send(prepared);
  assert.equal(wire.command.payload.value, '1000.'); assert.equal(wire.deviceKey, receipt().deviceKey);
});
test('reject FIELD truck/takeover, bad status and accessor without coercion or dispatch', async () => {
  let getters = 0, calls = 0;
  const instance = client({ fetchImpl: async () => { calls++; throw Error('must not dispatch'); } });
  const accessor = line(); Object.defineProperty(accessor.payload, 'value', { enumerable: true, get() { getters++; return '1'; } });
  for (const [kind, command] of [['line', accessor], ['line', { ...line(), status: 'unknown' }], ['lease', { ...lease(), action: 'takeover' }],
    ['line', { ...line(), expectedVersion: null, fence: null, type: 'appendReading', payload: { inputs: {}, source: 'truck', createLine: true } }]]) await assert.rejects(instance.prepare(kind, command));
  assert.equal(getters, 0); assert.equal(calls, 0);
});
test('wrong original digest is not accepted and never auto retries', async t => {
  const { client: instance, requests } = await local(t, (_, res) => respond(res, result('line', 'a'.repeat(64))));
  const prepared = await instance.prepare('line', line());
  await assert.rejects(instance.send(prepared), e => e.code === 'FIELD_REPLY_INVALID'); assert.equal(requests.length, 1);
});
test('flat create or lease command cannot override private HTTP context during prepare', async () => {
  const instance = client();
  for (const [kind, command] of [['createWork', create()], ['lease', lease()]]) {
    for (const [key, value] of [['wireVersion', 'sw-wire/1'], ['deviceKey', receipt().deviceKey], ['clientSessionKey', 'forged-session']]) {
      await assert.rejects(instance.prepare(kind, { ...command, [key]: value }));
    }
  }
});

const producer = () => ({ requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', readingId: 'read-1',
  expectedVersion: 3, fence: 3, clientSeq: 8, type: 'completeReading',
  payload: { masterRevision: 'b'.repeat(64), pendingContext: null } });
const producerReply = digest => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest,
  result: { action: 'completeReading', requestId: 'req-1', workId, outcome: 'accepted', reasonCode: null,
    changed: true, cursor: { epoch: 2, seq: 7 }, affectedLines: [{ lineId: 'line-1', lineVersion: 4, fence: 3 }],
    recordedSources: [{ readingId: 'read-1', sourceVersion: 7, grossDecimal: '55.000', deductionDecimal: '2.000', unitCode: 'kg' }],
    tombstones: null, fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } },
      sourceStates: [{ lineId: 'line-1', rawLineVersion: 4, latestSourceVersion: 7, rawDirty: false, pendingContext: null, coreGate: 'UNADOPTED' }] } } });
test('six producer preparations match independent frozen hashes and capture original typed principal', async () => {
  const vectors = JSON.parse(await readFile(new URL('../docs/acceptance/fixtures/field-producer-vectors-v1.json', import.meta.url), 'utf8')).vectors;
  const s = receipt(); s.terminalId = s.qualification.principalId = '00000000-0000-4000-8000-000000000001';
  s.deviceKey = s.qualification.deviceKey = 'fd_00000000-0000-4000-8000-000000000011';
  const instance = client({ session: s });
  for (const vector of vectors) {
    let prepared;
    await assert.doesNotReject(async () => { prepared = await instance.prepare('producer', vector.request.command); });
    assert.equal(prepared.digest, vector.sha256);
    assert.equal(prepared.requestKind, 'producer');
    assert.deepEqual(prepared.command, vector.request.command);
    assert.ok(Object.isFrozen(prepared.command.payload));
  }
});
test('signed producer dispatch selects business route and preserves source/state reply', async t => {
  let prepared;
  const { client: instance, requests } = await local(t, (_, res) => respond(res, producerReply(prepared.digest)));
  await assert.doesNotReject(async () => { prepared = await instance.prepare('producer', producer()); });
  const actual = await instance.send(prepared);
  assert.equal(actual.recordedSources[0].grossDecimal, '55.000');
  assert.equal(requests[0].url, '/api/field-agent/shared-work/business-write');
  assert.equal(requests[0].body.wireVersion, 'field-producer/1');
  assert.deepEqual(requests[0].body.command, prepared.command);
});
test('lost signed producer outcome queries only original request, never creates another reading', async t => {
  let prepared;
  const { client: instance, requests } = await local(t, (req, res) => {
    if (req.url.endsWith('/business-write')) { req.socket.destroy(); return; }
    respond(res, { wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply: producerReply(prepared.digest) } });
  });
  await assert.doesNotReject(async () => { prepared = await instance.prepare('producer', producer()); });
  await assert.rejects(instance.send(prepared), e => e.code === 'FIELD_REQUEST_UNKNOWN');
  assert.equal((await instance.queryOutcome(prepared)).outcome, 'accepted');
  assert.deepEqual(requests.map(r => r.url.split('/').at(-1)), ['business-write', 'business-query']);
  assert.deepEqual(requests[1].body, { wireVersion: 'field-producer/1', deviceKey: receipt().deviceKey,
    clientSessionKey: 'session-1', requestId: 'req-1', workId });
});
test('producer hash wait and copied preparation cannot mutate or rebind original recovery identity', async () => {
  let release, calls = 0;
  const subtle = { digest(name, bytes) { return new Promise(resolve => { release = () => resolve(webcrypto.subtle.digest(name, bytes)); }); } };
  const instance = client({ subtle, fetchImpl: async () => { calls++; throw Error('not a real receiver'); } });
  const c = producer(), pending = instance.prepare('producer', c);
  pending.catch(() => {}); // Drain a rejected prepare while the next assertion diagnoses missing hash dispatch.
  assert.equal(typeof release, 'function');
  c.payload.masterRevision = 'c'.repeat(64); release(); const prepared = await pending;
  assert.equal(prepared.command.payload.masterRevision, 'b'.repeat(64));
  const other = client();
  await assert.rejects(other.send(prepared)); await assert.rejects(instance.queryOutcome(structuredClone(prepared)));
  assert.equal(calls, 0);
});
