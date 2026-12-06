import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAbandonTracker } from './fieldAbandonPolicy.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { createFieldWorkController } from './fieldWorkController.mjs';
import { createFieldSmallReadingController } from './fieldSmallReadingController.mjs';
import { liveNotice } from './fieldLivePresentation.mjs';

const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`, terminalLabel: '', credential: `field1.${'A'.repeat(43)}`,
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(1), deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4),
    purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const workId = id(5);
const unknown = p => ({ requestId: p.requestId, workId: null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null });

test('the tracker says how many consecutive cannot-tell answers a request has had (a resend resets it)', () => {
  const t = createAbandonTracker({ now: () => 0 });
  assert.equal(t.unknownCount('k'), 0);
  t.noteQuery('k', { outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN' }); assert.equal(t.unknownCount('k'), 1);
  t.markDispatched('k', 1); assert.equal(t.unknownCount('k'), 0);
});

test('the kernel client replays a prepared request with exactly the bytes of the first send, to the same route; a lease too', async t => {
  const bodies = [];
  const fetchImpl = async (url, init) => { bodies.push({ url: String(url), body: init.body });
    const b = JSON.parse(init.body), requestId = b.requestId ?? b.command?.requestId, kind = url.endsWith('/create') ? 'createWork' : url.endsWith('/lease') ? 'lease' : 'line';
    const digest = sent.get(requestId);
    return new Response(JSON.stringify({ wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest, result: { requestId, workId, outcome: 'accepted', reasonCode: null,
      cursor: { epoch: 2, seq: 7 }, lineVersion: kind === 'createWork' ? null : 4, fence: kind === 'createWork' ? null : 3, ...(kind === 'lease' ? { lease: { held: true, holderRef: 'F', expiresAtMs: 1 } } : {}) } }), { headers: { 'Content-Type': 'application/json' } }); };
  const sent = new Map();
  const client = createFieldKernelClient({ baseUrl: 'https://example.test', session: receipt(), clientSessionKey: 'session-1', fetchImpl });
  const p = await client.prepare('createWork', { requestId: 'req-1', plate: { number: '12', region: '福岡', class: '500', kana: null }, vehicleHint: null }); sent.set('req-1', p.digest);
  await client.send(p); await client.replay(p);
  assert.equal(bodies.length, 2); assert.equal(bodies[0].url, bodies[1].url); assert.equal(bodies[0].body, bodies[1].body, 'same bytes');
  const line = await client.prepare('line', { requestId: 'req-2', workId, epoch: 2, lineId: 'l', readingId: 'r', expectedVersion: 3, fence: 3, clientSeq: 8, type: 'inputChanged', payload: { field: 'weight', value: '74' } }); sent.set('req-2', line.digest);
  await client.send(line); await client.replay(line); assert.equal(bodies[2].body, bodies[3].body);
  const lease = await client.prepare('lease', { requestId: 'req-3', workId, epoch: 2, lineId: 'l', expectedVersion: 3, fence: 3, clientSeq: 9, action: 'acquire' });
  // A terminal that went offline at its lease has nothing else to send again: the lease is replayed like any other request.
  sent.set('req-3', lease.digest); await client.send(lease); await client.replay(lease);
  assert.equal(bodies.at(-1).url, bodies.at(-2).url); assert.ok(bodies.at(-1).url.endsWith('/lease')); assert.equal(bodies.at(-1).body, bodies.at(-2).body, 'same lease bytes');
  // A restored (query-only) original is exactly what a replay is for: same credential, same scope, same bytes.
  const restored = await client.prepare('createWork', p.command, { queryOnly: true });
  await assert.rejects(client.send(restored), { code: 'FIELD_RECOVERY_QUERY_ONLY' });
  await client.replay(restored); assert.equal(bodies.at(-1).body, bodies[0].body);
  await assert.rejects(client.replay({ ...p }), TypeError, 'a request this client did not prepare is refused');
});

test('an unknown create is replayed with its original; the stored answer settles it like a query would', async () => {
  const calls = []; let lost = true; let ids = 0;
  const client = { async prepare(kind, command) { return Object.freeze({ requestKind: kind, requestId: command.requestId, workId: null, command: structuredClone(command), digest: 'a'.repeat(64) }); },
    async send(p) { calls.push('send'); if (lost) throw new Error('lost'); return accepted(p); },
    async replay(p) { calls.push(`replay:${p.requestId}`); return accepted(p); },
    async queryOutcome(p) { calls.push('query'); return unknown(p); }, async readSnapshotV2() { return structuredClone(fixture); } };
  const accepted = p => ({ requestId: p.requestId, workId: fixture.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null });
  const c = createFieldWorkController({ client, allocateRequestId: () => `req-${++ids}` });
  await assert.rejects(c.replayCreate(), { code: 'FIELD_CREATE_REPLAY_UNAVAILABLE' });
  c.setPlate('0'); await assert.rejects(c.create(), { code: 'FIELD_CREATE_UNKNOWN' });
  await c.queryCreate(); assert.equal(c.getSnapshot().status, 'create-unknown', 'a cannot-tell answer leaves it unknown');
  await c.replayCreate();
  assert.deepEqual(calls, ['send', 'query', 'replay:req-1']);
  assert.equal(c.getSnapshot().status, 'ready'); assert.equal(c.getSnapshot().workId, fixture.workId);
});

test('an unknown reading request is replayed with its original and consumed like a queried answer', async () => {
  const product = { productId: '9007199254740993', name: '銅', categoryId: null, category: null, unitCode: 'kg', unitState: 'RESOLVED', defaultWeightDeductionRaw: '12', masterRevision: 'b'.repeat(64) };
  let view = structuredClone(fixture), state = { status: 'ready', workId: view.workId, view }, seq = 0, version = 1, cursor = 20, lostOnce = true; const sent = [], calls = [];
  const work = { getSnapshot: () => state, subscribe: () => () => {}, observeWriteCursor(c) { cursor = Math.max(cursor, c.seq); }, async refresh() {
    const p = sent.find(p => p.command.type === 'appendReading'), c = p?.command; if (!c) return;
    const values = { ...c.payload.inputs }; for (const r of sent) if (r.command.type === 'inputChanged') values[r.command.payload.field] = r.command.payload.value;
    view = structuredClone(fixture); view.atCursor = view.kernel.result.cursor = { epoch: 2, seq: cursor }; view.kernel.result.state.seq = view.kernel.result.summary.seq = cursor;
    view.kernel.result.state.lines[c.lineId] = { lineId: c.lineId, version, fence: 1, readings: { [c.readingId]: { inputs: values, recorded: null, createdByRequestId: c.requestId } } };
    view.kernel.result.leases.push({ lineId: c.lineId, held: true, holderRef: '現場', expiresAtMs: view.kernel.result.leaseAsOfMs + 60000 });
    view.fieldState.sourceStates.push({ lineId: c.lineId, rawLineVersion: version, latestSourceVersion: null, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' });
    view.readingSources.push({ lineId: c.lineId, readingId: c.readingId, currentLineVersion: version, sourceStatus: 'UNRECORDED', recordedSource: null });
    state = { ...state, view }; } };
  const accepted = p => { const c = p.command; cursor++; if (c.type === 'inputChanged') version++;
    return { requestId: p.requestId, workId: state.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: cursor }, lineVersion: version, fence: 1, ...(p.requestKind === 'lease' ? { lease: { held: true, holderRef: '現場', expiresAtMs: 1790985660000 } } : {}) }; };
  const client = { async prepare(kind, command) { return Object.freeze({ requestKind: kind, requestId: command.requestId, workId: state.workId, command: structuredClone(command), digest: 'a'.repeat(64) }); },
    async send(p) { sent.push(p); if (p.command.type === 'inputChanged' && lostOnce) { lostOnce = false; throw new Error('lost'); } return accepted(p); },
    async replay(p) { calls.push(`replay:${p.command.type}`); return accepted(p); },
    async queryOutcome(p) { calls.push('query'); return unknown(p); }, async readSnapshotV2() { return structuredClone(view); } };
  let ids = 0; const controller = createFieldSmallReadingController({ client, workController: work, allocateId: () => `new-${++ids}`, allocateClientSeq: () => seq++ });
  await controller.start(product, { weight: '', deductionWeight: '0' });
  await assert.rejects(controller.setInput('weight', '7'), { code: 'FIELD_READING_UNKNOWN' });
  assert.equal(controller.getSnapshot().status, 'unknown');
  await assert.rejects(controller.queryPending(), { code: 'FIELD_READING_UNKNOWN' });
  await controller.replayPending();
  assert.deepEqual(calls, ['query', 'replay:inputChanged']);
  assert.equal(controller.getSnapshot().status, 'ready'); assert.equal(controller.getSnapshot().draft.weight, '7');
  await assert.rejects(controller.replayPending(), { code: 'FIELD_READING_REPLAY_UNAVAILABLE' });
});

test('the status bar offers the replay only when the connection says this request may be re-sent', () => {
  const session = { status: 'paired', error: null }, work = { status: 'ready', workId: workId, view: null };
  const reading = { status: 'unknown', lineId: 'l', readingId: 'r' };
  assert.equal(liveNotice({ session, work, reading, removal: { status: 'idle' }, durable: false }).replay, undefined);
  assert.equal(liveNotice({ session, work, reading, removal: { status: 'idle' }, durable: false, replay: { reading: true } }).replay, 'replayReading');
  assert.equal(liveNotice({ session, work: { ...work, status: 'create-unknown' }, reading: { status: 'idle', lineId: null }, removal: { status: 'idle' }, durable: false, replay: { create: true } }).replay, 'replayCreate');
});
