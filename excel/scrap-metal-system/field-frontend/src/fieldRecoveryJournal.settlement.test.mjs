import test from 'node:test';
import assert from 'node:assert/strict';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const identity={workId:'55555555-5555-4555-8555-555555555555',lineId:'line-A',readingId:'reading-A'};
const raw={itemId:'7',unitCode:'kg',weight:'55.',deductionWeight:'2'};
const prepared={requestKind:'line',requestId:'weight-original',workId:identity.workId,digest:'a'.repeat(64),command:{requestId:'weight-original',...identity,epoch:1,expectedVersion:2,fence:1,clientSeq:0,type:'inputChanged',payload:{field:'weight',value:'55.6'}}};
const ack={requestId:prepared.requestId,workId:identity.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:1,seq:3},lineVersion:3,fence:1};
function view(){return {workId:identity.workId,atCursor:{epoch:1,seq:3},kernel:{wireVersion:'sw-wire/1',kind:'snapshot',result:{workId:identity.workId,cursor:{epoch:1,seq:3},state:{workId:identity.workId,epoch:1,seq:3,lifecycle:'open',lines:{'line-A':{lineId:'line-A',version:3,fence:1,readings:{'reading-A':{inputs:{...raw,weight:'55.6'},recorded:null,createdByRequestId:'append-original'}}}},deletedLineIds:[],deletedReadingIds:[]},summary:{workId:identity.workId,callDate:'2026-10-05',callNumber:1,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:1,seq:3},leases:[{lineId:'line-A',held:false,holderRef:null,expiresAtMs:null}],leaseAsOfMs:0}},fieldState:{fieldPart:{status:'weighing',version:1,changedAtCursor:{epoch:1,seq:1}},sourceStates:[{lineId:'line-A',rawLineVersion:3,latestSourceVersion:null,rawDirty:true,pendingContext:null,coreGate:'UNADOPTED'}]},readingSources:[{lineId:'line-A',readingId:'reading-A',currentLineVersion:3,sourceStatus:'UNRECORDED',recordedSource:null}]};}
async function harness(fn,idb=makeIdbDouble()){
 const journal=await openFieldRecoveryJournal({indexedDB:idb,keyRange:idb.keyRange,owner:{binding,assertActive(){}}});
 try{return await fn(journal,idb);}finally{journal.close();}
}
async function seed(journal){await journal.create({...identity,acceptedRaw:raw,latestIntent:null});await journal.commitPrepared({identity,expectedRevision:0,prepared},()=>{});}
const resolved=journal=>journal.markResolved({identity,expectedRevision:1,prepared,result:ack});
const settle=(journal,v=view(),revision=2)=>journal.settle({identity,expectedRevision:revision,prepared,view:v});

test('known ACK survives reopen without clearing the original; only verified whole view settles it',async()=>{
 const idb=makeIdbDouble();await harness(async journal=>{await seed(journal);await resolved(journal);},idb);
 await harness(async journal=>{
  assert.equal((await journal.read(identity)).original.requestId,'weight-original');
  assert.equal((await journal.readOperation(prepared)).phase,'resolved-awaiting-view');
  await settle(journal);
  const row=await journal.read(identity);assert.equal(row.original,null);assert.equal(row.acceptedRaw.weight,'55.6');
  assert.equal(await journal.readNextSeq(identity.workId),1);
  const operation=await journal.readOperation(prepared);assert.equal(operation.phase,'settled');assert.equal(operation.view.atCursor.seq,3);
 },idb);
});
test('settle advances accepted raw but retains a newer per-key local intent unchanged',async()=>{
 await harness(async journal=>{
  await seed(journal);await resolved(journal);
  await journal.saveIntent({identity,expectedRevision:2,intent:{intentId:'new-intent',revision:1,raw:{...raw,weight:'55.7'}}});
  await settle(journal,view(),3);const row=await journal.read(identity);
  assert.equal(row.acceptedRaw.weight,'55.6');assert.equal(row.latestIntent.raw.weight,'55.7');
 });
});
test('unknown is never marked resolved or settled, including a newer whole view',async()=>{
 await harness(async journal=>{await seed(journal);
  await assert.rejects(journal.markResolved({identity,expectedRevision:1,prepared,result:{...ack,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null}}));
  await assert.rejects(settle(journal));assert.equal((await journal.read(identity)).original.requestId,'weight-original');
  assert.equal(await journal.readOperation(prepared),null);
 });
});
test('known rejection stays quarantined rather than being cleared by a plausible snapshot',async()=>{
 await harness(async journal=>{await seed(journal);
  await journal.markResolved({identity,expectedRevision:1,prepared,result:{...ack,outcome:'rejected',reasonCode:'VERSION_CONFLICT',cursor:null,lineVersion:null,fence:null}});
  assert.equal((await journal.readOperation(prepared)).phase,'quarantined');await assert.rejects(settle(journal));
  assert.equal((await journal.read(identity)).original.requestId,'weight-original');
 });
});
test('full immutable command equality is required even when digest and request ID are unchanged',async()=>{
 await harness(async journal=>{await seed(journal);const changed=structuredClone(prepared);changed.command.payload.value='99';
  await assert.rejects(journal.markResolved({identity,expectedRevision:1,prepared:changed,result:ack}));
  await resolved(journal);await assert.rejects(journal.settle({identity,expectedRevision:2,prepared:changed,view:view()}));
  assert.equal((await journal.read(identity)).original.command.payload.value,'55.6');
 });
});
test('wrong work, raw, epoch, stale cut, line CAS and source state cannot settle',async()=>{
 const mutations=[v=>{v.workId='66666666-6666-4666-8666-666666666666';},v=>{v.kernel.result.state.lines['line-A'].readings['reading-A'].inputs.weight='55.7';},v=>{v.atCursor.epoch=2;},v=>{v.atCursor.seq=2;},v=>{v.kernel.result.state.lines['line-A'].fence=0;},v=>{v.readingSources[0].sourceStatus='UNAVAILABLE';}];
 for(const mutate of mutations)await harness(async journal=>{await seed(journal);await resolved(journal);const v=view();mutate(v);await assert.rejects(settle(journal,v));assert.equal((await journal.read(identity)).original.requestId,'weight-original');});
});
for(const stage of ['resolved','settled'])for(const fault of ['quota','commit'])test(`${stage} ${fault} failure cannot advance row or history`,async()=>{
 await harness(async(journal,idb)=>{await seed(journal);if(stage==='settled')await resolved(journal);
  const before=await journal.read(identity);idb.setFault(fault);await assert.rejects(stage==='settled'?settle(journal):resolved(journal));
  assert.deepEqual(await journal.read(identity),before);assert.equal(await journal.readNextSeq(identity.workId),1);
  assert.equal((await journal.readOperation(prepared))?.phase??null,stage==='settled'?'resolved-awaiting-view':null);
 });
});
test('next operation uses the durable high water and cannot overwrite settled history with a reused key',async()=>{
 await harness(async journal=>{await seed(journal);await resolved(journal);await settle(journal);
  const row=await journal.read(identity),reused=structuredClone(prepared);reused.command.clientSeq=1;
  let writes=0;await assert.rejects(journal.commitPrepared({identity,expectedRevision:row.revision,prepared:reused},()=>{writes++;}));
  const next=structuredClone(reused);next.requestId=next.command.requestId='next-weight';next.command.expectedVersion=3;
  await journal.commitPrepared({identity,expectedRevision:row.revision,prepared:next},()=>{writes++;});
  assert.equal(writes,1);assert.equal(await journal.readNextSeq(identity.workId),2);
  assert.equal((await journal.readOperation(prepared)).phase,'settled');
 });
});
test('result/view accessors and secret extras never execute or enter the journal',async()=>{
 await harness(async journal=>{await seed(journal);let getters=0;const result={...ack};Object.defineProperty(result,'outcome',{enumerable:true,get(){getters++;return 'accepted';}});
  await assert.rejects(journal.markResolved({identity,expectedRevision:1,prepared,result}));await resolved(journal);
  const v=view();Object.defineProperty(v.readingSources,'0',{enumerable:true,get(){getters++;return null;}});await assert.rejects(settle(journal,v));
  await assert.rejects(settle(journal,{...view(),clientSessionKey:'synthetic-private'}));assert.equal(getters,0);
 });
});
test('version-one unresolved rows and sequence survive the additive history-store upgrade',async()=>{
 const idb=makeIdbDouble();await new Promise(resolve=>{
  const req=idb.open('jinwa-field-journal-v1',1);req.onupgradeneeded=()=>{req.result.createObjectStore('readings');req.result.createObjectStore('sequences');};req.onsuccess=resolve;
 });
 const prefix=JSON.stringify(Object.values(binding));
 const legacy={schema:'field-journal/1',binding,...identity,acceptedRaw:raw,latestIntent:{intentId:'legacy-intent',revision:1,raw:{...raw,weight:'55.7'}},original:prepared,revision:2};
 idb.stores.get('readings').set(`${prefix}:${JSON.stringify(Object.values(identity))}`,legacy);
 idb.stores.get('sequences').set(`${prefix}:${identity.workId}`,{schema:'field-journal/1',binding,workId:identity.workId,nextClientSeq:1});
 await harness(async journal=>{
  assert.deepEqual(await journal.read(identity),legacy);assert.equal(await journal.readNextSeq(identity.workId),1);
  assert.equal(await journal.readOperation(prepared),null);await assert.rejects(settle(journal,view(),2));
 },idb);
});
test('append settles only its original creation marker and leaves later local weight alone',async()=>{
 await harness(async journal=>{
  const p={...prepared,requestId:'append-original',command:{...prepared.command,requestId:'append-original',expectedVersion:null,fence:null,type:'appendReading',payload:{inputs:{...raw,weight:'55.6'},source:'small',createLine:true}}};
  await journal.create({...identity,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:null});
  await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity,expectedRevision:1,prepared:p,result:{...ack,requestId:p.requestId}});
  const wrong=view();wrong.kernel.result.state.lines['line-A'].readings['reading-A'].createdByRequestId='foreign';
  await assert.rejects(journal.settle({identity,expectedRevision:2,prepared:p,view:wrong}));
  await journal.settle({identity,expectedRevision:2,prepared:p,view:view()});assert.equal((await journal.read(identity)).acceptedRaw.weight,'55.6');
 });
});
test('complete archives original decimal source and fractional recorded value; no deduction is recomputed',async()=>{
 await harness(async journal=>{
  const p={requestKind:'producer',requestId:'complete-original',workId:identity.workId,digest:'c'.repeat(64),command:{...prepared.command,requestId:'complete-original',type:'completeReading',payload:{masterRevision:'f'.repeat(64),pendingContext:null}}};
  const v=view(),inputs=v.kernel.result.state.lines['line-A'].readings['reading-A'].inputs;
  v.kernel.result.state.lines['line-A'].readings['reading-A'].recorded={readingId:identity.readingId,value:53.6,unitCode:'kg',source:'small'};
  v.fieldState.sourceStates[0].latestSourceVersion=3;v.fieldState.sourceStates[0].rawDirty=false;
  v.readingSources[0].sourceStatus='AUTHORITATIVE';v.readingSources[0].recordedSource={sourceVersion:3,sourceEpoch:1,sourceLineId:identity.lineId,sourceLineVersion:3,productId:'7',source:'small',unitCode:'kg',masterRevision:'f'.repeat(64),grossDecimal:'55.6',deductionDecimal:'2'};
  const r={action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:3},affectedLines:[{lineId:identity.lineId,lineVersion:3,fence:1}],recordedSources:[{readingId:identity.readingId,sourceVersion:3,grossDecimal:'55.6',deductionDecimal:'2',unitCode:'kg'}],tombstones:null,fieldState:v.fieldState};
  await journal.create({...identity,acceptedRaw:inputs,latestIntent:null});await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity,expectedRevision:1,prepared:p,result:r});
  const wrong=structuredClone(v);wrong.readingSources[0].recordedSource.masterRevision='e'.repeat(64);
  await assert.rejects(journal.settle({identity,expectedRevision:2,prepared:p,view:wrong}));
  await journal.settle({identity,expectedRevision:2,prepared:p,view:v});
  const op=await journal.readOperation(p);assert.equal(op.result.recordedSources[0].grossDecimal,'55.6');assert.equal(op.view.kernel.result.state.lines['line-A'].readings['reading-A'].recorded.value,53.6);
 });
});
test('品名なしの complete（裁定 141）: 記録元の productId null は入力の itemId "" と同じとみなして片付く',async()=>{
 await harness(async journal=>{
  const zero='0'.repeat(64);
  const p={requestKind:'producer',requestId:'complete-productless',workId:identity.workId,digest:'c'.repeat(64),command:{...prepared.command,requestId:'complete-productless',type:'completeReading',payload:{masterRevision:zero,pendingContext:null}}};
  const v=view(),inputs=v.kernel.result.state.lines['line-A'].readings['reading-A'].inputs;inputs.itemId='';inputs.unitCode='kg';
  v.kernel.result.state.lines['line-A'].readings['reading-A'].recorded={readingId:identity.readingId,value:53.6,unitCode:'kg',source:'small'};
  v.fieldState.sourceStates[0].latestSourceVersion=3;v.fieldState.sourceStates[0].rawDirty=false;
  v.readingSources[0].sourceStatus='AUTHORITATIVE';v.readingSources[0].recordedSource={sourceVersion:3,sourceEpoch:1,sourceLineId:identity.lineId,sourceLineVersion:3,productId:null,source:'small',unitCode:'kg',masterRevision:zero,grossDecimal:'55.6',deductionDecimal:'2'};
  const r={action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:3},affectedLines:[{lineId:identity.lineId,lineVersion:3,fence:1}],recordedSources:[{readingId:identity.readingId,sourceVersion:3,grossDecimal:'55.6',deductionDecimal:'2',unitCode:'kg'}],tombstones:null,fieldState:v.fieldState};
  await journal.create({...identity,acceptedRaw:inputs,latestIntent:null});await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity,expectedRevision:1,prepared:p,result:r});
  const wrong=structuredClone(v);wrong.readingSources[0].recordedSource.productId='7';   // 記録元に品目が付いていたら食い違い
  await assert.rejects(journal.settle({identity,expectedRevision:2,prepared:p,view:wrong}));
  await journal.settle({identity,expectedRevision:2,prepared:p,view:v});
  assert.equal((await journal.readOperation(p)).view.readingSources[0].recordedSource.productId,null);
 });
});
test('create-work settles the accepted work and original full vehicle data without guessing another arrival',async()=>{
 await harness(async journal=>{
  const ids={workId:null,lineId:null,readingId:null},p={requestKind:'createWork',requestId:'create-original',workId:null,digest:'d'.repeat(64),command:{requestId:'create-original',plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null}};
  await journal.create({...ids,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:null});await journal.commitPrepared({identity:ids,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity:ids,expectedRevision:1,prepared:p,result:{...ack,requestId:p.requestId,lineVersion:null,fence:null}});
  const wrong=view();wrong.kernel.result.summary.plate.number='1';await assert.rejects(journal.settle({identity:ids,expectedRevision:2,prepared:p,view:wrong}));
  await journal.settle({identity:ids,expectedRevision:2,prepared:p,view:view()});
  assert.equal((await journal.readOperation(p)).result.workId,identity.workId);assert.equal((await journal.read(ids)).original,null);
 });
});
const createIds={workId:null,lineId:null,readingId:null};
const createOriginal={requestKind:'createWork',requestId:'create-sequence-original',workId:null,digest:'f'.repeat(64),command:{requestId:'create-sequence-original',plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null}};
async function knownCreate(journal){
 await journal.create({...createIds,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:null});
 await journal.commitPrepared({identity:createIds,expectedRevision:0,prepared:createOriginal},()=>{});
 await journal.markResolved({identity:createIds,expectedRevision:1,prepared:createOriginal,result:{...ack,requestId:createOriginal.requestId,lineVersion:null,fence:null}});
}
const settleCreate=journal=>journal.settle({identity:createIds,expectedRevision:2,prepared:createOriginal,view:view()});
test('accepted original create settles and establishes its new private work sequence atomically, not from snapshot cursor',async()=>{
 await harness(async(journal,idb)=>{
  await knownCreate(journal);await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  idb.setFault('commit','readwrite');await assert.rejects(settleCreate(journal));
  assert.equal((await journal.read(createIds)).original.requestId,createOriginal.requestId);
  assert.equal((await journal.readOperation(createOriginal)).phase,'resolved-awaiting-view');
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  await settleCreate(journal);assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),0);
  assert.equal((await journal.read(createIds)).original,null);assert.equal((await journal.readOperation(createOriginal)).phase,'settled');
 });
});
test('create settlement cannot invent sequence zero over existing private reading data whose high-water is missing',async()=>{
 await harness(async journal=>{
  await knownCreate(journal);await journal.create({...identity,acceptedRaw:raw,latestIntent:null});
  await assert.rejects(settleCreate(journal),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  assert.equal((await journal.read(createIds)).original.requestId,createOriginal.requestId);
  assert.equal((await journal.readOperation(createOriginal)).phase,'resolved-awaiting-view');
 });
});
test('create settlement preserves the existing original work high-water instead of resetting it',async()=>{
 await harness(async journal=>{
  await seed(journal);await knownCreate(journal);await settleCreate(journal);
  assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
  assert.equal((await journal.read(identity)).original.requestId,prepared.requestId);
 });
});
test('a different create key cannot repair missing high-water for an already archived created work',async()=>{
 await harness(async(journal,idb)=>{
  await knownCreate(journal);await settleCreate(journal);idb.stores.get('sequences').clear();
  const p={...createOriginal,requestId:'later-create-key',command:{...createOriginal.command,requestId:'later-create-key'}};
  await journal.commitPrepared({identity:createIds,expectedRevision:3,prepared:p},()=>{});
  await journal.markResolved({identity:createIds,expectedRevision:4,prepared:p,result:{...ack,requestId:p.requestId,lineVersion:null,fence:null}});
  await assert.rejects(journal.settle({identity:createIds,expectedRevision:5,prepared:p,view:view()}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  assert.equal((await journal.read(createIds)).original.requestId,p.requestId);
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  assert.equal((await journal.readOperation(createOriginal)).phase,'settled');
 });
});
test('confirmed removal needs the original tombstone and archives raw history rather than deleting it',async()=>{
 await harness(async journal=>{
  const p={requestKind:'producer',requestId:'remove-original',workId:identity.workId,digest:'e'.repeat(64),command:{...prepared.command,requestId:'remove-original',type:'removeReading',payload:{reason:'mistake',pendingContext:null}}};
  const v=view();delete v.kernel.result.state.lines['line-A'].readings['reading-A'];v.kernel.result.state.deletedReadingIds=['reading-A'];v.readingSources=[];
  const r={action:'removeReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:3},affectedLines:[{lineId:identity.lineId,lineVersion:3,fence:1}],recordedSources:[],tombstones:{lineId:null,readingId:identity.readingId,removedReadingsCount:1},fieldState:v.fieldState};
  await journal.create({...identity,acceptedRaw:raw,latestIntent:null});await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});await journal.markResolved({identity,expectedRevision:1,prepared:p,result:r});
  const wrong=structuredClone(v);wrong.kernel.result.state.deletedReadingIds=[];await assert.rejects(journal.settle({identity,expectedRevision:2,prepared:p,view:wrong}));
  await journal.settle({identity,expectedRevision:2,prepared:p,view:v});assert.deepEqual((await journal.read(identity)).acceptedRaw,raw);
  assert.equal((await journal.readOperation(p)).prepared.command.type,'removeReading');
 });
});

// "Send to office" (markFieldPartCompleted) is a work-level request: it names no line or reading. Its journal row lives under
// the reserved work-level identity so it takes the work's client sequence like every other request.
const workIds={workId:identity.workId,lineId:'__work__',readingId:'__work__'};
const markCommand=(over={})=>({requestId:'mark-original',workId:identity.workId,epoch:1,expectedWorkSeq:3,clientSeq:0,type:'markFieldPartCompleted',payload:{pendingContext:null},...over});
const markPrepared=(over={})=>({requestKind:'producer',requestId:'mark-original',workId:identity.workId,digest:'f'.repeat(64),command:markCommand(over)});
function completeView(status='complete'){const v=view();v.fieldState.fieldPart={status,version:2,changedAtCursor:{epoch:1,seq:4}};v.atCursor={epoch:1,seq:4};v.kernel.result.cursor={epoch:1,seq:4};v.kernel.result.state.seq=4;v.kernel.result.summary.seq=4;return v;}
const markAck=(p,v)=>({action:'markFieldPartCompleted',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:4},affectedLines:[],recordedSources:[],tombstones:null,fieldState:v.fieldState});

test('a work-level mark takes the work sequence under the reserved identity, resolves, and settles only against a view showing complete',async()=>{
 await harness(async journal=>{
  const p=markPrepared(),v=completeView();
  await journal.create({...workIds,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:null});
  await journal.commitPrepared({identity:workIds,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity:workIds,expectedRevision:1,prepared:p,result:markAck(p,v)});
  await assert.rejects(journal.settle({identity:workIds,expectedRevision:2,prepared:p,view:completeView('weighing')}),'a view that does not show the send is refused');
  await journal.settle({identity:workIds,expectedRevision:2,prepared:p,view:v});
  assert.equal((await journal.read(workIds)).original,null);
  assert.equal(await journal.readNextSeq(identity.workId),1,'the work sequence advanced');
 });
});
test('the reserved work identity holds only work-level requests, and a mark cannot sit under a reading identity',async()=>{
 await harness(async journal=>{
  await journal.create({...workIds,acceptedRaw:raw,latestIntent:null});
  await assert.rejects(journal.commitPrepared({identity:workIds,expectedRevision:0,prepared},()=>{}),'a reading request is refused under the work identity');
  await journal.create({...identity,acceptedRaw:raw,latestIntent:null});
  await assert.rejects(journal.commitPrepared({identity,expectedRevision:0,prepared:markPrepared()},()=>{}),'a mark is refused under a reading identity');
 });
});

test('a refused 送出 can be released (it created nothing); a refused completeReading cannot (it stays parked on purpose)',async()=>{
 await harness(async journal=>{
  const p=markPrepared(),refused={action:'markFieldPartCompleted',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
  await journal.create({...workIds,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:null});
  await journal.commitPrepared({identity:workIds,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity:workIds,expectedRevision:1,prepared:p,result:refused});
  await journal.releaseRejected({identity:workIds,expectedRevision:2,prepared:p});
  assert.equal((await journal.read(workIds)).original,null);
  const cut=await journal.readWorkRecovery(identity.workId);
  assert.equal(cut.nextClientSeq,1,'the refused request burned its sequence number');
  assert.equal(cut.records.find(r=>r.record.lineId==='__work__').record.original,null,'the whole-work recovery cut is still valid after the release');
 });
});

// A's review of #571 (P2-3, J7): a refused READING write is never let go — releaseRejected only serves a create, 送出 or deletion.
test('a refused reading write cannot be released: it stays parked and quarantined',async()=>{
 await harness(async journal=>{await seed(journal);
  await journal.markResolved({identity,expectedRevision:1,prepared,result:{...ack,outcome:'rejected',reasonCode:'VERSION_CONFLICT',cursor:null,lineVersion:null,fence:null}});
  await assert.rejects(journal.releaseRejected({identity,expectedRevision:2,prepared}));
  assert.equal((await journal.read(identity)).original.requestId,'weight-original','still parked');
  assert.equal((await journal.readOperation(prepared)).phase,'quarantined');
 });
});
// J7 again, the other way A mutates it: a refused completeReading (a producer write on a reading) is not on the release list either.
test('a refused completeReading cannot be released: the producer reading write stays parked',async()=>{
 await harness(async journal=>{
  const p={requestKind:'producer',requestId:'complete-refused',workId:identity.workId,digest:'c'.repeat(64),command:{...prepared.command,requestId:'complete-refused',type:'completeReading',payload:{masterRevision:'f'.repeat(64),pendingContext:null}}};
  const refused={action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
  await journal.create({...identity,acceptedRaw:raw,latestIntent:null});
  await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity,expectedRevision:1,prepared:p,result:refused});
  await assert.rejects(journal.releaseRejected({identity,expectedRevision:2,prepared:p}));
  assert.equal((await journal.read(identity)).original.requestId,'complete-refused','still parked');
 });
});


test('full measurement settlement requires exact raw key presence and full v2 source, retaining manual blank and scale',async()=>{
 await harness(async journal=>{
  const inputs={itemId:'7',unitCode:'kg',weight:'85.20',deductionWeight:'3.20',tareWeight:'5.200',dustRate:'5.00'};
  const p={requestKind:'producer',requestId:'five-original',workId:identity.workId,digest:'c'.repeat(64),command:{...prepared.command,requestId:'five-original',type:'completeReading',payload:{masterRevision:'f'.repeat(64),pendingContext:null}}};
  const v=view(),row=v.kernel.result.state.lines['line-A'].readings['reading-A'];row.inputs=inputs;
  row.recorded={readingId:identity.readingId,value:72.8,unitCode:'kg',source:'small'};
  v.fieldState.sourceStates[0].latestSourceVersion=3;v.fieldState.sourceStates[0].rawDirty=false;
  const decimals={grossDecimal:'85.20',deductionDecimal:'3.20',measurementVersion:2,tareDecimal:'5.200',dustRateDecimal:'5.00'};
  v.readingSources[0].sourceStatus='AUTHORITATIVE';v.readingSources[0].recordedSource={sourceVersion:3,sourceEpoch:1,sourceLineId:identity.lineId,sourceLineVersion:3,productId:'7',source:'small',unitCode:'kg',masterRevision:'f'.repeat(64),...decimals};
  const r={action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:1,seq:3},affectedLines:[{lineId:identity.lineId,lineVersion:3,fence:1}],recordedSources:[{readingId:identity.readingId,sourceVersion:3,unitCode:'kg',...decimals}],tombstones:null,fieldState:v.fieldState};
  await journal.create({...identity,acceptedRaw:inputs,latestIntent:null});await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity,expectedRevision:1,prepared:p,result:r});
  for(const mutate of [v=>{v.kernel.result.state.lines['line-A'].readings['reading-A'].inputs.tareWeight='5.2';},v=>{delete v.kernel.result.state.lines['line-A'].readings['reading-A'].inputs.dustRate;},v=>{v.readingSources[0].recordedSource.dustRateDecimal='5.0';}]){
   const wrong=structuredClone(v);mutate(wrong);await assert.rejects(journal.settle({identity,expectedRevision:2,prepared:p,view:wrong}));
   assert.equal((await journal.read(identity)).original.requestId,p.requestId);
  }
  await journal.saveIntent({identity,expectedRevision:2,intent:{intentId:'clear-rate',revision:1,raw:{...inputs,dustRate:''}}});
  await journal.settle({identity,expectedRevision:3,prepared:p,view:v});
  const settled=await journal.read(identity);assert.deepEqual(settled.acceptedRaw,inputs);assert.equal(settled.latestIntent.raw.dustRate,'');
  assert.equal((await journal.readOperation(p)).view.kernel.result.state.lines['line-A'].readings['reading-A'].recorded.value,72.8);
 });
});
// DT3 2026-10-13: a refused correction (e.g. a product change) changed nothing on the server, the recorded reading stands. Kept parked,
// it locked the car on every reload. It is let go like a refused 送出; a refused completeReading above still stays parked.
test('a refused correctReading can be released: the recorded reading is unchanged and the car is not locked',async()=>{
 await harness(async journal=>{
  const p={requestKind:'producer',requestId:'correct-refused',workId:identity.workId,digest:'d'.repeat(64),command:{...prepared.command,requestId:'correct-refused',type:'correctReading',payload:{inputs:raw,reason:null,masterRevision:'f'.repeat(64),target:null,pendingContext:null}}};
  const refused={action:'correctReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
  await journal.create({...identity,acceptedRaw:raw,latestIntent:null});
  await journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
  await journal.markResolved({identity,expectedRevision:1,prepared:p,result:refused});
  await journal.releaseRejected({identity,expectedRevision:2,prepared:p});
  assert.equal((await journal.read(identity)).original,null);
 });
});
