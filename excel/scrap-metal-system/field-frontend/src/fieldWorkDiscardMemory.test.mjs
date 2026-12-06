// 外場の大画面（/field・メモリの端末）で未送信の来場を削除する（大王 10-22 草稿 A）: メモリの控えと接続の門。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { createFieldWorkDiscardMemory } from './fieldWorkDiscardMemory.mjs';

const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
const digest = 'a'.repeat(64);

// A memory connection (no getRecoveryContext) over one open, unsent work. The reading row is a stand-in whose pending flag the test flips.
async function harness({ lost = false } = {}) {
  const view = structuredClone(fixture);
  view.fieldState.fieldPart = { status: 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } };
  for (const row of view.fieldState.sourceStates) { row.coreGate = 'UNADOPTED'; row.pendingContext = null; }
  const sent = [], queries = [], prepared = [], results = new Map(), reading = { pending: false };
  let loseNext = lost;
  const ack = p => {
    view.atCursor.seq++; view.kernel.result.cursor.seq = view.kernel.result.summary.seq = view.kernel.result.state.seq = view.atCursor.seq;
    view.kernel.result.summary.lifecycle = view.kernel.result.state.lifecycle = 'final';
    const r = { action: 'discardWork', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...view.atCursor },
      affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(view.fieldState) };
    results.set(p.requestId, r); return r;
  };
  const client = {
    async readDiscardEligibility() { return { wireVersion: 'field-discard-eligibility/1', workId: view.workId, atCursor: { ...view.atCursor }, eligible: true, reasonCode: null }; },
    async prepare(kind, c, flags) { const p = { requestKind: kind, requestId: c.requestId, workId: c.workId, digest, command: structuredClone(c) }; prepared.push({ p, flags }); return p; },
    async readSnapshotV2() { return structuredClone(view); },
    async send(p) { sent.push(p); const r = ack(p); if (loseNext) { loseNext = false; throw Error('ACK lost'); } return r; },
    async queryOutcome(p) { queries.push(p); return results.get(p.requestId); },
  };
  const connection = createFieldWorkConnection({ session: { getSnapshot: () => ({ status: 'paired' }), subscribe: () => () => {}, getWorkClient: () => client },
    createReadingController: () => ({ getSnapshot: () => ({ status: 'ready', lineId: null }), hasPending: () => reading.pending, invalidate() {}, start() {}, subscribe: () => () => {} }) });
  const summary = structuredClone(view.kernel.result.summary);
  await connection.getController().openWork(summary);
  assert.ok(connection.getReadingController(), 'the open work has its reading row');
  return { connection, summary, reading, sent, queries, prepared };
}

test('🔴 memory discard waits while this work is still writing a reading: refused before anything is sent, then goes through once it settles', async () => {
  const h = await harness();
  assert.equal(h.connection.isDurable(), false, 'this is the memory connection');
  const discard = h.connection.getDiscardController(h.summary);
  assert.ok(discard);
  h.reading.pending = true;
  await assert.rejects(discard.discard(), { code: 'FIELD_DISCARD_RECOVERY_REQUIRED' });
  assert.equal(h.sent.length, 0, 'nothing sent while a reading write is in flight');
  h.reading.pending = false;
  assert.equal(await discard.discard(), true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].command.type, 'discardWork');
  assert.equal(discard.getSnapshot().status, 'deleted');
});

test('🔴 memory discard after a lost reply asks about the same request and never prepares or sends a new one', async () => {
  const h = await harness({ lost: true });
  const discard = h.connection.getDiscardController(h.summary);
  await assert.rejects(discard.discard(), { code: 'FIELD_DISCARD_UNKNOWN' });
  assert.equal(discard.getSnapshot().status, 'unknown');
  const preparedBefore = h.prepared.length, original = h.sent[0];
  await assert.rejects(discard.discard(), { code: 'FIELD_DISCARD_BUSY' }, 'a second press does not mint a new request');
  assert.equal(await discard.queryPending(), true);
  assert.equal(h.queries.length, 1);
  assert.equal(h.queries[0].requestId, original.requestId, 'queried with the original request id');
  assert.equal(h.prepared.length, preparedBefore, 'no fresh prepare for the query');
  assert.equal(h.sent.length, 1, 'never sent twice');
  assert.equal(discard.getSnapshot().status, 'deleted');
});

test('🔴 the memory store holds one discard at a time: a second beforeSend is refused until the first is settled', async () => {
  const { persistence } = createFieldWorkDiscardMemory();
  const first = { requestId: 'discard-1', workId: fixture.workId }, second = { requestId: 'discard-2', workId: fixture.workId };
  await persistence.beforeSend(first);
  await assert.rejects(persistence.beforeSend(second), { message: 'FIELD_DISCARD_PERSISTENCE_FAILED' });
  assert.equal((await persistence.restore()).record.original.requestId, 'discard-1', 'the first stays the one in flight');
  await persistence.settle(first);
  await persistence.beforeSend(second);
  assert.equal((await persistence.restore()).record.original.requestId, 'discard-2');
});
