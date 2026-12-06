import test from 'node:test';
import assert from 'node:assert/strict';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldReadingJournalLane } from './fieldReadingJournalLane.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const workId='55555555-5555-4555-8555-555555555555';
const binding={apiBaseUrl:'https://example.test/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const raw={itemId:'',unitCode:'',weight:'12.',deductionWeight:'0'};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function harness(fn){
 const module=await import('./fieldWorkSequenceLane.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e;});
 assert.equal(typeof module.createFieldWorkSequenceLane,'function','missing shared durable work sequence turn');
 const idb=makeIdbDouble();let active=true;
 const journal=await openFieldRecoveryJournal({indexedDB:idb,owner:{binding,assertActive(){if(!active)throw Error('expired');}}});
 const create=options=>module.createFieldWorkSequenceLane({journal,workId,canUse:()=>active,...options});
 async function commit(seq,label){
  const identity={workId,lineId:`line-${label}`,readingId:`reading-${label}`},lane=createFieldReadingJournalLane({journal,identity});
  await lane.persistence.saveIntent({identity,intent:{intentId:`intent-${label}`,revision:1,raw}});
  const p={requestKind:'line',requestId:`append-${label}`,workId,digest:'a'.repeat(64),command:{...identity,requestId:`append-${label}`,epoch:1,expectedVersion:null,fence:null,clientSeq:seq,type:'appendReading',payload:{inputs:raw,source:'small',createLine:true}}};
  await lane.beforeDispatch(p);return p;
 }
 try{await fn({create,journal,idb,commit,disable(){active=false;}});}finally{journal.close();}
}

// The break is two reading turns reading the same durable high water before
// either commits. Real journal/CAS gates stay active; only native IDB is doubled.
test('overlapping reading turns wait for the first durable original before allocating the next shared seq',async()=>{
 await harness(async({create,journal,commit})=>{
  const lane=create({requireExisting:false}),entered=deferred(),release=deferred(),seen=[];
  const first=lane.run(async seq=>{seen.push(seq);entered.resolve();await release.promise;return commit(seq,'A');});
  await entered.promise;
  const second=lane.run(async seq=>{seen.push(seq);return commit(seq,'B');});
  await new Promise(r=>setImmediate(r));assert.deepEqual(seen,[0]);release.resolve();await Promise.all([first,second]);
  assert.deepEqual(seen,[0,1]);assert.equal(await journal.readNextSeq(workId,{requireExisting:true}),2);
 });
});
test('failed preparation does not reserve a durable seq or silently reexecute the failed callback',async()=>{
 await harness(async({create,journal,commit})=>{
  const lane=create({requireExisting:false});let attempts=0;
  await assert.rejects(lane.run(async seq=>{assert.equal(seq,0);attempts++;throw Error('prepare failed');}),/prepare failed/);
  await assert.rejects(journal.readNextSeq(workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  const p=await lane.run(seq=>commit(seq,'after-prepare'));assert.equal(p.command.clientSeq,0);assert.equal(attempts,1);
 });
});
test('unknown outcome preserves the committed original and the shared high water without retry or rebasing it',async()=>{
 await harness(async({create,journal,commit})=>{
  const lane=create({requireExisting:false});let original;
  await assert.rejects(lane.run(async seq=>{original=await commit(seq,'unknown');throw Error('ACK unknown');}),/ACK unknown/);
  assert.equal((await journal.read({workId,lineId:'line-unknown',readingId:'reading-unknown'})).original.requestId,'append-unknown');
  assert.equal(await journal.readNextSeq(workId,{requireExisting:true}),1);
  // Reading-turn ownership remains the caller's guard; this test grants only
  // a sequence read, not permission to issue a successor business request.
  let seen;await assert.rejects(lane.run(async seq=>{seen=seq;throw Error('no successor permission');}),/no successor permission/);assert.equal(seen,1);
  assert.equal((await journal.read({workId,lineId:'line-unknown',readingId:'reading-unknown'})).original.command.clientSeq,0);
 });
});
test('restored lane defaults to requiring the original durable sequence instead of returning zero',async()=>{
 await harness(async({create,commit})=>{
  let calls=0;const restored=create();await assert.rejects(restored.run(()=>{calls++;}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});assert.equal(calls,0);
  await commit(0,'old');const reopened=create();let seq;
  await assert.rejects(reopened.run(value=>{seq=value;throw Error('read only');}),/read only/);assert.equal(seq,1);
 });
});
test('an established fresh lane cannot reset to zero if its durable high water disappears',async()=>{
 await harness(async({create,idb,commit})=>{
  const lane=create({requireExisting:false});await lane.run(seq=>commit(seq,'established'));
  idb.stores.get('sequences').clear();let called=false;
  await assert.rejects(lane.run(()=>{called=true;}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});assert.equal(called,false);
 });
});
test('storage failure latches the private sequence lane closed, not a later fallback to an in-memory counter',async()=>{
 await harness(async({create,idb})=>{
  const lane=create({requireExisting:false});idb.setFault('abort','readonly');let calls=0;
  await assert.rejects(lane.run(()=>{calls++;}));await assert.rejects(lane.run(()=>{calls++;}),{code:'FIELD_SEQUENCE_UNAVAILABLE'});assert.equal(calls,0);
 });
});
test('qualification loss while a reading turn is queued prevents its callback and any late durable allocation',async()=>{
 await harness(async({create,commit,disable})=>{
  const lane=create({requireExisting:false}),entered=deferred(),release=deferred();
  const first=lane.run(async seq=>{await commit(seq,'held');entered.resolve();await release.promise;});
  await entered.promise;let calls=0;const second=lane.run(()=>{calls++;});disable();release.resolve();
  await assert.rejects(first);await assert.rejects(second);assert.equal(calls,0);
 });
});
test('a backwards durable high water cannot reuse a previously consumed seq even when the row still exists',async()=>{
 await harness(async({create,idb,commit})=>{
  const lane=create({requireExisting:false});await lane.run(seq=>commit(seq,'first'));await lane.run(seq=>commit(seq,'second'));
  for(const row of idb.stores.get('sequences').values())row.nextClientSeq=1;
  let calls=0;await assert.rejects(lane.run(()=>{calls++;}),{code:'FIELD_JOURNAL_SEQUENCE_CONFLICT'});assert.equal(calls,0);
 });
});
test('a callback that returns without committing its original cannot pretend a turn succeeded or grant the next one',async()=>{
 await harness(async({create,journal})=>{
  const lane=create({requireExisting:false});await assert.rejects(lane.run(()=>true),{code:'FIELD_SEQUENCE_NOT_COMMITTED'});
  await assert.rejects(lane.run(()=>true),{code:'FIELD_SEQUENCE_UNAVAILABLE'});
  await assert.rejects(journal.readNextSeq(workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
 });
});
