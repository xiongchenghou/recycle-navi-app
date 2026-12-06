import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const digest = 'a'.repeat(64), workId = id(5);
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`,
  terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: {
    wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(1),
    deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const line = () => ({ requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', readingId: 'read-1',
  expectedVersion: 3, fence: 3, clientSeq: 8, type: 'inputChanged', payload: { field: 'weight', value: '1000.' }, status: 'pending' });
const ack = () => ({ wireVersion: 'sw-wire/1', kind: 'line', digestVersion: 'sw-digest/2', digest,
  result: { requestId: 'req-1', workId, outcome: 'accepted', reasonCode: null,
    cursor: { epoch: 2, seq: 7 }, lineVersion: 4, fence: 3 } });
async function server(t, handle) {
  const requests = [];
  const http = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, headers: req.headers, body }); handle(req, res, body);
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { http.close(resolve); http.closeAllConnections(); }));
  return { requests, ports: createFieldKernelHttpPorts({ baseUrl: `http://127.0.0.1:${http.address().port}/api`,
    session: receipt(), clientSessionKey: 'session-1' }) };
}
function json(res, value, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); }
test('actual local HTTP line sends flat context, strips queue status and preserves trailing decimal', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, ack()));
  const command = line(), original = structuredClone(command);
  assert.equal((await ports.send(command, digest)).outcome, 'accepted');
  assert.deepEqual(command, original);
  assert.deepEqual(JSON.parse(requests[0].body), { wireVersion: 'sw-wire/1', deviceKey: `fd_${id(2)}`,
    clientSessionKey: 'session-1', command: { requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', readingId: 'read-1',
      expectedVersion: 3, fence: 3, clientSeq: 8, type: 'inputChanged', payload: { field: 'weight', value: '1000.' } } });
  assert.equal(requests[0].url, '/api/field-agent/shared-work/line');
  assert.equal(requests[0].headers['x-field-key'], receipt().credential);
  assert.equal(requests[0].headers.authorization, undefined); assert.equal(requests[0].headers.cookie, undefined);
});
test('create/query use original key and null-work create discovery, without a second create', async t => {
  const { ports, requests } = await server(t, (req, res) => {
    const wire = ack(); wire.kind = 'createWork'; wire.result.lineVersion = null; wire.result.fence = null;
    if (req.url.endsWith('/query')) { wire.kind = 'query'; wire.result = { requestKind: 'createWork', reply: wire.result }; }
    json(res, wire);
  });
  const command = { requestId: 'req-1', plate: { number: '0', region: null, class: null, kana: null }, vehicleHint: null };
  assert.equal((await ports.createWork(command, digest)).workId, workId);
  assert.equal((await ports.queryOutcome({ requestKind: 'createWork', requestId: 'req-1', workId: null, digest })).workId, workId);
  assert.deepEqual(requests.map(r => r.url.split('/').at(-1)), ['create', 'query']);
  assert.equal(JSON.parse(requests[1].body).workId, null);
});
for (const status of [400, 401, 403, 404, 409, 413, 503]) test(`HTTP ${status} never acknowledges or retries`, async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, ack(), status));
  await assert.rejects(ports.send(line(), digest), e => e.code === 'FIELD_HTTP_REJECTED' && e.status === status);
  assert.equal(requests.length, 1);
});
test('lost response is sanitized unknown, then only explicit original query is sent', async t => {
  const { ports, requests } = await server(t, (req, res) => {
    if (req.url.endsWith('/line')) { req.socket.destroy(); return; }
    const wire = ack(); wire.kind = 'query'; wire.result = { requestKind: 'line', reply: wire.result }; json(res, wire);
  });
  await assert.rejects(ports.send(line(), digest), e => e.code === 'FIELD_REQUEST_UNKNOWN');
  assert.equal((await ports.queryOutcome({ requestKind: 'line', requestId: 'req-1', workId, digest })).outcome, 'accepted');
  assert.deepEqual(requests.map(r => r.url.split('/').at(-1)), ['line', 'query']);
});
test('JSON lexical duplicates and invalid UTF8 cannot turn HTTP200 into ACK', async t => {
  let mode = 0;
  const { ports } = await server(t, (_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(mode++ === 0 ? JSON.stringify(ack()).replace('"seq":7', '"seq":8,"seq":7') : Buffer.from([0xff]));
  });
  await assert.rejects(ports.send(line(), digest), e => e.code === 'FIELD_REPLY_INVALID');
  await assert.rejects(ports.send(line(), digest), e => e.code === 'FIELD_REPLY_INVALID');
});
test('frozen session prevents external mutation from rebinding outgoing credential/device', async t => {
  const session = receipt(); let init;
  const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session, clientSessionKey: 'session-1',
    fetchImpl: async (_, options) => { init = options; return new Response(JSON.stringify(ack()), { headers: { 'Content-Type': 'application/json' } }); } });
  session.credential = 'changed'; session.deviceKey = `fd_${id(9)}`;
  await ports.send(line(), digest);
  assert.equal(init.headers['X-Field-Key'], receipt().credential);
  assert.equal(JSON.parse(init.body).deviceKey, `fd_${id(2)}`);
  assert.equal(init.redirect, 'error'); assert.equal(init.credentials, 'omit'); assert.equal(init.referrerPolicy, 'no-referrer');
});
test('invalid session/base/command metadata reject before HTTP', async () => {
  let calls = 0; const fetchImpl = async () => { calls++; throw Error('must not fetch'); };
  const options = { baseUrl: 'https://example.test/api', session: receipt(), clientSessionKey: 'session-1', fetchImpl };
  for (const baseUrl of ['http://example.test/api', 'https://user:secret@example.test/api', 'https://example.test/other', 'https://example.test/api?key=x'])
    assert.throws(() => createFieldKernelHttpPorts({ ...options, baseUrl }));
  const invalid = receipt(); invalid.qualification.purpose = 'OCR';
  assert.throws(() => createFieldKernelHttpPorts({ ...options, session: invalid }));
  const ports = createFieldKernelHttpPorts(options);
  await assert.rejects(ports.send({ ...line(), status: 'held' }, digest));
  await assert.rejects(ports.send(line(), 'bad'));
  await assert.rejects(ports.queryOutcome({ requestKind: 'line', requestId: 'req-1', workId: null, digest }));
  assert.equal(calls, 0);
});
test('small append preserves empty, wrong, NUL and deduction raw without creating extra readings', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, ack()));
  const command = { ...line(), type: 'appendReading', expectedVersion: null, fence: null,
    payload: { inputs: { itemId: '', unitCode: 'wrong', weight: '55\u0000', deductionWeight: '2.' }, source: 'small', createLine: true } };
  await ports.send(command, digest);
  assert.deepEqual(JSON.parse(requests[0].body).command.payload, {
    inputs: { itemId: '', unitCode: 'wrong', weight: '55\u0000', deductionWeight: '2.' }, source: 'small', createLine: true });
  assert.equal(requests.length, 1);
});
test('new line null tuple, UTF8 limit and accessor are checked without dispatch', async () => {
  let calls = 0;
  const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test', session: receipt(), clientSessionKey: 'session-1',
    fetchImpl: async () => { calls++; return new Response('{}'); } });
  const command = line(); command.type = 'appendReading'; command.payload = { inputs: {}, source: 'small', createLine: true };
  await assert.rejects(ports.send(command, digest));
  const large = line(); large.payload.value = '重'.repeat(1366);
  await assert.rejects(ports.send(large, digest));
  const accessor = line(); Object.defineProperty(accessor.payload, 'value', { enumerable: true, get() { throw Error('must not read getter'); } });
  await assert.rejects(ports.send(accessor, digest), e => e.code === 'FIELD_REQUEST_INVALID');
  assert.equal(calls, 0);
});
test('client reply read budget fails rather than truncate to a valid prefix', async t => {
  const { ports, requests } = await server(t, (_, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(`${JSON.stringify(ack())}${' '.repeat(262144)}`);
  });
  await assert.rejects(ports.send(line(), digest), e => e.code === 'FIELD_REPLY_INVALID');
  assert.equal(requests.length, 1);
});
test('FIELD scope refuses truck append and body self-reported actor', async () => {
  let calls = 0; const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test', session: receipt(), clientSessionKey: 'session-1',
    fetchImpl: async () => { calls++; return new Response('{}'); } });
  await assert.rejects(ports.send({ ...line(), type: 'appendReading', payload: { inputs: {}, source: 'truck', createLine: false } }, digest));
  await assert.rejects(ports.createWork({ requestId: 'req-1', plate: { number: '0', region: null, class: null, kana: null }, vehicleHint: null, actor: 'ADMIN' }, digest));
  assert.equal(calls, 0);
});
const leaseCommand = action => ({ requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', expectedVersion: 3,
  fence: 3, clientSeq: 8, action });
test('lease acquire/renew/release use exact kernel route and preserve lease sidecar', async t => {
  const { ports, requests } = await server(t, (_, res, body) => {
    const wire = ack(); wire.kind = 'lease'; wire.result.lease = JSON.parse(body).action === 'release'
      ? { held: false, holderRef: null, expiresAtMs: null } : { held: true, holderRef: 'FIELD-1', expiresAtMs: 1000 };
    json(res, wire);
  });
  for (const action of ['acquire', 'renew', 'release']) {
    const actual = await ports.lease(leaseCommand(action), digest);
    assert.deepEqual(actual.lease, action === 'release' ? { held: false, holderRef: null, expiresAtMs: null }
      : { held: true, holderRef: 'FIELD-1', expiresAtMs: 1000 });
  }
  assert.ok(requests.every(r => r.url === '/api/field-agent/shared-work/lease'));
  assert.deepEqual(JSON.parse(requests[0].body), { wireVersion: 'sw-wire/1', deviceKey: `fd_${id(2)}`,
    clientSessionKey: 'session-1', requestId: 'req-1', workId, epoch: 2, lineId: 'line-1', expectedVersion: 3,
    fence: 3, clientSeq: 8, action: 'acquire' });
});
test('FIELD lease rejects takeover and malformed numeric/extra metadata before dispatch', async () => {
  let calls = 0; const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test', session: receipt(), clientSessionKey: 'session-1',
    fetchImpl: async () => { calls++; return new Response('{}'); } });
  for (const command of [leaseCommand('takeover'), { ...leaseCommand('renew'), fence: null },
    { ...leaseCommand('renew'), clientSeq: -0 }, { ...leaseCommand('release'), role: 'ADMIN' }]) {
    await assert.rejects(ports.lease(command, digest), e => e.code === 'FIELD_REQUEST_INVALID');
  }
  assert.equal(calls, 0);
});
test('rejected lease preserves complete original rejection without invented held sidecar', async t => {
  const { ports } = await server(t, (_, res) => {
    const wire = ack(); wire.kind = 'lease';
    Object.assign(wire.result, { outcome: 'rejected', reasonCode: 'LEASE_HELD', cursor: null, lineVersion: null, fence: null, lease: null });
    json(res, wire);
  });
  assert.deepEqual(await ports.lease(leaseCommand('acquire'), digest), { requestId: 'req-1', workId,
    outcome: 'rejected', reasonCode: 'LEASE_HELD', cursor: null, lineVersion: null, fence: null, lease: null });
});

test('five-measurement HTTP preserves new raw fields and original command identities',async t=>{
 const {ports,requests}=await server(t,(_,res)=>json(res,ack()));
 for(const field of ['tareWeight','dustRate']){const c=line();c.payload={field,value:'5.200'};const original=structuredClone(c);await ports.send(c,digest);assert.deepEqual(c,original);const sent=JSON.parse(requests.at(-1).body).command;assert.deepEqual(sent,{...Object.fromEntries(Object.entries(original).filter(([k])=>k!=='status'))});}
});
