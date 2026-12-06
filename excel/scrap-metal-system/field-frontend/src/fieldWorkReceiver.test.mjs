import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { createFieldWorkReceiver } from './fieldWorkReceiver.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8'));
const workId = fixture.result.workId;
function wire(seq = 20, epoch = 2, lifecycle = 'open') {
  const f = structuredClone(fixture), r = f.result, k = r.kernel.result;
  r.atCursor = k.cursor = { epoch, seq };
  Object.assign(k.state, { epoch, seq, lifecycle }); Object.assign(k.summary, { epoch, seq, lifecycle });
  return f;
}
function controlled() {
  const calls = [], pending = [];
  const client = { readSnapshotV2(command) { calls.push(structuredClone(command)); return new Promise((resolve, reject) => pending.push({ resolve, reject })); } };
  const receiver = createFieldWorkReceiver({ client, workId });
  return { receiver, calls, pending, async finish(value = wire()) { await Promise.resolve(); pending[0]?.resolve(value.result); } };
}
test('one validated whole cut publishes raw and immutable source together without adding readings', async () => {
  const c = controlled(); let observed;
  c.receiver.subscribe(() => { const v = c.receiver.getSnapshot().view; if (v) observed = [v.kernel.result.state.lines['line A'].readings['reading A'].inputs.weight,
    v.readingSources[0].recordedSource.grossDecimal, v.fieldState.sourceStates[0].rawDirty]; });
  const flight = c.receiver.refresh(); await c.finish(); await flight;
  const state = c.receiver.getSnapshot();
  assert.deepEqual(observed, ['60', '55.00', true]); assert.equal(state.needsResync, false);
  assert.equal(state.view.readingSources.length, 4); assert.equal(state.view.readingSources[2].sourceStatus, 'UNRECORDED');
  assert.equal(state.view.readingSources[3].sourceStatus, 'UNAVAILABLE');
  assert.deepEqual(c.calls, [{ workId, minCursor: null }]);
});
test('consumer cannot mutate the published cut or manufacture a fifth reading', async () => {
  const c = controlled(), original = wire(), flight = c.receiver.refresh(); await c.finish(original); await flight;
  const view = c.receiver.getSnapshot().view; assert.ok(view);
  assert.throws(() => { view.readingSources[0].recordedSource.grossDecimal = '999'; });
  original.result.readingSources[0].recordedSource.grossDecimal = '999';
  assert.equal(view.readingSources[0].recordedSource.grossDecimal, '55.00');
  assert.strictEqual(c.receiver.getSnapshot(), c.receiver.getSnapshot());
});
test('coalesced refresh cannot emit a second read or let a reentrant subscriber create one', async () => {
  const c = controlled(); let reentrant;
  c.receiver.subscribe(() => { if (c.receiver.getSnapshot().loading) reentrant = c.receiver.refresh(); });
  const a = c.receiver.refresh(), b = c.receiver.refresh();
  assert.strictEqual(a, b); await c.finish(); await a;
  assert.strictEqual(a, reentrant); assert.equal(c.calls.length, 1);
});
test('ACK observed during an in-flight read rejects its late lower cut and retains the prior whole view', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const previous = c.receiver.getSnapshot().view;
  flight = c.receiver.refresh(); await Promise.resolve();
  c.receiver.observeCursor({ epoch: 2, seq: 21, lifecycle: null }); c.pending[1]?.resolve(wire().result);
  await assert.rejects(flight); assert.strictEqual(c.receiver.getSnapshot().view, previous);
  assert.equal(c.receiver.getSnapshot().needsResync, true);
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[2]?.resolve(wire(21).result); await flight;
  assert.deepEqual(c.calls[2].minCursor, { epoch: 2, seq: 21 }); assert.equal(c.receiver.getSnapshot().needsResync, false);
});
test('invalid complete reply never partially replaces kernel, sources, or field state', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const previous = c.receiver.getSnapshot().view, broken = wire(21);
  broken.result.readingSources[0].recordedSource.deductionDecimal = '3';
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(broken.result);
  await assert.rejects(flight); assert.strictEqual(c.receiver.getSnapshot().view, previous);
  assert.equal(c.receiver.getSnapshot().error, 'FIELD_SNAPSHOT_FAILED');
});
test('same cursor cannot rewrite an already-published raw or recorded-source document', async () => {
  for (const change of [v => { v.result.kernel.result.state.lines['line A'].readings['reading C'].inputs.weight = '1000.'; },
    v => { v.result.readingSources[0].recordedSource.grossDecimal = '56.00'; v.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 54; }]) {
    const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
    const previous = c.receiver.getSnapshot().view, next = wire(); change(next);
    flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(next.result); await assert.rejects(flight);
    assert.strictEqual(c.receiver.getSnapshot().view, previous);
  }
});
test('same cursor may materialize lease expiration, but a later clock cannot revive the expired lease', async () => {
  const c = controlled(), held = wire(), k = held.result.kernel.result;
  const expiry = k.leaseAsOfMs + 10; k.leases[0] = { lineId: 'line A', held: true, holderRef: 'FIELD-1', expiresAtMs: expiry };
  let flight = c.receiver.refresh(); await c.finish(held); await flight;
  const expired = wire(); expired.result.kernel.result.leaseAsOfMs = expiry;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(expired.result); await flight;
  assert.equal(c.receiver.getSnapshot().view.kernel.result.leases[0].held, false);
  const revived = structuredClone(held); revived.result.kernel.result.leaseAsOfMs = expiry + 1;
  revived.result.kernel.result.leases[0].expiresAtMs = expiry + 100;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[2]?.resolve(revived.result); await assert.rejects(flight);
  assert.equal(c.receiver.getSnapshot().view.kernel.result.leases[0].held, false);
});
test('same cursor view accepts different object-key order and never regresses lease observation time', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const reordered = wire(), original = reordered.result.kernel.result.state.lines['line A'].readings['reading A'].inputs;
  reordered.result.kernel.result.state.lines['line A'].readings['reading A'].inputs = Object.fromEntries(Object.entries(original).reverse());
  reordered.result.kernel.result.leaseAsOfMs++;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(reordered.result); await flight;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[2]?.resolve(wire().result); await assert.rejects(flight);
  assert.equal(c.receiver.getSnapshot().view.kernel.result.leaseAsOfMs, 1790985600001);
});
test('read failures expose no credential, retain the last cut, and never retry automatically', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const previous = c.receiver.getSnapshot().view;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.reject(Error('private FIELD key'));
  await assert.rejects(flight, e => e.code === 'FIELD_SNAPSHOT_FAILED' && !e.message.includes('private'));
  assert.strictEqual(c.receiver.getSnapshot().view, previous); assert.equal(c.calls.length, 2);
});
test('reviewing cannot reopen in the same epoch but a lawful newer epoch may reopen', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(wire(20, 2, 'reviewing')); await flight;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(wire(21).result); await assert.rejects(flight);
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[2]?.resolve(wire(21, 3).result); await flight;
  assert.equal(c.receiver.getSnapshot().view.kernel.result.state.lifecycle, 'open');
});
test('final cursor observation blocks later open snapshots without guessing a final trigger', async () => {
  const c = controlled(); c.receiver.observeCursor({ epoch: 2, seq: 20, lifecycle: 'final' });
  let flight = c.receiver.refresh(); await c.finish(wire(21, 3)); await assert.rejects(flight);
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(wire(21, 3, 'final').result); await flight;
  assert.equal(c.receiver.getSnapshot().view.kernel.result.state.lifecycle, 'final');
});
test('a published final snapshot stays final across subsequent higher-epoch reads', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(wire(20, 2, 'final')); await flight;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(wire(21, 3).result); await assert.rejects(flight);
  assert.equal(c.receiver.getSnapshot().view.kernel.result.state.lifecycle, 'final');
});
test('a newer work cut cannot regress a known immutable reading source version', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const next = wire(21); next.result.readingSources[0].recordedSource.sourceVersion = 10;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(next.result); await assert.rejects(flight);
  assert.equal(c.receiver.getSnapshot().view.readingSources[0].recordedSource.sourceVersion, 11);
});
test('immutable source content changes require a new source version, not merely a newer work cut', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const next = wire(21); next.result.readingSources[0].recordedSource.grossDecimal = '56.00';
  next.result.kernel.result.state.lines['line A'].readings['reading A'].recorded.value = 54;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(next.result); await assert.rejects(flight);
  next.result.readingSources[0].recordedSource.sourceVersion = 21;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[2]?.resolve(next.result); await flight;
  assert.equal(c.receiver.getSnapshot().view.readingSources[0].recordedSource.grossDecimal, '56.00');
});
test('live line version or fence regression is rejected even with a newer work cursor', async () => {
  for (const key of ['version', 'fence']) {
    const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
    const next = wire(21), line = next.result.kernel.result.state.lines['line A']; line[key]--;
    if (key === 'version') { next.result.fieldState.sourceStates[0].rawLineVersion--; next.result.readingSources.forEach(row => row.currentLineVersion--); }
    flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(next.result); await assert.rejects(flight);
    assert.equal(c.receiver.getSnapshot().view.atCursor.seq, 20);
  }
});
test('known deletion cannot be resurrected after a later cut omits the old tombstone', async () => {
  const c = controlled(), deleted = wire();
  delete deleted.result.kernel.result.state.lines['line A'].readings['reading C'];
  deleted.result.kernel.result.state.deletedReadingIds = ['reading C'];
  deleted.result.readingSources = deleted.result.readingSources.filter(row => row.readingId !== 'reading C');
  let flight = c.receiver.refresh(); await c.finish(deleted); await flight;
  const trimmed = structuredClone(deleted); trimmed.result.kernel.result.state.deletedReadingIds = [];
  trimmed.result.atCursor.seq = trimmed.result.kernel.result.cursor.seq = trimmed.result.kernel.result.state.seq = trimmed.result.kernel.result.summary.seq = 21;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(trimmed.result); await flight;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[2]?.resolve(wire(22).result); await assert.rejects(flight);
  assert.equal(c.receiver.getSnapshot().view.readingSources.length, 3);
});
test('invalidating this receiver fences a late response and cannot repurpose it with new qualification', async () => {
  const c = controlled(), flight = c.receiver.refresh(); await Promise.resolve(); c.receiver.invalidate(); c.pending[0]?.resolve(wire().result);
  await assert.rejects(flight, e => e.code === 'FIELD_RECEIVER_INACTIVE');
  assert.equal(c.receiver.getSnapshot().view, null); await assert.rejects(c.receiver.refresh()); assert.equal(c.calls.length, 1);
});
test('listener failures cannot turn a complete read into a failed or half-applied cut', async () => {
  const c = controlled(); c.receiver.subscribe(() => { throw Error('consumer'); });
  const flight = c.receiver.refresh(); await c.finish(); await flight;
  assert.equal(c.receiver.getSnapshot().view?.atCursor.seq, 20); assert.equal(c.receiver.getSnapshot().error, '');
});
test('invalid observed cursors are rejected before getters run or refresh floor changes', () => {
  const c = controlled(); let getters = 0;
  const accessor = { seq: 21, lifecycle: null }; Object.defineProperty(accessor, 'epoch', { enumerable: true, get() { getters++; return 2; } });
  for (const cursor of [accessor, { epoch: 2, seq: -0, lifecycle: null }, { epoch: 2, seq: 21, lifecycle: 'complete' },
    { epoch: 2, seq: 21, lifecycle: null, deviceKey: 'fake' }]) assert.throws(() => c.receiver.observeCursor(cursor));
  assert.equal(getters, 0);
});
test('qualified client readonly read works without requesting a hash or write identity', async () => {
  const session = { wireVersion: 'field-join/1', terminalId: '00000000-0000-0000-0000-000000000001', deviceKey: 'fd_00000000-0000-0000-0000-000000000002',
    terminalLabel: '', credential: `field1.${'A'.repeat(43)}`, qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: '00000000-0000-0000-0000-000000000001',
      deviceKey: 'fd_00000000-0000-0000-0000-000000000002', qualificationId: '00000000-0000-0000-0000-000000000003', shiftId: '00000000-0000-0000-0000-000000000004',
      purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } };
  const outgoing = [], client = createFieldKernelClient({ baseUrl: 'https://example.test/api', session, clientSessionKey: 'session-1',
    subtle: { digest() { throw Error('read must not hash'); } }, fetchImpl: async (url, init) => { outgoing.push({ url, ...init });
      return new Response(JSON.stringify(wire()), { headers: { 'Content-Type': 'application/json' } }); } });
  const receiver = createFieldWorkReceiver({ client, workId }); await receiver.refresh();
  assert.equal(receiver.getSnapshot().view?.readingSources[0].recordedSource.grossDecimal, '55.00');
  assert.equal(outgoing[0].url, 'https://example.test/api/field-agent/shared-work/business-snapshot-v2');
  assert.equal(Object.keys(JSON.parse(outgoing[0].body)).length, 5);
});

// Real-backend find (T10 P2-b): the server derives rawDirty live; when the office edits a product it flips without a new cut. That is
// not a rewritten document: the same-cursor read must be accepted (it used to fail every poll from then on).
test('same cursor may flip the derived rawDirty flag (a product edit at the office) without being refused', async () => {
  const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
  const next = wire(); next.result.fieldState.sourceStates[0].rawDirty = !next.result.fieldState.sourceStates[0].rawDirty;
  flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(next.result); await flight;
  assert.equal(c.receiver.getSnapshot().error, ''); assert.equal(c.receiver.getSnapshot().view.fieldState.sourceStates[0].rawDirty, next.result.fieldState.sourceStates[0].rawDirty);
});

// A's review (#571 R1/R3): tolerating rawDirty must not open the door — a rewritten sourceStatus or any other fieldState change at the
// same cursor is still refused.
test('same cursor still refuses a rewritten sourceStatus or any other fieldState change (only rawDirty is derived)', async () => {
  for (const change of [v => { v.result.readingSources[0].sourceStatus = 'UNAVAILABLE'; v.result.readingSources[0].recordedSource = null; v.result.kernel.result.state.lines['line A'].readings['reading A'].recorded = { readingId: 'reading A', value: 53, unitCode: 'kg', source: 'small' }; },
    v => { v.result.fieldState.sourceStates[0].coreGate = 'ADOPTED'; },
    v => { v.result.fieldState.sourceStates[0].latestSourceVersion = 99; },
    v => { v.result.fieldState.fieldPart = { ...v.result.fieldState.fieldPart, status: 'complete' }; }]) {
    const c = controlled(); let flight = c.receiver.refresh(); await c.finish(); await flight;
    const previous = c.receiver.getSnapshot().view, next = wire(); change(next);
    flight = c.receiver.refresh(); await Promise.resolve(); c.pending[1]?.resolve(next.result); await assert.rejects(flight);
    assert.strictEqual(c.receiver.getSnapshot().view, previous);
  }
});
