import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedWorkState } from './sharedWorkState.mjs';
import { createCaptureStore, captureInput, materializeNextCapture, markCaptureOutcome } from './sharedWorkInputCapture.mjs';

const partition = { accountId: 'staff-a', deviceId: 'device-a', workId: 'work-a' };
function state() {
  return createSharedWorkState({ workId: 'work-a', epoch: 1, seq: 10, lifecycle: 'open',
    lines: { l1: { lineId: 'l1', version: 3, fence: 7, readings: { r1: { inputs: { unitCode: '本' }, recorded: null, createdByRequestId: null } } },
      l2: { lineId: 'l2', version: 4, fence: 8, readings: { r2: { inputs: {}, recorded: null, createdByRequestId: null } } } },
    deletedLineIds: [], deletedReadingIds: [] });
}
const capture = (order, raw, other = {}) => ({ captureId: `c${order}`, partition, order,
  lineId: 'l1', readingId: 'r1', field: 'weight', raw, status: 'waiting', requestId: null, ...other });
const identity = { lineId: 'l1', requestId: 'req1', clientSeq: 1 };

test('retains all intermediate raw values without changing authoritative readings', () => {
  let store = createCaptureStore(partition);
  const before = state(), saved = structuredClone(before);
  for (const [n, raw] of ['2', '25', '25.', '25.5', '', '-'].entries()) store = captureInput(store, capture(n, raw));
  assert.deepEqual(store.captures.map(c => c.raw), ['2', '25', '25.', '25.5', '', '-']);
  assert.equal(Object.keys(before.snapshot.lines.l1.readings).length, 1);
  const result = materializeNextCapture(store, before, identity);
  assert.deepEqual(result.command, { requestId: 'req1', workId: 'work-a', epoch: 1,
    lineId: 'l1', readingId: 'r1', expectedVersion: 3, fence: 7, clientSeq: 1,
    type: 'inputChanged', payload: { field: 'weight', value: '2' }, status: 'pending' });
  assert.deepEqual(before, saved);
  assert.equal(store.captures[0].status, 'waiting');
  assert.equal(result.store.captures[0].status, 'materialized');
  assert.equal(before.snapshot.lines.l1.readings.r1.inputs.unitCode, '本');
});
test('same capture identity is idempotent but different content or sequence is rejected', () => {
  const one = captureInput(createCaptureStore(partition), capture(0, '2'));
  assert.equal(captureInput(one, capture(0, '2')).captures.length, 1);
  assert.throws(() => captureInput(one, capture(0, '3')));
  assert.throws(() => captureInput(one, capture(0, '2', { captureId: 'other' })));
  assert.throws(() => captureInput(one, capture(1, '3', { partition: { ...partition, accountId: 'staff-b' } })));
});
test('one unresolved capture blocks that line but not another line', () => {
  let store = captureInput(createCaptureStore(partition), capture(0, '2'));
  store = captureInput(store, capture(1, '25'));
  store = captureInput(store, capture(2, '12', { lineId: 'l2', readingId: 'r2' }));
  const first = materializeNextCapture(store, state(), identity);
  assert.equal(materializeNextCapture(first.store, state(), { ...identity, requestId: 'req2', clientSeq: 2 }).command, null);
  const secondLine = materializeNextCapture(first.store, state(), { lineId: 'l2', requestId: 'req3', clientSeq: 3 });
  assert.equal(secondLine.command.expectedVersion, 4);
  assert.equal(secondLine.command.readingId, 'r2');
});
test('held predecessor blocks ten later captures and acceptance cannot be downgraded', () => {
  let store = createCaptureStore(partition);
  for (let n = 0; n < 11; n++) store = captureInput(store, capture(n, String(n)));
  const first = materializeNextCapture(store, state(), identity);
  const held = markCaptureOutcome(first.store, 'req1', 'rejected');
  assert.equal(materializeNextCapture(held, state(), { ...identity, requestId: 'req2', clientSeq: 2 }).command, null);
  assert.equal(held.captures.length, 11);
  const accepted = markCaptureOutcome(first.store, 'req1', 'accepted');
  assert.equal(markCaptureOutcome(accepted, 'req1', 'unknown').captures[0].status, 'accepted');
  assert.equal(markCaptureOutcome(accepted, 'req1', 'rejected').captures[0].status, 'accepted');
});
test('new target captures wait rather than inventing an authoritative reading', () => {
  const store = captureInput(createCaptureStore(partition), capture(0, '2', { readingId: 'not-created' }));
  assert.equal(materializeNextCapture(store, state(), identity).command, null);
  assert.equal(store.captures[0].status, 'waiting');
});
for (const lifecycle of ['reviewing', 'final']) test(`does not materialize while ${lifecycle}`, () => {
  const current = state(); current.snapshot.lifecycle = lifecycle;
  const store = captureInput(createCaptureStore(partition), capture(0, '2'));
  assert.equal(materializeNextCapture(store, current, identity).command, null);
});
test('gaps and known deletion cannot become new editable targets', () => {
  const current = state(); current.needsResync = true;
  const store = captureInput(createCaptureStore(partition), capture(0, '-'));
  assert.equal(materializeNextCapture(store, current, identity).command, null);
  const deleted = state(); delete deleted.snapshot.lines.l1.readings.r1;
  deleted.snapshot.deletedReadingIds = ['r1']; deleted.tombstones.readingIds = ['r1'];
  assert.equal(materializeNextCapture(store, deleted, identity).command, null);
});
test('an observed newer cursor keeps captures waiting without discarding them', () => {
  const current = state(); current.needsResync = true;
  current.resyncCursor = { epoch: 2, seq: 13, lifecycle: 'reviewing' };
  const store = captureInput(createCaptureStore(partition), capture(0, '25.'));
  const result = materializeNextCapture(store, current, identity);
  assert.equal(result.command, null);
  assert.equal(result.store.captures[0].raw, '25.');
});
test('rejects sensitive fields unsafe identities invalid raw and cross-work materialization', () => {
  const store = createCaptureStore(partition);
  for (const changes of [{ field: 'price' }, { raw: 25 }, { captureId: '__proto__' }, { order: -1 }, { extra: 'sensitive' }]) {
    assert.throws(() => captureInput(store, capture(0, '2', changes)));
  }
  const wrong = state(); wrong.snapshot.workId = 'other';
  assert.throws(() => materializeNextCapture(captureInput(store, capture(0, '2')), wrong, identity));
  assert.throws(() => createCaptureStore({ ...partition, accountId: '' }));
});

test('five-measurement captures retain original raw and identifiers across unknown outcome',()=>{
 for(const field of ['tareWeight','dustRate']){
  const store=captureInput(createCaptureStore(partition),capture(0,'5.200',{field}));
  const first=materializeNextCapture(store,state(),identity),original=structuredClone(first.command);
  assert.equal(first.command.payload.field,field);assert.equal(first.command.payload.value,'5.200');
  const unknown=markCaptureOutcome(first.store,'req1','unknown');
  assert.equal(materializeNextCapture(unknown,state(),{...identity,requestId:'replacement',clientSeq:2}).command,null);
  assert.deepEqual(first.command,original);
 }
});
