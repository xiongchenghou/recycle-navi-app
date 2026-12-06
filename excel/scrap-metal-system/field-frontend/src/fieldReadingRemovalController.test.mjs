import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';
import { producerBusinessArray } from './fieldProducerCommand.mjs';
import {createFieldWorkConnection} from './fieldWorkConnection.mjs';
import { createFieldReadingRemovalController } from './fieldReadingRemovalController.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')
  .replaceAll('line A', 'line-A').replaceAll('reading A', 'reading-A').replaceAll('reading B', 'reading-B').replaceAll('reading C', 'reading-C').replaceAll('reading D', 'reading-D')).result;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function setup(options = {}) {
  let view = structuredClone(fixture), seq = 40, ids = 0, reads = 0;
  const prepared = [], sent = [], queried = [];
  function advance() {
    const k = view.kernel.result; view.atCursor.seq++; k.cursor.seq = view.atCursor.seq;
    k.state.seq = k.summary.seq = view.atCursor.seq;
    const line = k.state.lines['line-A']; line.version++;
    view.fieldState.sourceStates[0].rawLineVersion = line.version;
    for (const row of view.readingSources) row.currentLineVersion = line.version;
  }
  function ack(p) {
    advance(); const c = p.command, line = view.kernel.result.state.lines['line-A'];
    if (p.requestKind === 'lease') {
      line.fence++; view.kernel.result.leases[0] = { lineId: 'line-A', held: true, holderRef: '現場', expiresAtMs: 1790985660000 };
      return { requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, cursor: { ...view.atCursor },
        lineVersion: line.version, fence: line.fence, lease: { held: true, holderRef: '現場', expiresAtMs: 1790985660000 } };
    }
    delete line.readings[c.readingId]; view.kernel.result.state.deletedReadingIds.push(c.readingId);
    view.readingSources = view.readingSources.filter(row => row.readingId !== c.readingId);
    return { action: 'removeReading', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null,
      changed: true, cursor: { ...view.atCursor }, affectedLines: [{ lineId: c.lineId, lineVersion: line.version, fence: line.fence }],
      recordedSources: [], tombstones: { lineId: null, readingId: c.readingId, removedReadingsCount: 1 }, fieldState: structuredClone(view.fieldState) };
  }
  const client = {
    async prepare(kind, command) {
      if (kind === 'producer') producerBusinessArray(command);
      const p = Object.freeze({ requestKind: kind, requestId: command.requestId, workId: command.workId,
        digest: 'a'.repeat(64), command: structuredClone(command) }); prepared.push(p); return p;
    }, async send(p) { sent.push(p); return options.send ? options.send(p, ack) : ack(p); },
    async queryOutcome(p) { queried.push(p); return options.query ? options.query(p, ack) : ack(p); },
    async readSnapshotV2() { reads++; if (options.read) await options.read({ reads, view, sent }); const result=structuredClone(view);if(options.replyRead)options.replyRead(result,sent);return result; },
  };
  if (options.initial) options.initial(view);
  const connection = options.connection ? createFieldWorkConnection({session:{getSnapshot:()=>({status:'paired'}),subscribe:()=>()=>{},getWorkClient:()=>client}}) : null;
  const work = connection?.getController() || createFieldWorkController({ client }); await work.openWork(view.kernel.result.summary);
  const controller = connection?.getRemovalController() || createFieldReadingRemovalController({ client, workController: work, allocateId: () => `remove-${++ids}`, allocateClientSeq: () => seq++ });
  return { controller, connection, work, prepared, sent, queried, view, ack, clientForTest: client };
}
test('removal uses fresh whole-cut CAS and lease, preserves sibling sources and never appends or reopens field completion', async () => {
  const h = await setup({ initial: v => { v.fieldState.fieldPart.status = 'complete'; } });
  await h.controller.removeReading('line-A', 'reading-A');
  assert.deepEqual(h.sent.map(p => p.requestKind), ['lease', 'producer']);
  assert.equal(h.sent[0].command.action, 'acquire');
  assert.deepEqual(h.sent[1].command, { requestId: 'remove-2', workId: fixture.workId, epoch: 2, lineId: 'line-A', readingId: 'reading-A',
    expectedVersion: 9, fence: 2, clientSeq: 41, type: 'removeReading', payload: { reason: null, pendingContext: null } });
  assert.equal(h.controller.getSnapshot().status, 'removed');
  assert.equal(h.work.getSnapshot().view.fieldState.fieldPart.status, 'complete');
  assert.deepEqual(h.work.getSnapshot().view.readingSources[0].recordedSource, fixture.readingSources[1].recordedSource);
  assert.equal(h.controller.hasPending(), false);
});
test('unknown producer is only queried by original prepared instance and does not duplicate the deletion', async () => {
  let result; const h = await setup({ send: async (p, ack) => { if (p.requestKind === 'producer') { result = ack(p); throw Error('secret'); } return ack(p); }, query: async () => result });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A'));
  const original = h.sent.at(-1); assert.equal(h.controller.getSnapshot().status, 'unknown'); assert.equal(h.controller.hasPending(), true);
  await assert.rejects(h.controller.removeReading('line-A', 'reading-B'));
  await h.controller.queryPending(); assert.strictEqual(h.queried[0], original); assert.equal(h.sent.length, 2);
  assert.equal(h.controller.getSnapshot().status, 'removed');
});
test('unknown lease recovery requires another fresh acquire, not holder label or old query expiry authority', async () => {
  let lose = true, result; const h = await setup({ send: async (p, ack) => { if (lose) { lose = false; result = ack(p); throw Error('lost'); } return ack(p); }, query: async () => result });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A')); await h.controller.queryPending();
  assert.deepEqual(h.sent.map(p => p.requestKind), ['lease', 'lease', 'producer']);
  assert.notEqual(h.sent[0].requestId, h.sent[1].requestId); assert.deepEqual(h.sent.map(p => p.command.clientSeq), [40, 41, 42]);
});
test('accepted deletion with failed snapshot retains known outcome and readonly recovery never posts again', async () => {
  let fail = true; const h = await setup({ read: ({ sent }) => { if (fail && sent.some(p => p.requestKind === 'producer')) throw Error('bad snapshot'); } });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A')); assert.equal(h.controller.hasPending(), true);
  assert.equal(h.controller.getSnapshot().status, 'blocked'); await assert.rejects(h.controller.queryPending());
  fail = false; await h.controller.refresh(); assert.equal(h.sent.length, 2); assert.equal(h.controller.getSnapshot().status, 'removed');
});
test('a forged target tombstone is not claimed removed and remains an original-result query problem', async () => {
  const h = await setup({ send: async (p, ack) => { const r = ack(p); if (p.requestKind === 'producer') r.tombstones.readingId = 'reading-B'; return r; } });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A'));
  assert.equal(h.controller.getSnapshot().status, 'unknown'); assert.equal(h.controller.hasPending(), true);
  assert.ok(h.work.getSnapshot().view.readingSources.some(row => row.readingId === 'reading-A'));
});
test('server lease and CAS rejection are explicit, never a local delete or automatic rebase', async () => {
  for (const kind of ['lease', 'producer']) {
    const h = await setup({ send: async (p, ack) => p.requestKind === kind ? (kind === 'lease' ?
      { requestId: p.requestId, workId: p.workId, outcome: 'rejected', reasonCode: 'LEASE_HELD', cursor: null, lineVersion: null, fence: null, lease: null } :
      { action: 'removeReading', requestId: p.requestId, workId: p.workId, outcome: 'rejected', reasonCode: 'VERSION_CONFLICT', changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null }) : ack(p) });
    await assert.rejects(h.controller.removeReading('line-A', 'reading-A'));
    assert.equal(h.controller.getSnapshot().status, 'rejected'); assert.equal(h.controller.hasPending(), false);
    assert.ok(h.work.getSnapshot().view.readingSources.some(row => row.readingId === 'reading-A'));
    await assert.rejects(h.controller.queryPending()); assert.equal(h.sent.length, kind === 'lease' ? 1 : 2);
  }
});
test('unrecorded, unavailable, adopted or non-open targets cannot send a deletion', async () => {
  for (const id of ['reading-C', 'reading-D', 'not-there']) {
    const h = await setup(); await assert.rejects(h.controller.removeReading('line-A', id)); assert.equal(h.sent.length, 0);
  }
  const h = await setup({ initial: v => { v.kernel.result.state.lifecycle = v.kernel.result.summary.lifecycle = 'reviewing'; } });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A')); assert.equal(h.sent.length, 0);
  const adopted = await setup({ initial: v => {
    Object.assign(v.fieldState.sourceStates[0], { coreGate: 'EDITABLE_PENDING', pendingContext: {
      sourceId: 'line-A', activeAdoptionId: fixture.workId, pendingRevisionId: fixture.workId, pendingRawVersion: 8,
      baseCoreSlipVersion: 0, bindingId: fixture.workId, bindingVersion: 1,
    } });
  } });
  await assert.rejects(adopted.controller.removeReading('line-A', 'reading-A')); assert.equal(adopted.sent.length, 0);
});
test('concurrent calls cannot change the selected target and invalidation fences a late lease', async () => {
  const d = deferred(); const h = await setup({ send: async (p, ack) => { await d.promise; return ack(p); } });
  const pending = h.controller.removeReading('line-A', 'reading-A');
  await assert.rejects(h.controller.removeReading('line-A', 'reading-B'));
  await new Promise(r => setImmediate(r)); h.controller.invalidate(); d.resolve(); await assert.rejects(pending);
  assert.equal(h.sent.length, 1); assert.equal(h.controller.getSnapshot().status, 'inactive');
});
test('a valid producer reply remains known when a concurrent whole read already observed its tombstone', async () => {
  let work; const h = await setup({ send: async (p, ack) => { const r = ack(p); if (p.requestKind === 'producer') await work.refresh(); return r; } });
  work = h.work; await h.controller.removeReading('line-A', 'reading-A');
  assert.equal(h.controller.getSnapshot().status, 'removed'); assert.equal(h.queried.length, 0); assert.equal(h.sent.length, 2);
});
test('known lease plus failed cut recovers by a fresh acquire before removal', async () => {
  let fail = true; const h = await setup({ read: ({ sent }) => { if (fail && sent.length === 1) throw Error('read'); } });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A'));
  assert.equal(h.controller.getSnapshot().status, 'blocked'); fail = false; await h.controller.refresh();
  assert.deepEqual(h.sent.map(p => p.requestKind), ['lease', 'lease', 'producer']);
});
test('still unknown producer keeps original query tuple, never refreshes it into permission to send', async () => {
  const h = await setup({ send: async (p, ack) => { if (p.requestKind === 'producer') throw Error('lost'); return ack(p); },
    query: async p => ({ requestId: p.requestId, workId: p.workId, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null }) });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A')); const original = h.sent.at(-1);
  await h.controller.queryPending(); await h.controller.queryPending(); await assert.rejects(h.controller.refresh());
  assert.ok(h.queried.every(p => p === original)); assert.equal(h.sent.length, 2); assert.equal(h.controller.hasPending(), true);
});
test('settlement notifies subscribers after pending clears and publishes the exact selected identifiers', async () => {
  const h = await setup(), notices = []; h.controller.subscribe(() => notices.push({ ...h.controller.getSnapshot(), pending: h.controller.hasPending() }));
  await h.controller.removeReading('line-A', 'reading-A');
  assert.deepEqual([notices.at(-1).lineId, notices.at(-1).readingId, notices.at(-1).pending], ['line-A', 'reading-A', false]);
});
test('known deletion also verifies a later complete cut that deleted its parent line', async () => {
  const h = await setup({ read: ({ view, sent }) => {
    if (!sent.some(p => p.requestKind === 'producer') || view.kernel.result.state.deletedLineIds.length) return;
    view.atCursor.seq++; const k = view.kernel.result; k.cursor.seq = k.state.seq = k.summary.seq = view.atCursor.seq;
    k.state.deletedLineIds.push('line-A'); k.state.deletedReadingIds.push('reading-B', 'reading-C', 'reading-D');
    delete k.state.lines['line-A']; k.leases = []; view.readingSources = [];
  } });
  await h.controller.removeReading('line-A', 'reading-A'); assert.equal(h.controller.getSnapshot().status, 'removed');
});
test('actual App-lifetime bridge composes whole-cut parent and two removals with one per-work sequence',async()=>{
 const h=await setup({connection:true});await h.connection.removeReading('line-A','reading-A');
 assert.equal(h.controller.getSnapshot().status,'removed');
 assert.ok(h.work.getSnapshot().view.readingSources.some(row=>row.readingId==='reading-B'));
 await h.connection.removeReading('line-A','reading-B');assert.notStrictEqual(h.connection.getRemovalController(),h.controller);
 assert.deepEqual(h.sent.map(p=>p.command.clientSeq),[0,1,2,3]);
 assert.deepEqual(h.sent.filter(p=>p.requestKind==='producer').map(p=>p.command.readingId),['reading-A','reading-B']);
 assert.equal(h.work.getSnapshot().view.readingSources.some(row=>row.readingId==='reading-A'||row.readingId==='reading-B'),false);
});
test('a newer cursor with lower than acquired line CAS cannot release a deletion',async()=>{
 const h=await setup({replyRead:(v,sent)=>{if(sent.length===1){v.kernel.result.state.lines['line-A'].version=8;v.kernel.result.state.lines['line-A'].fence=1;
  v.fieldState.sourceStates[0].rawLineVersion=8;v.readingSources.forEach(row=>{row.currentLineVersion=8;});}}});
 await assert.rejects(h.controller.removeReading('line-A','reading-A'));assert.equal(h.sent.length,1);assert.equal(h.controller.getSnapshot().status,'blocked');
});
test('a verified deletion can be observed after a legitimate later epoch without reopening permission',async()=>{
 const h=await setup({read:({view,sent})=>{if(sent.some(p=>p.requestKind==='producer')){
  view.atCursor.epoch=view.kernel.result.cursor.epoch=view.kernel.result.state.epoch=view.kernel.result.summary.epoch=3;
 }}});
 await h.controller.removeReading('line-A','reading-A');assert.equal(h.controller.getSnapshot().status,'removed');assert.equal(h.sent.length,2);
});

// Durable mode: the removal's two requests (lease, removeReading) each hold a work-sequence turn, are persisted by the host
// (original before send is the client gate's job), and are resolved and settled against the whole view like any other write.
function durableSetup(extra = {}) {
  return (async () => {
    const log = [];
    let turns = 0, seq = 40;
    const h = await setup({});
    // Rebuild the client path with the same fake server (h.sent/h.queried come from the shared closure).
    const controller = createFieldReadingRemovalController({
      client: h.clientForTest, workController: h.work, allocateId: (() => { let n = 0; return () => `remove-${++n}`; })(),
      allocateClientSeq: () => { throw new Error('durable mode must not use the in-memory allocator'); },
      sequenceTurn: async operation => { turns++; log.push(['turn-start', seq]); try { return await operation(seq++); } finally { log.push(['turn-end']); } },
      persistence: { markResolved: async (p, r) => { log.push(['resolved', p.requestKind, r.outcome]); }, settle: async (p, v) => { log.push(['settled', p.requestKind, v.atCursor.seq]); } },
      ...extra });
    return { ...h, controller, log, turns: () => turns };
  })();
}

test('durable removal: each of the two requests runs in its own sequence turn, is resolved and settled against the whole view, in order',async()=>{
 const h=await durableSetup();
 await h.controller.removeReading('line-A','reading-A');
 assert.equal(h.controller.getSnapshot().status,'removed');
 assert.deepEqual(h.sent.map(p=>[p.requestKind,p.command.clientSeq]),[['lease',40],['producer',41]],'one sequence number per request, taken inside its turn');
 assert.deepEqual(h.log.map(e=>e[0]+(e[1]?':'+e[1]:'')),['turn-start:40','resolved:lease','settled:lease','turn-end','turn-start:41','resolved:producer','settled:producer','turn-end']);
 assert.equal(h.turns(),2);
});
test('durable removal: a request whose answer is unknown is not resolved or settled; the query that learns it is',async()=>{
 let first=true;
 const h=await durableSetup();
 // swap the fake server behaviour: the producer answer is lost once
 const realSend=h.clientForTest.send;h.clientForTest.send=async p=>{if(p.requestKind==='producer'&&first){first=false;h.sent.push(p);throw new Error('lost');}return realSend(p);};
 await assert.rejects(h.controller.removeReading('line-A','reading-A'),{code:'FIELD_REMOVAL_UNKNOWN'});
 assert.deepEqual(h.log.map(e=>e[0]+(e[1]?':'+e[1]:'')),['turn-start:40','resolved:lease','settled:lease','turn-end','turn-start:41','turn-end']);
 await h.controller.queryPending();
 assert.equal(h.controller.getSnapshot().status,'removed');
 assert.deepEqual(h.log.slice(-2).map(e=>e[0]+(e[1]?':'+e[1]:'')),['resolved:producer','settled:producer']);
});
test('durable removal refuses to start without a sequence turn provider; the in-memory allocator is the only fallback when no persistence is given',async()=>{
 const h=await setup({});
 assert.throws(()=>createFieldReadingRemovalController({client:h.clientForTest,workController:h.work,allocateClientSeq:()=>0,persistence:{markResolved(){},settle(){}}}),{code:'FIELD_REMOVAL_CLIENT_INVALID'});
});

test('a refusal can be dismissed after the person re-read the work (it is not a pending operation and blocks nothing)', async () => {
  const h = await setup({ send: (p, ack) => { if (p.requestKind === 'producer') return { action: 'removeReading', requestId: p.requestId, workId: p.workId, outcome: 'rejected', reasonCode: 'STALE_BINDING', changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null }; return ack(p); } });
  await assert.rejects(h.controller.removeReading('line-A', 'reading-A'), { code: 'FIELD_STALE_BINDING' });
  assert.equal(h.controller.getSnapshot().status, 'rejected'); assert.equal(h.controller.hasPending(), false);
  h.controller.dismiss();
  assert.equal(h.controller.getSnapshot().status, 'idle'); assert.equal(h.controller.getSnapshot().error, '');
  h.controller.dismiss(); assert.equal(h.controller.getSnapshot().status, 'idle', 'dismissing nothing is harmless');
});
test('only a refusal can be dismissed: an unknown or removed state stays', async () => {
  const h = await setup(); await h.controller.removeReading('line-A', 'reading-A');
  h.controller.dismiss(); assert.equal(h.controller.getSnapshot().status, 'removed');
});

// ---- A's review of #571 (P2-1): the controller refuses on each single eligibility condition. The parent is stubbed with the held view,
// because the strict decoder would otherwise reject some one-condition views before the controller's own guard is reached. ----
test('the controller refuses to start when any one eligibility condition fails; the untouched view starts', async () => {
  const alone = {
    'not AUTHORITATIVE': v => { v.readingSources.find(r => r.readingId === 'reading-A').sourceStatus = 'UNAVAILABLE'; },
    'recordedSource is not small': v => { v.readingSources.find(r => r.readingId === 'reading-A').recordedSource.source = 'big'; },
    'line is adopted (coreGate)': v => { v.fieldState.sourceStates[0].coreGate = 'ADOPTED'; },
    'line has a pending context': v => { v.fieldState.sourceStates[0].pendingContext = { kind: 'x' }; },
    'work is not open': v => { v.kernel.result.state.lifecycle = 'reviewing'; },
  };
  for (const [name, tweak] of [...Object.entries(alone), ['control', () => {}]]) {
    const view = structuredClone(fixture); tweak(view);
    const parent = { getSnapshot: () => ({ status: 'ready', workId: view.workId, view }), refresh: async () => {}, observeWriteCursor() {} };
    const prepared = [];
    const client = { async prepare(kind, command) { prepared.push(kind); throw new Error('stop here'); }, async send() { throw new Error('no'); }, async queryOutcome() { throw new Error('no'); } };
    const controller = createFieldReadingRemovalController({ client, workController: parent, allocateId: () => 'r-1', allocateClientSeq: () => 1 });
    if (name === 'control') {
      // The guard passes: the controller gets as far as preparing the lease (and our stub stops it there).
      await assert.rejects(controller.removeReading('line-A', 'reading-A')); assert.deepEqual(prepared, ['lease'], name);
    } else {
      await assert.rejects(controller.removeReading('line-A', 'reading-A'), { code: 'FIELD_REMOVAL_UNAVAILABLE' }, name);
      assert.deepEqual(prepared, [], name);
    }
  }
});
