import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8'));
const flush = async () => { for (let i = 0; i < 35; i++) await Promise.resolve(); };
function timer() {
  let now = 0, id = 0; const pending = new Map();
  return { setTimeout(fn, delay) { const key = ++id; pending.set(key, { fn, at: now + delay }); return key; },
    clearTimeout(key) { pending.delete(key); }, size: () => pending.size,
    advance(ms) { now += ms; for (const [key, value] of [...pending]) if (value.at <= now) { pending.delete(key); value.fn(); } } };
}
function view(seq, raw = '') {
  const v = structuredClone(fixture.result), k = v.kernel.result;
  v.atCursor = k.cursor = { epoch: 2, seq };
  k.state.seq = k.summary.seq = seq;
  k.state.lines['line A'].version = seq - 12;
  k.state.lines['line A'].readings['reading C'].inputs.weight = raw;
  v.fieldState.sourceStates[0].rawLineVersion = seq - 12;
  for (const row of v.readingSources) row.currentLineVersion = seq - 12;
  return v;
}
function setup({ unknown = false } = {}) {
  const reads = [], writes = [], queries = [], clock = timer(); let current = view(20), nextRead = null;
  const client = { async prepare(kind, command) { return { requestKind: kind, requestId: command.requestId, digest: 'a'.repeat(64) }; },
    async send(prepared) { writes.push(prepared); return { requestId: prepared.requestId, workId: unknown ? null : fixture.result.workId,
      outcome: unknown ? 'unknown' : 'accepted', reasonCode: unknown ? 'RESULT_UNKNOWN' : null,
      cursor: unknown ? null : { epoch: 2, seq: 20 }, lineVersion: null, fence: null }; },
    async queryOutcome(prepared) { queries.push(prepared); throw Error('must not auto query'); },
    readSnapshotV2(command) { reads.push(structuredClone(command)); return nextRead ? nextRead() : Promise.resolve(current); } };
  const connection = createFieldWorkConnection({ clock,
    session: { getSnapshot: () => ({ status: 'paired' }), subscribe() {}, getWorkClient: () => client } });
  connection.setReadActivity(true); const controller = connection.getController();
  return { connection, controller, clock, reads, writes, queries, set(value) { current = value; }, defer(fn) { nextRead = fn; } };
}
test('automatic read composes actual parent/receiver and updates wrong/empty raw without altering recorded history or writing', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create();
  const source = structuredClone(h.controller.getSnapshot().view.readingSources[0].recordedSource);
  for (const [seq, raw] of [[21, '1000.'], [22, 'wrong'], [23, '']]) {
    h.set(view(seq, raw)); h.clock.advance(1000); await flush();
    const current = h.controller.getSnapshot(); assert.equal(current.status, 'ready');
    assert.equal(current.view.kernel.result.state.lines['line A'].readings['reading C'].inputs.weight, raw);
    assert.deepEqual(current.view.readingSources[0].recordedSource, source);
    assert.equal(current.view.readingSources[0].currentLineVersion, seq - 12); assert.equal(current.view.readingSources.length, 4);
  }
  assert.equal(h.reads.length, 4); assert.equal(h.writes.length, 1); assert.equal(h.queries.length, 0);
  h.connection.setReadActivity(false); h.clock.advance(5000); await flush(); assert.equal(h.reads.length, 4);
});
test('late poll lower than an in-flight ACK preserves the last cut and next readonly poll obeys the new minimum', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create(); const original = h.controller.getSnapshot().view;
  let resolve; h.defer(() => new Promise(r => { resolve = r; })); h.clock.advance(1000); await flush();
  h.controller.observeWriteCursor({ epoch: 2, seq: 22, lifecycle: null }); resolve(view(21, 'wrong')); await flush();
  assert.equal(h.controller.getSnapshot().status, 'error'); assert.strictEqual(h.controller.getSnapshot().view, original);
  h.defer(null); h.set(view(22, '1000.')); h.clock.advance(1000); await flush();
  assert.deepEqual(h.reads.at(-1).minCursor, { epoch: 2, seq: 22 });
  assert.equal(h.controller.getSnapshot().view.atCursor.seq, 22); assert.equal(h.controller.getSnapshot().status, 'ready');
  assert.equal(h.writes.length, 1); assert.equal(h.queries.length, 0); h.connection.setReadActivity(false);
});
test('actual unknown create is not automatically queried, re-created or cleared by foreground and clock changes', async () => {
  const h = setup({ unknown: true }); h.controller.setPlate('8359'); await h.controller.create();
  h.clock.advance(5000); await flush(); h.connection.setReadActivity(false); h.connection.setReadActivity(true);
  h.clock.advance(5000); await flush(); assert.equal(h.controller.getSnapshot().status, 'create-unknown');
  assert.equal(h.controller.getSnapshot().plate, '8359'); assert.equal(h.reads.length, 0); assert.equal(h.writes.length, 1);
  assert.equal(h.queries.length, 0); h.connection.setReadActivity(false);
});
