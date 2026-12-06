import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8'));
const workId = fixture.result.workId;
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
function setup(overrides = {}) {
  const calls = [], prepared = [], requests = []; let ids = 0;
  const client = { async prepare(kind, command) {
    calls.push('prepare'); const value = Object.freeze({ requestKind: kind, requestId: command.requestId, workId: null,
      command: structuredClone(command), digest: 'a'.repeat(64) }); prepared.push(value); return value;
  }, async send(value) { calls.push('send'); requests.push(value); return accepted(value); },
  async queryOutcome(value) { calls.push('query'); requests.push(value); return accepted(value); },
  async readSnapshotV2(command) { calls.push('snapshot'); return structuredClone(fixture.result); }, ...overrides };
  const controller = createFieldWorkController({ client, allocateRequestId: () => `req-${++ids}` });
  return { controller, calls, prepared, requests };
}
const accepted = prepared => ({ requestId: prepared.requestId, workId, outcome: 'accepted', reasonCode: null,
  cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null });
const unknown = prepared => ({ requestId: prepared.requestId, workId: null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null });
test('zero plate creates then reads the accepted original work, preserving raw and recorded source separately', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create();
  assert.deepEqual(h.calls, ['prepare', 'send', 'snapshot']);
  assert.equal(h.prepared[0].command.plate.number, '0'); assert.equal(h.controller.getSnapshot().workId, workId);
  assert.equal(h.controller.getSnapshot().view.readingSources[0].recordedSource.grossDecimal, '55.00');
  assert.equal(h.controller.getSnapshot().view.kernel.result.state.lines['line A'].readings['reading A'].inputs.weight, '60');
  assert.equal(h.controller.getSnapshot().status, 'ready');
});
test('empty or invalid plate never prepares a write and remains available for correction', async () => {
  const h = setup();
  for (const plate of ['12345', '１２３４', '1\n']) { h.controller.setPlate(plate); await assert.rejects(h.controller.create()); }
  assert.equal(h.calls.length, 0); assert.equal(h.controller.getSnapshot().plate, '1\n');
});
test('concurrent create and reentrant notification share one original creation identity', async () => {
  const d = deferred(), h = setup({ send: () => { h.calls.push('send'); return d.promise; } }); h.controller.setPlate('1234');
  let reentrant; h.controller.subscribe(() => { if (h.controller.getSnapshot().status === 'creating') reentrant = h.controller.create(); });
  const a = h.controller.create(), b = h.controller.create(); assert.strictEqual(a, b);
  await Promise.resolve(); await Promise.resolve(); d.resolve(accepted(h.prepared[0])); await a;
  assert.strictEqual(reentrant, a); assert.equal(h.calls.filter(v => v === 'send').length, 1);
});
test('response loss retains original token and plate, only explicit original query may recover', async () => {
  const h = setup({ send: async value => { h.requests.push(value); h.calls.push('send'); throw Error('private server text'); } });
  h.controller.setPlate('8359'); await assert.rejects(h.controller.create());
  assert.equal(h.controller.getSnapshot().status, 'create-unknown'); h.controller.setPlate('1234');
  assert.equal(h.controller.getSnapshot().plate, '8359'); await assert.rejects(h.controller.create()); assert.throws(() => h.controller.newWork());
  await h.controller.queryCreate(); assert.strictEqual(h.requests[0], h.requests[1]);
  assert.equal(h.calls.filter(v => v === 'prepare').length, 1); assert.equal(h.calls.filter(v => v === 'send').length, 1);
  assert.equal(h.controller.getSnapshot().status, 'ready');
});
test('unknown original query stays unresolved and never sends another create', async () => {
  const h = setup({ send: async value => unknown(value), queryOutcome: async value => { h.calls.push('query'); return unknown(value); } });
  h.controller.setPlate('0'); await h.controller.create(); await h.controller.queryCreate();
  assert.equal(h.controller.getSnapshot().status, 'create-unknown'); assert.equal(h.controller.getSnapshot().view, null);
  assert.equal(h.calls.filter(v => v === 'prepare').length, 1); assert.throws(() => h.controller.newWork());
});
test('confirmed creation followed by snapshot failure refreshes same work, never creates twice', async () => {
  let reads = 0; const h = setup({ readSnapshotV2: async request => { h.calls.push('snapshot'); assert.equal(request.workId, workId);
    if (++reads === 1) throw Error('private key'); return fixture.result; } });
  h.controller.setPlate('0'); await assert.rejects(h.controller.create());
  assert.equal(h.controller.getSnapshot().workId, workId); assert.equal(h.controller.getSnapshot().status, 'error');
  await h.controller.create(); assert.equal(h.calls.filter(v => v === 'send').length, 1);
  assert.equal(h.controller.getSnapshot().status, 'ready');
});
test('snapshot lower than accepted ACK cannot become ready or discard the known work', async () => {
  const h = setup({ send: async value => ({ ...accepted(value), cursor: { epoch: 2, seq: 21 } }) });
  h.controller.setPlate('0'); await assert.rejects(h.controller.create());
  assert.equal(h.controller.getSnapshot().workId, workId); assert.equal(h.controller.getSnapshot().view, null);
  assert.equal(h.controller.getSnapshot().status, 'error');
});
test('new arrival is explicit and preserves duplicate plate as a distinct new original request', async () => {
  const h = setup(); h.controller.setPlate('8359'); await h.controller.create(); h.controller.newWork();
  assert.equal(h.controller.getSnapshot().status, 'idle'); assert.equal(h.controller.getSnapshot().view, null);
  h.controller.setPlate('8359'); await h.controller.create();
  assert.deepEqual(h.prepared.map(p => p.command.plate.number), ['8359', '8359']);
  assert.deepEqual(h.prepared.map(p => p.requestId), ['req-1', 'req-2']);
});
test('failed preparation never dispatched, so draft is retained without falsely making a server outcome unknown', async () => {
  const h = setup({ prepare: async () => { throw Error('hash unavailable private'); } }); h.controller.setPlate('0');
  await assert.rejects(h.controller.create()); assert.equal(h.controller.getSnapshot().status, 'error');
  assert.equal(h.controller.getSnapshot().plate, '0'); assert.equal(h.calls.length, 0);
});
test('confirmed business rejection remains a rejection, not a ready work or a dropped network outcome', async () => {
  const h = setup({ send: async value => ({ requestId: value.requestId, workId: null, outcome: 'rejected', reasonCode: 'COUNTER_EXHAUSTED', cursor: null, lineVersion: null, fence: null }) });
  h.controller.setPlate('0'); await h.controller.create(); assert.equal(h.controller.getSnapshot().status, 'error');
  assert.equal(h.controller.getSnapshot().workId, null); assert.equal(h.controller.getSnapshot().error, 'FIELD_CREATE_REJECTED');
});
test('late accepted create after local exit cannot attach to an inactive controller or read its work', async () => {
  const d = deferred(), h = setup({ send: () => d.promise }); h.controller.setPlate('0'); const p = h.controller.create();
  await Promise.resolve(); await Promise.resolve(); assert.ok(h.prepared[0], 'original request must be prepared before dispatch');
  h.controller.invalidate(); d.resolve(accepted(h.prepared[0]));
  await assert.rejects(p); assert.equal(h.controller.getSnapshot().workId, null); assert.equal(h.calls.includes('snapshot'), false);
});
test('errors expose no private exception or prepared credential data in public snapshot', async () => {
  const h = setup({ send: async () => { throw Error('field1.secret and private name'); } }); h.controller.setPlate('0');
  await assert.rejects(h.controller.create()); const publicText = JSON.stringify(h.controller.getSnapshot());
  assert.equal(publicText.includes('private'), false); assert.equal(publicText.includes('field1.'), false);
  assert.deepEqual(Object.keys(h.controller.getSnapshot()).sort(), ['error', 'plate', 'plateParts', 'readFailed', 'status', 'unknownQueries', 'view', 'workId']);
});

test('a validated write cursor raises the existing whole-work minimum read floor',async()=>{
 const h=setup();h.controller.setPlate('0');await h.controller.create();
 assert.equal(typeof h.controller.observeWriteCursor,'function');
 h.controller.observeWriteCursor({epoch:2,seq:21,lifecycle:null});await assert.rejects(h.controller.refresh());
 assert.equal(h.controller.getSnapshot().status,'error');assert.equal(h.controller.getSnapshot().view.atCursor.seq,20);
});

test('parent new-work guard cannot drop an unresolved child write',async()=>{
 let allowed=false;const h=setup({});
 const guarded=createFieldWorkController({client:{prepare:async()=>{},send:async()=>{},queryOutcome:async()=>{},readSnapshotV2:async()=>{}},canStartNewWork:()=>allowed});
 assert.throws(()=>guarded.newWork(),{code:'FIELD_WORK_BUSY'});allowed=true;guarded.newWork();assert.equal(guarded.getSnapshot().status,'idle');
 h.controller.newWork();assert.equal(h.controller.getSnapshot().status,'idle');
});

const summary = id => ({ ...structuredClone(fixture.result.kernel.result.summary), workId: id ?? workId });
const otherId = '00000000-0000-4000-8000-000000000002';
function snapshotFor(id) {
  const value = structuredClone(fixture.result);
  value.workId = value.kernel.result.workId = value.kernel.result.state.workId = value.kernel.result.summary.workId = id;
  return value;
}
test('explicit discovery opening reads whole v2 at the selected UUID and cursor, never creates', async () => {
  const reads=[]; const h=setup({readSnapshotV2:async command=>{reads.push(command);return snapshotFor(command.workId);}});
  assert.equal(typeof h.controller.openWork,'function'); await h.controller.openWork(summary());
  assert.deepEqual(reads,[{workId,minCursor:{epoch:2,seq:20}}]);
  assert.equal(h.controller.getSnapshot().status,'ready'); assert.equal(h.controller.getSnapshot().plate,'0');
  assert.deepEqual(h.calls,[]); assert.equal(h.controller.getSnapshot().view.readingSources[0].recordedSource.grossDecimal,'55.00');
});
test('same zero plate selected twice keeps distinct work UUIDs without create or merge',async()=>{
  const h=setup({readSnapshotV2:async command=>snapshotFor(command.workId)});
  assert.equal(typeof h.controller.openWork,'function'); await h.controller.openWork(summary());await h.controller.openWork(summary(otherId));
  assert.equal(h.controller.getSnapshot().workId,otherId);assert.equal(h.controller.getSnapshot().plate,'0');assert.deepEqual(h.calls,[]);
});
test('failed target read retains the previous work and view atomically, not the target summary as a view',async()=>{
  const h=setup({readSnapshotV2:async command=>{if(command.workId===otherId)throw Error('private key');return fixture.result;}});
  assert.equal(typeof h.controller.openWork,'function');await h.controller.openWork(summary());const previous=h.controller.getSnapshot().view;
  await assert.rejects(h.controller.openWork(summary(otherId)),{code:'FIELD_WORK_OPEN_FAILED'});
  const state=h.controller.getSnapshot();assert.equal(state.workId,workId);assert.strictEqual(state.view,previous);
  assert.equal(state.error,'FIELD_WORK_OPEN_FAILED');assert.equal(JSON.stringify(state).includes('private key'),false);
});
test('snapshot below selected list floor or from the wrong UUID cannot select that work',async()=>{
  const h=setup();assert.equal(typeof h.controller.openWork,'function');
  await assert.rejects(h.controller.openWork({...summary(),seq:21}));assert.equal(h.controller.getSnapshot().workId,null);
  await assert.rejects(h.controller.openWork(summary(otherId)));assert.equal(h.controller.getSnapshot().view,null);
});
test('returning to a known work retains its newer observed cut and immutable same-cut source guard',async()=>{
  let bad=false;const h=setup({readSnapshotV2:async command=>{const view=snapshotFor(command.workId);if(bad&&command.workId===workId)view.kernel.result.state.lines['line A'].readings['reading A'].inputs.weight='changed';return view;}});
  assert.equal(typeof h.controller.openWork,'function');await h.controller.openWork(summary());h.controller.observeWriteCursor({epoch:2,seq:21,lifecycle:null});
  await h.controller.openWork(summary(otherId));await assert.rejects(h.controller.openWork(summary()));assert.equal(h.controller.getSnapshot().workId,otherId);
  const g=setup({readSnapshotV2:async command=>{const view=snapshotFor(command.workId);if(bad&&command.workId===workId)view.kernel.result.state.lines['line A'].readings['reading A'].inputs.weight='changed';return view;}});
  await g.controller.openWork(summary());await g.controller.openWork(summary(otherId));bad=true;
  await assert.rejects(g.controller.openWork(summary()));assert.equal(g.controller.getSnapshot().workId,otherId);
});
test('unresolved creation cannot be displaced by opening an existing work',async()=>{
  const h=setup({send:async value=>unknown(value)});assert.equal(typeof h.controller.openWork,'function');
  h.controller.setPlate('8359');await h.controller.create();await assert.rejects(h.controller.openWork(summary()),{code:'FIELD_WORK_BUSY'});
  assert.equal(h.controller.getSnapshot().plate,'8359');assert.equal(h.controller.getSnapshot().status,'create-unknown');assert.equal(h.calls.includes('snapshot'),false);
});
test('unfinished child blocks switching but same-work refresh preserves its original draft ownership',async()=>{
  let allowed=true,reads=0;const client={prepare(){},send(){},queryOutcome(){},readSnapshotV2:async command=>{reads++;return snapshotFor(command.workId);}};
  const controller=createFieldWorkController({client,canStartNewWork:()=>allowed});assert.equal(typeof controller.openWork,'function');
  await controller.openWork(summary());allowed=false;await assert.rejects(controller.openWork(summary(otherId)),{code:'FIELD_WORK_BUSY'});
  assert.equal(reads,1);await controller.openWork(summary());assert.equal(reads,2);assert.equal(controller.getSnapshot().workId,workId);
});
test('opening flight fences reentrant create and another target; qualification exit rejects a late cut',async()=>{
  const d=deferred(),h=setup({readSnapshotV2:()=>d.promise});assert.equal(typeof h.controller.openWork,'function');let reentrant;
  h.controller.subscribe(()=>{if(h.controller.getSnapshot().status==='loading')reentrant=h.controller.create();});
  const p=h.controller.openWork(summary());assert.strictEqual(reentrant,p);
  await assert.rejects(h.controller.openWork(summary(otherId)),{code:'FIELD_WORK_BUSY'});await Promise.resolve();await Promise.resolve();
  h.controller.invalidate();d.resolve(fixture.result);await assert.rejects(p,{code:'FIELD_WORK_INACTIVE'});
  assert.equal(h.controller.getSnapshot().workId,null);assert.equal(h.controller.getSnapshot().view,null);assert.deepEqual(h.calls,[]);
});
test('strict summary validation captures before asynchronous read without executing getters',async()=>{
  const d=deferred(),reads=[],h=setup({readSnapshotV2:command=>{reads.push(command);return d.promise;}});
  assert.equal(typeof h.controller.openWork,'function');let invoked=false;const bad=summary();Object.defineProperty(bad,'seq',{enumerable:true,get(){invoked=true;return 20;}});
  await assert.rejects(h.controller.openWork(bad));assert.equal(invoked,false);assert.equal(reads.length,0);
  const input=summary(),p=h.controller.openWork(input);input.workId=otherId;input.seq=99;
  await Promise.resolve();await Promise.resolve();d.resolve(fixture.result);await p;
  assert.deepEqual(reads,[{workId,minCursor:{epoch:2,seq:20}}]);assert.equal(h.controller.getSnapshot().workId,workId);
});
test('child ownership is rechecked after a target read before committing selection',async()=>{
  let allowed=true;const d=deferred(),controller=createFieldWorkController({client:{prepare(){},send(){},queryOutcome(){},readSnapshotV2:()=>d.promise},canStartNewWork:()=>allowed});
  assert.equal(typeof controller.openWork,'function');const p=controller.openWork(summary());await Promise.resolve();await Promise.resolve();allowed=false;d.resolve(fixture.result);
  await assert.rejects(p,{code:'FIELD_WORK_OPEN_FAILED'});assert.equal(controller.getSnapshot().workId,null);
});
