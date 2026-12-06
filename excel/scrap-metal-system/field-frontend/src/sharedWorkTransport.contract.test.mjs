import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedWorkState } from './sharedWorkState.mjs';
import { createCaptureStore } from './sharedWorkInputCapture.mjs';
import { createSharedWorkTransport } from './sharedWorkTransport.mjs';
import { createTransportFixture } from './sharedWorkTransportFixtures.mjs';
const partition = { accountId: 'synthetic-account', deviceId: 'synthetic-device', workId: 'synthetic-work' };
const snapshot = () => ({ workId: partition.workId, epoch: 1, seq: 0, lifecycle: 'open',
  lines: Object.fromEntries(['a', 'b'].map(lineId => [lineId, { lineId, version: 1, fence: 1,
    readings: { [`r-${lineId}`]: { inputs: {}, recorded: null, createdByRequestId: null } } }])), deletedLineIds: [], deletedReadingIds: [] });
const raw = (n, value, lineId = 'a') => ({ partition, captureId: `capture-${n}`, order: n, lineId,
  readingId: `r-${lineId}`, field: 'weight', raw: value, status: 'waiting', requestId: null });
const event = (seq, value = '2', extra = {}) => ({ workId: partition.workId, epoch: 1, seq,
  lineId: 'a', readingId: 'r-a', version: seq + 1, type: 'inputChanged', payload: { field: 'weight', value }, ...extra });
const lifecycle = (seq, value) => ({ workId: partition.workId, epoch: 1, seq, type: 'lifecycleChanged', payload: { lifecycle: value } });
const drain = async () => { for (let i = 0; i < 15; i++) await new Promise(resolve => setImmediate(resolve)); };
function setup() {
  const f = createTransportFixture({ snapshot: snapshot() });
  const transport = createSharedWorkTransport({ partition, workState: createSharedWorkState(snapshot()), captureStore: createCaptureStore(partition), queue: [], online: true }, f.ports);
  return { f, transport };
}
test('T01 every raw intermediate is retained without creating another reading', async () => {
  const { f, transport } = setup(); const values = ['2', '25', '25.', '25.5', '', '-'];
  for (const [n, value] of values.entries()) await transport.capture(raw(n, value));
  assert.deepEqual(transport.getState().captureStore.captures.map(c => c.raw), values);
  assert.equal(f.history.sends.length, 1);
  assert.equal(Object.keys(transport.getState().workState.snapshot.lines.a.readings).length, 1);
});
test('T02 ten successors wait until accepted projection reaches the cursor', async () => {
  const { f, transport } = setup(); await transport.capture(raw(0, '2')); await transport.flushLine('a');
  for (let n = 1; n <= 10; n++) await transport.capture(raw(n, `${n}.`));
  assert.equal(f.history.sends.length, 1);
  await transport.receiveEvent(f.history.events[0]); await drain();
  assert.equal(f.history.sends.length, 2); assert.equal(f.history.sends[1].expectedVersion, 2);
});
test('T03 only explicit notProcessed retries an identical request with no new allocation', async () => {
  const { f, transport } = setup(); f.failSend('synthetic-request-1');
  await transport.capture(raw(0, '25.')); await transport.flushLine('a');
  f.setQueryResult('synthetic-request-1', 'notProcessed'); f.failSend('synthetic-request-1', false);
  await transport.recover(); await drain();
  assert.equal(f.history.sends.length, 2); assert.deepEqual(f.history.sends[0], f.history.sends[1]);
  assert.equal(f.history.allocations.length, 1);
});
test('T04 slow line does not stall another line and concurrent flush stays single-flight', async () => {
  const { f, transport } = setup(); f.holdSend('synthetic-request-1');
  await transport.capture(raw(0, '2')); const x = transport.flushLine('a'), y = transport.flushLine('a');
  await transport.capture(raw(1, '3', 'b')); await transport.flushLine('b');
  assert.deepEqual(f.history.sends.map(c => c.lineId), ['a', 'b']);
  f.releaseSend('synthetic-request-1'); await Promise.all([x, y]);
});
test('T05 event-before-ACK automatically resumes next input', async () => {
  const { f, transport } = setup(); f.holdSend('synthetic-request-1');
  await transport.capture(raw(0, '2')); await drain(); await transport.capture(raw(1, '25'));
  await transport.receiveEvent(event(1)); f.releaseSend('synthetic-request-1'); await drain();
  assert.equal(f.history.sends.length, 2); assert.equal(f.history.sends[1].payload.value, '25');
});
test('T06 creation pending accepts raw but sends it only after authorized snapshot', async () => {
  const { f, transport } = setup(); f.holdSend('create');
  await transport.submitCreation({ requestId: 'create', workId: partition.workId, epoch: 1, lineId: 'new', readingId: 'r-new',
    expectedVersion: null, fence: null, clientSeq: 50, type: 'appendReading', payload: { inputs: {}, source: 'truck', createLine: true } });
  await drain(); await transport.capture(raw(0, '25.', 'new'));
  assert.equal(f.history.sends.length, 1); f.releaseSend('create'); await drain();
  assert.equal(f.history.sends.length, 2); assert.equal(f.history.sends[1].readingId, 'r-new');
  assert.equal(f.history.sends[0].payload.inputs.weight, undefined);
});
test('T07 gap and buffer overflow preserve capture without jumping event cursor', async () => {
  const { transport } = setup(); await transport.capture(raw(0, '-')); await transport.flushLine('a');
  for (let seq = 2; seq < 261; seq++) await transport.receiveEvent(event(seq));
  const state = transport.getState(); assert.equal(state.workState.snapshot.seq, 0);
  assert.equal(state.resyncRequired, true); assert.ok(state.buffers.length <= 256);
  assert.equal(state.minCursor.seq, 260); assert.equal(state.captureStore.captures[0].raw, '-');
  await transport.receiveEvent(event(1)); assert.equal(transport.getState().resyncRequired, true);
});
test('T08 committed creation with lost reply is found by original request key, never duplicated', async () => {
  const { f, transport } = setup(); f.failSend('create', { afterCommit: true });
  await transport.submitCreation({ requestId: 'create', workId: partition.workId, epoch: 1, lineId: 'new', readingId: 'r-new',
    expectedVersion: null, fence: null, clientSeq: 50, type: 'appendReading', payload: { inputs: {}, source: 'small', createLine: true } });
  await transport.flushLine('new'); await transport.recover(); await drain();
  assert.equal(f.history.sends.length, 1); assert.equal(transport.getState().queue[0].status, 'accepted');
  assert.equal(f.history.queries[0].requestId, 'create');
});
test('T09 unknown/expired result plus matching snapshot does not replay', async () => {
  for (const outcome of ['unknown', 'expired']) {
    const { f, transport } = setup(); f.failSend('synthetic-request-1');
    await transport.capture(raw(0, '25')); await transport.flushLine('a'); f.setQueryResult('synthetic-request-1', outcome);
    await transport.recover(); await drain(); assert.equal(f.history.sends.length, 1);
    assert.equal(transport.getState().delivery['synthetic-request-1'].status, 'unknown');
  }
});
test('T10 restored accepted watermark refuses stale snapshot and protects successors', async () => {
  const { f, transport } = setup(); await transport.capture(raw(0, '2')); await transport.flushLine('a');
  const restored = createSharedWorkTransport({ restoreState: f.readStoredState() }, f.ports);
  await restored.capture(raw(1, '25')); f.deliverSnapshot(snapshot()); await assert.rejects(restored.recover(), /watermark|cursor/);
  assert.equal(restored.getState().minCursor.seq, 1); assert.equal(f.history.sends.length, 1);
});
test('T11 observed reviewing/final never unlocks from an old open snapshot', async () => {
  for (const status of ['reviewing', 'final']) {
    const { transport } = setup(); await transport.receiveEvent(lifecycle(2, status));
    await assert.rejects(transport.recover()); await assert.rejects(transport.capture(raw(0, '2')));
    assert.equal(transport.getState().workState.resyncCursor.lifecycle, status);
  }
});
test('T12 deletion/fence/account changes do not adopt old-holder raw or cross partitions', async () => {
  const { f, transport } = setup(); await transport.capture(raw(0, '2')); await transport.flushLine('a');
  await transport.capture(raw(1, '25'));
  await transport.receiveEvent({ ...event(1), type: 'readingRemoved', payload: {} }); await drain();
  assert.equal(transport.getState().captureStore.captures[1].status, 'held'); assert.equal(f.history.sends.length, 1);
  await assert.rejects(transport.capture({ ...raw(2, '4'), partition: { ...partition, accountId: 'other' } }));
});
test('T13 materialization quota failure never sends or falsely reports accepted', async () => {
  const { f, transport } = setup(); f.failPersist(state => state.queue.length > 0);
  await transport.capture(raw(0, '25.')); await assert.rejects(transport.flushLine('a'), /synthetic/);
  assert.equal(f.history.sends.length, 0); assert.equal(transport.getState().storageState, 'failed');
  assert.equal(transport.getState().captureStore.captures[0].raw, '25.'); assert.equal(f.readStoredState().queue.length, 0);
});
test('T14 sensitive DTOs are rejected, not hidden by UI-only filtering', async () => {
  const { f, transport } = setup(); await transport.capture(raw(0, '2')); await transport.flushLine('a');
  await assert.rejects(transport.receiveReply({ ...f.accept('synthetic-request-1'), confirmedTotal: 100 }));
  f.deliverSnapshot({ ...snapshot(), customerName: 'synthetic-sensitive' }); await assert.rejects(transport.recover());
  await assert.rejects(transport.receiveEvent({ ...event(1), price: 1 }));
});
test('T15 observed confirmation during a pending atomic write blocks send immediately', async () => {
  const { f, transport } = setup(); f.holdPersist();
  const capturing = transport.capture(raw(0, '25.')); await drain();
  const observing = transport.receiveEvent(lifecycle(1, 'reviewing'));
  f.releasePersist(); await capturing; await observing; await drain();
  assert.equal(f.history.sends.length, 0); assert.equal(transport.getState().captureStore.captures[0].status, 'held');
});
test('T16 cross-line late ACKs cannot erase an observed reviewing gap or dispatch waiting raw', async () => {
  const { f, transport } = setup(); f.holdSend('synthetic-request-1'); f.holdSend('synthetic-request-2');
  await transport.capture(raw(0, '2')); await transport.capture(raw(1, '3', 'b')); await drain();
  await transport.capture(raw(2, '25'));
  await transport.receiveEvent(lifecycle(2, 'reviewing'));
  f.releaseSend('synthetic-request-2'); await drain(); f.releaseSend('synthetic-request-1'); await drain();
  const state = transport.getState();
  assert.equal(f.history.sends.length, 2); assert.equal(state.workState.resyncCursor.lifecycle, 'reviewing');
  assert.equal(state.resyncRequired, true); assert.equal(state.minCursor.seq, 2);
  assert.equal(state.captureStore.captures[2].status, 'held');
});
test('restoration refuses omitted or weakened accepted projection barriers', async () => {
  const { f, transport } = setup(); await transport.capture(raw(0, '2')); await transport.flushLine('a');
  const stored = f.readStoredState();
  for (const mutate of [s => { s.barriers = {}; }, s => { s.barriers.a.seq = 0; },
    s => { s.barriers.a.lineVersion = 1; }, s => { s.barriers.a.fence = 0; }]) {
    const broken = structuredClone(stored); mutate(broken);
    assert.throws(() => createSharedWorkTransport({ restoreState: broken }, f.ports), /barrier|accepted|projection/);
  }
});
test('recovery retains an independent send gate while its authorized snapshot is pending', async () => {
  const { f } = setup(); let releaseSnapshot;
  const ports = { ...f.ports, readSnapshot: () => new Promise(resolve => { releaseSnapshot = resolve; }) };
  const transport = createSharedWorkTransport({ partition, workState: createSharedWorkState(snapshot()), captureStore: createCaptureStore(partition), queue: [], online: true }, ports);
  f.failSend('synthetic-request-1'); await transport.capture(raw(0, '25')); await transport.flushLine('a');
  f.setQueryResult('synthetic-request-1', 'notProcessed'); f.failSend('synthetic-request-1', false);
  const recovering = transport.recover(); await drain();
  await transport.receiveEvent(lifecycle(1, 'open')); await drain();
  assert.equal(f.history.sends.length, 1);
  releaseSnapshot({ ...snapshot(), seq: 1 }); await recovering; await drain();
  assert.equal(f.history.sends.length, 2);
});
test('concurrent recovery shares one snapshot and failed recovery remains a persisted send gate', async () => {
  const { f } = setup(); let releaseSnapshot, reads = 0;
  const transport = createSharedWorkTransport({ partition, workState: createSharedWorkState(snapshot()), captureStore: createCaptureStore(partition), queue: [], online: true },
    { ...f.ports, readSnapshot: () => { reads++; return new Promise(resolve => { releaseSnapshot = resolve; }); } });
  f.failSend('synthetic-request-1'); await transport.capture(raw(0, '25')); await transport.flushLine('a');
  f.setQueryResult('synthetic-request-1', 'notProcessed');
  const first = transport.recover(), second = transport.recover(); assert.equal(first, second); await drain();
  assert.equal(reads, 1); await transport.receiveEvent(lifecycle(1, 'open'));
  releaseSnapshot(snapshot()); await assert.rejects(first, /cursor|watermark/); await assert.rejects(second, /cursor|watermark/);
  await transport.receiveEvent(lifecycle(2, 'open')); await drain();
  assert.equal(transport.getState().resyncRequired, true); assert.equal(f.readStoredState().resyncRequired, true);
  assert.equal(f.history.sends.length, 1);
});
