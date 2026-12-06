import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFieldWorkController} from './fieldWorkController.mjs';
import {createFieldSubmitController} from './fieldSubmitController.mjs';
import {createFieldSubmitJournalLane} from './fieldSubmitJournalLane.mjs';
import {openFieldRecoveryJournal,FIELD_WORK_ROW} from './fieldRecoveryJournal.mjs';
import {withFieldRecoveryOwner} from './fieldRecoveryOwner.mjs';
import {makeIdbDouble} from './test-support/fieldIdbDouble.mjs';

const source=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')
 .replaceAll('line A','line-A').replaceAll('reading A','reading-A').replaceAll('reading B','reading-B').replaceAll('reading C','reading-C').replaceAll('reading D','reading-D')).result;
const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const identity={workId:source.workId,lineId:FIELD_WORK_ROW,readingId:FIELD_WORK_ROW};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function harness(options={}){
 let view=structuredClone(source),readFailure=false,behind=false,readGate=null,reads=0;
 view.fieldState.fieldPart={status:'weighing',version:1,changedAtCursor:{epoch:2,seq:1}};
 const prepared=[],sent=[],queried=[],settled=[];
 const accept=p=>{
  const cursor={epoch:2,seq:21};
  if(!behind){view.atCursor.seq=21;const k=view.kernel.result;k.cursor.seq=k.state.seq=k.summary.seq=21;view.fieldState.fieldPart={status:'complete',version:2,changedAtCursor:cursor};}
  return {action:'markFieldPartCompleted',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor,affectedLines:[],recordedSources:[],tombstones:null,
   fieldState:{...structuredClone(view.fieldState),fieldPart:{status:'complete',version:2,changedAtCursor:cursor}}};
 };
 const reject=p=>({action:'markFieldPartCompleted',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null});
 const client={
  async prepare(kind,command){const p={requestKind:kind,requestId:command.requestId,workId:command.workId,digest:'a'.repeat(64),command:structuredClone(command)};prepared.push(p);return p;},
  async send(p){sent.push(p);if(options.lane)await options.lane.beforeSend(p);if(options.lost)throw Error('lost');const result=options.reject?reject(p):accept(p);options.afterAck?.(result);return result;},
  async queryOutcome(p){queried.push(p);return options.unknown?{requestId:p.requestId,workId:p.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',digestVersion:null,digest:null}:accept(p);},
  async readSnapshotV2(){reads++;if(readGate&&reads>=3){readGate.entered.resolve();await readGate.promise;}if(readFailure&&reads>=3)throw Error('offline after ACK');return structuredClone(view);},
 };
 const parent=createFieldWorkController({client});await parent.openWork(view.kernel.result.summary);
 const persistence=options.lane?{markResolved:(p,r)=>options.lane.markResolved(p,r),releaseRejected:p=>options.lane.releaseRejected(p),settle:async(p,v)=>{await options.lane.settle(p,v);settled.push(p);}}:options.persistence??null;
 const controller=createFieldSubmitController({client,workController:parent,allocateId:()=>`send-${prepared.length+1}`,allocateClientSeq:()=>0,
  ...(persistence?{sequenceTurn:op=>op(0),persistence}:{} )});
 return {controller,parent,prepared,sent,queried,settled,
  failRead(value=true){readFailure=value;},lag(value=true){behind=value;},complete(){behind=false;accept(sent[0]);},
  holdRead(){readGate={...deferred(),entered:deferred()};return readGate;},reads:()=>reads};
}
async function durable(fn){
 return withFieldRecoveryOwner({binding,locks:{request:async(name,options,callback)=>callback({name,mode:options.mode})}},async owner=>{
  const journal=await openFieldRecoveryJournal({indexedDB:makeIdbDouble(),owner});
  try{const lane=createFieldSubmitJournalLane({journal,identity});return await fn(journal,lane);}finally{journal.close();}
 });
}

test('an accepted ACK with a lagging whole view retains the original; result check settles it read-only without another producer',async()=>{
 const h=await harness();h.lag();await assert.rejects(h.controller.submit(),{code:'FIELD_SUBMIT_SNAPSHOT_FAILED'});
 assert.equal(h.controller.getSnapshot().status,'blocked');assert.equal(h.controller.hasPending(),true,'accepted is not settled yet');
 await assert.rejects(h.controller.submit(),{code:'FIELD_SUBMIT_BUSY'});
 h.complete();assert.equal(await h.controller.queryPending(),true);assert.equal(h.controller.getSnapshot().status,'sent');assert.equal(h.controller.hasPending(),false);
 assert.equal(h.prepared.length,1);assert.equal(h.sent.length,1);assert.equal(h.queried.length,0,'known ACK needs a whole-view read, not a network outcome query');
});
test('real journal remains parked after post-ACK refresh failure and settles the exact original after one read-only result check',async()=>{
 await durable(async(journal,lane)=>{
  const h=await harness({lane});h.failRead();await assert.rejects(h.controller.submit(),{code:'FIELD_SUBMIT_SNAPSHOT_FAILED'});
  assert.equal(h.controller.hasPending(),true);assert.deepEqual((await journal.read(identity)).original,h.prepared[0]);
  assert.equal(await journal.readNextSeq(source.workId),1);
  h.failRead(false);await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status,'sent');assert.equal(h.controller.hasPending(),false);assert.equal((await journal.read(identity)).original,null);
  assert.equal((await journal.readOperation(h.prepared[0])).phase,'settled');assert.equal(await journal.readNextSeq(source.workId),1);
  assert.deepEqual(h.settled,[h.prepared[0]]);assert.equal(h.sent.length,1);assert.equal(h.prepared.length,1);assert.equal(h.queried.length,0);
 });
});
for(const failAt of ['markResolved','settle'])test(`${failAt} failure keeps the accepted identity recoverable and cannot enable a second send`,async()=>{
 let fail=true;const resolved=[],settled=[];
 const h=await harness({persistence:{async markResolved(p,r){if(fail&&failAt==='markResolved')throw Error('storage');resolved.push([p,r]);},async settle(p,v){if(fail&&failAt==='settle')throw Object.assign(Error('storage'),{code:'FIELD_SUBMIT_PERSISTENCE_FAILED'});settled.push([p,v]);}}});
 await assert.rejects(h.controller.submit());assert.notEqual(h.controller.getSnapshot().status,'sent');assert.equal(h.controller.hasPending(),true);
 await assert.rejects(h.controller.submit(),{code:'FIELD_SUBMIT_BUSY'});fail=false;await h.controller.queryPending();
 assert.equal(h.controller.getSnapshot().status,'sent');assert.equal(h.controller.hasPending(),false);assert.strictEqual(settled[0][0],h.prepared[0]);
 assert.equal(h.prepared.length,1);assert.equal(h.sent.length,1);assert.equal(h.queried.length,0,'accepted identity is not re-queried or re-produced');
});
test('rejected ACK whose journal release fails retains the original for release-only recovery, never success',async()=>{
 let fail=true;const h=await harness({reject:true,persistence:{async markResolved(){},async settle(){assert.fail('rejected must not settle');},async releaseRejected(){if(fail)throw Error('storage');}}});
 await assert.rejects(h.controller.submit(),{code:'FIELD_SUBMIT_PERSISTENCE_FAILED'});assert.equal(h.controller.getSnapshot().status,'blocked');assert.equal(h.controller.hasPending(),true);
 fail=false;await assert.rejects(h.controller.queryPending(),{code:'FIELD_VERSION_CONFLICT'});assert.equal(h.controller.getSnapshot().status,'rejected');assert.equal(h.controller.hasPending(),false);
 assert.equal(h.sent.length,1);assert.equal(h.prepared.length,1);assert.equal(h.queried.length,0);
});
test('unknown stays pending after result check, and a definite rejection never becomes sent',async()=>{
 const h=await harness({lost:true,unknown:true});await assert.rejects(h.controller.submit(),{code:'FIELD_SUBMIT_UNKNOWN'});
 assert.equal(await h.controller.queryPending(),false);assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.controller.hasPending(),true);
 assert.strictEqual(h.queried[0],h.prepared[0]);assert.equal(h.sent.length,1);
 const r=await harness({reject:true});await assert.rejects(r.controller.submit(),{code:'FIELD_VERSION_CONFLICT'});assert.equal(r.controller.getSnapshot().status,'rejected');assert.equal(r.controller.hasPending(),false);
});
test('qualification invalidation during post-ACK read cannot publish sent or perform journal settlement',async()=>{
 const settled=[];const h=await harness({persistence:{async markResolved(){},async settle(p){settled.push(p);}}});const gate=h.holdRead(),operation=h.controller.submit();operation.catch(()=>{});await gate.entered.promise;
 h.controller.invalidate();gate.resolve();await assert.rejects(operation,{code:'FIELD_SUBMIT_INACTIVE'});assert.equal(h.controller.getSnapshot().status,'inactive');assert.deepEqual(settled,[]);
});
