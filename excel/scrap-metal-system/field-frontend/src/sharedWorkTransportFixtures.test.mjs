import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransportFixture } from './sharedWorkTransportFixtures.mjs';
const snapshot = () => ({ workId: 'synthetic-work', epoch: 1, seq: 0, lifecycle: 'open', lines: {}, deletedLineIds: [], deletedReadingIds: [] });
test('fixture persistence is atomic, cloned, and explicitly synthetic', async () => {
  const f = createTransportFixture({ snapshot: snapshot() });
  const value = { raw: '25.' }; await f.ports.persist(value); value.raw = 'mutated';
  assert.equal(f.readStoredState().raw, '25.');
  f.failPersist(); await assert.rejects(f.ports.persist({ raw: '3' }), /synthetic/);
  assert.equal(f.readStoredState().raw, '25.');
});
test('fixture gates persistence deterministically and expires outcomes to unknown', async () => {
  const f = createTransportFixture({ snapshot: snapshot() });
  f.holdPersist(); const saving = f.ports.persist({ raw: '-' });
  assert.equal(f.readStoredState(), null); f.releasePersist(); await saving;
  assert.equal(f.readStoredState().raw, '-');
  f.setQueryResult('r', 'expired');
  assert.equal((await f.ports.queryOutcome({ workId: 'synthetic-work', requestId: 'r' })).outcome, 'unknown');
});
test('fixture snapshot and history copies do not alias the configured source', async () => {
  const source = snapshot(), f = createTransportFixture({ snapshot: source }); source.seq = 99;
  assert.equal((await f.ports.readSnapshot()).seq, 0);
  const identity = f.ports.allocateIdentity({ workId: 'synthetic-work' }, { captureId: 'c' });
  assert.equal(identity.requestId, 'synthetic-request-1');
  f.deliverSnapshot({ ...snapshot(), seq: 2 });
  const copy = await f.ports.readSnapshot(); copy.seq = 10;
  assert.equal((await f.ports.readSnapshot()).seq, 2);
});
