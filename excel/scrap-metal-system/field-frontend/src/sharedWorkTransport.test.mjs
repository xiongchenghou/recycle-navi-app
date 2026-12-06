import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedWorkState } from './sharedWorkState.mjs';
import { createCaptureStore } from './sharedWorkInputCapture.mjs';
import { createSharedWorkTransport } from './sharedWorkTransport.mjs';

const partition = { accountId: 'a', deviceId: 'd', workId: 'w' };
const snapshot = () => ({ workId: 'w', epoch: 1, seq: 10, lifecycle: 'open',
  lines: { l: { lineId: 'l', version: 2, fence: 4, readings: { r: { inputs: {}, recorded: null, createdByRequestId: null } } },
    other: { lineId: 'other', version: 3, fence: 5, readings: { otherR: { inputs: {}, recorded: null, createdByRequestId: null } } } },
  deletedLineIds: [], deletedReadingIds: [] });
const capture = (n, raw, extra = {}) => ({ partition, captureId: `c${n}`, order: n, lineId: 'l', readingId: 'r',
  field: 'weight', raw, status: 'waiting', requestId: null, ...extra });
const reply = (requestId, outcome = 'accepted', seq = 11, version = 3) => ({ workId: 'w', requestId, outcome,
  reasonCode: outcome === 'accepted' ? null : 'unresolved', cursor: outcome === 'accepted' ? { epoch: 1, seq } : null,
  lineVersion: outcome === 'accepted' ? version : null, fence: outcome === 'accepted' ? 4 : null });
const inputEvent = (seq, version, value) => ({ workId: 'w', epoch: 1, seq, version, lineId: 'l', readingId: 'r',
  type: 'inputChanged', payload: { field: 'weight', value } });
function setup(overrides = {}, initialSnapshot = snapshot()) {
  const sent = [], saved = []; let counter = 0;
  const ports = { allocateIdentity: () => ({ requestId: `req${++counter}`, clientSeq: counter }),
    send: async command => { sent.push(structuredClone(command)); return reply(command.requestId); },
    queryOutcome: async ({ requestId }) => reply(requestId, 'unknown'),
    readSnapshot: async () => snapshot(), persist: async state => { saved.push(structuredClone(state)); }, ...overrides };
  const transport = createSharedWorkTransport({ partition, workState: createSharedWorkState(initialSnapshot),
    captureStore: createCaptureStore(partition), queue: [], online: true }, ports);
  return { transport, ports, sent, saved };
}

test('ten fast keys wait behind accepted projection then use the next authoritative version', async () => {
  const { transport, sent } = setup();
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  for (let n = 1; n <= 10; n++) await transport.capture(capture(n, `25.${n}`));
  await transport.flushLine('l');
  assert.equal(sent.length, 1);
  assert.equal(transport.getState().captureStore.captures.length, 11);
  await transport.receiveEvent(inputEvent(11, 3, '2')); await transport.flushLine('l');
  assert.equal(sent.length, 2);
  assert.equal(sent[1].expectedVersion, 3);
  assert.equal(sent[1].payload.value, '25.1');
  assert.equal(sent[0].expectedVersion, 2);
});
test('unknown query and matching snapshot do not cause replay', async () => {
  const { transport, sent } = setup({ send: async command => { sent.push(structuredClone(command)); throw new Error('lost reply'); } });
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  await transport.capture(capture(1, '25'));
  await transport.recover(); await transport.flushLine('l');
  assert.equal(sent.length, 1);
  assert.equal(transport.getState().queue[0].status, 'pending');
  assert.equal(transport.getState().captureStore.captures[1].status, 'waiting');
});
test('a definitive rejection holds all successor input', async () => {
  const { transport, sent } = setup({ send: async command => { sent.push(structuredClone(command)); return reply(command.requestId, 'rejected'); } });
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  for (let n = 1; n <= 10; n++) await transport.capture(capture(n, String(n)));
  await transport.flushLine('l');
  assert.equal(sent.length, 1);
  assert.equal(transport.getState().captureStore.captures[0].status, 'held');
});
test('accepted watermark survives restoration and refuses an older snapshot', async () => {
  const { transport, ports, saved } = setup();
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  const restored = createSharedWorkTransport({ restoreState: saved.at(-1) }, ports);
  await restored.capture(capture(1, '25'));
  await assert.rejects(restored.recover(), /cursor|watermark/);
  assert.equal(restored.getState().captureStore.captures[1].status, 'waiting');
  assert.equal(restored.getState().barriers.l.seq, 11);
  assert.throws(() => createSharedWorkTransport({ restoreState: { ...saved.at(-1), minCursor: { epoch: 0, seq: 0 } } }, ports));
});
test('persisting a materialized request fails before any send and retains raw', async () => {
  const sent = []; const { transport } = setup({ send: async c => { sent.push(c); },
    persist: async state => { if (state.queue.length) throw new Error('quota'); } });
  await transport.capture(capture(0, '25.'));
  await assert.rejects(transport.flushLine('l'), /quota|storage/);
  assert.equal(sent.length, 0);
  assert.equal(transport.getState().storageState, 'failed');
  assert.equal(transport.getState().captureStore.captures[0].raw, '25.');
});
test('simultaneous line flushes send once while another line stays independent', async () => {
  let release; const sent = [];
  const { transport } = setup({ send: async c => { sent.push(c); if (c.lineId === 'l') return new Promise(resolve => { release = () => resolve(reply(c.requestId)); });
    return { ...reply(c.requestId, 'accepted', 11, 4), fence: 5 }; } });
  await transport.capture(capture(0, '2'));
  const a = transport.flushLine('l'), b = transport.flushLine('l');
  await transport.capture(capture(1, '3', { lineId: 'other', readingId: 'otherR' }));
  await transport.flushLine('other');
  assert.equal(sent.filter(c => c.lineId === 'l').length, 1);
  assert.equal(sent.filter(c => c.lineId === 'other').length, 1);
  release(); await Promise.all([a, b]);
});
test('observing a gapped review blocks sending and old open snapshots cannot unlock', async () => {
  const { transport, sent } = setup();
  await transport.receiveEvent({ workId: 'w', epoch: 1, seq: 12, type: 'lifecycleChanged', payload: { lifecycle: 'reviewing' } });
  await assert.rejects(transport.capture(capture(0, '2')), /edit|review|blocked/);
  await assert.rejects(transport.recover(), /cursor|watermark|observed/);
  assert.equal(sent.length, 0);
  assert.equal(transport.getState().workState.resyncCursor.lifecycle, 'reviewing');
});
test('known offline connectivity rejects old-target editing but preserves queued raw', async () => {
  const { transport } = setup();
  await transport.setConnectivity(false);
  await assert.rejects(transport.capture(capture(0, '2')), /offline/);
  assert.equal(transport.getState().captureStore.captures.length, 0);
});
test('wrong partitions and sensitive reply or snapshot fields are rejected', async () => {
  const { transport } = setup();
  await assert.rejects(transport.capture(capture(0, '2', { partition: { ...partition, accountId: 'b' } })));
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  await assert.rejects(transport.receiveReply({ ...reply('req1'), total: 500 }));
  const state = transport.getState(); state.queue[0].payload.value = 'malicious';
  assert.equal(transport.getState().queue[0].payload.value, '2');
});

const drain = async () => { for (let n = 0; n < 15; n++) await new Promise(resolve => setImmediate(resolve)); };
test('event before ACK automatically advances the next captured key without another flush', async () => {
  const sent = []; let release;
  const { transport } = setup({ send: async c => { sent.push(c); return new Promise(resolve => { release = () => resolve(reply(c.requestId)); }); } });
  await transport.capture(capture(0, '2')); await drain();
  await transport.capture(capture(1, '25'));
  await transport.receiveEvent(inputEvent(11, 3, '2'));
  release(); await drain();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].payload.value, '25');
  assert.equal(sent[1].expectedVersion, 3);
});
test('waiting raw from a previous epoch remains held, never adopted into a reopened work', async () => {
  const { transport, sent } = setup({ send: async c => { sent.push(c); return reply(c.requestId, 'unknown'); },
    readSnapshot: async () => ({ ...snapshot(), epoch: 2, seq: 13 }) });
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  await transport.capture(capture(1, '25'));
  await transport.receiveEvent({ workId: 'w', epoch: 1, seq: 11, type: 'lifecycleChanged', payload: { lifecycle: 'reviewing' } });
  await transport.recover(); await drain();
  assert.equal(transport.getState().captureStore.captures[1].status, 'held');
  assert.equal(transport.getState().captureStore.captures[1].raw, '25');
  assert.equal(sent.length, 1);
});
test('a new lease fence holds waiting old-holder raw instead of borrowing the new fence', async () => {
  const { transport } = setup();
  await transport.capture(capture(0, '2')); await transport.flushLine('l');
  await transport.capture(capture(1, '25'));
  await transport.receiveEvent({ workId: 'w', epoch: 1, seq: 11, version: 3, lineId: 'l', type: 'leaseChanged', payload: { fence: 6 } });
  await drain();
  assert.equal(transport.getState().captureStore.captures[1].status, 'held');
  assert.equal(transport.getState().queue.length, 1);
});
test('accepted creation automatically installs its snapshot before sending subsequent raw', async () => {
  const sent = []; let release;
  const created = snapshot();
  created.seq = 11; created.lines.newLine = { lineId: 'newLine', version: 1, fence: 8,
    readings: { newReading: { inputs: {}, recorded: null, createdByRequestId: 'creation' } } };
  const { transport } = setup({ readSnapshot: async () => created, send: async c => {
    sent.push(c);
    if (c.type === 'appendReading') return new Promise(resolve => { release = () => resolve({ ...reply(c.requestId, 'accepted', 11, 1), fence: 8 }); });
    return { ...reply(c.requestId, 'accepted', 12, 2), fence: 8 };
  } });
  await transport.submitCreation({ requestId: 'creation', workId: 'w', epoch: 1, lineId: 'newLine', readingId: 'newReading',
    expectedVersion: null, fence: null, clientSeq: 100, type: 'appendReading', payload: { inputs: {}, source: 'small', createLine: true } });
  await drain(); await transport.capture(capture(0, '25.', { lineId: 'newLine', readingId: 'newReading' }));
  release(); await drain();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].readingId, 'newReading');
  assert.equal(sent[1].payload.value, '25.');
  assert.equal(sent[1].expectedVersion, 1);
});

for (const lineId of ['toString', 'valueOf', 'hasOwnProperty', '__defineGetter__']) {
  test(`opaque line ${lineId} sends and restores its real accepted projection barrier`, async () => {
    const initial = snapshot();
    initial.lines = { [lineId]: { ...initial.lines.l, lineId } };
    const { transport, ports, sent } = setup({}, initial);
    await transport.capture(capture(0, '2', { lineId }));
    await transport.flushLine(lineId);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].lineId, lineId);
    assert.equal(sent[0].payload.value, '2');
    const restored = createSharedWorkTransport({ restoreState: JSON.parse(JSON.stringify(transport.getState())) }, ports);
    await restored.capture(capture(1, '25.', { lineId }));
    await restored.flushLine(lineId);
    assert.equal(sent.length, 1, 'accepted input waits for its authoritative projection');
    await restored.receiveEvent({ ...inputEvent(11, 3, '2'), lineId });
    await restored.flushLine(lineId);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].payload.value, '25.');
    assert.equal(sent[1].expectedVersion, 3);
    assert.equal(restored.getState().captureStore.captures[0].status, 'accepted');
  });
}

for (const ids of [{ lineId: 'toString', requestId: 'creation' }, { lineId: 'newLine', requestId: 'toString' }]) {
  test(`creation with opaque line ${ids.lineId} and request ${ids.requestId} retains waiting raw and resumes`, async () => {
    const sent = []; let release;
    const created = snapshot();
    created.seq = 11;
    created.lines[ids.lineId] = { lineId: ids.lineId, version: 1, fence: 8,
      readings: { newReading: { inputs: {}, recorded: null, createdByRequestId: ids.requestId } } };
    const { transport } = setup({ readSnapshot: async () => created, send: async command => {
      sent.push(structuredClone(command));
      if (command.type === 'appendReading') return new Promise(resolve => {
        release = () => resolve({ ...reply(command.requestId, 'accepted', 11, 1), fence: 8 });
      });
      return { ...reply(command.requestId, 'accepted', 12, 2), fence: 8 };
    } });
    await transport.submitCreation({ ...ids, workId: 'w', epoch: 1, readingId: 'newReading',
      expectedVersion: null, fence: null, clientSeq: 100, type: 'appendReading',
      payload: { inputs: {}, source: 'small', createLine: true } });
    await drain();
    assert.equal(sent.length, 1, 'creation reaches the injected send port exactly once');
    await transport.capture(capture(0, '25.', { lineId: ids.lineId, readingId: 'newReading' }));
    assert.equal(transport.getState().captureStore.captures[0].raw, '25.');
    release(); await drain();
    assert.equal(sent.length, 2);
    assert.equal(sent[1].lineId, ids.lineId);
    assert.equal(sent[1].readingId, 'newReading');
    assert.equal(sent[1].payload.value, '25.');
    assert.equal(sent[1].expectedVersion, 1);
    assert.doesNotThrow(() => createSharedWorkTransport({ restoreState: JSON.parse(JSON.stringify(transport.getState())) },
      { ...setup().ports, readSnapshot: async () => created }));
  });
}
