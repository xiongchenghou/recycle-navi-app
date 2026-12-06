import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFieldWorkController} from './fieldWorkController.mjs';

const source=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const A=source.workId,B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function snapshotFor(id){
 const view=structuredClone(source);
 view.workId=view.kernel.result.workId=view.kernel.result.state.workId=view.kernel.result.summary.workId=id;
 return view;
}
const summary=id=>snapshotFor(id).kernel.result.summary;
const accepted=p=>({requestId:p.requestId,workId:C,outcome:'accepted',reasonCode:null,cursor:{epoch:2,seq:20},lineVersion:null,fence:null});
async function expectTargetStarted(gate,operation){
 const first=await Promise.race([gate.entered.promise.then(()=>({entered:true})),operation.then(()=>({ended:true}),error=>({error:error.code}))]);
 assert.deepEqual(first,{entered:true},'an explicit target open must start its read, not be swallowed by the background flight');
}
function harness(){
 const gates=new Map(),reads=[],writes=[],prepared=[],queries=[],replays=[];
 let allowNew=true,allowOpen=true,sendGate=null,newChecks=0,openChecks=0;
 const client={
  async prepare(kind,command){const p={requestKind:kind,requestId:command.requestId,workId:null,command:structuredClone(command),digest:'a'.repeat(64)};prepared.push(p);return p;},
  async send(p){writes.push(p);if(sendGate){sendGate.entered.resolve();return sendGate.promise;}return accepted(p);},
  async queryOutcome(p){queries.push(p);return accepted(p);},
  async replay(p){replays.push(p);return accepted(p);},
  async readSnapshotV2(command){
   reads.push(structuredClone(command));const gate=gates.get(command.workId)?.shift();
   if(gate){gate.entered.resolve();return gate.promise;}return snapshotFor(command.workId);
  },
 };
 const controller=createFieldWorkController({client,allocateRequestId:()=>`new-${prepared.length+1}`,
  canStartNewWork:()=>{newChecks++;return allowNew;},canOpenWork:()=>{openChecks++;return allowOpen;}});
 const holdRead=id=>{const gate={...deferred(),entered:deferred()};gates.set(id,[...(gates.get(id)||[]),gate]);return gate;};
 const startBackground=async()=>{const gate=holdRead(A),operation=controller.refresh({background:true});operation.catch(()=>{});await gate.entered.promise;return {gate,operation};};
 return {controller,reads,writes,prepared,queries,replays,holdRead,startBackground,
  holdSend(){sendGate={...deferred(),entered:deferred()};return sendGate;},
  guards(newAllowed,openAllowed=newAllowed){allowNew=newAllowed;allowOpen=openAllowed;},
  checks:()=>({newChecks,openChecks})};
}

for(const outcome of ['resolve','reject']){
 test(`one newWork detaches only a pending background read; its late ${outcome} cannot restore work or plate`,async()=>{
  const h=harness();await h.controller.openWork(summary(A));
  const {gate,operation}=await h.startBackground();assert.equal(h.controller.getSnapshot().status,'ready');
  assert.doesNotThrow(()=>h.controller.newWork(),'a readonly poll must not consume an explicit new-arrival action');
  h.controller.setPlate('1234');h.controller.setPlateParts({region:'品川',kind:'100',kana:'あ'});
  const before=h.controller.getSnapshot();let notifications=0;h.controller.subscribe(()=>notifications++);
  if(outcome==='resolve'){gate.resolve(snapshotFor(A));await operation;}else{gate.reject(Error('offline'));await assert.rejects(operation);}
  assert.strictEqual(h.controller.getSnapshot(),before,'late old read must not publish into the new arrival');
  assert.equal(notifications,0);assert.equal(before.workId,null);assert.equal(before.plate,'1234');
  assert.deepEqual(before.plateParts,{region:'品川',kind:'100',kana:'あ'});assert.equal(h.writes.length,0);
 });
 test(`one openWork switches the target despite a background read; its late ${outcome} cannot change the new work`,async()=>{
  const h=harness();await h.controller.openWork(summary(A));
  const {gate,operation}=await h.startBackground();
  await assert.doesNotReject(h.controller.openWork(summary(B)));assert.equal(h.controller.getSnapshot().workId,B);
  const before=h.controller.getSnapshot();let notifications=0;h.controller.subscribe(()=>notifications++);
  if(outcome==='resolve'){gate.resolve(snapshotFor(A));await operation;}else{gate.reject(Error('offline'));await assert.rejects(operation);}
  assert.strictEqual(h.controller.getSnapshot(),before);assert.equal(notifications,0);assert.equal(h.writes.length,0);
 });
 test(`detached background ${outcome} cannot clear a newer foreground open flight or publish its old view`,async()=>{
  const h=harness();await h.controller.openWork(summary(A));
  const {gate,operation}=await h.startBackground(),target=h.holdRead(B);
  const opening=h.controller.openWork(summary(B));opening.catch(()=>{});await expectTargetStarted(target,opening);
  const before=h.controller.getSnapshot();assert.equal(before.status,'loading');let notifications=0;h.controller.subscribe(()=>notifications++);
  if(outcome==='resolve'){gate.resolve(snapshotFor(A));await operation;}else{gate.reject(Error('offline'));await assert.rejects(operation);}
  assert.strictEqual(h.controller.getSnapshot(),before);assert.equal(notifications,0);
  assert.throws(()=>h.controller.newWork(),{code:'FIELD_WORK_BUSY'},'foreground target read is still guarded');
  await assert.rejects(h.controller.openWork(summary(C)),{code:'FIELD_WORK_BUSY'});
  target.resolve(snapshotFor(B));await opening;assert.equal(h.controller.getSnapshot().workId,B);
 });
}

test('late detached read cannot clear a new create flight or release its original identity',async()=>{
 const h=harness();await h.controller.openWork(summary(A));const {gate,operation}=await h.startBackground();
 assert.doesNotThrow(()=>h.controller.newWork());h.controller.setPlate('0');const send=h.holdSend(),creation=h.controller.create();creation.catch(()=>{});await send.entered.promise;
 const before=h.controller.getSnapshot();gate.resolve(snapshotFor(A));await operation;assert.strictEqual(h.controller.getSnapshot(),before);
 assert.throws(()=>h.controller.newWork(),{code:'FIELD_WORK_BUSY'});await assert.rejects(h.controller.openWork(summary(B)),{code:'FIELD_WORK_BUSY'});
 assert.strictEqual(h.controller.create(),creation,'concurrent creation retains its real foreground flight');
 send.resolve({requestId:h.prepared[0].requestId,workId:null,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null});
 await creation;assert.equal(h.controller.getSnapshot().status,'create-unknown');
 assert.throws(()=>h.controller.newWork(),{code:'FIELD_WORK_BUSY'});await assert.rejects(h.controller.openWork(summary(B)),{code:'FIELD_WORK_BUSY'});
 await h.controller.queryCreate();assert.strictEqual(h.queries[0],h.prepared[0]);assert.equal(h.prepared.length,1);assert.equal(h.writes.length,1);
});

test('a closed child-write guard still refuses navigation and does not detach its ongoing background read',async()=>{
 const h=harness();await h.controller.openWork(summary(A));const {gate,operation}=await h.startBackground(),before=h.checks();h.guards(false);
 assert.throws(()=>h.controller.newWork(),{code:'FIELD_WORK_BUSY'});await assert.rejects(h.controller.openWork(summary(B)),{code:'FIELD_WORK_BUSY'});
 assert.deepEqual(h.checks(),{newChecks:before.newChecks+1,openChecks:before.openChecks+1},'quiet-read permission never replaces either business guard');
 assert.strictEqual(h.controller.refresh({background:true}),operation,'refused navigation leaves the readonly operation attached');
 gate.resolve(snapshotFor(A));await operation;assert.equal(h.controller.getSnapshot().workId,A);assert.equal(h.controller.getSnapshot().status,'ready');
});

test('an ordinary explicit refresh is not detached as if it were a readonly background poll',async()=>{
 const h=harness();await h.controller.openWork(summary(A));const gate=h.holdRead(A),operation=h.controller.refresh();await gate.entered.promise;
 assert.equal(h.controller.getSnapshot().status,'loading');assert.throws(()=>h.controller.newWork(),{code:'FIELD_WORK_BUSY'});
 await assert.rejects(h.controller.openWork(summary(B)),{code:'FIELD_WORK_BUSY'});gate.resolve(snapshotFor(A));await operation;
 assert.equal(h.controller.getSnapshot().status,'ready');
});

test('failed target opening retains the previous view and can explicitly refresh it while the detached old read is still pending',async()=>{
 const h=harness();await h.controller.openWork(summary(A));const retained=h.controller.getSnapshot().view;
 const {gate,operation}=await h.startBackground(),target=h.holdRead(B),opening=h.controller.openWork(summary(B));opening.catch(()=>{});await expectTargetStarted(target,opening);
 target.reject(Error('missing target'));await assert.rejects(opening,{code:'FIELD_WORK_OPEN_FAILED'});
 assert.strictEqual(h.controller.getSnapshot().view,retained);assert.equal(h.controller.getSnapshot().workId,A);
 const refreshing=h.controller.refresh();gate.resolve(snapshotFor(A));await operation;await refreshing;
 assert.equal(h.controller.getSnapshot().status,'ready');assert.equal(h.controller.getSnapshot().workId,A);
 const ordinary=h.holdRead(A),again=h.controller.refresh();await ordinary.entered.promise;
 assert.equal(h.controller.getSnapshot().status,'loading');ordinary.reject(Error('offline'));await assert.rejects(again);
 assert.equal(h.controller.getSnapshot().status,'error','retained receiver subscription was restored for future reads');
});

test('a detached read completing after qualification invalidation never reattaches or publishes',async()=>{
 const h=harness();await h.controller.openWork(summary(A));const {gate,operation}=await h.startBackground();assert.doesNotThrow(()=>h.controller.newWork());h.controller.invalidate();
 const before=h.controller.getSnapshot();let notifications=0;h.controller.subscribe(()=>notifications++);gate.resolve(snapshotFor(A));await assert.rejects(operation,{code:'FIELD_WORK_INACTIVE'});
 assert.strictEqual(h.controller.getSnapshot(),before);assert.equal(notifications,0);assert.equal(before.view,null);assert.equal(before.workId,null);
});
