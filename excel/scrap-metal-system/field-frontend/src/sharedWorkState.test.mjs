import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedWorkState, applySharedWorkEvent } from './sharedWorkState.mjs';

const snapshot = () => ({ workId: 'work-a', epoch: 1, seq: 0, lifecycle: 'open',
  lines: { a: { lineId: 'a', version: 3, fence: 7, readings: {
    r: { inputs: { itemId: 'tyre', unitCode: '本', weight: '1' }, recorded: null, createdByRequestId: null },
    old: { inputs: { weight: '8', unitCode: 'kg' }, recorded: { readingId: 'old', value: 8, unitCode: 'kg', source: 'small' }, createdByRequestId: 'created-old' },
  } } }, deletedLineIds: [], deletedReadingIds: [] });
const event = (seq, value, extra = {}) => ({ workId: 'work-a', epoch: 1, seq,
  type: 'inputChanged', lineId: 'a', readingId: 'r', version: 3, payload: { field: 'weight', value }, ...extra });

test('preserves every raw input without committing another reading', () => {
  const input = snapshot(), original = structuredClone(input);
  let state = createSharedWorkState(input);
  for (const [i, raw] of ['2', '25', '25.', '25.5', '', '-'].entries()) {
    const before = structuredClone(state), incoming = event(i + 1, raw), saved = structuredClone(incoming);
    const next = applySharedWorkEvent(state, incoming);
    assert.equal(next.snapshot.lines.a.readings.r.inputs.weight, raw);
    assert.equal(next.snapshot.lines.a.readings.r.inputs.unitCode, '本');
    assert.equal(next.snapshot.lines.a.readings.r.recorded, null);
    assert.deepEqual(Object.keys(next.snapshot.lines.a.readings), ['r', 'old']);
    assert.deepEqual(state, before); assert.deepEqual(incoming, saved);
    state = next;
  }
  assert.deepEqual(input, original);
  state.snapshot.lines.a.readings.r.inputs.weight = 'changed';
  assert.deepEqual(input, original);
});
test('isolates work identities and rejects a cross-work event', () => {
  const a = createSharedWorkState(snapshot()), b = createSharedWorkState({ ...snapshot(), workId: 'work-b' });
  assert.throws(() => applySharedWorkEvent(a, event(1, '9', { workId: 'work-b' })), /workId/);
  assert.equal(b.snapshot.lines.a.readings.r.inputs.weight, '1');
});
test('ignores duplicate and old events without changing the snapshot', () => {
  const state = applySharedWorkEvent(createSharedWorkState(snapshot()), event(1, '2'));
  const next = applySharedWorkEvent(state, event(1, '999'));
  assert.deepEqual(next, state); assert.notEqual(next, state);
});
test('stops at an event gap and remains stopped until an authoritative snapshot', () => {
  const state = applySharedWorkEvent(createSharedWorkState(snapshot()), event(2, '25'));
  assert.equal(state.needsResync, true); assert.equal(state.snapshot.seq, 0);
  const next = applySharedWorkEvent(state, event(1, '2'));
  assert.equal(next.snapshot.lines.a.readings.r.inputs.weight, '1'); assert.equal(next.snapshot.seq, 0);
});
test('ignores old epochs and requires a snapshot for a newer epoch', () => {
  const state = createSharedWorkState(snapshot());
  assert.deepEqual(applySharedWorkEvent(state, event(1, '9', { epoch: 0 })), state);
  const next = applySharedWorkEvent(state, event(1, '9', { epoch: 2 }));
  assert.equal(next.needsResync, true); assert.deepEqual(next.snapshot, state.snapshot);
});
test('does not accept a row version regression', () => {
  const next = applySharedWorkEvent(createSharedWorkState(snapshot()), event(1, '9', { version: 2 }));
  assert.equal(next.needsResync, true); assert.equal(next.snapshot.lines.a.readings.r.inputs.weight, '1');
});
test('commits only the named reading and keeps other recorded weights', () => {
  const recorded = { readingId: 'r', value: 25.5, unitCode: '本', source: 'small' };
  const next = applySharedWorkEvent(createSharedWorkState(snapshot()), event(1, '', {
    type: 'readingCommitted', version: 4, payload: { recorded } }));
  assert.deepEqual(next.snapshot.lines.a.readings.r.recorded, recorded);
  assert.equal(next.snapshot.lines.a.readings.old.recorded.value, 8);
  assert.equal(next.snapshot.lines.a.readings.r.inputs.weight, '1');
  recorded.value = 99; assert.equal(next.snapshot.lines.a.readings.r.recorded.value, 25.5);
});
for (const lifecycle of ['reviewing', 'final']) test(`protects records while ${lifecycle}`, () => {
  const state = createSharedWorkState({ ...snapshot(), lifecycle });
  const next = applySharedWorkEvent(state, event(1, '-'));
  assert.equal(next.needsResync, true); assert.deepEqual(next.snapshot, state.snapshot);
});
for (const type of ['readingRemoved', 'lineRemoved']) test(`retains ${type} tombstones and never resurrects on a late input`, () => {
  const removal = event(1, '', { type, payload: {} });
  if (type === 'lineRemoved') delete removal.readingId;
  const state = applySharedWorkEvent(createSharedWorkState(snapshot()), removal);
  assert.ok(type === 'lineRemoved' ? state.tombstones.lineIds.includes('a') : state.tombstones.readingIds.includes('r'));
  const next = applySharedWorkEvent(state, event(2, '999'));
  assert.equal(next.needsResync, true);
  assert.equal(type === 'lineRemoved' ? next.snapshot.lines.a : next.snapshot.lines.a.readings.r, undefined);
});
test('accepts a lease fence but refuses a descending fence', () => {
  const state = createSharedWorkState(snapshot());
  const next = applySharedWorkEvent(state, { workId: 'work-a', epoch: 1, seq: 1,
    type: 'leaseChanged', lineId: 'a', version: 3, payload: { fence: 8 } });
  assert.equal(next.snapshot.lines.a.fence, 8);
  const stale = applySharedWorkEvent(next, { workId: 'work-a', epoch: 1, seq: 2,
    type: 'leaseChanged', lineId: 'a', version: 3, payload: { fence: 7 } });
  assert.equal(stale.needsResync, true); assert.equal(stale.snapshot.lines.a.fence, 8);
});
test('rejects financial fields, unknown fields, invalid strings and recorded IDs', () => {
  const state = createSharedWorkState(snapshot());
  for (const field of ['price', 'customerName', '__proto__']) assert.throws(() => applySharedWorkEvent(state, event(1, '9', { payload: { field, value: '9' } })));
  assert.throws(() => applySharedWorkEvent(state, event(1, 9)));
  assert.throws(() => applySharedWorkEvent(state, event(1, '', { payload: { field: 'weight', value: '9', price: 2 } })));
  assert.throws(() => applySharedWorkEvent(state, event(1, '', { type: 'readingCommitted', payload: {
    recorded: { readingId: 'another', value: 9, unitCode: 'kg', source: 'small' } } })));
});
test('rejects malformed snapshots and globally duplicated or tombstoned IDs', () => {
  for (const value of [null, { ...snapshot(), seq: NaN }, { ...snapshot(), price: 8 }, { ...snapshot(), lifecycle: 'unknown' }]) assert.throws(() => createSharedWorkState(value));
  const bad = snapshot(); bad.lines.a.readings.r.inputs.address = 'private'; assert.throws(() => createSharedWorkState(bad));
  const duplicate = snapshot(); duplicate.lines.b = { ...structuredClone(duplicate.lines.a), lineId: 'b' };
  assert.throws(() => createSharedWorkState(duplicate));
  assert.throws(() => createSharedWorkState({ ...snapshot(), deletedReadingIds: ['r'] }));
  assert.throws(() => createSharedWorkState({ ...snapshot(), workId: '__proto__' }));
});
test('does not reopen a lifecycle with stale same-epoch leases', () => {
  const state = createSharedWorkState({ ...snapshot(), lifecycle: 'reviewing' });
  const next = applySharedWorkEvent(state, { workId: 'work-a', epoch: 1, seq: 1,
    type: 'lifecycleChanged', payload: { lifecycle: 'open' } });
  assert.equal(next.needsResync, true); assert.equal(next.snapshot.lifecycle, 'reviewing');
});
test('keeps distinct readings independent even if an adapter reuses an input object', () => {
  const input = snapshot();
  input.lines.a.readings.second = { inputs: input.lines.a.readings.r.inputs, recorded: null, createdByRequestId: null };
  const next = applySharedWorkEvent(createSharedWorkState(input), event(1, '99'));
  assert.equal(next.snapshot.lines.a.readings.r.inputs.weight, '99');
  assert.equal(next.snapshot.lines.a.readings.second.inputs.weight, '1');
  assert.equal(input.lines.a.readings.second.inputs.weight, '1');
});
test('keeps line and reading tombstones independent when supplied as one array', () => {
  const input = snapshot(); input.deletedLineIds = input.deletedReadingIds;
  const state = applySharedWorkEvent(createSharedWorkState(input), {
    workId: 'work-a', epoch: 1, seq: 1, type: 'lineRemoved', lineId: 'a', version: 4, payload: {},
  });
  assert.deepEqual(state.snapshot.deletedLineIds, ['a']);
  assert.deepEqual(state.snapshot.deletedReadingIds, ['r', 'old']);
});

test('five-measurement authoritative state preserves new raw values and old absence',()=>{
 const before=createSharedWorkState(snapshot());
 const next=applySharedWorkEvent(before,event(1,'5.',{payload:{field:'dustRate',value:'5.'}}));
 assert.equal(next.snapshot.lines.a.readings.r.inputs.dustRate,'5.');
 assert.equal(Object.hasOwn(next.snapshot.lines.a.readings.old.inputs,'dustRate'),false);
 assert.equal(Object.hasOwn(before.snapshot.lines.a.readings.r.inputs,'dustRate'),false);
});
