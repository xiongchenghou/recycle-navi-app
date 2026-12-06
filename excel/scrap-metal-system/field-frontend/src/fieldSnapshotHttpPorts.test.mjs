import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';
const fixture = readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8');
const workId = '00000000-0000-4000-8000-000000000001';
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const session = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`,
  terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: {
    wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(1),
    deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const command = () => ({ workId, minCursor: { epoch: 2, seq: 20 } });
const read = (ports, request) => ports.readSnapshotV2(request);
const rejected = code => error => error.code === code;
async function server(t, handler, basePath = '/api') {
  const requests = [], http = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, headers: req.headers, body }); handler(req, res);
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { http.close(resolve); http.closeAllConnections(); }));
  return { requests, ports: createFieldKernelHttpPorts({ baseUrl: `http://127.0.0.1:${http.address().port}${basePath}`,
    session: session(), clientSessionKey: 'session-1' }) };
}
function json(res, text = fixture, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(text); }
test('FIELD v2 snapshot uses exact five-key request and own key, no duplicated api or STAFF cookie/JWT', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res));
  const actual = await read(ports, command());
  assert.equal(actual?.readingSources[0].recordedSource.sourceVersion, 11);
  assert.equal(actual.readingSources[0].recordedSource.grossDecimal, '55.00');
  assert.deepEqual(JSON.parse(requests[0].body), { wireVersion: 'field-producer/1', deviceKey: `fd_${id(2)}`,
    clientSessionKey: 'session-1', workId, minCursor: { epoch: 2, seq: 20 } });
  assert.equal(requests[0].url, '/api/field-agent/shared-work/business-snapshot-v2');
  assert.equal(requests[0].headers['x-field-key'], session().credential);
  assert.equal(requests[0].headers.authorization, undefined); assert.equal(requests[0].headers.cookie, undefined);
});
test('explicit null minimum stays present and root base selects same FIELD route', async t => {
  const { ports, requests } = await server(t, (_, res) => json(res), '/');
  assert.equal((await read(ports, { workId, minCursor: null }))?.readingSources.length, 4);
  assert.equal(JSON.parse(requests[0].body).minCursor, null);
  assert.equal(requests[0].url, '/api/field-agent/shared-work/business-snapshot-v2');
});
for (const status of [400, 401, 403, 404, 409, 413, 503]) test(`snapshot HTTP ${status} never restores, retries, or falls back to old snapshot`, async t => {
  const { ports, requests } = await server(t, (_, res) => json(res, fixture, status));
  await assert.rejects(() => read(ports, command()), e => e.code === 'FIELD_HTTP_REJECTED' && e.status === status);
  assert.equal(requests.length, 1);
});
test('read response loss does not issue another request or invent successful recovery', async t => {
  const { ports, requests } = await server(t, req => req.socket.destroy());
  await assert.rejects(() => read(ports, command()), rejected('FIELD_REQUEST_UNKNOWN'));
  assert.equal(requests.length, 1);
});
test('large complete snapshot exceeds old ACK cap but exactly 1MiB still returns full per-reading view', async t => {
  const padding = 1048576 - Buffer.byteLength(fixture);
  const { ports } = await server(t, (_, res) => json(res, fixture + ' '.repeat(padding)));
  assert.equal((await read(ports, command()))?.readingSources[0].recordedSource.grossDecimal, '55.00');
});
test('one byte over snapshot cap rejects entire response instead of returning valid prefix', async t => {
  const padding = 1048577 - Buffer.byteLength(fixture);
  const { ports } = await server(t, (_, res) => json(res, fixture + ' '.repeat(padding)));
  await assert.rejects(() => read(ports, command()), rejected('FIELD_REPLY_INVALID'));
});
test('HTTP200 stale cut, source contradiction, v1 downgrade and duplicate keys cannot restore', async t => {
  const stale = JSON.parse(fixture); stale.result.kernel.result.cursor.seq = 21;
  const wrong = JSON.parse(fixture); wrong.result.readingSources[0].recordedSource.grossDecimal = '60';
  const v1 = JSON.parse(fixture); v1.kind = 'snapshot'; delete v1.result.readingSources;
  const texts = [JSON.stringify(stale), JSON.stringify(wrong), JSON.stringify(v1), fixture.replace('"readingSources":', '"readingSources":[],"readingSources":')];
  let i = 0; const { ports, requests } = await server(t, (_, res) => json(res, texts[i++]));
  for (const _ of texts) await assert.rejects(() => read(ports, command()), rejected('FIELD_REPLY_INVALID'));
  assert.equal(requests.length, 4);
});
test('invalid input never executes getter, passes credential override, or emits a POST', async () => {
  let calls = 0; const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session: session(), clientSessionKey: 'session-1',
    fetchImpl: async () => { calls++; return new Response(fixture, { headers: { 'Content-Type': 'application/json' } }); } });
  const getter = command(); Object.defineProperty(getter, 'minCursor', { enumerable: true, get() { throw Error('getter ran'); } });
  const bad = [{ workId }, { ...command(), deviceKey: 'fake' }, { ...command(), actorId: 1 }, getter,
    { workId, minCursor: { epoch: 2, seq: 20, extra: true } }, { workId, minCursor: { epoch: 2, seq: -0 } },
    { workId: null, minCursor: null }];
  for (const input of bad) await assert.rejects(() => read(ports, input), rejected('FIELD_REQUEST_INVALID'));
  assert.equal(calls, 0);
});
test('request and expected floor are captured before awaiting fetch, private credential is unchanged', async () => {
  const bound = session(), request = command(); let outgoing;
  const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session: bound, clientSessionKey: 'session-1',
    fetchImpl: async (_, init) => { outgoing = init; return new Response(fixture, { headers: { 'Content-Type': 'application/json' } }); } });
  bound.credential = 'not-the-original'; bound.deviceKey = `fd_${id(9)}`;
  const pending = read(ports, request); request.minCursor.seq = 99;
  assert.equal((await pending)?.atCursor.seq, 20);
  assert.equal(JSON.parse(outgoing.body).minCursor.seq, 20);
  assert.equal(outgoing.headers['X-Field-Key'], session().credential);
  assert.equal(outgoing.credentials, 'omit'); assert.equal(outgoing.redirect, 'error');
});
test('snapshot reply enforces fatal UTF8 and JSON content type', async () => {
  for (const response of [new Response(new Uint8Array([0xff]), { headers: { 'Content-Type': 'application/json' } }),
    new Response(fixture, { headers: { 'Content-Type': 'text/html' } })]) {
    const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session: session(), clientSessionKey: 'session-1', fetchImpl: async () => response });
    await assert.rejects(() => read(ports, command()), rejected('FIELD_REPLY_INVALID'));
  }
});
test('real redirect is not followed with the FIELD key', async t => {
  const { ports, requests } = await server(t, (_, res) => {
    res.writeHead(302, { Location: '/unapproved-target' }); res.end();
  });
  await assert.rejects(() => read(ports, command()), rejected('FIELD_REQUEST_UNKNOWN'));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/field-agent/shared-work/business-snapshot-v2');
});
test('HTTP200 snapshot below requested minimum is rejected rather than recovering stale state', async t => {
  const { ports } = await server(t, (_, res) => json(res));
  await assert.rejects(() => read(ports, { workId, minCursor: { epoch: 2, seq: 21 } }), rejected('FIELD_REPLY_INVALID'));
});
test('split multibyte UTF8 remains intact across stream chunks', async () => {
  const bytes = new TextEncoder().encode(fixture), split = bytes.indexOf(0xe6) + 1;
  assert.ok(split > 1);
  const response = new Response(new ReadableStream({ start(controller) {
    controller.enqueue(bytes.slice(0, split)); controller.enqueue(bytes.slice(split)); controller.close();
  } }), { headers: { 'Content-Type': 'application/json' } });
  const ports = createFieldKernelHttpPorts({ baseUrl: 'https://example.test/api', session: session(), clientSessionKey: 'session-1', fetchImpl: async () => response });
  assert.equal((await read(ports, command())).readingSources[1].recordedSource.unitCode, '本');
});
