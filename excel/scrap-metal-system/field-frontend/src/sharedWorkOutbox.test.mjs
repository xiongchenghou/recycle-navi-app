import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedWorkState } from './sharedWorkState.mjs';
import { enqueueSharedWorkCommand, ackSharedWorkCommand, pendingSharedWorkCommands } from './sharedWorkOutbox.mjs';

const state = () => createSharedWorkState({ workId: 'work-a', epoch: 1, seq: 0, lifecycle: 'open',
  lines: Object.fromEntries(['a', 'b'].map(lineId => [lineId, { lineId, version: 3, fence: 7, readings: {
    [`r-${lineId}`]: { inputs: { itemId: 'tyre', unitCode: '本', weight: '1' }, recorded: null, createdByRequestId: null },
  } }])), deletedLineIds: [], deletedReadingIds: [] });
const command = (seq = 1, extra = {}) => ({ requestId: `request-${seq}`, workId: 'work-a', epoch: 1,
  lineId: 'a', readingId: 'r-a', expectedVersion: 3, fence: 7, clientSeq: seq,
  type: 'inputChanged', payload: { field: 'weight', value: '25.' }, ...extra });
const append = (seq = 1, extra = {}) => command(seq, { type: 'appendReading', readingId: `new-${seq}`,
  payload: { inputs: { itemId: 'tyre', unitCode: '本', weight: '-' }, source: 'small', createLine: false }, ...extra });
const enqueue = (q, c, s = state(), online = true) => enqueueSharedWorkCommand(q, c, s, { online });

test('queues every keystroke and reuses identity after unknown acknowledgment', () => {
  let queue = [];
  for (const [i, value] of ['2', '25', '25.5'].entries()) queue = enqueue(queue, command(i + 1, { payload: { field: 'weight', value } }));
  assert.deepEqual(pendingSharedWorkCommands(queue).map(c => c.payload.value), ['2', '25', '25.5']);
  assert.deepEqual(pendingSharedWorkCommands(queue).map(c => c.readingId), ['r-a', 'r-a', 'r-a']);
  assert.deepEqual(ackSharedWorkCommand(queue, { requestId: 'request-2', outcome: 'unknown' }), queue);
  assert.equal(enqueue(queue, command(2, { payload: { field: 'weight', value: '25' } })).length, 3);
  assert.throws(() => enqueue(queue, command(2, { payload: { field: 'weight', value: '999' } })), /requestId/);
});
test('acknowledges only matching requests with a valid server cursor', () => {
  const q = enqueue([], command());
  assert.deepEqual(ackSharedWorkCommand(q, { requestId: 'other', outcome: 'accepted', seq: 1 }), q);
  for (const seq of [undefined, -1, NaN, '2', Infinity, 1.5]) assert.throws(() => ackSharedWorkCommand(q, { requestId: 'request-1', outcome: 'accepted', seq }));
  const accepted = ackSharedWorkCommand(q, { requestId: 'request-1', outcome: 'accepted', seq: 2 });
  assert.equal(accepted[0].status, 'accepted'); assert.deepEqual(pendingSharedWorkCommands(accepted), []);
  for (const outcome of ['unknown', 'rejected']) assert.equal(ackSharedWorkCommand(accepted, { requestId: 'request-1', outcome })[0].status, 'accepted');
});
test('retains rejected inputs as held and does not release them on duplicate enqueue', () => {
  const held = ackSharedWorkCommand(enqueue([], command()), { requestId: 'request-1', outcome: 'rejected' });
  assert.equal(held[0].status, 'held'); assert.equal(held[0].payload.value, '25.');
  assert.deepEqual(pendingSharedWorkCommands(held), []); assert.equal(enqueue(held, command())[0].status, 'held');
});
test('returns cloned queues without mutating callers or payloads', () => {
  const c = command(), s = state(), old = structuredClone(s), q = enqueue([], c, s);
  c.payload.value = 'bad'; assert.equal(q[0].payload.value, '25.'); assert.deepEqual(s, old);
  const saved = structuredClone(q), ack = ackSharedWorkCommand(q, { requestId: 'request-1', outcome: 'unknown' });
  ack[0].payload.value = 'changed'; assert.deepEqual(q, saved);
  const pending = pendingSharedWorkCommands(q); pending[0].payload.value = 'changed'; assert.deepEqual(q, saved);
});
test('sorts pending commands by client sequence, rejects conflicting sequence IDs', () => {
  const q = enqueue(enqueue([], command(3)), command(1));
  assert.deepEqual(pendingSharedWorkCommands(q).map(c => c.clientSeq), [1, 3]);
  assert.throws(() => enqueue(q, command(1, { requestId: 'other' })), /clientSeq/);
});
test('allows different lines concurrently without a work-wide lock', () => {
  const q = enqueue(enqueue([], command(1)), command(2, { lineId: 'b', readingId: 'r-b' }));
  assert.deepEqual(q.map(c => c.lineId), ['a', 'b']);
});
test('allows offline append into an existing parent and new stable line', () => {
  const q = enqueue([], append(), state(), false);
  assert.equal(q[0].readingId, 'new-1'); assert.equal(q[0].payload.inputs.weight, '-');
  const next = enqueue(q, append(2, { lineId: 'new-line', expectedVersion: null, fence: null,
    payload: { inputs: { weight: '25.', unitCode: 'kg' }, source: 'truck', createLine: true } }), state(), false);
  assert.equal(next.length, 2); assert.equal(next[1].lineId, 'new-line');
});
test('disallows offline existing-input edits and creation of a work', () => {
  assert.throws(() => enqueue([], command(), state(), false), /offline/);
  assert.throws(() => enqueue([], append(1, { workId: 'new-work' }), state(), false), /workId/);
  assert.throws(() => enqueue([], append(), null, false));
});
test('never reuses existing or deleted reading IDs or another pending creation ID', () => {
  assert.throws(() => enqueue([], append(1, { readingId: 'r-b' })));
  const s = state(); s.snapshot.deletedReadingIds = ['gone']; s.tombstones.readingIds = ['gone'];
  assert.throws(() => enqueue([], append(1, { readingId: 'gone' }), s));
  assert.throws(() => enqueue(enqueue([], append()), append(2, { readingId: 'new-1' })));
});
test('validates new line identity versus existing parent conditions', () => {
  assert.throws(() => enqueue([], append(1, { lineId: 'missing' })));
  assert.throws(() => enqueue([], append(1, { expectedVersion: null, fence: null })));
  const fresh = append(1, { lineId: 'new-line', expectedVersion: null, fence: null,
    payload: { inputs: {}, source: 'small', createLine: true } });
  assert.throws(() => enqueue([], { ...fresh, lineId: 'a' }));
  assert.throws(() => enqueue([], { ...fresh, expectedVersion: 3 }));
  const s = state(); s.snapshot.deletedLineIds = ['gone']; s.tombstones.lineIds = ['gone'];
  assert.throws(() => enqueue([], { ...fresh, lineId: 'gone' }, s));
  assert.throws(() => enqueue(enqueue([], fresh), { ...fresh, requestId: 'other', readingId: 'another', clientSeq: 2 }));
});
for (const lifecycle of ['reviewing', 'final']) test(`refuses new commands while ${lifecycle}`, () => {
  const s = state(); s.snapshot.lifecycle = lifecycle;
  assert.throws(() => enqueue([], command(), s)); assert.throws(() => enqueue([], append(), s, false));
});
test('rejects stale epoch, row version, fence, missing target and resync state', () => {
  for (const change of [{ epoch: 0 }, { expectedVersion: 2 }, { fence: 6 }, { readingId: 'absent' }]) assert.throws(() => enqueue([], command(1, change)));
  const s = state(); s.needsResync = true; assert.throws(() => enqueue([], command(), s));
});
test('rejects malformed identifiers, sensitive payloads, statuses and options', () => {
  for (const change of [{ requestId: '' }, { lineId: '__proto__' }, { clientSeq: -1 }, { epoch: 0.5 }, { status: 'accepted' }, { price: 1 }, { type: 'createWork' }]) assert.throws(() => enqueue([], command(1, change)));
  for (const payload of [{ field: 'price', value: '3' }, { field: 'weight', value: 3 }, { field: 'weight', value: '3', address: 'secret' }]) assert.throws(() => enqueue([], command(1, { payload })));
  assert.throws(() => enqueue([], append(1, { payload: { inputs: { customerId: 'secret' }, source: 'small', createLine: false } })));
  assert.throws(() => enqueueSharedWorkCommand([], command(), state(), { online: 'yes' }));
  assert.throws(() => pendingSharedWorkCommands([{ ...command(), status: 'accepted', customer: 'secret' }]));
});
test('does not mix commands from another work into a work-scoped queue', () => {
  const q = enqueue([], command()), s = state(); s.snapshot.workId = 'work-b';
  assert.throws(() => enqueue(q, command(2, { workId: 'work-b' }), s), /workId/);
});

test('five-measurement outbox preserves exact source request after unknown ACK',()=>{
 const c=command(1,{payload:{field:'dustRate',value:'5.200'}}),q=enqueue([],c);
 const original=structuredClone(q);assert.deepEqual(ackSharedWorkCommand(q,{requestId:c.requestId,outcome:'unknown'}),original);
 assert.equal(pendingSharedWorkCommands(q)[0].payload.value,'5.200');
 assert.throws(()=>enqueue(q,command(1,{payload:{field:'dustRate',value:'5.2'}})),/requestId/);
});
