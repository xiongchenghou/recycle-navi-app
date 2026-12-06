import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { createFieldPersistentComposition } from './fieldPersistentComposition.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(1), deviceKey: `fd_${id(2)}`, terminalLabel: '',
  credential: `field1.${'A'.repeat(43)}`, qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL',
    principalId: id(1), deviceKey: `fd_${id(2)}`, qualificationId: id(3), shiftId: id(4), purpose: 'FIELD', mode: 'TEST',
    credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const ports = () => ({ join: async () => receipt(), qualification: async r => r.qualification, leave: async () => {} });
// One lock name at a time, like navigator.locks: a second request while held gets null (read-only).
const makeLocks = () => { const held = new Set(); return { request: async (name, options, callback) => {
  if (held.has(name)) return callback(null); held.add(name);
  try { return await callback({ name, mode: options.mode }); } finally { held.delete(name); } } }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const fakeClient = () => ({ prepare() {}, send() {}, queryOutcome() {}, readSnapshotV2() {} });
const workId = id(9), raw = { itemId: '7', unitCode: 'kg', weight: '74', deductionWeight: '' };

// A "page": composition + session + work connection over the same IndexedDB and lock table.
function page({ idb, locks, createClient = () => fakeClient(), createController }) {
  let session;
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange,
    locks, getPairingSession: () => session, createClient });
  session = createFieldPairingSession({ ports: ports(), qualificationStore: composition.qualificationStore,
    allocateClientSessionKey: () => 'private-key', createWorkClient: composition.createWorkClient });
  const connection = createFieldWorkConnection({ session, getRecoveryContext: composition.getRecoveryContext, ...(createController ? { createController } : {}) });
  return { composition, session, connection };
}

test('a paired page owns the recovery lifetime and hands the connection a private journal context', async () => {
  const idb = makeIdbDouble(), locks = makeLocks(), p = page({ idb, locks });
  await p.session.pair('123456');
  const context = p.composition.getRecoveryContext(p.session.getWorkClient());
  assert.deepEqual(Object.keys(context).sort(), ['canUse', 'journal']);
  assert.equal(context.canUse(), true);
  for (const method of ['read', 'readNextSeq', 'readWorkRecovery', 'create', 'saveIntent', 'commitPrepared', 'markResolved', 'settle'])
    assert.equal(typeof context.journal[method], 'function', method);
  assert.throws(() => p.composition.getRecoveryContext(fakeClient()), { code: 'FIELD_PERSISTENCE_UNAVAILABLE' });
  assert.ok(p.connection);
});

test('after a page reload the original qualification and the journalled 74 kg draft are back, without a new join', async () => {
  const idb = makeIdbDouble(), locks = makeLocks();
  const first = page({ idb, locks });
  await first.session.pair('123456');
  const ctx1 = first.composition.getRecoveryContext(first.session.getWorkClient());
  await ctx1.journal.create({ workId, lineId: 'line-A', readingId: 'reading-A', acceptedRaw: raw, latestIntent: null });
  first.session.invalidate(); // the tab goes away: its lifetime aborts and releases the lock
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(ctx1.canUse(), false);
  const second = page({ idb, locks });
  await second.session.restore();
  assert.equal(second.session.getSnapshot().status, 'paired');
  const ctx2 = second.composition.getRecoveryContext(second.session.getWorkClient());
  const row = await ctx2.journal.read({ workId, lineId: 'line-A', readingId: 'reading-A' });
  assert.deepEqual(row.acceptedRaw, raw);
});

test('a second tab cannot take the recovery lifetime while the first holds it, and its restore fails closed', async () => {
  const idb = makeIdbDouble(), locks = makeLocks();
  const first = page({ idb, locks });
  await first.session.pair('123456');
  const other = page({ idb, locks });
  await assert.rejects(other.session.restore(), { code: 'FIELD_QUALIFICATION_FAILED' });
  assert.notEqual(other.session.getSnapshot().status, 'paired');
  assert.equal(first.composition.getRecoveryContext(first.session.getWorkClient()).canUse(), true);
});

test('the lazy qualification store opens once and keeps every pairing store method', async () => {
  const idb = makeIdbDouble();
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange,
    locks: makeLocks(), getPairingSession: () => undefined, createClient: () => fakeClient() });
  for (const m of ['read', 'beginPairing', 'abandonPairing', 'rememberIssued', 'activate', 'markLeaving', 'revoke'])
    assert.equal(typeof composition.qualificationStore[m], 'function', m);
  assert.equal(await composition.qualificationStore.read(), null);
  const pending = await composition.qualificationStore.beginPairing({ clientSessionKey: 'k' });
  assert.equal(pending.phase, 'pairing-unknown');
});

test('a read-only lifetime never opens the journal and never builds a client', async () => {
  const idb = makeIdbDouble();
  let opened = 0, built = 0;
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange,
    getPairingSession: () => undefined, acquireLifetime: async () => ({ status: 'read-only' }),
    openJournal: async () => { opened++; return { close() {} }; }, createClient: () => { built++; return fakeClient(); } });
  await assert.rejects(composition.createWorkClient(receipt(), { binding: {}, clientSessionKey: 'k', signal: new AbortController().signal }),
    { code: 'FIELD_RECOVERY_OWNER_UNAVAILABLE' });
  assert.equal(opened, 0);
  assert.equal(built, 0);
});

test('in persistent mode both opening a listed work and creating a new one are allowed (the create is journalled)', async () => {
  const idb = makeIdbDouble(), locks = makeLocks(); let options;
  const p = page({ idb, locks, createController: o => { options = o; return { getSnapshot: () => ({ status: 'idle', workId: null }), subscribe: () => () => {} }; } });
  await p.session.pair('123456');
  p.connection.getController();
  assert.equal(options.canStartNewWork(), true);
  assert.equal(options.canOpenWork(), true);
});

test('a connection reports whether it is durable, so the page restores only when a journal is wired', async () => {
  const idb = makeIdbDouble(), p = page({ idb, locks: makeLocks() });
  assert.equal(p.connection.isDurable(), true);
  const plain = createFieldWorkConnection({ session: p.session });
  assert.equal(plain.isDurable(), false);
});
