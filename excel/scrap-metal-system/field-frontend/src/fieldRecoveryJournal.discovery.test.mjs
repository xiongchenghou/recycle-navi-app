import test from 'node:test';
import assert from 'node:assert/strict';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const ids={workId:'55555555-5555-4555-8555-555555555555',lineId:'line-A',readingId:'reading-A'};
const raw={itemId:'7',unitCode:'kg',weight:'55.6',deductionWeight:'2'};
const original={requestKind:'line',requestId:'append-original',workId:ids.workId,digest:'a'.repeat(64),command:{requestId:'append-original',...ids,epoch:1,expectedVersion:null,fence:null,clientSeq:0,type:'appendReading',payload:{inputs:raw,source:'small',createLine:true}}};
const ack={requestId:original.requestId,workId:ids.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:1,seq:1},lineVersion:1,fence:1};
async function open(idb,b=binding,active=()=>{}){return openFieldRecoveryJournal({indexedDB:idb,keyRange:idb.keyRange,owner:{binding:b,assertActive:active}});}
async function harness(fn){const idb=makeIdbDouble(),journal=await open(idb);try{await fn(journal,idb);}finally{journal.close();}}
const seed=(j,identity=ids)=>j.create({...identity,acceptedRaw:raw,latestIntent:{intentId:'intent-original',revision:1,raw}});
async function need(j,method){assert.equal(typeof j[method],'function',`missing original-scope ${method}`);}

test('discovery pages all stable readings across works without guessing by equal raw or exposing another qualification',async()=>{
 await harness(async(j,idb)=>{
  await need(j,'listReadings');const b={...ids,readingId:'reading-B'},c={...ids,workId:'66666666-6666-4666-8666-666666666666'};
  await seed(j);await seed(j,b);await seed(j,c);
  const foreign=await open(idb,{...binding,qualificationId:'99999999-9999-4999-8999-999999999999'});await seed(foreign,{...ids,readingId:'foreign'});foreign.close();
  const first=await j.listReadings({after:null,limit:2});assert.deepEqual(first.records.map(r=>r.readingId),['reading-A','reading-B']);assert.deepEqual(first.nextAfter,b);
  const next=await j.listReadings({after:first.nextAfter,limit:2});assert.equal(next.records.length,1);assert.equal(next.records[0].workId,c.workId);assert.equal(next.nextAfter,null);
  assert.deepEqual((await j.read(ids)).acceptedRaw,raw);assert.deepEqual((await j.read(b)).acceptedRaw,raw);
 });
});
test('one readonly recovery cut preserves original, known-result phase, latest intention and durable shared seq',async()=>{
 await harness(async j=>{
  await need(j,'readReadingRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});
  await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});await j.saveIntent({identity:ids,expectedRevision:2,intent:{intentId:'latest',revision:2,raw:{...raw,weight:'55.7'}}});
  const recovered=await j.readReadingRecovery(ids);
  assert.equal(recovered.record.original.requestId,'append-original');assert.equal(recovered.record.latestIntent.raw.weight,'55.7');assert.equal(recovered.nextClientSeq,1);
  assert.equal(recovered.operations.length,1);assert.equal(recovered.operations[0].phase,'resolved-awaiting-view');assert.equal(recovered.operations[0].prepared.command.payload.inputs.weight,'55.6');
  recovered.record.latestIntent.raw.weight='mutated consumer';assert.equal((await j.read(ids)).latestIntent.raw.weight,'55.7');
 });
});
test('recovery refuses missing seq for a previously dispatched reading instead of recreating zero',async()=>{
 await harness(async(j,idb)=>{
  await need(j,'readReadingRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});
  idb.stores.get('sequences').clear();await assert.rejects(j.readReadingRecovery(ids),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  assert.equal((await j.read(ids)).original.requestId,'append-original');
 });
});
test('a first intent never dispatched is distinct from restored seq zero and has no server acceptance proof',async()=>{
 await harness(async j=>{
  await need(j,'readReadingRecovery');await j.create({...ids,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:{intentId:'first',revision:1,raw}});
  const r=await j.readReadingRecovery(ids);assert.equal(r.nextClientSeq,null);assert.equal(r.operations.length,0);assert.equal(r.record.original,null);
  assert.equal(await j.readReadingRecovery({...ids,readingId:'absent'}),null);
 });
});
test('history belongs to the exact stable reading even with another reading on the same work and same inputs',async()=>{
 await harness(async j=>{
  await need(j,'readReadingRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});
  const other={...ids,readingId:'reading-B'};await seed(j,other);
  const p={...original,requestId:'other-append',command:{...original.command,...other,requestId:'other-append',clientSeq:1}};
  await j.commitPrepared({identity:other,expectedRevision:0,prepared:p},()=>{});await j.markResolved({identity:other,expectedRevision:1,prepared:p,result:{...ack,requestId:p.requestId,cursor:{epoch:1,seq:2}}});
  const r=await j.readReadingRecovery(ids);assert.equal(r.nextClientSeq,2);assert.deepEqual(r.operations.map(o=>o.prepared.requestId),['append-original']);
 });
});
test('malformed paging, accessor identities and key/row corruption cannot produce a partial recovery list',async()=>{
 await harness(async(j,idb)=>{
  await need(j,'listReadings');await need(j,'readReadingRecovery');await seed(j);
  for(const limit of [0,101,1.5])await assert.rejects(j.listReadings({after:null,limit}));
  let getters=0;const bad={...ids};Object.defineProperty(bad,'readingId',{enumerable:true,get(){getters++;return 'reading-A';}});
  await assert.rejects(j.readReadingRecovery(bad));await assert.rejects(j.listReadings({after:bad,limit:2}));assert.equal(getters,0);
  const [key,row]=[...idb.stores.get('readings')][0];idb.stores.get('readings').set(key,{...row,readingId:'swapped'});
  await assert.rejects(j.listReadings({after:null,limit:2}));
 });
});
test('missing native key-range support fails closed rather than scanning other bindings or returning an empty list',async()=>{
 const idb=makeIdbDouble(),j=await openFieldRecoveryJournal({indexedDB:idb,owner:{binding,assertActive(){}}});
 try{await need(j,'listReadings');await assert.rejects(j.listReadings({after:null,limit:2}),{code:'FIELD_JOURNAL_DISCOVERY_UNAVAILABLE'});}finally{j.close();}
});
test('stored seq behind an immutable original cannot be accepted as a safe restored high water',async()=>{
 await harness(async(j,idb)=>{
  await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});
  const [key,sequence]=[...idb.stores.get('sequences')][0];idb.stores.get('sequences').set(key,{...sequence,nextClientSeq:0});
  await assert.rejects(j.readReadingRecovery(ids),{code:'FIELD_JOURNAL_SEQUENCE_CONFLICT'});
 });
});
test('shared restored high water must cover resolved history from another reading on the same original work',async()=>{
 await harness(async(j,idb)=>{
  await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});
  const other={...ids,readingId:'reading-B'};await j.create({...other,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:{intentId:'fresh',revision:1,raw}});
  const [key,sequence]=[...idb.stores.get('sequences')][0];idb.stores.get('sequences').set(key,{...sequence,nextClientSeq:0});
  await assert.rejects(j.readReadingRecovery(other),{code:'FIELD_JOURNAL_SEQUENCE_CONFLICT'});
 });
});
test('known-result history cannot recover a missing or changed original even if request ID and digest agree',async()=>{
 for(const change of [row=>{row.original=null;},row=>{row.original.command.payload.inputs.weight='99';}])await harness(async(j,idb)=>{
  await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});
  const [key,row]=[...idb.stores.get('readings')][0];change(row);idb.stores.get('readings').set(key,row);
  await assert.rejects(j.readReadingRecovery(ids),{code:'FIELD_JOURNAL_CORRUPT'});
 });
});
test('shared high water also covers another reading whose original result is still unknown and has no history entry',async()=>{
 await harness(async(j,idb)=>{
  await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});
  const other={...ids,readingId:'reading-B'};await j.create({...other,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:{intentId:'first',revision:1,raw}});
  const [key,sequence]=[...idb.stores.get('sequences')][0];idb.stores.get('sequences').set(key,{...sequence,nextClientSeq:0});
  await assert.rejects(j.readReadingRecovery(other),{code:'FIELD_JOURNAL_SEQUENCE_CONFLICT'});
  assert.equal((await j.read(ids)).original.requestId,'append-original');
});
});

test('work recovery returns every stable reading and its own history in one original-scope readonly cut',async()=>{
 await harness(async(j,idb)=>{
  await need(j,'readWorkRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});
  await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});
  const other={...ids,readingId:'reading-B'};await j.create({...other,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:{intentId:'latest',revision:1,raw:{...raw,weight:'12.'}}});
  const foreign=await open(idb,{...binding,qualificationId:'99999999-9999-4999-8999-999999999999'});await seed(foreign,{...ids,readingId:'foreign'});foreign.close();
  const before=idb.transactions.length,r=await j.readWorkRecovery(ids.workId);
  assert.equal(idb.transactions.length-before,1);assert.equal(idb.transactions.at(-1).mode,'readonly');
  assert.equal(r.workId,ids.workId);assert.equal(r.nextClientSeq,1);assert.deepEqual(r.records.map(c=>c.record.readingId),['reading-A','reading-B']);
  assert.equal(r.records[0].operations[0].phase,'resolved-awaiting-view');assert.equal(r.records[0].record.original.requestId,'append-original');
  assert.equal(r.records[1].operations.length,0);assert.equal(r.records[1].record.latestIntent.raw.weight,'12.');
  r.records[1].record.latestIntent.raw.weight='consumer mutation';assert.equal((await j.read(other)).latestIntent.raw.weight,'12.');
 });
});
test('whole-work recovery refuses a missing or backwards original shared sequence without guessing a new work',async()=>{
 for(const missing of [false,true])await harness(async(j,idb)=>{
  await need(j,'readWorkRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});
  if(missing)idb.stores.get('sequences').clear();else{const [key,value]=[...idb.stores.get('sequences')][0];idb.stores.get('sequences').set(key,{...value,nextClientSeq:0});}
  await assert.rejects(j.readWorkRecovery(ids.workId),{code:missing?'FIELD_JOURNAL_SEQUENCE_MISSING':'FIELD_JOURNAL_SEQUENCE_CONFLICT'});
  assert.equal((await j.read(ids)).original.requestId,'append-original');
 });
});
test('whole-work recovery checks pending history against every original row, not just the currently selected reading',async()=>{
 await harness(async(j,idb)=>{
  await need(j,'readWorkRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});
  const other={...ids,readingId:'reading-B'};await seed(j,other);
  const [key,row]=[...idb.stores.get('readings')].find(([,r])=>r.readingId===ids.readingId);row.original.command.payload.inputs.weight='99';idb.stores.get('readings').set(key,row);
  await assert.rejects(j.readWorkRecovery(ids.workId),{code:'FIELD_JOURNAL_CORRUPT'});
 });
});
test('whole-work recovery refuses history with its stable row missing instead of returning a partial clean cut',async()=>{
 await harness(async(j,idb)=>{
  await need(j,'readWorkRecovery');await seed(j);await j.commitPrepared({identity:ids,expectedRevision:0,prepared:original},()=>{});await j.markResolved({identity:ids,expectedRevision:1,prepared:original,result:ack});
  idb.stores.get('readings').clear();await assert.rejects(j.readWorkRecovery(ids.workId),{code:'FIELD_JOURNAL_CORRUPT'});
 });
});
