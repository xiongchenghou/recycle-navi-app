import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createFieldPairingPorts } from './fieldPairingPorts.mjs';

// Complete synthetic FIELD receipt; never a real employee/customer credential.
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`,
  terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: {
    wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(1),
    deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null,
  } });
async function server(t, handle) {
  const requests = [];
  const http = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, method: req.method, headers: req.headers, body });
    handle(req, res);
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { http.close(resolve); http.closeAllConnections(); }));
  return { ports: createFieldPairingPorts({ apiBaseUrl: `http://127.0.0.1:${http.address().port}/api` }), requests };
}
function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value));
}
test('real local HTTP uses the three FIELD routes, no self-reported actor or cookies', async t => {
  const { ports, requests } = await server(t, (req, res) => {
    if (req.url === '/api/field-agent/join') json(res, receipt());
    else if (req.url === '/api/field-agent/qualification') json(res, receipt().qualification);
    else { res.writeHead(204); res.end(); }
  });
  const joined = await ports.join('012345');
  assert.deepEqual(joined, receipt());
  assert.deepEqual(await ports.qualification(joined), receipt().qualification);
  assert.equal(await ports.leave(joined), undefined);
  assert.equal(await ports.leave(joined), undefined);
  assert.deepEqual(requests.map(r => [r.path, r.method]), [
    ['/api/field-agent/join', 'POST'], ['/api/field-agent/qualification', 'GET'],
    ['/api/field-agent/leave', 'POST'], ['/api/field-agent/leave', 'POST'],
  ]);
  assert.equal(requests[0].body, '{"code":"012345"}');
  assert.equal(requests[0].headers['x-field-key'], undefined);
  for (const r of requests.slice(1)) {
    assert.equal(r.headers['x-field-key'], receipt().credential);
    assert.equal(r.body, '');
    assert.equal(r.headers.authorization, undefined);
    assert.equal(r.headers.cookie, undefined);
  }
});
test('invalid code/receipt/base rejects before any HTTP request, without normalizing input', async () => {
  let calls = 0;
  const ports = createFieldPairingPorts({ apiBaseUrl: 'https://example.test/api',
    fetchImpl: async () => { calls++; throw Error('must not fetch'); } });
  for (const code of ['12345', '1234567', '１２３４５６', ' 123456', '123456\n', 123456, null]) {
    await assert.rejects(ports.join(code), e => e.code === 'INVALID_PAIRING_CODE');
  }
  const invalid = receipt(); invalid.qualification.purpose = 'OCR';
  await assert.rejects(ports.qualification(invalid));
  await assert.rejects(ports.leave(invalid));
  assert.equal(calls, 0);
  for (const url of ['http://example.test/api', 'https://user:secret@example.test/api',
    'https://example.test/api?key=secret', 'https://example.test/api#secret',
    'https://example.test/customer', 'file:///tmp/api']) {
    assert.throws(() => createFieldPairingPorts({ apiBaseUrl: url }));
  }
});
for (const action of ['qualification', 'leave']) {
  test(`${action} with missing session fails before HTTP, even if a response would look successful`, async () => {
    let calls = 0;
    const ports = createFieldPairingPorts({ apiBaseUrl: 'https://example.test/api', fetchImpl: async () => {
      calls++;
      return { status: action === 'leave' ? 204 : 200, json: async () => receipt().qualification };
    } });
    await assert.rejects(ports[action]());
    assert.equal(calls, 0);
  });
}
test('non-success HTTP status is never accepted; server secrets and messages are not surfaced', async t => {
  let status = 401;
  const { ports, requests } = await server(t, (_req, res) => json(res, { secret: receipt().credential }, status));
  for (const next of [401, 403, 404, 409, 413, 429, 500, 503, 201]) {
    status = next;
    for (const invoke of [() => ports.join('123456'), () => ports.qualification(receipt()), () => ports.leave(receipt())]) {
      await assert.rejects(invoke(), e => e.status === next && e.code === 'FIELD_HTTP_REJECTED' &&
        !JSON.stringify(e).includes(receipt().credential) && !e.message.includes('secret'));
    }
  }
  assert.equal(requests.length, 27); // Exactly one request per call; no automatic retry/re-pair.
});
test('redirect is not followed with credentials', async t => {
  const { ports, requests } = await server(t, (req, res) => {
    if (req.url === '/api/field-agent/qualification') {
      res.writeHead(302, { Location: '/credential-sink' }); res.end();
    } else json(res, receipt().qualification);
  });
  await assert.rejects(ports.qualification(receipt()), e => e.code === 'FIELD_REQUEST_UNKNOWN');
  assert.equal(requests.length, 1);
});
test('qualification cannot change terminal/device/shift/qualification/revision/mode under the old credential', async t => {
  let returned = receipt().qualification;
  const { ports } = await server(t, (_req, res) => json(res, returned));
  for (const [key, value] of [['principalId', id(9)], ['deviceKey', `fd_${id(9)}`],
    ['qualificationId', id(9)], ['shiftId', id(9)], ['credentialRevision', 2], ['mode', 'LIVE']]) {
    returned = { ...receipt().qualification, [key]: value };
    await assert.rejects(ports.qualification(receipt()), e => e.code === 'FIELD_RECEIPT_INVALID');
  }
});
test('malformed success body never creates a paired receipt; transport errors do not expose credentials', async t => {
  const { ports } = await server(t, (_req, res) => { res.writeHead(200); res.end('not JSON'); });
  await assert.rejects(ports.join('123456'), e => e.code === 'FIELD_RECEIPT_INVALID');
  const unsafe = createFieldPairingPorts({ apiBaseUrl: 'https://example.test/api',
    fetchImpl: async () => { throw Error(receipt().credential); } });
  for (const invoke of [() => unsafe.join('123456'), () => unsafe.qualification(receipt()), () => unsafe.leave(receipt())]) {
    await assert.rejects(invoke(), e => e.code === 'FIELD_REQUEST_UNKNOWN' &&
      !e.message.includes(receipt().credential) && !Object.hasOwn(e, 'cause'));
  }
});
