import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldSmallReadingController } from './fieldSmallReadingController.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldReadingJournalLane } from './fieldReadingJournalLane.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const binding={apiBaseUrl:'https://example.test/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4)};
const session={wireVersion:'field-join/1',terminalId:id(1),deviceKey:binding.deviceKey,terminalLabel:'',credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:id(1),deviceKey:binding.deviceKey,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
const identity={workId:id(5),lineId:'same-line',readingId:'same-reading'};
const raw={itemId:'7',unitCode:'kg',weight:'55.6',deductionWeight:'2'};
function view(){return {workId:identity.workId,atCursor:{epoch:1,seq:1},kernel:{wireVersion:'sw-wire/1',kind:'snapshot',result:{workId:identity.workId,cursor:{epoch:1,seq:1},state:{workId:identity.workId,epoch:1,seq:1,lifecycle:'open',lines:{[identity.lineId]:{lineId:identity.lineId,version:1,fence:1,readings:{[identity.readingId]:{inputs:raw,recorded:null,createdByRequestId:'original-append'}}}},deletedLineIds:[],deletedReadingIds:[]},summary:{workId:identity.workId,callDate:'2026-10-05',callNumber:1,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:1,seq:1},leases:[{lineId:identity.lineId,held:false,holderRef:null,expiresAtMs:null}],leaseAsOfMs:0}},fieldState:{fieldPart:{status:'weighing',version:1,changedAtCursor:{epoch:1,seq:1}},sourceStates:[{lineId:identity.lineId,rawLineVersion:1,latestSourceVersion:null,rawDirty:true,pendingContext:null,coreGate:'UNADOPTED'}]},readingSources:[{lineId:identity.lineId,readingId:identity.readingId,currentLineVersion:1,sourceStatus:'UNRECORDED',recordedSource:null}]};}
function ack(p,seq=1){return {requestId:p.requestId,workId:identity.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:1,seq},lineVersion:seq,fence:1};}
function advance(v,seq){v.atCursor.seq=v.kernel.result.cursor.seq=v.kernel.result.state.seq=v.kernel.result.summary.seq=seq;v.kernel.result.state.lines[identity.lineId].version=seq;v.fieldState.sourceStates[0].rawLineVersion=seq;v.readingSources[0].currentLineVersion=seq;}
const masterRevision='f'.repeat(64);
function recordedView(){
 const v=view();advance(v,2);v.kernel.result.state.lines[identity.lineId].readings[identity.readingId].recorded={readingId:identity.readingId,value:53.6,unitCode:'kg',source:'small'};
 v.fieldState.sourceStates[0].latestSourceVersion=2;v.fieldState.sourceStates[0].rawDirty=false;
 Object.assign(v.readingSources[0],{sourceStatus:'AUTHORITATIVE',recordedSource:{sourceVersion:2,sourceEpoch:1,sourceLineId:identity.lineId,sourceLineVersion:2,productId:'7',source:'small',unitCode:'kg',masterRevision,grossDecimal:'55.6',deductionDecimal:'2'}});return v;
}
function producerAck(p){return {action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:2},affectedLines:[{lineId:identity.lineId,lineVersion:2,fence:1}],recordedSources:[{readingId:identity.readingId,sourceVersion:2,grossDecimal:'55.6',deductionDecimal:'2',unitCode:'kg'}],tombstones:null,fieldState:recordedView().fieldState};}
const complete=h=>h.client.prepare('producer',{...identity,requestId:'original-complete',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'completeReading',payload:{masterRevision,pendingContext:null}});
async function harness(fn,fullMeasurement=false){
 const idb=makeIdbDouble(),journal=await openFieldRecoveryJournal({indexedDB:idb,keyRange:idb.keyRange,owner:{binding,assertActive(){}}});
 const wire=[],preparations=[],digests=new Map();let whole=view(),queriedResult=null,alive=true,refreshes=0;
 const kernel=createFieldKernelClient({baseUrl:binding.apiBaseUrl,session,clientSessionKey:'synthetic-original-private-key',canDispatch:()=>alive,fetchImpl:async(url,init)=>{
  wire.push({url,body:JSON.parse(init.body)});assert.ok(url.endsWith('/query')||url.endsWith('/business-query'),'hydration must not send a business write');
  if(url.endsWith('/business-query')){
   const body=wire.at(-1).body,result=queriedResult?{wireVersion:'field-producer/1',kind:'write',digestVersion:'sw-digest/2',digest:digests.get(body.requestId),result:queriedResult}:{requestId:body.requestId,workId:body.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',digestVersion:null,digest:null};
   return new Response(JSON.stringify({wireVersion:'field-producer/1',kind:'query',result:{requestKind:'producer',reply:result}}),{headers:{'Content-Type':'application/json'}});
  }
  const body=wire.at(-1).body,r=queriedResult??{requestId:body.requestId,workId:body.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null};
  return new Response(JSON.stringify({wireVersion:'sw-wire/1',kind:'query',digestVersion:'sw-digest/2',digest:digests.get(body.requestId),result:{requestKind:body.requestKind,reply:r}}),{headers:{'Content-Type':'application/json'}});
 }});
 const client={...kernel,async prepare(...args){const p=await kernel.prepare(...args);digests.set(p.requestId,p.digest);return p;}};
 const wrapped={...client,async prepare(...args){preparations.push(args);return client.prepare(...args);}};
 const work={getSnapshot:()=>({status:'ready',workId:whole.workId,view:whole}),async refresh(){refreshes++;},observeWriteCursor(){}};
 const lane=createFieldReadingJournalLane({journal,identity,canUse:()=>alive});
 const controller=createFieldSmallReadingController({client:wrapped,workController:work,allocateId(){throw Error('restore allocated a new ID');},allocateClientSeq(){throw Error('restore allocated a new seq');},canWrite:()=>alive,canUseFullMeasurement:()=>fullMeasurement,persistence:lane.persistence});
 const append=await client.prepare('line',{...identity,requestId:'original-append',epoch:1,expectedVersion:null,fence:null,clientSeq:0,type:'appendReading',payload:{inputs:raw,source:'small',createLine:true}});
 async function seedSettled(){await journal.create({...identity,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:{intentId:'original-append',revision:1,raw}});await lane.beforeDispatch(append);await lane.persistence.markResolved(append,ack(append));await lane.persistence.settle(append,whole);}
 try{await fn({journal,controller,lane,append,client,wire,preparations,seedSettled,identity,idb,setView(v){whole=v;},setResult(r){queriedResult=r;},getView:()=>whole,getRefreshes:()=>refreshes,disable(){alive=false;}});}finally{journal.close();}
}
const restore=async h=>{assert.equal(typeof h.controller.restore,'function','missing stable reading hydration');return h.controller.restore({journal:h.journal,identity});};

test('settled reading hydrates the original stable draft without creating, sending, leasing or enabling recording',async()=>{
 await harness(async h=>{await h.seedSettled();await h.lane.persistence.saveIntent({identity,intent:{intentId:'latest',revision:2,raw:{...raw,weight:'55.7'}}});
  await restore(h);const s=h.controller.getSnapshot();assert.equal(s.lineId,'same-line');assert.equal(s.readingId,'same-reading');assert.equal(s.draft.weight,'55.7');
  assert.equal(s.canRecord,false);assert.equal(s.canEdit,false);assert.equal(h.wire.length,0);assert.equal(h.preparations.length,0);assert.equal(h.getRefreshes(),1);
  await assert.rejects(h.controller.start(null,{weight:'',deductionWeight:'0'}));await assert.rejects(h.controller.setInput('weight','99'));
  assert.equal((await h.journal.read(identity)).latestIntent.raw.weight,'55.7');assert.equal(await h.journal.readNextSeq(identity.workId,{requireExisting:true}),1);
 });
});
test('unknown original hydrates query-only preparation; still-unknown query preserves latest raw and does not POST',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'original-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);
  await h.lane.persistence.saveIntent({identity,intent:{intentId:'latest',revision:2,raw:{...raw,weight:'55.7'}}});await restore(h);
  assert.equal(h.wire.length,0);assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.controller.getSnapshot().draft.weight,'55.7');
  assert.equal(h.preparations.length,1);assert.deepEqual(h.preparations[0][2],{queryOnly:true});await h.controller.queryPending();
  assert.equal(h.wire.length,1);assert.equal(h.wire[0].body.requestId,'original-weight');assert.equal(h.controller.getSnapshot().status,'unknown');
  assert.equal((await h.journal.read(identity)).original.requestId,'original-weight');assert.equal(h.controller.getSnapshot().draft.weight,'55.7');
 });
});
test('recovered known ACK settles through the exact whole view but cannot dispatch a successor or overwrite newer intention',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'original-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);
  await h.lane.persistence.saveIntent({identity,intent:{intentId:'latest',revision:2,raw:{...raw,weight:'55.7'}}});await restore(h);
  const v=structuredClone(h.getView());advance(v,2);h.setView(v);h.setResult(ack(p,2));await h.controller.queryPending();
  assert.equal(h.wire.length,1);assert.ok(h.wire[0].url.endsWith('/query'));assert.equal((await h.journal.read(identity)).original,null);
  assert.equal((await h.journal.readOperation(p)).phase,'settled');assert.equal(h.controller.getSnapshot().draft.weight,'55.7');assert.equal(h.controller.getSnapshot().canRecord,false);
  assert.equal(await h.journal.readNextSeq(identity.workId,{requireExisting:true}),2);
 });
});
test('stored known result awaits readonly view recovery and is never queried again or sent again',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'known-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,ack(p,2));
  await restore(h);assert.equal(h.wire.length,0);await assert.rejects(h.controller.queryPending());
  const v=structuredClone(h.getView());advance(v,2);h.setView(v);await h.controller.refresh();
  assert.equal(h.wire.length,0);assert.equal((await h.journal.readOperation(p)).phase,'settled');assert.equal((await h.journal.read(identity)).original,null);
  assert.equal(h.controller.getSnapshot().canRecord,false);
 });
});
test('snapshot creation marker from another writer cannot substitute for original append history',async()=>{
 await harness(async h=>{await h.seedSettled();const v=structuredClone(h.getView());v.kernel.result.state.lines[identity.lineId].readings[identity.readingId].createdByRequestId='foreign-append';h.setView(v);
  await assert.rejects(restore(h));assert.equal(h.wire.length,0);assert.equal(h.controller.getSnapshot().canEdit,false);assert.equal(h.controller.getSnapshot().draft.weight,'55.6');
 });
});
test('late restoration after invalidation cannot publish another qualification draft or expose private binding',async()=>{
 await harness(async h=>{await h.seedSettled();let release;const gate=new Promise(r=>{release=r;}),entered=[];
  const j={...h.journal,async readReadingRecovery(...args){const r=await h.journal.readReadingRecovery(...args);entered.push(r);await gate;return r;}};
  assert.equal(typeof h.controller.restore,'function');const result=h.controller.restore({journal:j,identity});while(!entered.length)await new Promise(r=>setImmediate(r));
  h.controller.invalidate();release();await assert.rejects(result);assert.equal(h.controller.getSnapshot().status,'inactive');assert.equal(h.controller.getSnapshot().lineId,null);
  assert.equal(JSON.stringify(h.controller.getSnapshot()).includes('synthetic-original-private-key'),false);assert.equal(h.wire.length,0);
 });
});
test('known ACK with a failed first whole-view read retries only the pending view settlement',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'known-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,ack(p,2));
  await restore(h);await assert.rejects(h.controller.refresh());assert.equal((await h.journal.read(identity)).original.requestId,'known-weight');
  const v=structuredClone(h.getView());advance(v,2);h.setView(v);await h.controller.refresh();
  assert.equal((await h.journal.read(identity)).original,null);assert.equal(h.wire.length,0);assert.equal(h.controller.getSnapshot().canEdit,false);
 });
});
test('losing the original qualification after hydration forbids even the original FIELD query',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'original-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);
  await restore(h);h.disable();await assert.rejects(h.controller.queryPending());assert.equal(h.wire.length,0);assert.equal((await h.journal.read(identity)).original.requestId,'original-weight');
 });
});
test('first append outcome unknown is recovered on its original IDs and never appends or acquires again',async()=>{
 await harness(async h=>{await h.journal.create({...identity,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:{intentId:'original-append',revision:1,raw}});await h.lane.beforeDispatch(h.append);
  await restore(h);h.setResult(ack(h.append));await h.controller.queryPending();
  assert.equal(h.wire.length,1);assert.equal(h.wire[0].body.requestId,'original-append');assert.equal(h.controller.getSnapshot().lineId,'same-line');assert.equal((await h.journal.read(identity)).original,null);
  assert.equal(await h.journal.readNextSeq(identity.workId,{requireExisting:true}),1);assert.equal(h.controller.getSnapshot().canEdit,false);
 });
});
test('rejected recovered original is quarantined without query or view retries pretending to clear it',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'rejected-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);
  await restore(h);h.setResult({requestId:p.requestId,workId:identity.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',cursor:null,lineVersion:null,fence:null});
  await assert.rejects(h.controller.queryPending());await assert.rejects(h.controller.refresh());await assert.rejects(h.controller.resume());
  assert.equal((await h.journal.readOperation(p)).phase,'quarantined');assert.equal((await h.journal.read(identity)).original.requestId,p.requestId);assert.equal(h.wire.length,1);
 });
});
test('restoration captures stable identity before await instead of following a mutable caller object',async()=>{
 await harness(async h=>{await h.seedSettled();const mutable={...identity};let release;const gate=new Promise(r=>{release=r;});
  const j={...h.journal,async readReadingRecovery(ids){const cut=await h.journal.readReadingRecovery(ids);await gate;return cut;}};
  const result=h.controller.restore({journal:j,identity:mutable});await new Promise(r=>setImmediate(r));mutable.readingId='different-reading';release();await result;
  assert.equal(h.controller.getSnapshot().readingId,'same-reading');assert.equal(h.wire.length,0);
 });
});
test('a different parent work cannot adopt the restored stable reading or display its private draft',async()=>{
 await harness(async h=>{await h.seedSettled();const v=structuredClone(h.getView());v.workId=id(9);h.setView(v);
  await assert.rejects(restore(h));assert.equal(h.controller.getSnapshot().lineId,null);assert.equal(h.controller.getSnapshot().draft.weight,'');assert.equal(h.wire.length,0);
 });
});
test('restoration refuses a changed command even when its original request ID and digest are unchanged',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'original-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);
  const j={...h.journal,async readReadingRecovery(ids){const cut=await h.journal.readReadingRecovery(ids);cut.record.original.command.payload.value='88';return cut;}};
  await assert.rejects(h.controller.restore({journal:j,identity}),{code:'FIELD_RECOVERY_ORIGINAL_MISMATCH'});await assert.rejects(h.controller.queryPending());assert.equal(h.wire.length,0);
  assert.equal((await h.journal.read(identity)).original.command.payload.value,'55.6');assert.equal(h.controller.getSnapshot().draft.weight,'55.6');
 });
});
test('known original storage failure remains view-only recoverable, never queryable',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'known-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,ack(p,2));await restore(h);
  const v=structuredClone(h.getView());advance(v,2);h.setView(v);h.idb.setFault('commit','readwrite');await assert.rejects(h.controller.refresh());await assert.rejects(h.controller.queryPending());
  await h.controller.refresh();assert.equal((await h.journal.read(identity)).original,null);assert.equal(h.wire.length,0);
 });
});
test('query establishes the original ACK but a stale view leaves only readonly settlement retry, not another query',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await h.client.prepare('line',{...identity,requestId:'original-weight',epoch:1,expectedVersion:1,fence:1,clientSeq:1,type:'inputChanged',payload:{field:'weight',value:'55.6'}});await h.lane.beforeDispatch(p);await restore(h);h.setResult(ack(p,2));
  await assert.rejects(h.controller.queryPending());assert.equal(h.controller.getSnapshot().status,'blocked');await assert.rejects(h.controller.queryPending());
  const v=structuredClone(h.getView());advance(v,2);h.setView(v);await h.controller.refresh();
  assert.equal((await h.journal.read(identity)).original,null);assert.equal(h.wire.length,1);assert.equal(h.controller.getSnapshot().canEdit,false);
 });
});
test('settled immutable completion hydrates recorded status only after original source matches and never records or leases again',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await h.lane.persistence.settle(p,recordedView());h.setView(recordedView());
  await restore(h);assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.controller.getSnapshot().canEdit,false);assert.equal(h.controller.hasPending(),false);
  await assert.rejects(h.controller.completeReading());assert.equal(h.wire.length,0);assert.equal(h.preparations.length,0);assert.equal(await h.journal.readNextSeq(identity.workId,{requireExisting:true}),2);
  const history=await h.journal.readOperation(p);assert.equal(history.view.kernel.result.state.lines[identity.lineId].readings[identity.readingId].recorded.value,53.6);assert.equal(history.result.recordedSources[0].grossDecimal,'55.6');assert.equal(history.result.recordedSources[0].deductionDecimal,'2');
 });
});
test('unknown immutable completion queries only original producer and settles original source, without another producer or lease',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await restore(h);
  assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.wire.length,0);await h.controller.queryPending();assert.equal(h.controller.getSnapshot().status,'unknown');
  h.setView(recordedView());h.setResult(producerAck(p));await h.controller.queryPending();assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal((await h.journal.read(identity)).original,null);
  assert.equal(h.wire.length,2);assert.ok(h.wire.every(w=>w.url.endsWith('/business-query')&&w.body.requestId==='original-complete'));assert.equal(h.controller.getSnapshot().canEdit,false);assert.equal(await h.journal.readNextSeq(identity.workId,{requireExisting:true}),2);
 });
});
test('known immutable completion waits for original whole-source read and settles without querying again',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await restore(h);
  await assert.rejects(h.controller.queryPending());await assert.rejects(h.controller.refresh());h.setView(recordedView());await h.controller.refresh();
  assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal((await h.journal.read(identity)).original,null);assert.equal(h.wire.length,0);
 });
});
test('a changed source master cannot masquerade as the original settled completion; readonly refresh preserves the source proof',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await h.lane.persistence.settle(p,recordedView());
  const wrong=recordedView();wrong.readingSources[0].recordedSource.masterRevision='e'.repeat(64);h.setView(wrong);await assert.rejects(restore(h));assert.notEqual(h.controller.getSnapshot().status,'recorded');
  await assert.rejects(h.controller.refresh());h.setView(recordedView());await h.controller.refresh();assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.wire.length,0);
 });
});
test('settled completion cannot claim recorded from another source epoch or a non-authoritative source label',async()=>{
 for(const mutate of [v=>{v.readingSources[0].recordedSource.sourceEpoch=2;},v=>{v.readingSources[0].sourceStatus='UNRECORDED';}])await harness(async h=>{
  await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await h.lane.persistence.settle(p,recordedView());
  const wrong=recordedView();mutate(wrong);h.setView(wrong);await assert.rejects(restore(h));assert.notEqual(h.controller.getSnapshot().status,'recorded');assert.equal(h.wire.length,0);
 });
});

// A correction is one more producer request on a recorded reading; if its answer is lost across a reload it is recovered
// query-only and, once answered, settles against the corrected whole view.
const correctInputs={itemId:'7',unitCode:'kg',weight:'60',deductionWeight:'2'};
const correctOriginal=h=>h.client.prepare('producer',{...identity,requestId:'original-correct',epoch:1,expectedVersion:2,fence:1,clientSeq:2,type:'correctReading',
 payload:{inputs:correctInputs,reason:null,masterRevision,target:null,pendingContext:null}});
function correctedView(){
 const v=recordedView();advance(v,3);v.kernel.result.state.lines[identity.lineId].readings[identity.readingId].inputs={...correctInputs};
 v.fieldState.sourceStates[0].latestSourceVersion=3;
 Object.assign(v.readingSources[0].recordedSource,{sourceVersion:3,sourceLineVersion:3,grossDecimal:'60',deductionDecimal:'2'});
 v.kernel.result.state.lines[identity.lineId].readings[identity.readingId].recorded.value=58;return v;
}
function correctAck(p){return {action:'correctReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:3},affectedLines:[{lineId:identity.lineId,lineVersion:3,fence:1}],recordedSources:[{readingId:identity.readingId,sourceVersion:3,grossDecimal:'60',deductionDecimal:'2',unitCode:'kg'}],tombstones:null,fieldState:correctedView().fieldState};}
async function seedRecorded(h){
 await h.seedSettled();const c=await complete(h);await h.lane.beforeDispatch(c);await h.lane.persistence.markResolved(c,producerAck(c));await h.lane.persistence.settle(c,recordedView());h.setView(recordedView());
}
test('a correction whose answer was lost is recovered query-only after a reload and settles against the corrected view',async()=>{
 await harness(async h=>{
  await seedRecorded(h);const p=await correctOriginal(h);await h.lane.beforeDispatch(p);
  await restore(h);
  assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.wire.length,0,'recovery sends nothing');
  h.setView(correctedView());h.setResult(correctAck(p));await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status,'recorded');
  assert.equal(h.controller.getSnapshot().draft.weight,'60');
  const row=await h.journal.read(identity);assert.equal(row.original,null);assert.equal(row.acceptedRaw.weight,'60');
  assert.ok(h.wire.every(w=>w.url.endsWith('/business-query')&&w.body.requestId==='original-correct'),'only the original request was asked about');
 });
});
test('a correction that was settled before the reload hydrates as recorded with the corrected values',async()=>{
 await harness(async h=>{
  await seedRecorded(h);const p=await correctOriginal(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,correctAck(p));await h.lane.persistence.settle(p,correctedView());
  h.setView(correctedView());await restore(h);
  assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.controller.getSnapshot().draft.weight,'60');assert.equal(h.wire.length,0);
 });
});
test('a lease taken on a recorded reading (the first step of a correction) settles in the journal against the recorded view',async()=>{
 await harness(async h=>{
  await seedRecorded(h);
  const lease=await h.client.prepare('lease',{requestId:'correction-lease',workId:identity.workId,epoch:1,lineId:identity.lineId,expectedVersion:2,fence:1,clientSeq:2,action:'acquire'});
  await h.lane.beforeDispatch(lease);
  const v=recordedView();advance(v,3);v.fieldState.sourceStates[0].rawLineVersion=2;v.readingSources[0].currentLineVersion=2;v.kernel.result.state.lines[identity.lineId].version=2;
  const ack={requestId:lease.requestId,workId:identity.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:1,seq:3},lineVersion:2,fence:1,lease:{held:true,holderRef:'現場',expiresAtMs:1}};
  await h.lane.persistence.markResolved(lease,ack);
  await h.lane.persistence.settle(lease,v);
  const row=await h.journal.read(identity);assert.equal(row.original,null,'settled');
 });
});

// T10 P2-d: a reading this terminal recorded is still its own after a reload — the restored (settled, recorded) row can be corrected.
test('a restored recorded reading can begin a correction (it is this terminal\'s settled reading), an unsettled restored one cannot',async()=>{
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await h.lane.persistence.settle(p,recordedView());h.setView(recordedView());
  await restore(h);assert.equal(h.controller.getSnapshot().status,'recorded');
  await h.controller.beginCorrection();
  const s=h.controller.getSnapshot();assert.equal(s.status,'ready');assert.equal(s.correcting,true);assert.equal(s.draft.weight,recordedView().kernel.result.state.lines[identity.lineId].readings[identity.readingId].inputs.weight);
 });
 await harness(async h=>{await h.seedSettled();await restore(h);
  assert.notEqual(h.controller.getSnapshot().status,'recorded');
  await assert.rejects(h.controller.beginCorrection(),'an unrecorded restored draft is not correctable');
 });
});


test('full-capable client restores a legacy unknown original byte-for-byte without initializing new measurement keys',async()=>{
 await harness(async h=>{
  await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);
  const original=structuredClone((await h.journal.read(identity)).original);
  await restore(h);assert.deepEqual(h.controller.getSnapshot().draft,raw);
  await h.controller.queryPending();
  assert.deepEqual((await h.journal.read(identity)).original,original);
  assert.deepEqual(h.controller.getSnapshot().draft,raw);
  assert.equal(h.wire.length,1);assert.ok(h.wire[0].url.endsWith('/business-query'));
  assert.equal(h.wire[0].body.requestId,p.requestId);assert.equal(h.preparations.length,1);
 },true);
});

// A P3 (2026-10-13): the automatic fixed deduction is held in memory only. After a reload the recorded 2 kg equal to the item's
// fixed deduction is still the automatic one (PC keeps autoWeightDeduction in its draft): changing the item in a correction replaces it.
test('after a reload a recorded deduction equal to the item\'s fixed deduction is replaced when a correction changes the item',async()=>{
 const item=(productId,fixed)=>({productId,name:'合成',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:fixed,masterRevision:'d'.repeat(64)});
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await h.lane.persistence.settle(p,recordedView());h.setView(recordedView());
  await restore(h);await h.controller.beginCorrection(item('7','2'));
  assert.equal(h.controller.getSnapshot().draft.deductionWeight,'2');
  await h.controller.selectProduct(item('8',null));
  assert.equal(h.controller.getSnapshot().draft.deductionWeight,'0');
 });
 await harness(async h=>{await h.seedSettled();const p=await complete(h);await h.lane.beforeDispatch(p);await h.lane.persistence.markResolved(p,producerAck(p));await h.lane.persistence.settle(p,recordedView());h.setView(recordedView());
  await restore(h);await h.controller.beginCorrection(item('7','5'));
  await h.controller.selectProduct(item('8',null));
  assert.equal(h.controller.getSnapshot().draft.deductionWeight,'2','a recorded deduction that is not the fixed one was typed: kept');
 });
});
