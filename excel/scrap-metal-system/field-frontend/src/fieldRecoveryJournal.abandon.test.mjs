import test from 'node:test';
import assert from 'node:assert/strict';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const binding = { apiBaseUrl: 'https://example.test/api', mode: 'TEST', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4), shiftId: id(5) };
const receipt = { wireVersion: 'field-join/1', terminalId: id(2), deviceKey: binding.deviceKey, terminalLabel: '', credential: `field1.${'A'.repeat(43)}`,
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: binding.deviceKey, qualificationId: id(4),
    shiftId: id(5), purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } };
const blank = { itemId: '', unitCode: '', weight: '', deductionWeight: '' };
const identity = { workId: id(9), lineId: 'line-1', readingId: 'reading-1' };
const who = { reason: 'UNKNOWN_ABANDONED', at: 1760000000000 };

async function staged({ marker = true } = {}) {
  const idb = makeIdbDouble();
  const journal = await openFieldRecoveryJournal({ indexedDB: idb, keyRange: idb.keyRange, owner: { binding, assertActive() {} } });
  const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: receipt, clientSessionKey: 'k', fetchImpl: async () => { throw new Error('no network'); } });
  await journal.create({ ...identity, acceptedRaw: blank, latestIntent: { intentId: 'i', revision: 1, raw: { ...blank, weight: '74' } } });
  const prepared = await kernel.prepare('line', { ...identity, requestId: 'req-1', epoch: 2, expectedVersion: null, fence: null, clientSeq: 0,
    type: 'appendReading', payload: { inputs: blank, source: 'small', createLine: true } });
  const row = await journal.read(identity);
  const committed = await journal.commitPrepared({ identity, expectedRevision: row.revision, prepared }, () => {});
  if (marker) await journal.markDispatching({ identity, expectedRevision: committed.revision, prepared });
  return { journal, prepared, committed };
}

test('a possibly-sent unresolved original can be abandoned: the draft stays, the original record is kept and the abandon is recorded', async () => {
  const { journal, prepared, committed } = await staged();
  const row = await journal.abandonUnresolved({ identity, expectedRevision: committed.revision, prepared, ...who });
  assert.equal(row.original, null);
  assert.equal(row.latestIntent.raw.weight, '74', 'the local draft is kept');
  const [record] = await journal.readAbandonments(identity.workId);
  assert.deepEqual([record.identity, record.requestId, record.reason, record.at], [identity, 'req-1', 'UNKNOWN_ABANDONED', 1760000000000]);
  assert.deepEqual(record.terminal, { deviceKey: binding.deviceKey, principalId: binding.principalId, qualificationId: binding.qualificationId }, 'which terminal gave it up');
  assert.deepEqual(record.prepared, prepared, 'the abandoned original itself is preserved, not deleted');
});

test('an original that was never dispatched is not abandoned (it is released), and known outcomes are not abandoned either', async () => {
  const unmarked = await staged({ marker: false });
  await assert.rejects(unmarked.journal.abandonUnresolved({ identity, expectedRevision: unmarked.committed.revision, prepared: unmarked.prepared, ...who }), { code: 'FIELD_JOURNAL_CONFLICT' });
  const known = await staged();
  await known.journal.markResolved({ identity, expectedRevision: known.committed.revision, prepared: known.prepared,
    result: { requestId: 'req-1', workId: identity.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 21 }, lineVersion: 1, fence: 1 } });
  const row = await known.journal.read(identity);
  await assert.rejects(known.journal.abandonUnresolved({ identity, expectedRevision: row.revision, prepared: known.prepared, ...who }), { code: 'FIELD_JOURNAL_CONFLICT' });
});

test('abandoning needs a reason from the fixed set and the exact revision', async () => {
  const { journal, prepared, committed } = await staged();
  await assert.rejects(journal.abandonUnresolved({ identity, expectedRevision: committed.revision, prepared, ...who, reason: 'because' }));
  await assert.rejects(journal.abandonUnresolved({ identity, expectedRevision: committed.revision + 1, prepared, ...who }), { code: 'FIELD_JOURNAL_CONFLICT' });
  assert.deepEqual(await journal.readAbandonments(identity.workId), []);
  assert.notEqual((await journal.read(identity)).original, null);
});

test('the dispatch time is kept with the marker, and the field staff clearing the review mark is recorded on the abandonment', async () => {
  const { journal, prepared, committed } = await staged({ marker: false });
  assert.equal(await journal.readDispatch(prepared), null, 'never dispatched');
  await journal.markDispatching({ identity, expectedRevision: committed.revision, prepared, at: 1760000000123 });
  assert.deepEqual(await journal.readDispatch(prepared), { at: 1760000000123 });
  const row = await journal.abandonUnresolved({ identity, expectedRevision: committed.revision, prepared, ...who });
  assert.equal(row.original, null);
  await journal.acknowledgeAbandonment({ identity, prepared, at: 1760000999999 });
  const [record] = await journal.readAbandonments(identity.workId);
  assert.equal(record.acknowledgedAt, 1760000999999);
  assert.equal(record.acknowledgedTerminal.deviceKey, binding.deviceKey);
  assert.deepEqual(record.prepared, prepared, 'the abandoned original is still kept');
  await assert.rejects(journal.acknowledgeAbandonment({ identity, prepared, at: 1760001000000 }), { code: 'FIELD_JOURNAL_CONFLICT' });
});
