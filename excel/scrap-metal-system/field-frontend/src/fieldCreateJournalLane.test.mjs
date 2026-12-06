import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { createFieldCreateJournalLane } from './fieldCreateJournalLane.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const binding = { apiBaseUrl: 'https://example.test/api', mode: 'TEST', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4), shiftId: id(5) };
const receipt = { wireVersion: 'field-join/1', terminalId: id(2), deviceKey: binding.deviceKey, terminalLabel: '', credential: `field1.${'A'.repeat(43)}`,
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: binding.deviceKey, qualificationId: id(4),
    shiftId: id(5), purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } };
const accepted = (requestId, workId = fixture.workId) => ({ requestId, workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null });
const rejected = requestId => ({ requestId, workId: null, outcome: 'rejected', reasonCode: 'TARGET_EXISTS', cursor: null, lineVersion: null, fence: null });

async function setup() {
  const idb = makeIdbDouble();
  const journal = await openFieldRecoveryJournal({ indexedDB: idb, keyRange: idb.keyRange, owner: { binding, assertActive() {} } });
  const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: receipt, clientSessionKey: 'k', fetchImpl: async () => { throw new Error('no network'); } });
  const prepare = requestId => kernel.prepare('createWork', { requestId, plate: { number: '0', region: null, class: null, kana: null }, vehicleHint: null });
  return { journal, lane: createFieldCreateJournalLane({ journal }), prepare };
}

test('a create is journalled before it is sent, and a second create cannot start while one is unresolved', async () => {
  const { journal, lane, prepare } = await setup();
  const p = await prepare('create-1');
  await lane.beforeSend(p);
  const pending = await lane.pending();
  assert.equal(pending.prepared.requestId, 'create-1'); assert.equal(pending.phase, 'sent'); assert.equal(pending.result, null);
  await assert.rejects(lane.beforeSend(await prepare('create-2')), { code: 'FIELD_CREATE_RECOVERY_REQUIRED' });
  assert.equal((await journal.read({ workId: null, lineId: null, readingId: null })).original.requestId, 'create-1');
});

test('an accepted create is resolved, then settled by the work view, which establishes the new work\'s sequence lane', async () => {
  const { journal, lane, prepare } = await setup();
  const p = await prepare('create-1');
  await lane.beforeSend(p); await lane.resolved(p, accepted('create-1'));
  assert.equal((await lane.pending()).phase, 'resolved-awaiting-view');
  await lane.settle(p, fixture);
  assert.equal(await lane.pending(), null);
  assert.equal(await journal.readNextSeq(fixture.workId, { requireExisting: true }), 0);
  await lane.beforeSend(await prepare('create-2'));
});

test('a view that does not match the created plate does not settle', async () => {
  const { lane, prepare } = await setup();
  const p = await prepare('create-1');
  await lane.beforeSend(p); await lane.resolved(p, accepted('create-1'));
  const wrong = structuredClone(fixture); wrong.kernel.result.summary.plate.number = '1234';
  await assert.rejects(lane.settle(p, wrong));
  assert.equal((await lane.pending()).phase, 'resolved-awaiting-view');
});

test('a server-rejected create created nothing, so it is released and the next create can start', async () => {
  const { lane, prepare } = await setup();
  const p = await prepare('create-1');
  await lane.beforeSend(p); await lane.resolved(p, rejected('create-1'));
  assert.equal((await lane.pending()).phase, 'quarantined');
  await lane.releaseRejected(p);
  assert.equal(await lane.pending(), null);
  await lane.beforeSend(await prepare('create-2'));
});

test('an unresolved or accepted create is never released as rejected', async () => {
  const { lane, prepare } = await setup();
  const p = await prepare('create-1');
  await lane.beforeSend(p);
  await assert.rejects(lane.releaseRejected(p), { code: 'FIELD_JOURNAL_CONFLICT' });
  await lane.resolved(p, accepted('create-1'));
  await assert.rejects(lane.releaseRejected(p), { code: 'FIELD_JOURNAL_CONFLICT' });
});

const NULL_ID = { workId: null, lineId: null, readingId: null };
/** Wraps the real journal so a test can see what the lane passed to it. */
function spied(journal) {
  const calls = [];
  const wrapped = Object.fromEntries(Object.keys(journal).filter(k => typeof journal[k] === 'function')
    .map(k => [k, (...args) => { calls.push([k, args]); return journal[k](...args); }]));
  return { calls, journal: wrapped };
}

test('the lane refuses a journal missing any port or a non-function canUse', async () => {
  const { journal } = await setup();
  for (const k of ['abandonUnresolved', 'readDispatch', 'markDispatching']) {
    const partial = Object.fromEntries(Object.keys(journal).filter(x => x !== k).map(x => [x, journal[x]]));
    assert.throws(() => createFieldCreateJournalLane({ journal: partial }), { code: 'FIELD_CREATE_JOURNAL_INVALID' }, k);
  }
  assert.throws(() => createFieldCreateJournalLane({ journal, canUse: true }), { code: 'FIELD_CREATE_JOURNAL_INVALID' });
});

test('only a createWork preparation enters the create lane', async () => {
  const { lane, prepare } = await setup();
  const p = await prepare('create-1');
  assert.throws(() => lane.beforeSend({ ...p, requestKind: 'line' }), { code: 'FIELD_CREATE_JOURNAL_INVALID' });
  assert.equal(await lane.pending(), null);
});

test('an inactive lane touches nothing; a lane that went inactive during a write reports it', async () => {
  const { journal, prepare } = await setup();
  const off = createFieldCreateJournalLane({ journal, canUse: () => false });
  await assert.rejects(off.beforeSend(await prepare('create-1')), { code: 'FIELD_CREATE_JOURNAL_INACTIVE' });
  assert.equal(await journal.read(NULL_ID), null, 'nothing was journalled');
  let uses = 0;
  const flaky = createFieldCreateJournalLane({ journal, canUse: () => uses++ === 0 });
  await assert.rejects(flaky.beforeSend(await prepare('create-2')), { code: 'FIELD_CREATE_JOURNAL_INACTIVE' });
});

test('operations run one after another: a pending() asked during beforeSend sees the committed original', async () => {
  const { lane, prepare } = await setup();
  const [, pending] = await Promise.all([lane.beforeSend(await prepare('create-1')), lane.pending()]);
  assert.equal(pending?.prepared.requestId, 'create-1');
});

test('steps after beforeSend need the journalled row', async () => {
  const { lane, prepare } = await setup();
  const p = await prepare('create-1');
  await assert.rejects(lane.resolved(p, accepted('create-1')), { code: 'FIELD_CREATE_JOURNAL_MISSING' });
});

test('the dispatch time and the abandon reason are passed to the journal as given', async () => {
  const base = await setup();
  const { calls, journal } = spied(base.journal);
  const lane = createFieldCreateJournalLane({ journal });
  const p = await base.prepare('create-1');
  await lane.beforeSend(p);
  await lane.markDispatching(p, 1234);
  assert.deepEqual(await lane.dispatchTime(p), { at: 1234 });
  await lane.abandonUnresolved(p, { at: 5678 });
  const abandon = calls.find(([k]) => k === 'abandonUnresolved')[1][0];
  assert.equal(abandon.reason, 'UNKNOWN_ABANDONED'); assert.equal(abandon.at, 5678);
});

test('pending() returns the known result of a resolved create', async () => {
  const { lane, prepare } = await setup();
  const p = await prepare('create-1');
  await lane.beforeSend(p); await lane.resolved(p, accepted('create-1'));
  assert.deepEqual((await lane.pending()).result, accepted('create-1'));
});
