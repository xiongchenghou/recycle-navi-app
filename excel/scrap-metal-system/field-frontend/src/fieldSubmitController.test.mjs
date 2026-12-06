import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';
import { createFieldSubmitController } from './fieldSubmitController.mjs';

const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')
  .replaceAll('line A', 'line-A').replaceAll('reading A', 'reading-A').replaceAll('reading B', 'reading-B').replaceAll('reading C', 'reading-C').replaceAll('reading D', 'reading-D')).result;

async function setup(options = {}) {
  let view = structuredClone(fixture), ids = 0, seq = 40;
  const prepared = [], sent = [], queried = [];
  view.fieldState.fieldPart = { status: options.partStatus ?? 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } };
  const advance = () => { const k = view.kernel.result; view.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = view.atCursor.seq; };
  const ack = p => {
    if (options.reject) return { action: 'markFieldPartCompleted', requestId: p.requestId, workId: p.workId, outcome: 'rejected', reasonCode: options.reject, changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null };
    const was = view.fieldState.fieldPart.status === 'complete';
    if (!was) { advance(); view.fieldState.fieldPart = { status: 'complete', version: view.fieldState.fieldPart.version + 1, changedAtCursor: { ...view.atCursor } }; }
    return { action: 'markFieldPartCompleted', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, changed: !was, cursor: { ...view.atCursor },
      affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(view.fieldState) };
  };
  const client = {
    async prepare(kind, command) { const p = Object.freeze({ requestKind: kind, requestId: command.requestId, workId: command.workId, digest: 'a'.repeat(64), command: structuredClone(command) }); prepared.push(p); return p; },
    async send(p) { sent.push(p); return options.send ? options.send(p, ack) : ack(p); },
    async queryOutcome(p) { queried.push(p); return options.query ? options.query(p, ack) : ack(p); },
    async readSnapshotV2() { return structuredClone(view); },
  };
  const work = createFieldWorkController({ client }); await work.openWork(view.kernel.result.summary);
  const extra = options.durable ? options.durable() : {};
  const controller = createFieldSubmitController({ client, workController: work, allocateId: () => `mark-${++ids}`, allocateClientSeq: () => seq++, ...extra });
  return { controller, work, prepared, sent, queried, view: () => view };
}

test('submit sends one markFieldPartCompleted with the work seq it just read, takes a client sequence number, and ends "sent" with the field part complete', async () => {
  const h = await setup();
  await h.controller.submit();
  assert.equal(h.controller.getSnapshot().status, 'sent');
  assert.equal(h.sent.length, 1);
  const c = h.sent[0].command;
  assert.deepEqual(c, { requestId: 'mark-1', workId: fixture.workId, epoch: 2, expectedWorkSeq: fixture.kernel.result.state.seq, clientSeq: 40, type: 'markFieldPartCompleted', payload: { pendingContext: null } });
  assert.equal(h.work.getSnapshot().view.fieldState.fieldPart.status, 'complete');
  assert.equal(h.controller.hasPending(), false);
});
test('sending an already sent work is a harmless no-op answer (idempotent on the server) and still ends "sent"', async () => {
  const h = await setup({ partStatus: 'complete' });
  await h.controller.submit();
  assert.equal(h.controller.getSnapshot().status, 'sent');
});
test('an answer that is lost is only queried (never sent twice); the query that learns it ends "sent"', async () => {
  let first = true;
  const h = await setup({ send: (p, ack) => { if (first) { first = false; throw new Error('lost'); } return ack(p); }, query: (p, ack) => ack(p) });
  await assert.rejects(h.controller.submit(), { code: 'FIELD_SUBMIT_UNKNOWN' });
  assert.equal(h.controller.getSnapshot().status, 'unknown'); assert.equal(h.controller.hasPending(), true);
  await assert.rejects(h.controller.submit(), { code: 'FIELD_SUBMIT_BUSY' });
  await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status, 'sent'); assert.equal(h.sent.length, 1, 'sent once');
});
test('a server refusal (e.g. the work moved: VERSION_CONFLICT) is reported with its reason and can be tried again after a re-read', async () => {
  const h = await setup({ reject: 'VERSION_CONFLICT' });
  await assert.rejects(h.controller.submit(), { code: 'FIELD_VERSION_CONFLICT' });
  assert.equal(h.controller.getSnapshot().status, 'rejected'); assert.equal(h.controller.getSnapshot().error, 'FIELD_VERSION_CONFLICT');
  assert.equal(h.controller.hasPending(), false);
  await assert.rejects(h.controller.submit(), { code: 'FIELD_VERSION_CONFLICT' });
  assert.equal(h.sent.length, 2, 'a new request, not a replay of the refused one');
});
test('durable mode: the request takes a sequence turn, is resolved and settled against the whole view, in order', async () => {
  const log = []; let n = 40;
  const h = await setup({ durable: () => ({ allocateClientSeq: () => { throw new Error('no in-memory allocator'); },
    sequenceTurn: async op => { log.push('turn-start'); try { return await op(n++); } finally { log.push('turn-end'); } },
    persistence: { markResolved: async (p, r) => { log.push(`resolved:${r.outcome}`); }, settle: async (p, v) => { log.push(`settled:${v.fieldState.fieldPart.status}`); } } }) });
  await h.controller.submit();
  assert.deepEqual(log, ['turn-start', 'resolved:accepted', 'settled:complete', 'turn-end']);
  assert.equal(h.sent[0].command.clientSeq, 40);
});
test('durable mode: a refused request is resolved and then released, so the next send is not blocked by a parked original', async () => {
  const log = []; let n = 40;
  const h = await setup({ reject: 'VERSION_CONFLICT', durable: () => ({ allocateClientSeq: () => { throw new Error('no'); },
    sequenceTurn: async op => op(n++),
    persistence: { markResolved: async (p, r) => { log.push(`resolved:${r.outcome}`); }, settle: async () => { log.push('settled'); }, releaseRejected: async () => { log.push('released'); } } }) });
  await assert.rejects(h.controller.submit(), { code: 'FIELD_VERSION_CONFLICT' });
  assert.deepEqual(log, ['resolved:rejected', 'released']);
});
test('after a reload an unresolved original is re-adopted query-only; the query ends it "sent" without a second send', async () => {
  const h = await setup();
  // an original the page journalled before it died
  const original = await (async () => { const c = { requestId: 'mark-old', workId: fixture.workId, epoch: 2, expectedWorkSeq: fixture.kernel.result.state.seq, clientSeq: 7, type: 'markFieldPartCompleted', payload: { pendingContext: null } };
    return Object.freeze({ requestKind: 'producer', requestId: c.requestId, workId: c.workId, digest: 'a'.repeat(64), command: c }); })();
  await h.controller.adopt(original);
  assert.equal(h.controller.getSnapshot().status, 'unknown');
  await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status, 'sent'); assert.equal(h.sent.length, 0);
});

// ---- A's review of #571 (P2-2 and the survivors U11 / U12 / U15): contract tests, no product change ----
const unknownAnswer = p => ({ requestId: p.requestId, workId: p.workId, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null });
test('a query that still answers "unknown" never turns the send into "sent"; only a definite answer does, and the request was sent once', async () => {
  let queries = 0;
  const h = await setup({ send: () => { throw new Error('lost'); }, query: (p, ack) => (++queries === 1 ? unknownAnswer(p) : ack(p)) });
  await assert.rejects(h.controller.submit(), { code: 'FIELD_SUBMIT_UNKNOWN' });
  await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status, 'unknown', 'an unknown answer stays unknown');
  assert.equal(h.controller.hasPending(), true);
  assert.notEqual(h.work.getSnapshot().view.fieldState.fieldPart.status, 'complete');
  await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status, 'sent');
  assert.equal(h.sent.length, 1, 'never sent twice');
  assert.equal(h.queried.length, 2);
});
test('an accepted answer is not "sent" while the re-read view has not caught up (U11): stale seq, or same seq but the field part is not complete', async () => {
  for (const mode of ['behind', 'equal-not-complete']) {
    const h = await setup({ send: (p) => {
      const v = h0.view(), seq = v.atCursor.seq + 1;
      // The server says accepted at seq+1, but the view this terminal can read stays where it was ('behind') or moves without completing.
      if (mode === 'equal-not-complete') { v.atCursor.seq = seq; const k = v.kernel.result; k.cursor.seq = k.state.seq = k.summary.seq = seq; }
      return { action: 'markFieldPartCompleted', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, changed: true,
        cursor: { epoch: v.atCursor.epoch, seq }, affectedLines: [], recordedSources: [], tombstones: null,
        fieldState: { ...structuredClone(v.fieldState), fieldPart: { status: 'complete', version: v.fieldState.fieldPart.version + 1, changedAtCursor: { epoch: v.atCursor.epoch, seq } } } };
    } });
    var h0 = h;
    await assert.rejects(h.controller.submit(), { code: 'FIELD_SUBMIT_SNAPSHOT_FAILED' }, mode);
    assert.equal(h.controller.getSnapshot().status, 'blocked', mode);
    assert.notEqual(h.controller.getSnapshot().status, 'sent', mode);
  }
});
test('a work that is no longer open cannot be sent (U12): nothing is prepared or sent', async () => {
  // The guard itself: a parent whose held view says "reviewing" (a re-read would be refused by the decoder, so the parent is stubbed).
  const h = await setup(); const base = h.work.getSnapshot(), view = structuredClone(base.view);
  view.kernel.result.state.lifecycle = 'reviewing'; view.kernel.result.summary.lifecycle = 'reviewing';
  const parent = { getSnapshot: () => ({ ...base, view }), refresh: async () => {}, observeWriteCursor() {} };
  const prepared = [], sent = [];
  const client = { async prepare(kind, command) { prepared.push(command); return { requestKind: kind, requestId: command.requestId, workId: command.workId, digest: 'a'.repeat(64), command }; },
    async send(p) { sent.push(p); throw new Error('must not be sent'); }, async queryOutcome() { throw new Error('no'); } };
  const controller = createFieldSubmitController({ client, workController: parent, allocateClientSeq: () => 1 });
  await assert.rejects(controller.submit(), { code: 'FIELD_SUBMIT_UNAVAILABLE' });
  assert.equal(sent.length, 0); assert.equal(prepared.length, 0);
  assert.notEqual(controller.getSnapshot().status, 'sent');
});
test('the send is built on a fresh read (U15): expectedWorkSeq is the seq the server has now, not the one the screen showed', async () => {
  const h = await setup();
  const stale = h.work.getSnapshot().view.kernel.result.state.seq;
  const v = h.view(), k = v.kernel.result; v.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = v.atCursor.seq;
  await h.controller.submit();
  assert.equal(h.sent[0].command.expectedWorkSeq, stale + 1);
  assert.notEqual(h.sent[0].command.expectedWorkSeq, stale);
});
