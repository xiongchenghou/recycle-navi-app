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
function makeServer({ loseMark = false, staleOnce = false } = {}) {
  const view = structuredClone(fixture), applied = new Map(), seen = [];
  view.fieldState.fieldPart = { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } };
  let lostMark = loseMark, stale = staleOnce;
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
    mark(p) {
      if (applied.has(p.requestId)) return applied.get(p.requestId);
      if (stale) { stale = false; const r = { action: 'markFieldPartCompleted', requestId: p.requestId, workId: p.workId, outcome: 'rejected', reasonCode: 'VERSION_CONFLICT', changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null }; applied.set(p.requestId, r); return r; }
      const was = view.fieldState.fieldPart.status === 'complete';
      if (!was) { advance(); view.fieldState.fieldPart = { status: 'complete', version: view.fieldState.fieldPart.version + 1, changedAtCursor: { ...view.atCursor } }; }
      const r = { action: 'markFieldPartCompleted', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, changed: !was, cursor: { ...view.atCursor }, affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(view.fieldState) };
      applied.set(p.requestId, r); return r;
    },
    takeLostMark() { const was = lostMark; lostMark = false; return was; } };
}

function startPage({ idb, locks, server, hooks = {} }) {
  const prepared = new Map(), calls = { lease: [], mark: [], query: [] };
  let session;
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange, locks, getPairingSession: () => session,
    createClient: ({ session: r, clientSessionKey }) => {
      const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: r, clientSessionKey, fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body), requestId = body.requestId ?? body.command?.requestId, p = prepared.get(requestId);
        if (url.endsWith('/lease')) { calls.lease.push(requestId); await hooks.beforeFetch?.(p); const r = server.lease(p);
          return json({ wireVersion: 'sw-wire/1', kind: 'lease', digestVersion: 'sw-digest/2', digest: p.digest, result: r }); }
        if (url.endsWith('/business-write')) { calls.mark.push(requestId); await hooks.beforeFetch?.(p); const r = p.command.type === 'markFieldPartCompleted' ? server.mark(p) : server.remove(p);
          if (p.command.type === 'markFieldPartCompleted' && server.takeLostMark()) throw new Error('ACK lost');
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
const workIds = { workId: fixture.workId, lineId: '__work__', readingId: '__work__' };


test('a durable page can send to the office: the request is journalled before the network under the work identity, settled, and the field part is complete', async () => {
  const idb = makeIdbDouble(), server = makeServer(), seen = [];
  const page = startPage({ idb, locks: makeLocks(), server, hooks: { beforeFetch: async p => { const row = await journalOf(page).read(workIds); seen.push(row?.original?.requestId === p.requestId); } } });
  await open(page);
  await page.connection.sendToOffice();
  assert.equal(page.connection.getSubmitController().getSnapshot().status, 'sent');
  assert.deepEqual(seen, [true], 'the exact original was on disk before the network call');
  assert.equal(page.calls.mark.length, 1);
  assert.equal((await journalOf(page).read(workIds)).original, null, 'settled');
  assert.equal(server.view.fieldState.fieldPart.status, 'complete');
});
test('after sending, the work still takes more: the next request takes the next sequence number', async () => {
  const idb = makeIdbDouble(), server = makeServer(), page = startPage({ idb, locks: makeLocks(), server });
  await open(page);
  await page.connection.sendToOffice();
  await page.connection.removeReading('line-A', 'reading-A');
  assert.equal(page.connection.getRemovalController().getSnapshot().status, 'removed', 'a deletion after 送出 works');
});
test('a lost answer stays parked (query only); after a reload it is re-adopted without a second send and the query ends it', async () => {
  const idb = makeIdbDouble(), locks = makeLocks(), server = makeServer({ loseMark: true });
  const first = startPage({ idb, locks, server }); await open(first);
  await assert.rejects(first.connection.sendToOffice(), { code: 'FIELD_SUBMIT_UNKNOWN' });
  assert.equal((await journalOf(first).read(workIds)).original.command.type, 'markFieldPartCompleted');
  first.session.invalidate(); for (let i = 0; i < 6; i++) await tick();
  const second = startPage({ idb, locks, server }); await open(second, { restore: true });
  const submit = second.connection.getSubmitController();
  assert.equal(submit.getSnapshot().status, 'unknown');
  assert.equal(second.calls.mark.length, 0, 'the reload sent nothing');
  assert.deepEqual(second.connection.getReadingDrafts().map(r => r.state.readingId), [], 'the work-level row is not a reading draft');
  await submit.queryPending();
  assert.equal(submit.getSnapshot().status, 'sent'); assert.equal(second.calls.mark.length, 0);
  assert.equal((await journalOf(second).read(workIds)).original, null);
});
test('a send the dispatch gate refuses before the network is "not sent", releases its original and can be tried again', async () => {
  const idb = makeIdbDouble(), server = makeServer(), page = startPage({ idb, locks: makeLocks(), server });
  await open(page);
  const real = page.composition.getRecoveryContext(page.session.getWorkClient()).journal;
  const markDispatching = real.markDispatching; let refuse = true;
  real.markDispatching = async (...args) => { if (refuse) { refuse = false; throw new Error('storage refused'); } return markDispatching.apply(real, args); };
  await assert.rejects(page.connection.sendToOffice(), { code: 'FIELD_SUBMIT_NOT_SENT' });
  assert.equal(page.connection.getSubmitController().getSnapshot().status, 'rejected');
  assert.equal(page.calls.mark.length, 0, 'nothing reached the network');
  assert.equal((await journalOf(page).read(workIds)).original, null);
  await page.connection.sendToOffice();
  assert.equal(page.connection.getSubmitController().getSnapshot().status, 'sent');
});
test('canSendToOffice: only an open, ready work with nothing pending; a completed part can still be sent again (idempotent)', async () => {
  const idb = makeIdbDouble(), server = makeServer(), page = startPage({ idb, locks: makeLocks(), server });
  assert.equal(page.connection.canSendToOffice(), false, 'no work yet');
  await open(page);
  assert.equal(page.connection.canSendToOffice(), true);
  await page.connection.sendToOffice();
  assert.equal(page.connection.canSendToOffice(), true);
});

test('a stale send (VERSION_CONFLICT) is refused, its original is released, and the next send goes through', async () => {
  const idb = makeIdbDouble(), server = makeServer({ staleOnce: true }), page = startPage({ idb, locks: makeLocks(), server });
  await open(page);
  await assert.rejects(page.connection.sendToOffice(), { code: 'FIELD_VERSION_CONFLICT' });
  assert.equal(page.connection.getSubmitController().getSnapshot().status, 'rejected');
  assert.equal((await journalOf(page).read(workIds)).original, null, 'the refused original was released');
  assert.equal(page.connection.canSendToOffice(), true);
  await page.connection.sendToOffice();
  assert.equal(page.connection.getSubmitController().getSnapshot().status, 'sent');
  assert.equal(page.calls.mark.length, 2);
});

test('a work whose field part was reopened by a new reading is no longer shown as sent', async () => {
  const idb = makeIdbDouble(), server = makeServer(), page = startPage({ idb, locks: makeLocks(), server });
  await open(page);
  await page.connection.sendToOffice();
  assert.equal(page.connection.isWorkSent(fixture.workId), true);
  const v = server.view, k = v.kernel.result; v.atCursor.seq = k.cursor.seq = k.state.seq = k.summary.seq = v.atCursor.seq + 5;
  v.fieldState.fieldPart = { status: 'weighing', version: 3, changedAtCursor: { epoch: 2, seq: v.atCursor.seq } };
  await page.connection.getController().refresh();
  assert.equal(page.connection.isWorkSent(fixture.workId), false, 'reopened: the remembered send must not keep the badge');
});
