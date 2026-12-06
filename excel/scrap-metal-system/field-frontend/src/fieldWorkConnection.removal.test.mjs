import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { createFieldPersistentComposition } from './fieldPersistentComposition.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const fixtureText = readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')
  .replaceAll('line A', 'line-A').replaceAll('reading A', 'reading-A').replaceAll('reading B', 'reading-B').replaceAll('reading C', 'reading-C').replaceAll('reading D', 'reading-D');
const fixture = JSON.parse(fixtureText).result;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(2), deviceKey: `fd_${id(3)}`, terminalLabel: '', credential: `field1.${'A'.repeat(43)}`,
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4),
    shiftId: id(5), purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const makeLocks = () => { const held = new Set(); return { request: async (name, options, callback) => {
  if (held.has(name)) return callback(null); held.add(name);
  try { return await callback({ name, mode: options.mode }); } finally { held.delete(name); } } }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

// One fake server shared by pages (the "server" outlives a reload). It applies a lease and a removeReading like the real one.
function makeServer({ loseRemove = false } = {}) {
  const view = structuredClone(fixture), applied = new Map(), seen = [];
  let lostRemove = loseRemove;
  const advance = () => { const k = view.kernel.result; view.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = view.atCursor.seq;
    const line = k.state.lines['line-A']; line.version++; view.fieldState.sourceStates[0].rawLineVersion = line.version; for (const r of view.readingSources) r.currentLineVersion = line.version; return line; };
  return { view, applied, seen,
    lease(p) { const line = advance(); line.fence++;
      view.kernel.result.leases[0] = { lineId: 'line-A', held: true, holderRef: '現場', expiresAtMs: 1790985660000 };
      return { requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, cursor: { ...view.atCursor }, lineVersion: line.version, fence: line.fence, lease: { held: true, holderRef: '現場', expiresAtMs: 1790985660000 } }; },
    remove(p) {
      if (applied.has(p.requestId)) return applied.get(p.requestId);
      const line = advance(), c = p.command;
      delete line.readings[c.readingId]; view.kernel.result.state.deletedReadingIds.push(c.readingId);
      view.readingSources = view.readingSources.filter(r => r.readingId !== c.readingId);
      const r = { action: 'removeReading', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...view.atCursor },
        affectedLines: [{ lineId: c.lineId, lineVersion: line.version, fence: line.fence }], recordedSources: [], tombstones: { lineId: null, readingId: c.readingId, removedReadingsCount: 1 }, fieldState: structuredClone(view.fieldState) };
      applied.set(p.requestId, r); return r;
    },
    takeLostRemove() { const was = lostRemove; lostRemove = false; return was; } };
}

function startPage({ idb, locks, server, hooks = {} }) {
  const prepared = new Map(), calls = { lease: [], remove: [], query: [] };
  let session;
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange, locks, getPairingSession: () => session,
    createClient: ({ session: r, clientSessionKey }) => {
      const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: r, clientSessionKey, fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body), requestId = body.requestId ?? body.command?.requestId, p = prepared.get(requestId);
        if (url.endsWith('/lease')) { calls.lease.push(requestId); await hooks.beforeFetch?.(p); const r = server.lease(p);
          return json({ wireVersion: 'sw-wire/1', kind: 'lease', digestVersion: 'sw-digest/2', digest: p.digest, result: r }); }
        if (url.endsWith('/business-write')) { calls.remove.push(requestId); await hooks.beforeFetch?.(p); const r = server.remove(p);
          if (server.takeLostRemove()) throw new Error('ACK lost');
          return json({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest: p.digest, result: r }); }
        if (url.endsWith('/business-query')) { calls.query.push(requestId); const known = server.applied.get(requestId);
          const reply = known ? { wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest: p.digest, result: known }
            : { requestId, workId: p.workId, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null };
          return json({ wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply } }); }
        throw new Error(`unexpected route ${url}`);
      } });
      return { ...kernel, async prepare(...args) { const p = await kernel.prepare(...args); prepared.set(p.requestId, p); return p; },
        async readSnapshotV2() { return structuredClone(server.view); }, async readWorks() { return { items: [], nextToken: null }; } };
    } });
  session = createFieldPairingSession({ ports: { join: async () => receipt(), qualification: async r => r.qualification, leave: async () => {} },
    qualificationStore: composition.qualificationStore, allocateClientSessionKey: () => 'private-key', createWorkClient: composition.createWorkClient });
  const connection = createFieldWorkConnection({ session, abandonPolicy: { minUnknownQueries: 0, minAgeMs: 0 }, getRecoveryContext: composition.getRecoveryContext });
  return { session, connection, composition, calls };
}
async function open(page, { restore = false } = {}) {
  if (restore) await page.session.restore(); else await page.session.pair('123456');
  const controller = page.connection.getController();
  await controller.openWork(fixture.kernel.result.summary);
  await page.connection.restoreReadings();
  return controller;
}
const journalOf = page => page.composition.getRecoveryContext(page.session.getWorkClient()).journal;
const ids = { workId: fixture.workId, lineId: 'line-A', readingId: 'reading-A' };

test('a durable page can remove a recorded reading: both requests are journalled before the network, settled, and the row is gone from the view', async () => {
  const idb = makeIdbDouble(), server = makeServer(), seenBefore = [];
  const page = startPage({ idb, locks: makeLocks(), server, hooks: { beforeFetch: async p => { const row = await journalOf(page).read(ids); seenBefore.push(row?.original?.requestId === p.requestId); } } });
  await open(page);
  await page.connection.removeReading('line-A', 'reading-A');
  assert.equal(page.connection.getRemovalController().getSnapshot().status, 'removed');
  assert.deepEqual(seenBefore, [true, true], 'the exact original (lease, then removal) was on disk before each network call');
  assert.equal(page.calls.lease.length, 1); assert.equal(page.calls.remove.length, 1);
  const row = await journalOf(page).read(ids);
  assert.equal(row.original, null, 'settled');
  assert.ok(server.view.kernel.result.state.deletedReadingIds.includes('reading-A'));
});

test('after a reload a removed reading is not brought back as a draft', async () => {
  const idb = makeIdbDouble(), locks = makeLocks(), server = makeServer();
  const first = startPage({ idb, locks, server }); await open(first);
  await first.connection.removeReading('line-A', 'reading-A');
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server }); await open(second, { restore: true });
  assert.deepEqual(second.connection.getReadingDrafts().map(r => r.state.readingId), [], 'nothing to restore for a removed reading');
  assert.equal(second.connection.getRemovalController()?.getSnapshot().status ?? 'idle', 'idle');
});

test('a removal whose answer was lost stays parked as an original (query only) and never sends a second removal', async () => {
  const idb = makeIdbDouble(), server = makeServer({ loseRemove: true }), page = startPage({ idb, locks: makeLocks(), server });
  await open(page);
  await assert.rejects(page.connection.removeReading('line-A', 'reading-A'), { code: 'FIELD_REMOVAL_UNKNOWN' });
  assert.equal(page.connection.getRemovalController().getSnapshot().status, 'unknown');
  const row = await journalOf(page).read(ids);
  assert.equal(row.original.command.type, 'removeReading', 'the unresolved original stays on disk');
  await assert.rejects(page.connection.removeReading('line-A', 'reading-B'), 'another removal cannot start while one is unresolved');
  await page.connection.getRemovalController().queryPending();
  assert.equal(page.connection.getRemovalController().getSnapshot().status, 'removed');
  assert.equal(page.calls.remove.length, 1, 'the removal was sent once');
  assert.equal((await journalOf(page).read(ids)).original, null);
});

test('after a reload an unresolved removal is re-adopted as a query-only original: no draft, no second send, and the query settles it', async () => {
  const idb = makeIdbDouble(), locks = makeLocks(), server = makeServer({ loseRemove: true });
  const first = startPage({ idb, locks, server }); await open(first);
  await assert.rejects(first.connection.removeReading('line-A', 'reading-A'), { code: 'FIELD_REMOVAL_UNKNOWN' });
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server }); await open(second, { restore: true });
  const removal = second.connection.getRemovalController();
  assert.equal(removal.getSnapshot().status, 'unknown'); assert.equal(removal.getSnapshot().readingId, 'reading-A');
  assert.deepEqual(second.connection.getReadingDrafts().map(r => r.state.readingId), [], 'the removed-or-not reading is not a draft');
  assert.equal(second.calls.remove.length, 0, 'the reload sent nothing');
  await removal.queryPending();
  assert.equal(removal.getSnapshot().status, 'removed'); assert.equal(second.calls.remove.length, 0, 'still never re-sent');
  assert.equal((await journalOf(second).read(ids)).original, null);
});
test('a removal that the dispatch gate refuses before the network is "not sent", releases its original and can be tried again', async () => {
  const idb = makeIdbDouble(), server = makeServer(), page = startPage({ idb, locks: makeLocks(), server });
  await open(page);
  const real = page.composition.getRecoveryContext(page.session.getWorkClient()).journal;
  const markDispatching = real.markDispatching; let refuse = true;
  real.markDispatching = async (...args) => { if (refuse) { refuse = false; throw new Error('storage refused'); } return markDispatching.apply(real, args); };
  await assert.rejects(page.connection.removeReading('line-A', 'reading-A'), { code: 'FIELD_REMOVAL_NOT_SENT' });
  assert.equal(page.connection.getRemovalController().getSnapshot().status, 'rejected');
  assert.equal(page.calls.lease.length, 0, 'nothing reached the network');
  assert.equal((await journalOf(page).read(ids)).original, null, 'the unsent original was released');
  await page.connection.removeReading('line-A', 'reading-A');
  assert.equal(page.connection.getRemovalController().getSnapshot().status, 'removed');
});
