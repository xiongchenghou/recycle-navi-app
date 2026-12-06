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

async function staged() {
  const idb = makeIdbDouble();
  const journal = await openFieldRecoveryJournal({ indexedDB: idb, keyRange: idb.keyRange, owner: { binding, assertActive() {} } });
  const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: receipt, clientSessionKey: 'k', fetchImpl: async () => { throw new Error('no network'); } });
  await journal.create({ ...identity, acceptedRaw: blank, latestIntent: { intentId: 'i', revision: 1, raw: blank } });
  const prepared = await kernel.prepare('line', { ...identity, requestId: 'req-1', epoch: 2, expectedVersion: null, fence: null, clientSeq: 0,
    type: 'appendReading', payload: { inputs: blank, source: 'small', createLine: true } });
  const row = await journal.read(identity);
  const committed = await journal.commitPrepared({ identity, expectedRevision: row.revision, prepared }, () => {});
  return { journal, prepared, committed };
}

test('a committed original that never reached the network can be released; its client sequence stays burned', async () => {
  const { journal, prepared, committed } = await staged();
  const released = await journal.releaseUnsent({ identity, expectedRevision: committed.revision, prepared });
  assert.equal(released.original, null);
  assert.equal(released.revision, committed.revision + 1);
  assert.equal(await journal.readNextSeq(identity.workId, { requireExisting: true }), 1);
  assert.equal((await journal.read(identity)).latestIntent.raw.weight, '');
});

test('an original with any recorded outcome, a stale revision or a different request cannot be released', async () => {
  const { journal, prepared, committed } = await staged();
  await assert.rejects(journal.releaseUnsent({ identity, expectedRevision: committed.revision + 1, prepared }), { code: 'FIELD_JOURNAL_CONFLICT' });
  await assert.rejects(journal.releaseUnsent({ identity, expectedRevision: committed.revision, prepared: { ...prepared, requestId: 'other' } }));
  await journal.markResolved({ identity, expectedRevision: committed.revision, prepared,
    result: { requestId: 'req-1', workId: identity.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 21 }, lineVersion: 1, fence: 1 } });
  const row = await journal.read(identity);
  await assert.rejects(journal.releaseUnsent({ identity, expectedRevision: row.revision, prepared }), { code: 'FIELD_JOURNAL_CONFLICT' });
  assert.notEqual((await journal.read(identity)).original, null);
});

test('an original carrying the dispatch marker may have been sent: it cannot be released, and the marker changes no row', async () => {
  const { journal, prepared, committed } = await staged();
  assert.equal(await journal.markDispatching({ identity, expectedRevision: committed.revision, prepared }), true);
  assert.equal((await journal.read(identity)).revision, committed.revision, 'the marker does not touch the row');
  await assert.rejects(journal.releaseUnsent({ identity, expectedRevision: committed.revision, prepared }), { code: 'FIELD_JOURNAL_CONFLICT' });
  assert.notEqual((await journal.read(identity)).original, null);
});

test('the dispatch marker is only for the row\'s current original at its current revision', async () => {
  const { journal, prepared, committed } = await staged();
  await assert.rejects(journal.markDispatching({ identity, expectedRevision: committed.revision + 1, prepared }), { code: 'FIELD_JOURNAL_CONFLICT' });
  await assert.rejects(journal.markDispatching({ identity, expectedRevision: committed.revision, prepared: { ...prepared, requestId: 'other' } }));
});
