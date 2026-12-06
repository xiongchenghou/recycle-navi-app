import { createCaptureStore, captureInput, materializeNextCapture, markCaptureOutcome } from './sharedWorkInputCapture.mjs';
import { applySharedWorkEvent } from './sharedWorkState.mjs';
import { enqueueSharedWorkCommand, ackSharedWorkCommand, pendingSharedWorkCommands } from './sharedWorkOutbox.mjs';
import { reconcileSharedWork } from './sharedWorkRecovery.mjs';

// Injected transport preparation only. No HTTP, authentication, browser storage or lease authority.
const clone = value => structuredClone(value);
const entry = (dictionary, key) => Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const id = value => typeof value === 'string' && value.trim() !== '' && !['__proto__', 'constructor', 'prototype'].includes(value);
const fail = message => { throw new TypeError(`shared work transport: ${message}`); };
function keys(value, names) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || names.some(k => !Object.hasOwn(value, k)) ||
    Reflect.ownKeys(value).length !== names.length || Reflect.ownKeys(value).some(k => !names.includes(k) ||
      !Object.getOwnPropertyDescriptor(value, k).enumerable || !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value'))) fail('unexpected or missing data field');
}
function dictionary(value) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).some(k => !id(k) || !Object.getOwnPropertyDescriptor(value, k).enumerable ||
      !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value'))) fail('invalid dictionary');
}
function cursor(value) { keys(value, ['epoch', 'seq']); if (!integer(value.epoch) || !integer(value.seq)) fail('invalid cursor'); }
const covers = (a, b) => a.epoch >= b.epoch && a.seq >= b.seq;
const lift = (a, b) => ({ epoch: Math.max(a.epoch, b.epoch), seq: Math.max(a.seq, b.seq) });
function checkedWork(state) {
  applySharedWorkEvent(state, { workId: state?.snapshot?.workId, epoch: state?.snapshot?.epoch,
    seq: state?.snapshot?.seq, type: 'lifecycleChanged', payload: { lifecycle: state?.snapshot?.lifecycle } });
}
function validateState(state) {
  keys(state, ['partition', 'captureStore', 'workState', 'queue', 'delivery', 'barriers', 'minCursor', 'buffers', 'resyncRequired', 'storageState', 'online']);
  const partition = createCaptureStore(state.partition).partition;
  markCaptureOutcome(state.captureStore, 'validation', 'unknown'); checkedWork(state.workState); pendingSharedWorkCommands(state.queue);
  if (['accountId', 'deviceId', 'workId'].some(k => partition[k] !== state.captureStore.partition[k]) ||
    partition.workId !== state.workState.snapshot.workId || state.queue.some(c => c.workId !== partition.workId)) fail('partition mismatch');
  dictionary(state.delivery); dictionary(state.barriers); cursor(state.minCursor);
  if (typeof state.resyncRequired !== 'boolean' || typeof state.online !== 'boolean' || !['ready', 'failed'].includes(state.storageState) ||
    !Array.isArray(state.buffers) || Object.keys(state.buffers).length !== state.buffers.length || state.buffers.length > 256) fail('invalid transport flags/buffer');
  let floor = lift(state.workState.snapshot, state.workState.resyncCursor || state.workState.snapshot);
  for (const command of state.queue) {
    const delivery = entry(state.delivery, command.requestId);
    keys(delivery, ['status', 'cursor', 'lineVersion', 'fence']);
    if (!['unsent', 'unknown', 'notProcessed', 'accepted', 'rejected'].includes(delivery.status)) fail('invalid delivery');
    if (delivery.status === 'accepted') {
      cursor(delivery.cursor); floor = lift(floor, delivery.cursor);
      if (command.status !== 'accepted' || !integer(delivery.lineVersion) || !integer(delivery.fence)) fail('accepted queue/metadata mismatch');
      const barrier = entry(state.barriers, command.lineId);
      if (!barrier || !covers(barrier, delivery.cursor) || barrier.lineVersion < delivery.lineVersion || barrier.fence < delivery.fence)
        fail('missing or weakened accepted projection barrier');
    } else if (delivery.cursor !== null || delivery.lineVersion !== null || delivery.fence !== null || command.status === 'accepted') fail('missing accepted cursor');
  }
  if (Object.keys(state.delivery).some(requestId => !state.queue.some(c => c.requestId === requestId))) fail('orphan delivery');
  for (const [lineId, barrier] of Object.entries(state.barriers)) {
    keys(barrier, ['requestId', 'epoch', 'seq', 'lineVersion', 'fence']);
    const command = state.queue.find(c => c.requestId === barrier.requestId);
    const accepted = entry(state.delivery, barrier.requestId);
    if (!id(barrier.requestId) || ![barrier.epoch, barrier.seq, barrier.lineVersion, barrier.fence].every(integer) ||
      command?.lineId !== lineId || accepted?.status !== 'accepted' ||
      barrier.epoch !== accepted.cursor.epoch || barrier.seq !== accepted.cursor.seq ||
      barrier.lineVersion !== accepted.lineVersion || barrier.fence !== accepted.fence) fail('invalid accepted projection barrier');
    floor = lift(floor, barrier);
  }
  if (!covers(state.minCursor, floor)) fail('restored cursor below known watermark');
  for (const capture of state.captureStore.captures) if (capture.requestId !== null) {
    const command = state.queue.find(c => c.requestId === capture.requestId);
    if (!command || command.type !== 'inputChanged' || command.lineId !== capture.lineId || command.readingId !== capture.readingId ||
      command.payload.field !== capture.field || command.payload.value !== capture.raw ||
      (capture.status === 'accepted' && command.status !== 'accepted')) fail('capture/request association mismatch');
  }
  for (const event of state.buffers) applySharedWorkEvent(state.workState, event);
}
function validateReply(reply, state) {
  keys(reply, ['workId', 'requestId', 'outcome', 'reasonCode', 'cursor', 'lineVersion', 'fence']);
  if (reply.workId !== state.partition.workId || !id(reply.requestId) || !state.queue.some(c => c.requestId === reply.requestId) ||
    !['accepted', 'rejected', 'unknown', 'notProcessed'].includes(reply.outcome)) fail('reply identity/outcome mismatch');
  if (reply.outcome === 'accepted') {
    cursor(reply.cursor);
    const command = state.queue.find(c => c.requestId === reply.requestId);
    if (reply.reasonCode !== null || !integer(reply.lineVersion) || !integer(reply.fence) ||
      reply.cursor.epoch < command.epoch || (command.expectedVersion !== null && reply.lineVersion < command.expectedVersion) ||
      (command.fence !== null && reply.fence < command.fence)) fail('invalid accepted cursor/version/fence');
  } else if (reply.cursor !== null || reply.lineVersion !== null || reply.fence !== null || !id(reply.reasonCode)) fail('invalid unresolved reply');
}

export function createSharedWorkTransport(options, ports) {
  keys(ports, ['allocateIdentity', 'send', 'queryOutcome', 'readSnapshot', 'persist']);
  if (!Object.values(ports).every(v => typeof v === 'function')) fail('invalid injected port');
  let state;
  if (Object.hasOwn(options, 'restoreState')) { keys(options, ['restoreState']); validateState(options.restoreState); state = clone(options.restoreState); }
  else {
    keys(options, ['partition', 'workState', 'captureStore', 'queue', 'online']);
    state = { ...clone(options), delivery: Object.fromEntries(options.queue.map(c => [c.requestId,
      { status: c.status === 'held' ? 'rejected' : 'unknown', cursor: null, lineVersion: null, fence: null }])), barriers: {},
      minCursor: lift(options.workState.snapshot, options.workState.resyncCursor || options.workState.snapshot),
      buffers: [], resyncRequired: options.workState.needsResync, storageState: 'ready' };
    validateState(state);
  }
  let tail = Promise.resolve(), volatileBlock = false, volatileOnline = state.online, recoveryFlight = null;
  const flights = new Map();
  function editable() { return volatileOnline && !volatileBlock && !recoveryFlight && state.online && state.storageState === 'ready' &&
    !state.resyncRequired && !state.workState.needsResync && state.workState.snapshot.lifecycle === 'open'; }
  async function persist() {
    try { await ports.persist(clone(state)); }
    catch (error) { state.storageState = 'failed'; throw error; }
  }
  function transaction(action) {
    const pending = tail.then(async () => { const result = action(); await persist(); return result; });
    tail = pending.catch(() => undefined);
    return pending;
  }
  function barrierReady(lineId) {
    const b = entry(state.barriers, lineId), line = entry(state.workState.snapshot.lines, lineId);
    return !b || (covers(state.workState.snapshot, b) && line && line.version >= b.lineVersion && line.fence >= b.fence);
  }
  function kick(lineId) { flushLine(lineId).catch(() => { /* Explicit flush/recover exposes stored failure; never claims success. */ }); }
  function kickAll() {
    for (const lineId of new Set([...state.captureStore.captures.map(c => c.lineId), ...state.queue.map(c => c.lineId)])) kick(lineId);
  }
  function rememberFloor() { state.minCursor = lift(state.minCursor, state.workState.resyncCursor || state.workState.snapshot); }
  function holdInvalidCaptures(before, after, event = null) {
    // Never give an old input intent the credentials of a new editing epoch/holder.
    for (const capture of state.captureStore.captures) if (capture.status === 'waiting') {
      const oldLine = entry(before.lines, capture.lineId), newLine = entry(after.lines, capture.lineId);
      if (after.epoch > before.epoch || after.lifecycle !== 'open' ||
        (event && (event.epoch > before.epoch ||
          (event.type === 'lifecycleChanged' && event.payload.lifecycle !== 'open') ||
          (event.lineId === capture.lineId && ((event.type === 'leaseChanged' && event.payload.fence > (oldLine?.fence ?? -1)) ||
            event.type === 'lineRemoved' || (event.type === 'readingRemoved' && event.readingId === capture.readingId))))) ||
        (oldLine && (!newLine || newLine.fence !== oldLine.fence || !Object.hasOwn(newLine.readings, capture.readingId)))) capture.status = 'held';
    }
  }
  function canAdvance(lineId) {
    if (!editable() || !barrierReady(lineId)) return false;
    const old = state.queue.filter(c => c.lineId === lineId && c.status !== 'accepted').sort((a, b) => a.clientSeq - b.clientSeq)[0];
    if (old) return old.status !== 'held' && ['unsent', 'notProcessed'].includes(entry(state.delivery, old.requestId).status) &&
      reconcileSharedWork({ state: state.workState, queue: state.queue }, state.workState.snapshot, []).replay.some(c => c.requestId === old.requestId);
    const first = state.captureStore.captures.filter(c => c.lineId === lineId && c.status !== 'accepted').sort((a, b) => a.order - b.order)[0];
    return first?.status === 'waiting' && Object.hasOwn(entry(state.workState.snapshot.lines, lineId)?.readings || {}, first.readingId);
  }
  function applyReply(reply) {
    validateReply(reply, state);
    const delivery = entry(state.delivery, reply.requestId);
    if (delivery.status === 'accepted') return;
    delivery.status = reply.outcome;
    if (reply.outcome === 'accepted') {
      delivery.cursor = clone(reply.cursor); delivery.lineVersion = reply.lineVersion; delivery.fence = reply.fence;
      state.minCursor = lift(state.minCursor, reply.cursor);
      const command = state.queue.find(c => c.requestId === reply.requestId);
      const previous = entry(state.barriers, command.lineId);
      if (!previous || covers(reply.cursor, previous)) state.barriers[command.lineId] = {
        requestId: reply.requestId, ...reply.cursor, lineVersion: reply.lineVersion, fence: reply.fence };
      state.queue = ackSharedWorkCommand(state.queue, { requestId: reply.requestId, outcome: 'accepted', seq: reply.cursor.seq });
      state.captureStore = markCaptureOutcome(state.captureStore, reply.requestId, 'accepted');
    } else if (reply.outcome === 'rejected') {
      state.queue = ackSharedWorkCommand(state.queue, { requestId: reply.requestId, outcome: 'rejected' });
      state.captureStore = markCaptureOutcome(state.captureStore, reply.requestId, 'rejected');
    }
  }
  async function receiveReply(reply) {
    await transaction(() => applyReply(reply));
    const command = state.queue.find(c => c.requestId === reply.requestId);
    if (command.type === 'appendReading' && entry(state.delivery, command.requestId).status === 'accepted' &&
      !Object.hasOwn(entry(state.workState.snapshot.lines, command.lineId)?.readings || {}, command.readingId)) await recover();
    kickAll();
  }
  async function flushLine(lineId) {
    if (!id(lineId)) fail('invalid line identity');
    if (flights.has(lineId)) return flights.get(lineId);
    const running = (async () => {
      const command = await transaction(() => {
        if (!editable() || !barrierReady(lineId)) return null;
        const old = state.queue.filter(c => c.lineId === lineId && c.status !== 'accepted').sort((a, b) => a.clientSeq - b.clientSeq)[0];
        let command = old;
        if (old) {
          if (old.status === 'held' || !['unsent', 'notProcessed'].includes(entry(state.delivery, old.requestId).status)) return null;
          const recovered = reconcileSharedWork({ state: state.workState, queue: state.queue }, state.workState.snapshot, []);
          if (!recovered.replay.some(c => c.requestId === old.requestId)) return null;
        } else {
          const first = state.captureStore.captures.filter(c => c.lineId === lineId && c.status !== 'accepted').sort((a, b) => a.order - b.order)[0];
          const line = entry(state.workState.snapshot.lines, lineId);
          if (!first || first.status !== 'waiting' || !line || !Object.hasOwn(line.readings, first.readingId)) return null;
          const identity = ports.allocateIdentity(clone(state.partition), clone(first));
          keys(identity, ['requestId', 'clientSeq']);
          const result = materializeNextCapture(state.captureStore, state.workState, { lineId, ...identity });
          if (!result.command) return null;
          state.queue = enqueueSharedWorkCommand(state.queue, result.command, state.workState, { online: true });
          state.captureStore = result.store; command = result.command;
          state.delivery[command.requestId] = { status: 'unsent', cursor: null, lineVersion: null, fence: null };
        }
        entry(state.delivery, command.requestId).status = 'unknown'; // Persist BEFORE possible send.
        return clone(command);
      });
      if (!command || !editable()) return;
      const line = entry(state.workState.snapshot.lines, lineId);
      if (command.epoch !== state.workState.snapshot.epoch || (command.expectedVersion !== null &&
        (!line || command.expectedVersion !== line.version || command.fence !== line.fence))) return;
      let reply;
      try { reply = await ports.send(clone(command)); }
      catch { return; } // It may have committed. Only query can establish notProcessed.
      await receiveReply(reply);
    })();
    flights.set(lineId, running);
    try { await running; } finally {
      flights.delete(lineId);
      if (canAdvance(lineId)) kick(lineId);
    }
  }
  async function capture(value) {
    await transaction(() => {
      if (!state.online || !volatileOnline) fail('offline old-target edit blocked');
      if (!editable()) fail('work edit blocked');
      const line = entry(state.workState.snapshot.lines, value.lineId);
      const exists = line && Object.hasOwn(line.readings, value.readingId);
      const creating = state.queue.some(c => c.type === 'appendReading' && c.lineId === value.lineId && c.readingId === value.readingId && c.status !== 'held');
      if (!exists && !creating) fail('capture target not created or submitted');
      state.captureStore = captureInput(state.captureStore, value);
    });
    kick(value.lineId);
  }
  async function submitCreation(command) {
    await transaction(() => {
      if (command.type !== 'appendReading') fail('creation requires appendReading');
      state.queue = enqueueSharedWorkCommand(state.queue, command, state.workState, { online: state.online });
      if (!entry(state.delivery, command.requestId)) state.delivery[command.requestId] = { status: 'unsent', cursor: null, lineVersion: null, fence: null };
    });
    kick(command.lineId);
  }
  async function receiveEvent(event) {
    const preview = applySharedWorkEvent(state.workState, event);
    if (preview.needsResync || preview.snapshot.lifecycle !== 'open') volatileBlock = true;
    await transaction(() => {
      const creating = state.queue.some(c => c.type === 'appendReading' && !Object.hasOwn(entry(state.workState.snapshot.lines, c.lineId)?.readings || {}, c.readingId));
      if (creating || state.resyncRequired) {
        if (state.buffers.length === 256) { state.buffers = []; state.resyncRequired = true; }
        else state.buffers.push(clone(event));
      }
      const before = state.workState.snapshot;
      state.workState = applySharedWorkEvent(state.workState, event);
      if (event.seq > before.seq) holdInvalidCaptures(before, state.workState.snapshot, event);
      state.resyncRequired ||= state.workState.needsResync;
      rememberFloor();
    });
    if (!state.resyncRequired && !state.workState.needsResync && state.workState.snapshot.lifecycle === 'open') volatileBlock = false;
    kickAll();
  }
  async function setConnectivity(online) {
    if (typeof online !== 'boolean') fail('invalid connectivity');
    volatileOnline = online;
    await transaction(() => { state.online = online; });
    if (online) kickAll();
  }
  function recover() {
    if (recoveryFlight) return recoveryFlight;
    recoveryFlight = performRecovery().finally(() => {
      recoveryFlight = null;
      if (!state.resyncRequired) kickAll();
    });
    return recoveryFlight;
  }
  async function performRecovery() {
    volatileBlock = true;
    await transaction(() => { state.resyncRequired = true; });
    for (const command of clone(state.queue)) if (entry(state.delivery, command.requestId).status === 'unknown') {
      let result;
      try { result = await ports.queryOutcome({ ...clone(state.partition), requestId: command.requestId }); }
      catch { continue; }
      await transaction(() => applyReply(result));
    }
    const authoritative = await ports.readSnapshot(state.partition.workId, clone(state.minCursor));
    await transaction(() => {
      if (!covers(authoritative, state.minCursor)) fail('snapshot behind accepted cursor/watermark');
      const accepted = Object.keys(state.delivery).filter(k => entry(state.delivery, k).status === 'accepted');
      const result = reconcileSharedWork({ state: state.workState, queue: state.queue }, authoritative, accepted);
      holdInvalidCaptures(state.workState.snapshot, result.state.snapshot);
      state.workState = result.state; state.queue = result.queue;
      for (const command of state.queue) {
        const delivery = entry(state.delivery, command.requestId);
        if (command.status === 'accepted' && delivery.status !== 'accepted') {
          delivery.status = 'accepted'; delivery.cursor = { epoch: authoritative.epoch, seq: authoritative.seq };
          const line = entry(authoritative.lines, command.lineId);
          delivery.lineVersion = line.version; delivery.fence = line.fence;
          state.barriers[command.lineId] = { requestId: command.requestId, ...delivery.cursor, lineVersion: line.version, fence: line.fence };
        }
        if (command.status === 'accepted') state.captureStore = markCaptureOutcome(state.captureStore, command.requestId, 'accepted');
        if (command.status === 'held') state.captureStore = markCaptureOutcome(state.captureStore, command.requestId, 'rejected');
      }
      const buffered = state.buffers.filter(e => e.seq > authoritative.seq).sort((a, b) => a.seq - b.seq);
      state.buffers = [];
      for (const event of buffered) state.workState = applySharedWorkEvent(state.workState, event);
      state.resyncRequired = state.workState.needsResync;
      state.storageState = 'ready'; rememberFloor();
    });
    volatileBlock = state.workState.needsResync || state.workState.snapshot.lifecycle !== 'open';
  }
  return { capture, submitCreation, flushLine, receiveReply, receiveEvent, setConnectivity, recover,
    getState: () => clone(state) };
}
