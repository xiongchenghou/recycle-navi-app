import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { createFieldPersistentComposition } from './fieldPersistentComposition.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(2), deviceKey: `fd_${id(3)}`, terminalLabel: '', credential: `field1.${'A'.repeat(43)}`,
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4),
    shiftId: id(5), purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const makeLocks = () => { const held = new Set(); return { request: async (name, options, callback) => {
  if (held.has(name)) return callback(null); held.add(name);
  try { return await callback({ name, mode: options.mode }); } finally { held.delete(name); } } }; };
const accepted = p => ({ requestId: p.requestId, workId: fixture.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null });
const unknownReply = p => ({ requestId: p.requestId, workId: null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null });
const rejectedReply = p => ({ requestId: p.requestId, workId: null, outcome: 'rejected', reasonCode: 'TARGET_EXISTS', cursor: null, lineVersion: null, fence: null });
const tick = () => new Promise(resolve => setImmediate(resolve));

// A page over a shared IndexedDB, whose "server" answers create/query from a script. Closing a page releases its lock.
function startPage({ idb, locks, server }) {
  const prepared = new Map(), calls = { create: [], query: [], snapshot: 0 };
  let session;
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange, locks,
    getPairingSession: () => session,
    createClient: ({ session: r, clientSessionKey }) => {
      const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: r, clientSessionKey, fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body), requestId = body.requestId ?? body.command?.requestId, p = prepared.get(requestId);
        if (url.endsWith('/query')) {
          calls.query.push(requestId); const reply = server.query(p);
          return new Response(JSON.stringify({ wireVersion: 'sw-wire/1', kind: 'query', digestVersion: 'sw-digest/2', digest: p.digest, result: { requestKind: p.requestKind, reply } }), { headers: { 'Content-Type': 'application/json' } });
        }
        assert.ok(url.endsWith('/create'), `unexpected route ${url}`); calls.create.push(requestId);
        const row = await calls.beforeFetch?.(p);
        const reply = server.create(p);
        if (reply === 'lost') throw new Error('ACK lost');
        return new Response(JSON.stringify({ wireVersion: 'sw-wire/1', kind: 'createWork', digestVersion: 'sw-digest/2', digest: p.digest, result: reply }), { headers: { 'Content-Type': 'application/json' } });
      } });
      return { ...kernel, async prepare(...args) { const p = await kernel.prepare(...args); prepared.set(p.requestId, p); return p; },
        async readSnapshotV2() { calls.snapshot++; return structuredClone(fixture); }, async readWorks() { return { items: [], nextToken: null }; } };
    } });
  session = createFieldPairingSession({ ports: { join: async () => receipt(), qualification: async r => r.qualification, leave: async () => {} },
    qualificationStore: composition.qualificationStore, allocateClientSessionKey: () => 'private-key', createWorkClient: composition.createWorkClient });
  const connection = createFieldWorkConnection({ session, abandonPolicy: { minUnknownQueries: 0, minAgeMs: 0 }, getRecoveryContext: composition.getRecoveryContext });
  return { session, connection, composition, calls };
}
const ready = async (page, { restore = false } = {}) => { if (restore) await page.session.restore(); else await page.session.pair('123456'); return page.connection.getController(); };
const nothingPending = async page => { const c = page.composition.getRecoveryContext(page.session.getWorkClient()); return c.journal.read({ workId: null, lineId: null, readingId: null }); };

test('a create is journalled before it is sent and, once the work view is read, settles and opens the work\'s sequence lane', async () => {
  const idb = makeIdbDouble(), page = startPage({ idb, locks: makeLocks(), server: { create: accepted } });
  const controller = await ready(page);
  page.calls.beforeFetch = async p => { const row = await nothingPending(page); assert.equal(row.original.requestId, p.requestId, 'the exact original is on disk before the network'); };
  controller.setPlate('0'); await controller.create();
  assert.equal(controller.getSnapshot().status, 'ready'); assert.equal(controller.getSnapshot().workId, fixture.workId);
  assert.equal((await nothingPending(page)).original, null, 'settled by the work view');
  const ctx = page.composition.getRecoveryContext(page.session.getWorkClient());
  assert.equal(await ctx.journal.readNextSeq(fixture.workId, { requireExisting: true }), 0);
});

test('a create whose answer was lost is recovered after a reload as the same unknown original, and a query settles it', async () => {
  const idb = makeIdbDouble(), locks = makeLocks(); let lost = true;
  const server = { create: () => 'lost', query: p => lost ? unknownReply(p) : accepted(p) };
  const first = startPage({ idb, locks, server }), controller = await ready(first);
  controller.setPlate('0'); await assert.rejects(controller.create(), { code: 'FIELD_CREATE_UNKNOWN' });
  assert.equal(controller.getSnapshot().status, 'create-unknown');
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server: { create: () => assert.fail('a lost create must never be re-sent'), query: server.query } });
  const again = await ready(second, { restore: true });
  assert.equal(await second.connection.restoreCreate(), true);
  assert.equal(again.getSnapshot().status, 'create-unknown');
  lost = false; await again.queryCreate();
  assert.equal(again.getSnapshot().status, 'ready'); assert.equal(second.calls.create.length, 0);
  assert.equal((await nothingPending(second)).original, null);
});

test('a create the server rejected created nothing: it is released and the next create can be sent', async () => {
  const idb = makeIdbDouble(); let n = 0;
  const page = startPage({ idb, locks: makeLocks(), server: { create: p => ++n === 1 ? rejectedReply(p) : accepted(p) } });
  const controller = await ready(page);
  controller.setPlate('0'); await controller.create();
  assert.equal(controller.getSnapshot().status, 'error'); assert.equal(controller.getSnapshot().error, 'FIELD_CREATE_REJECTED');
  assert.equal((await nothingPending(page)).original, null);
  await controller.create();
  assert.equal(controller.getSnapshot().status, 'ready');
});

test('a create refused by the journal before the network is reported as not sent, never as an unknown that cannot be queried', async () => {
  const idb = makeIdbDouble(), locks = makeLocks();
  const first = startPage({ idb, locks, server: { create: () => 'lost' } }), c1 = await ready(first);
  c1.setPlate('0'); await assert.rejects(c1.create(), { code: 'FIELD_CREATE_UNKNOWN' });
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server: { create: () => assert.fail('must not reach the network') } });
  const c2 = await ready(second, { restore: true });
  c2.setPlate('0'); await assert.rejects(c2.create(), { code: 'FIELD_CREATE_NOT_SENT' });
  assert.equal(second.calls.create.length, 0);
  assert.notEqual(c2.getSnapshot().status, 'create-unknown');
});

test('in persistent mode a new arrival may be started once nothing is unsaved', async () => {
  const page = startPage({ idb: makeIdbDouble(), locks: makeLocks(), server: { create: accepted } });
  const controller = await ready(page);
  controller.setPlate('0'); await controller.create();
  controller.newWork();
  assert.equal(controller.getSnapshot().status, 'idle');
});

test('a create committed to the journal when the lock holder then fails was never sent, so the next page releases it and may create', async () => {
  const idb = makeIdbDouble(), locks = makeLocks();
  const first = startPage({ idb, locks, server: { create: () => assert.fail('must not reach the network') } }), c1 = await ready(first);
  const journal = first.composition.getRecoveryContext(first.session.getWorkClient()).journal, real = journal.commitPrepared.bind(journal);
  journal.commitPrepared = async (...args) => { const row = await real(...args); first.session.invalidate(); return row; };
  c1.setPlate('0'); await assert.rejects(c1.create());
  assert.equal(first.calls.create.length, 0);
  for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server: { create: accepted } }), c2 = await ready(second, { restore: true });
  assert.equal(await second.connection.restoreCreate(), false, 'nothing to recover: the unsent original was released');
  c2.setPlate('0'); await c2.create();
  assert.equal(c2.getSnapshot().status, 'ready');
});

test('a create whose dispatch marker cannot be written is not sent', async () => {
  const page = startPage({ idb: makeIdbDouble(), locks: makeLocks(), server: { create: () => assert.fail('must not reach the network') } }), c = await ready(page);
  page.composition.getRecoveryContext(page.session.getWorkClient()).journal.markDispatching = async () => { throw new Error('quota'); };
  c.setPlate('0'); await assert.rejects(c.create(), { code: 'FIELD_CREATE_NOT_SENT' });
  assert.equal(page.calls.create.length, 0);
});

test('a create that was handed to the network stays an unknown for its query even if the page dies right after', async () => {
  const idb = makeIdbDouble(), locks = makeLocks();
  const first = startPage({ idb, locks, server: { create: () => 'lost' } }), c1 = await ready(first);
  c1.setPlate('0'); await assert.rejects(c1.create(), { code: 'FIELD_CREATE_UNKNOWN' });
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server: { create: () => assert.fail('never re-sent'), query: accepted } });
  await ready(second, { restore: true });
  assert.equal(await second.connection.restoreCreate(), true, 'a marked original is kept for its query');
});

test('an unresolved create (answer lost, query never resolves) is abandoned on confirmation: recorded, kept, and the next create can be sent', async () => {
  const idb = makeIdbDouble(), locks = makeLocks();
  const first = startPage({ idb, locks, server: { create: () => 'lost' } }), c1 = await ready(first);
  c1.setPlate('0'); await assert.rejects(c1.create(), { code: 'FIELD_CREATE_UNKNOWN' });
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server: { create: accepted, query: unknownReply } }), c2 = await ready(second, { restore: true });
  assert.equal(await second.connection.restoreCreate(), true);
  assert.equal(c2.getSnapshot().status, 'create-unknown');
  await second.connection.abandonCreate();
  assert.equal(c2.getSnapshot().status, 'idle');
  const ctx = second.composition.getRecoveryContext(second.session.getWorkClient());
  assert.equal((await nothingPending(second)).original, null);
  const [record] = await ctx.journal.readAbandonments(null);
  assert.deepEqual([record.requestKind, record.reason], ['createWork', 'UNKNOWN_ABANDONED']);
  assert.ok(record.terminal.deviceKey);
  c2.setPlate('0'); await c2.create();
  assert.equal(c2.getSnapshot().status, 'ready');
});

test('only an unknown create can be abandoned', async () => {
  const page = startPage({ idb: makeIdbDouble(), locks: makeLocks(), server: { create: accepted } }), c = await ready(page);
  await assert.rejects(page.connection.abandonCreate(), { code: 'FIELD_ABANDON_REFUSED' });
  assert.equal(c.getSnapshot().status, 'idle');
});
