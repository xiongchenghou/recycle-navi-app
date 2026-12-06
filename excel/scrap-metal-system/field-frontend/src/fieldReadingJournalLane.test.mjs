import test from 'node:test';
import assert from 'node:assert/strict';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const identity={workId:'55555555-5555-4555-8555-555555555555',lineId:'line-A',readingId:'reading-A'};
const blank={itemId:'',unitCode:'',weight:'',deductionWeight:''};
const raw={itemId:'7',unitCode:'kg',weight:'55.6',deductionWeight:'2'};
const prepared={requestKind:'line',requestId:'append-original',workId:identity.workId,digest:'a'.repeat(64),command:{requestId:'append-original',...identity,epoch:1,expectedVersion:null,fence:null,clientSeq:0,type:'appendReading',payload:{inputs:raw,source:'small',createLine:true}}};
const ack={requestId:prepared.requestId,workId:identity.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:1,seq:1},lineVersion:1,fence:1};
function view(){return {workId:identity.workId,atCursor:{epoch:1,seq:1},kernel:{wireVersion:'sw-wire/1',kind:'snapshot',result:{workId:identity.workId,cursor:{epoch:1,seq:1},state:{workId:identity.workId,epoch:1,seq:1,lifecycle:'open',lines:{'line-A':{lineId:'line-A',version:1,fence:1,readings:{'reading-A':{inputs:raw,recorded:null,createdByRequestId:'append-original'}}}},deletedLineIds:[],deletedReadingIds:[]},summary:{workId:identity.workId,callDate:'2026-10-05',callNumber:1,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:1,seq:1},leases:[{lineId:'line-A',held:false,holderRef:null,expiresAtMs:null}],leaseAsOfMs:0}},fieldState:{fieldPart:{status:'weighing',version:1,changedAtCursor:{epoch:1,seq:1}},sourceStates:[{lineId:'line-A',rawLineVersion:1,latestSourceVersion:null,rawDirty:true,pendingContext:null,coreGate:'UNADOPTED'}]},readingSources:[{lineId:'line-A',readingId:'reading-A',currentLineVersion:1,sourceStatus:'UNRECORDED',recordedSource:null}]};}
const intent=(revision,weight)=>({identity,intent:{intentId:`intent-${revision}`,revision,raw:{...raw,weight}}});
test('first durable intent captures immutable original work epoch before any dispatch and keeps it across later keys',async()=>{
 await harness(async({journal,lane})=>{
  await lane.persistence.saveIntent({...intent(1,'12.'),creationEpoch:1});
  await lane.persistence.saveIntent(intent(2,''));
  const row=await journal.read(identity);
  assert.equal(row.schema,'field-journal/2');assert.equal(row.creationEpoch,1);
  assert.equal(row.latestIntent.raw.weight,'');assert.equal(row.original,null);
  const discovery=await journal.readReadingRecovery(identity);
  assert.equal(discovery.record.creationEpoch,1);assert.equal(discovery.nextClientSeq,null);
  const wrong={...prepared,command:{...prepared.command,epoch:2}};
  await assert.rejects(lane.beforeDispatch(wrong),{code:'FIELD_JOURNAL_EPOCH_CONFLICT'});
  assert.equal((await journal.read(identity)).original,null);
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  await lane.beforeDispatch(prepared);assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
 });
});
test('creation epoch cannot be replaced by a later intent or added to a legacy row',async()=>{
 for(const anchored of [true,false])await harness(async({journal,lane})=>{
  await lane.persistence.saveIntent({...intent(1,'12.'),...(anchored?{creationEpoch:1}:{})});
  await assert.rejects(lane.persistence.saveIntent({...intent(2,'99'),creationEpoch:2}),{code:'FIELD_JOURNAL_EPOCH_CONFLICT'});
  const row=await journal.read(identity);assert.equal(row.latestIntent.raw.weight,'12.');
  assert.equal(row.creationEpoch,anchored?1:undefined);assert.equal(row.original,null);
 });
});
test('anchored recovery rejects a stored epoch contradicting settled original append history',async()=>{
 await harness(async({journal,lane,idb})=>{
  await lane.persistence.saveIntent({...intent(1,'55.6'),creationEpoch:1});
  await lane.beforeDispatch(prepared);await lane.persistence.markResolved(prepared,ack);await lane.persistence.settle(prepared,view());
  const [key,row]=[...idb.stores.get('readings')][0];idb.stores.get('readings').set(key,{...row,creationEpoch:2});
  await assert.rejects(journal.readReadingRecovery(identity),{code:'FIELD_JOURNAL_CORRUPT'});
  await assert.rejects(journal.readWorkRecovery(identity.workId),{code:'FIELD_JOURNAL_CORRUPT'});
  assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
 });
});
test('invalid creation anchors never seed a row or evaluate an epoch accessor',async()=>{
 for(const creationEpoch of [-1,-0,1.5,null,'1',Number.MAX_SAFE_INTEGER+1])await harness(async({journal,lane})=>{
  await assert.rejects(lane.persistence.saveIntent({...intent(1,'12.'),creationEpoch}));assert.equal(await journal.read(identity),null);
 });
 await harness(async({journal,lane})=>{
  let reads=0;const value=intent(1,'12.');Object.defineProperty(value,'creationEpoch',{enumerable:true,get(){reads++;return 1;}});
  await assert.rejects(lane.persistence.saveIntent(value));assert.equal(reads,0);assert.equal(await journal.read(identity),null);
 });
});
async function factory(){
 const module=await import('./fieldReadingJournalLane.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e;});
 assert.equal(typeof module.createFieldReadingJournalLane,'function','missing serialized reading journal lane');return module.createFieldReadingJournalLane;
}
async function harness(fn){
 const create=await factory(),idb=makeIdbDouble();let active=true;
 const journal=await openFieldRecoveryJournal({indexedDB:idb,keyRange:idb.keyRange,owner:{binding,assertActive(){if(!active)throw Error('owner expired');}}});
 const lane=create({journal,identity,canUse:()=>active});
 try{await fn({journal,lane,idb,disable(){active=false;}});}finally{journal.close();}
}

// Without one lane queue, simultaneous read/CAS operations all see the old
// revision and lose a key or fail settlement. This exercises the real journal.
test('overlapping keys, known ACK and whole-view settle commit in order without a stale CAS',async()=>{
 await harness(async({journal,lane})=>{
  await lane.persistence.saveIntent(intent(1,'55.6'));await lane.beforeDispatch(prepared);
  await Promise.all([lane.persistence.saveIntent(intent(2,'55.7')),lane.persistence.markResolved(prepared,ack),lane.persistence.saveIntent(intent(3,'12.')),lane.persistence.settle(prepared,view()),lane.persistence.saveIntent(intent(4,''))]);
  const row=await journal.read(identity);
  assert.equal(row.acceptedRaw.weight,'55.6');assert.equal(row.latestIntent.raw.weight,'');assert.equal(row.latestIntent.revision,4);assert.equal(row.original,null);assert.equal(row.revision,6);
  assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
  assert.equal((await journal.readOperation(prepared)).phase,'settled');
 });
});
test('a failed key save blocks the dispatch gate but still permits settlement of an already sent original',async()=>{
 await harness(async({journal,lane,idb})=>{
  await lane.persistence.saveIntent(intent(1,'55.6'));await lane.beforeDispatch(prepared);
  idb.setFault('quota','readwrite');await assert.rejects(lane.persistence.saveIntent(intent(2,'55.7')));
  await lane.persistence.markResolved(prepared,ack);await lane.persistence.settle(prepared,view());
  const next={...prepared,requestId:'next',command:{...prepared.command,requestId:'next',clientSeq:1}};
  await assert.rejects(lane.beforeDispatch(next),{code:'FIELD_READING_PERSISTENCE_FAILED'});
  assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
  assert.equal((await journal.readOperation(prepared)).phase,'settled');assert.equal((await journal.read(identity)).latestIntent.raw.weight,'55.6');
 });
});
test('dispatch gate never invents an empty row when the stable intent has not been durably stored',async()=>{
 await harness(async({journal,lane})=>{
  await assert.rejects(lane.beforeDispatch(prepared));assert.equal(await journal.read(identity),null);
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
 });
});
test('a failed settlement retains the original and can retry readonly settlement without recommitting or consuming seq',async()=>{
 await harness(async({journal,lane,idb})=>{
  await lane.persistence.saveIntent(intent(1,'55.6'));await lane.beforeDispatch(prepared);await lane.persistence.markResolved(prepared,ack);
  idb.setFault('commit','readwrite');await assert.rejects(lane.persistence.settle(prepared,view()));
  assert.equal((await journal.read(identity)).original.requestId,'append-original');
  await lane.persistence.settle(prepared,view());assert.equal((await journal.read(identity)).original,null);
  assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
 });
});
test('queued calls capture values before waiting and reject another work or reading without seeding it',async()=>{
 await harness(async({journal,lane})=>{
  const value=intent(1,'12.'),save=lane.persistence.saveIntent(value);value.intent.raw.weight='changed-after-call';await save;
  assert.equal((await journal.read(identity)).latestIntent.raw.weight,'12.');
  const foreign={...identity,readingId:'reading-B'};
  await assert.rejects(lane.persistence.saveIntent({...intent(2,'99'),identity:foreign}));
  assert.equal(await journal.read(foreign),null);assert.equal((await journal.read(identity)).latestIntent.raw.weight,'12.');
 });
});
test('accessors and credential extras are rejected before executing getters or creating a row',async()=>{
 await harness(async({journal,lane})=>{
  let calls=0;const value=intent(1,'12.');Object.defineProperty(value.intent.raw,'weight',{enumerable:true,get(){calls++;return '12.';}});
  await assert.rejects(lane.persistence.saveIntent(value));
  await assert.rejects(lane.persistence.saveIntent({...intent(1,'12.'),clientSessionKey:'synthetic-private'}));
  assert.equal(calls,0);assert.equal(await journal.read(identity),null);
 });
});
test('malformed first intent cannot seed a blank row before its exact raw shape is validated',async()=>{
 await harness(async({journal,lane})=>{
  for(const change of [v=>{v.intent.clientSessionKey='synthetic-private';},v=>{v.intent.raw.weight=null;},v=>{v.intent.raw.extra='secret';},v=>{v.intent.revision=1.5;},v=>{v.intent.intentId='';}]){
   const value=intent(1,'12.');change(value);await assert.rejects(lane.persistence.saveIntent(value));assert.equal(await journal.read(identity),null);
  }
 });
});
test('loss of the original owner makes queued mutations fail closed instead of writing a late key',async()=>{
 await harness(async({lane,disable,idb})=>{
  await lane.persistence.saveIntent(intent(1,'12.'));const before=structuredClone([...idb.stores.get('readings').values()]);
  const saving=lane.persistence.saveIntent(intent(2,'99'));disable();await assert.rejects(saving);
  assert.deepEqual([...idb.stores.get('readings').values()],before);
 });
});
test('an existing lane preserves accepted raw, existing intent revision and shared seq instead of reseeding on reopen',async()=>{
 await harness(async({journal,lane})=>{
  await journal.create({...identity,acceptedRaw:raw,latestIntent:{intentId:'old',revision:8,raw:{...raw,weight:'55.7'}}});
  await lane.persistence.saveIntent(intent(9,'12.'));const row=await journal.read(identity);
  assert.deepEqual(row.acceptedRaw,raw);assert.equal(row.latestIntent.revision,9);assert.equal(row.latestIntent.raw.weight,'12.');
  await assert.rejects(lane.persistence.saveIntent(intent(1,'0')));assert.deepEqual((await journal.read(identity)).acceptedRaw,raw);
 });
});

test('a pinned dispatch revision cannot silently adopt an intervening durable intention or consume a sequence',async()=>{
 await harness(async({journal,lane})=>{
  await lane.persistence.saveIntent(intent(1,'55.6'));const row=await journal.read(identity);
  await lane.persistence.saveIntent(intent(2,'55.7'));
  await assert.rejects(lane.beforeDispatch(prepared,row.revision),{code:'FIELD_READING_RECOVERY_REQUIRED'});
  const latest=await journal.read(identity);assert.equal(latest.original,null);assert.equal(latest.latestIntent.raw.weight,'55.7');
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
 });
});
test('an exact initial pinned revision zero is valid but malformed revision pins cannot reach the durable commit',async()=>{
 await harness(async({journal,lane})=>{
  await lane.persistence.saveIntent(intent(1,'55.6'));assert.equal((await journal.read(identity)).revision,0);
  for(const pin of [-1,-0,NaN,1.5,'0',null])await assert.rejects(lane.beforeDispatch(prepared,pin));
  assert.equal((await journal.read(identity)).original,null);await lane.beforeDispatch(prepared,0);
  assert.equal((await journal.read(identity)).original.requestId,prepared.requestId);assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
 });
});
