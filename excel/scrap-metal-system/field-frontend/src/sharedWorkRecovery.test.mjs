import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedWorkState, applySharedWorkEvent } from './sharedWorkState.mjs';
import { enqueueSharedWorkCommand, ackSharedWorkCommand } from './sharedWorkOutbox.mjs';
import { reconcileSharedWork } from './sharedWorkRecovery.mjs';

const snapshot = () => ({ workId: 'work-a', epoch: 1, seq: 0, lifecycle: 'open', lines: {
  a: { lineId: 'a', version: 3, fence: 7, readings: {
    old: { inputs: { itemId: 'iron', unitCode: 'kg', weight: '8' },
      recorded: { readingId: 'old', value: 8, unitCode: 'kg', source: 'small' }, createdByRequestId: 'original' },
  } },
}, deletedLineIds: [], deletedReadingIds: [] });
const command = (extra = {}) => ({ requestId: 'new-request', workId: 'work-a', epoch: 1,
  lineId: 'a', readingId: 'new-reading', expectedVersion: 3, fence: 7, clientSeq: 1,
  type: 'appendReading', payload: { inputs: { itemId: 'tyre', unitCode: '本', weight: '25.' }, source: 'small', createLine: false }, ...extra });
const local = (c = command(), online = false) => {
  const state = createSharedWorkState(snapshot());
  return { state, queue: enqueueSharedWorkCommand([], c, state, { online }) };
};
const recovery = (data, authoritative = snapshot(), accepted = []) => reconcileSharedWork(data, authoritative, accepted);

for (const lifecycle of ['reviewing', 'final']) test(`holds late offline readings once office enters ${lifecycle}`, () => {
  const data = local(), server = { ...snapshot(), lifecycle, epoch: 2, seq: 1 };
  const result = recovery(data, server);
  assert.deepEqual(result.replay, []); assert.equal(result.review[0].payload.inputs.weight, '25.');
  assert.equal(result.queue[0].status, 'held'); assert.equal(result.state.snapshot.lifecycle, lifecycle);
  assert.equal(result.state.snapshot.lines.a.readings.old.recorded.value, 8);
  assert.deepEqual(Object.keys(result.state.snapshot.lines.a.readings), ['old']);
});
test('retains request identity on reconnect after lost reply', () => {
  const data = local(); data.queue = ackSharedWorkCommand(data.queue, { requestId: 'new-request', outcome: 'unknown' });
  const unknown = recovery(data);
  assert.equal(unknown.replay[0].requestId, 'new-request'); assert.equal(unknown.replay[0].readingId, 'new-reading');
  const accepted = recovery(data, { ...snapshot(), seq: 1 }, ['new-request']);
  assert.equal(accepted.queue[0].status, 'accepted'); assert.deepEqual(accepted.replay, []); assert.deepEqual(accepted.review, []);
  assert.equal(accepted.queue[0].payload.inputs.weight, '25.');
});
test('does not reuse an old lease even after a newer epoch reopens', () => {
  const result = recovery(local(), { ...snapshot(), epoch: 2, seq: 1 });
  assert.deepEqual(result.replay, []); assert.equal(result.review[0].fence, 7); assert.equal(result.queue[0].status, 'held');
});
for (const createLine of [false, true]) test(`recovers an offline append without duplicate records (createLine=${createLine})`, () => {
  const c = createLine ? command({ lineId: 'new-line', expectedVersion: null, fence: null,
    payload: { inputs: { itemId: 'tyre', unitCode: '本', weight: '25.' }, source: 'small', createLine: true } }) : command();
  const data = local(c), first = recovery(data);
  assert.deepEqual(first.replay.map(c => [c.requestId, c.lineId, c.readingId]), [['new-request', createLine ? 'new-line' : 'a', 'new-reading']]);
  assert.equal(first.state.snapshot.lines.a.readings.old.recorded.value, 8);
  const server = snapshot(); server.seq = 1;
  if (createLine) server.lines['new-line'] = { lineId: 'new-line', version: 0, fence: 0, readings: {} };
  server.lines[c.lineId].readings['new-reading'] = { inputs: { itemId: 'tyre', unitCode: '本', weight: '25.' },
    recorded: null, createdByRequestId: 'new-request' };
  const second = recovery({ state: first.state, queue: first.queue }, server);
  assert.equal(second.queue[0].status, 'accepted'); assert.deepEqual(second.replay, []);
  const third = recovery({ state: second.state, queue: second.queue }, server);
  assert.deepEqual(third.replay, []); assert.equal(third.state.snapshot.lines.a.readings.old.recorded.value, 8);
  assert.equal(Object.keys(third.state.snapshot.lines[c.lineId].readings).length, createLine ? 1 : 2);
});
test('holds creation collisions with a different request or null association', () => {
  for (const createdByRequestId of ['other-request', null]) {
    const server = snapshot(); server.seq = 1;
    server.lines.a.readings['new-reading'] = { inputs: { weight: '99' }, recorded: null, createdByRequestId };
    const result = recovery(local(), server);
    assert.deepEqual(result.replay, []); assert.equal(result.review[0].payload.inputs.weight, '25.');
    assert.equal(result.state.snapshot.lines.a.readings['new-reading'].inputs.weight, '99');
  }
});
test('does not recognize a creation association on another line', () => {
  const server = snapshot(); server.seq = 1;
  server.lines.b = { lineId: 'b', version: 0, fence: 0, readings: {
    'new-reading': { inputs: {}, recorded: null, createdByRequestId: 'new-request' },
  } };
  const result = recovery(local(), server);
  assert.equal(result.queue[0].status, 'held'); assert.deepEqual(result.replay, []);
});
test('holds append on a deleted reading or missing/deleted parent', () => {
  for (const server of [
    { ...snapshot(), seq: 1, deletedReadingIds: ['new-reading'] },
    { ...snapshot(), seq: 1, lines: {}, deletedLineIds: ['a'], deletedReadingIds: ['old'] },
    { ...snapshot(), seq: 1, lines: {} },
  ]) {
    const result = recovery(local(), server);
    assert.deepEqual(result.replay, []); assert.equal(result.review[0].readingId, 'new-reading');
  }
});
test('holds a new line append if its stable line ID was occupied or deleted', () => {
  const c = command({ lineId: 'new-line', expectedVersion: null, fence: null,
    payload: { inputs: {}, source: 'truck', createLine: true } });
  const occupied = snapshot(); occupied.seq = 1; occupied.lines['new-line'] = { lineId: 'new-line', version: 0, fence: 0, readings: {} };
  for (const server of [occupied, { ...snapshot(), seq: 1, deletedLineIds: ['new-line'] }]) {
    const result = recovery(local(c), server); assert.deepEqual(result.replay, []); assert.equal(result.queue[0].status, 'held');
  }
});
test('holds changed parent version or fence without rebasing commands', () => {
  for (const changed of [{ version: 4 }, { fence: 8 }]) {
    const server = snapshot(); server.seq = 1; Object.assign(server.lines.a, changed);
    const result = recovery(local(), server);
    assert.equal(result.queue[0].expectedVersion, 3); assert.equal(result.queue[0].fence, 7);
    assert.deepEqual(result.replay, []); assert.equal(result.queue[0].status, 'held');
  }
});
test('replays raw input with canonical item/unit but never treats creation metadata as input ACK', () => {
  const c = command({ requestId: 'original', type: 'inputChanged', readingId: 'old', payload: { field: 'weight', value: '-' } });
  const result = recovery(local(c, true));
  assert.equal(result.replay[0].payload.value, '-'); assert.equal(result.queue[0].status, 'pending');
  assert.equal(result.state.snapshot.lines.a.readings.old.inputs.itemId, 'iron');
  assert.equal(result.state.snapshot.lines.a.readings.old.inputs.unitCode, 'kg');
  assert.equal(result.state.snapshot.lines.a.readings.old.recorded.value, 8);
});
test('holds input for a missing target and never overwrites a server correction', () => {
  const data = local(command({ type: 'inputChanged', readingId: 'old', payload: { field: 'weight', value: '9' } }), true);
  const removed = snapshot(); removed.seq = 1; delete removed.lines.a.readings.old; removed.deletedReadingIds = ['old'];
  assert.equal(recovery(data, removed).queue[0].status, 'held');
  const corrected = snapshot(); corrected.seq = 1; corrected.lines.a.version = 4;
  corrected.lines.a.readings.old.recorded.value = 7.5;
  const result = recovery(data, corrected);
  assert.equal(result.review[0].payload.value, '9'); assert.equal(result.state.snapshot.lines.a.readings.old.recorded.value, 7.5);
});
test('does not automatically release held conflicts or replay acknowledged operations', () => {
  const data = local(); data.queue = ackSharedWorkCommand(data.queue, { requestId: 'new-request', outcome: 'rejected' });
  assert.equal(recovery(data).queue[0].status, 'held');
  data.queue = ackSharedWorkCommand(data.queue, { requestId: 'new-request', outcome: 'accepted', seq: 1 });
  assert.equal(recovery(data).queue[0].status, 'accepted'); assert.deepEqual(recovery(data).replay, []);
});
test('retains tombstones across snapshots and refuses resurrection', () => {
  const initial = createSharedWorkState(snapshot());
  const state = applySharedWorkEvent(initial, { workId: 'work-a', epoch: 1, seq: 1, type: 'readingRemoved',
    lineId: 'a', readingId: 'old', version: 4, payload: {} });
  const server = structuredClone(state.snapshot); server.seq = 2; server.deletedReadingIds = [];
  const result = recovery({ state, queue: [] }, server);
  assert.deepEqual(result.state.tombstones.readingIds, ['old']);
  assert.throws(() => recovery({ state, queue: [] }, { ...snapshot(), seq: 2 }));
});
test('rejects missing, cross-work and regressing authoritative snapshots', () => {
  const data = local(); data.state.snapshot.seq = 5;
  for (const server of [null, { ...snapshot(), seq: 4 }, { ...snapshot(), workId: 'work-b', seq: 6 }, { ...snapshot(), epoch: 0, seq: 6 }]) assert.throws(() => recovery(data, server));
  const server = snapshot(); server.seq = 6; server.lines.a.fence = 6; assert.throws(() => recovery(data, server));
});
test('rejects malformed queue/ack input and keeps original arguments unmodified', () => {
  const data = local(), server = snapshot(), before = structuredClone(data), saved = structuredClone(server);
  const result = recovery(data, server); assert.deepEqual(data, before); assert.deepEqual(server, saved);
  result.replay[0].payload.inputs.weight = 'bad'; assert.equal(result.queue[0].payload.inputs.weight, '25.');
  assert.throws(() => recovery(data, server, [null])); assert.throws(() => recovery(data, server, 'new-request'));
  assert.throws(() => recovery({ state: data.state, queue: [{ ...data.queue[0], workId: 'work-b' }] }, server));
});
test('an authoritative snapshot clears gap recovery without inventing missing events', () => {
  const data = local(); data.state.needsResync = true;
  const result = recovery(data, { ...snapshot(), seq: 2 });
  assert.equal(result.state.needsResync, false); assert.equal(result.state.snapshot.seq, 2);
  assert.equal(result.replay[0].requestId, 'new-request');
});
for (const lifecycle of ['reviewing', 'final']) test(`cannot bypass an event ${lifecycle} lock with a later open snapshot`, () => {
  const data = local();
  data.state = applySharedWorkEvent(data.state, { workId: 'work-a', epoch: 1, seq: 1,
    type: 'lifecycleChanged', payload: { lifecycle } });
  assert.throws(() => recovery(data, { ...snapshot(), seq: 2 }), /lifecycle/);
  const newer = { ...snapshot(), epoch: 2, seq: 2 };
  if (lifecycle === 'final') assert.throws(() => recovery(data, newer), /lifecycle/);
  else {
    const result = recovery(data, newer);
    assert.equal(result.state.snapshot.lifecycle, 'open'); assert.deepEqual(result.replay, []);
    assert.equal(result.queue[0].status, 'held');
  }
});
test('a stale snapshot response cannot clear a newer observed epoch', () => {
  const data = local();
  data.state = applySharedWorkEvent(data.state, { workId: 'work-a', epoch: 2, seq: 1,
    type: 'lifecycleChanged', payload: { lifecycle: 'reviewing' } });
  assert.equal(data.state.needsResync, true);
  assert.throws(() => recovery(data, snapshot()), /observed/);
  const result = recovery(data, { ...snapshot(), epoch: 2, seq: 1, lifecycle: 'reviewing' });
  assert.equal(result.state.needsResync, false); assert.deepEqual(result.replay, []);
});
test('a stale snapshot response cannot clear a known event gap', () => {
  const data = local();
  data.state = applySharedWorkEvent(data.state, { workId: 'work-a', epoch: 1, seq: 3,
    type: 'inputChanged', lineId: 'a', readingId: 'old', version: 3, payload: { field: 'weight', value: '9' } });
  assert.throws(() => recovery(data, { ...snapshot(), seq: 2 }), /observed/);
  assert.equal(recovery(data, { ...snapshot(), seq: 3 }).state.needsResync, false);
});
test('a matching cursor cannot contradict an observed final lifecycle', () => {
  const data = local();
  data.state = applySharedWorkEvent(data.state, { workId: 'work-a', epoch: 2, seq: 1,
    type: 'lifecycleChanged', payload: { lifecycle: 'final' } });
  assert.throws(() => recovery(data, { ...snapshot(), epoch: 2, seq: 1 }), /lifecycle/);
  assert.throws(() => recovery(data, { ...snapshot(), epoch: 3, seq: 2 }), /lifecycle/);
});
test('an older review event does not falsely lock a newer observed epoch', () => {
  const data = local();
  data.state = applySharedWorkEvent(data.state, { workId: 'work-a', epoch: 3, seq: 4,
    type: 'inputChanged', lineId: 'a', readingId: 'old', version: 3, payload: { field: 'weight', value: '9' } });
  data.state = applySharedWorkEvent(data.state, { workId: 'work-a', epoch: 2, seq: 3,
    type: 'lifecycleChanged', payload: { lifecycle: 'reviewing' } });
  const result = recovery(data, { ...snapshot(), epoch: 3, seq: 4 });
  assert.equal(result.state.needsResync, false); assert.equal(result.state.snapshot.lifecycle, 'open');
  assert.deepEqual(result.replay, []); assert.equal(result.queue[0].status, 'held');
});
