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

async function staged({ commit = true } = {}) {
  const idb = makeIdbDouble();
  const journal = await openFieldRecoveryJournal({ indexedDB: idb, keyRange: idb.keyRange, owner: { binding, assertActive() {} } });
  const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: receipt, clientSessionKey: 'k', fetchImpl: async () => { throw new Error('no network'); } });
  await journal.create({ ...identity, acceptedRaw: blank, latestIntent: { intentId: 'i', revision: 1, raw: blank } });
  const prepared = await kernel.prepare('line', { ...identity, requestId: 'req-1', epoch: 2, expectedVersion: null, fence: null, clientSeq: 0,
    type: 'appendReading', payload: { inputs: blank, source: 'small', createLine: true } });
  const row = await journal.read(identity);
  const committed = commit ? await journal.commitPrepared({ identity, expectedRevision: row.revision, prepared }, () => {}) : null;
  return { idb, journal, prepared, committed };
}


const wipeSequences = idb => new Promise((resolve, reject) => {
  const req = idb.open('jinwa-field-journal-v1', 2);
  req.onsuccess = () => { const tx = req.result.transaction(['sequences'], 'readwrite'); tx.oncomplete = resolve; tx.onabort = reject;
    tx.objectStore('sequences').clear(); };
});

test('establishing a lane for an untouched work is idempotent and lets the work be read back as empty', async () => {
  const idb = makeIdbDouble();
  const journal = await openFieldRecoveryJournal({ indexedDB: idb, keyRange: idb.keyRange, owner: { binding, assertActive() {} } });
  await assert.rejects(journal.readWorkRecovery(identity.workId), { code: 'FIELD_JOURNAL_SEQUENCE_MISSING' });
  assert.equal(await journal.establishWorkLane(identity.workId), 0);
  assert.equal(await journal.establishWorkLane(identity.workId), 0);
  const cut = await journal.readWorkRecovery(identity.workId);
  assert.deepEqual([cut.records.length, cut.nextClientSeq], [0, 0]);
});

test('establishing never resets an existing lane and tolerates a never-dispatched draft', async () => {
  const { journal, committed } = await staged({ commit: false });
  assert.equal(await journal.establishWorkLane(identity.workId), 0);
  assert.equal((await journal.read(identity)).original, null);
  const again = await staged();
  assert.equal(await again.journal.establishWorkLane(identity.workId), 1, 'the burned/used sequence stays');
  assert.equal(committed, null);
});

test('a dispatched original with no recorded high water is lost history: establishing refuses instead of starting at zero', async () => {
  const { idb, journal } = await staged();
  await wipeSequences(idb);
  await assert.rejects(journal.establishWorkLane(identity.workId), { code: 'FIELD_JOURNAL_SEQUENCE_MISSING' });
});
