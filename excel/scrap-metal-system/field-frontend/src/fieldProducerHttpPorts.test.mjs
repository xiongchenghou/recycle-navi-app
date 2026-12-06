import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const workId = id(5), digest = 'a'.repeat(64);
const session = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`,
  terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: {
    wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(1),
    deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const command = () => ({ requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', readingId: 'reading-1',
  expectedVersion: 2, fence: 2, clientSeq: 8, type: 'correctReading', payload: {
    inputs: { itemId: '7', unitCode: 'kg', weight: '55.', deductionWeight: '2.' }, reason: null,
    masterRevision: 'b'.repeat(64), target: null, pendingContext: null } });
const original = () => ({ action: 'correctReading', requestId: 'req-1', workId, digest });
const ack = () => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest,
  result: { action: 'correctReading', requestId: 'req-1', workId, outcome: 'accepted', reasonCode: null,
    changed: true, cursor: { epoch: 2, seq: 7 }, affectedLines: [{ lineId: 'line-1', lineVersion: 3, fence: 2 }],
    recordedSources: [{ readingId: 'reading-1', sourceVersion: 7, grossDecimal: '55.000', deductionDecimal: '2.000', unitCode: 'kg' }],
    tombstones: null, fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } },
      sourceStates: [{ lineId: 'line-1', rawLineVersion: 3, latestSourceVersion: 7, rawDirty: false, pendingContext: null, coreGate: 'UNADOPTED' }] } } });
const query = r => ({ wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply: r } });
async function server(t, handler) {
  const requests = [], http = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, headers: req.headers, body }); handler(req, res, body);
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { http.close(resolve); http.closeAllConnections(); }));
  return { requests, ports: createFieldKernelHttpPorts({ baseUrl: `http://127.0.0.1:${http.address().port}/api`,
    session: session(), clientSessionKey: 'session-1' }) };
}
function json(res, value, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); }
// Literal fixed3fa producer profiles; real isolated localhost HTTP, not Java.
test('producer write uses dedicated profile and route, preserves raw decimals and complete source reply', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, ack()));
  const c = command(), before = structuredClone(c);
  const actual = await ports.businessWrite(c, digest);
  assert.equal(actual?.outcome, 'accepted');
  assert.equal(actual.recordedSources[0].grossDecimal, '55.000');
  assert.deepEqual(c, before);
  assert.deepEqual(JSON.parse(requests[0].body), { wireVersion: 'field-producer/1', deviceKey: `fd_${id(2)}`,
    clientSessionKey: 'session-1', command: before });
  assert.equal(requests[0].url, '/api/field-agent/shared-work/business-write');
  assert.equal(requests[0].headers['x-field-key'], session().credential);
  assert.equal(requests[0].headers.authorization, undefined); assert.equal(requests[0].headers.cookie, undefined);
});
test('producer query sends exact five fields, never sends action, digest or kernel requestKind', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, query(ack())));
  assert.equal((await ports.queryProducerOutcome(original()))?.outcome, 'accepted');
  assert.deepEqual(JSON.parse(requests[0].body), { wireVersion: 'field-producer/1', deviceKey: `fd_${id(2)}`,
    clientSessionKey: 'session-1', requestId: 'req-1', workId });
  assert.equal(requests[0].url, '/api/field-agent/shared-work/business-query');
});
test('unknown producer query retains short authoritative absence, does not create a fresh request', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, query({ requestId: 'req-1', workId,
    outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null })));
  const actual = await ports.queryProducerOutcome(original());
  assert.equal(actual?.outcome, 'unknown'); assert.equal(Object.hasOwn(actual, 'cursor'), false);
  assert.equal(requests.length, 1);
});
for (const status of [400, 401, 403, 404, 409, 413, 503]) test(`producer HTTP ${status} cannot ACK or retry`, async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, ack(), status));
  await assert.rejects(async () => ports.businessWrite(command(), digest), e => e.code === 'FIELD_HTTP_REJECTED' && e.status === status);
  assert.equal(requests.length, 1);
});
test('lost producer response keeps unknown until explicit query of original key and digest', async t => {
  const { ports, requests } = await server(t, (req, res) => {
    if (req.url.endsWith('/business-write')) { req.socket.destroy(); return; }
    json(res, query(ack()));
  });
  await assert.rejects(async () => ports.businessWrite(command(), digest), e => e.code === 'FIELD_REQUEST_UNKNOWN');
  assert.equal((await ports.queryProducerOutcome(original()))?.outcome, 'accepted');
  assert.deepEqual(requests.map(r => r.url.split('/').at(-1)), ['business-write', 'business-query']);
});
test('wrong digest/profile, duplicate tokens and invalid UTF8 never turn HTTP200 into producer ACK', async t => {
  let i = 0;
  const replies = [JSON.stringify({ ...ack(), digest: 'c'.repeat(64) }), JSON.stringify({ ...ack(), wireVersion: 'sw-wire/1' }),
    JSON.stringify(ack()).replace('"seq":7', '"seq":8,"\\u0073eq":7'), Buffer.from([0xff])];
  const { ports, requests } = await server(t, (_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(replies[i++]);
  });
  for (const _ of replies) await assert.rejects(async () => ports.businessWrite(command(), digest), e => e.code === 'FIELD_REPLY_INVALID');
  assert.equal(requests.length, 4);
});
test('producer validation rejects status, actor injection, invalid original tuple and getters before POST', async () => {
  let calls = 0;
  const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session: session(), clientSessionKey: 'session-1',
    fetchImpl: async () => { calls++; return new Response('{}'); } });
  const getter = command(); Object.defineProperty(getter.payload.inputs, 'weight', { enumerable: true, get() { throw Error('getter ran'); } });
  for (const c of [{ ...command(), actorId: 1 }, { ...command(), status: 'pending' }, getter])
    await assert.rejects(async () => ports.businessWrite(c, digest), e => e.code === 'FIELD_REQUEST_INVALID');
  await assert.rejects(async () => ports.businessWrite(command(), 'bad'), e => e.code === 'FIELD_REQUEST_INVALID');
  for (const o of [{ ...original(), workId: null }, { ...original(), requestKind: 'producer' }, { ...original(), action: 'approve' }])
    await assert.rejects(async () => ports.queryProducerOutcome(o), e => e.code === 'FIELD_REQUEST_INVALID');
  assert.equal(calls, 0);
});
test('producer port binds original credential/session despite caller mutation and keeps request copy', async () => {
  const bound = session(); let outgoing;
  const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session: bound, clientSessionKey: 'session-1',
    fetchImpl: async (_, init) => { outgoing = init; return new Response(JSON.stringify(ack()), { headers: { 'Content-Type': 'application/json' } }); } });
  bound.credential = 'changed'; bound.deviceKey = `fd_${id(9)}`;
  const c = command(), pending = ports.businessWrite(c, digest); c.payload.inputs.weight = '999';
  assert.equal((await pending)?.outcome, 'accepted');
  assert.equal(outgoing.headers['X-Field-Key'], session().credential);
  assert.equal(JSON.parse(outgoing.body).command.payload.inputs.weight, '55.');
  assert.equal(JSON.parse(outgoing.body).deviceKey, `fd_${id(2)}`);
});
test('producer reply byte budget rejects oversized body without accepting its valid prefix', async t => {
  const { ports, requests } = await server(t, (_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(ack()) + ' '.repeat(262144));
  });
  await assert.rejects(async () => ports.businessWrite(command(), digest), e => e.code === 'FIELD_REPLY_INVALID');
  assert.equal(requests.length, 1);
});
