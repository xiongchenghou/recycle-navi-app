import test from 'node:test';
import assert from 'node:assert/strict';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { withFieldRecoveryOwner } from './fieldRecoveryOwner.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const binding = {apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',
  principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',
  qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const identity = {workId:'55555555-5555-4555-8555-555555555555',lineId:'line-A',readingId:'reading-A'};
const raw = {itemId:'7',unitCode:'kg',weight:'55.',deductionWeight:'2'};
const intent = (weight,revision=1) => ({intentId:`intent-${revision}`,revision,raw:{...raw,weight}});
const prepared = (seq=0,ids=identity) => ({requestKind:'line',requestId:`request-${seq}`,workId:ids.workId,digest:'a'.repeat(64),
  command:{requestId:`request-${seq}`,...ids,epoch:1,expectedVersion:2,fence:1,clientSeq:seq,
    type:'inputChanged',payload:{field:'weight',value:'55.6'}}});
const tick = () => new Promise(resolve=>setImmediate(resolve));
async function harness(fn,idb=makeIdbDouble()) {
  return withFieldRecoveryOwner({binding,locks:{request:async(name,options,callback)=>callback({name,mode:options.mode})}},
    async owner=>{const journal=await openFieldRecoveryJournal({indexedDB:idb,owner});
      try{return await fn(journal,idb,owner);}finally{journal.close();}});
}
const seed = journal => journal.create({...identity,acceptedRaw:raw,latestIntent:null});
test('restoration-required sequence read fails closed when high-water state is absent rather than returning zero',async()=>{
 await harness(async(journal,idb)=>{
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  await seed(journal);await journal.commitPrepared({identity,expectedRevision:0,prepared:prepared()},()=>{});
  assert.equal(await journal.readNextSeq(identity.workId,{requireExisting:true}),1);
  idb.stores.get('sequences').clear();await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:true}),{code:'FIELD_JOURNAL_SEQUENCE_MISSING'});
  assert.equal((await journal.read(identity)).original.requestId,'request-0');
 });
});
test('sequence restoration policy requires exact boolean data without executing getters or permitting secret extras',async()=>{
 await harness(async journal=>{let getters=0;const options={};Object.defineProperty(options,'requireExisting',{enumerable:true,get(){getters++;return false;}});
  await assert.rejects(journal.readNextSeq(identity.workId,options));await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:'false'}));
  await assert.rejects(journal.readNextSeq(identity.workId,{requireExisting:false,clientSessionKey:'synthetic-secret'}));assert.equal(getters,0);
  assert.equal(await journal.readNextSeq(identity.workId),0);
 });
});

// Missing complete gate would permit a write before durable acceptance.
test('write callback waits for transaction complete, not request success',async()=>{
  await harness(async(journal,idb)=>{
    await seed(journal);idb.setHold(true);let writes=0,settled=false;
    const op=journal.commitPrepared({identity,expectedRevision:0,prepared:prepared()},()=>{writes++;}).then(()=>{settled=true;});
    for(let i=0;i<12;i++)await tick();assert.equal(writes,0);assert.equal(settled,false);
    idb.setHold(false);idb.transactions.at(-1).release();await op;assert.equal(writes,1);
    assert.equal((await journal.read(identity)).original.requestId,'request-0');
  });
});
test('unknown immutable original remains 55.6 while new local intent retains 55.7 after reopen',async()=>{
  const idb=makeIdbDouble();await harness(async journal=>{
    await seed(journal);await journal.commitPrepared({identity,expectedRevision:0,prepared:prepared()},()=>{});
    await journal.saveIntent({identity,expectedRevision:1,intent:intent('55.7')});
  },idb);
  await harness(async journal=>{const row=await journal.read(identity);
    assert.equal(row.original.command.payload.value,'55.6');assert.equal(row.latestIntent.raw.weight,'55.7');
    assert.equal(row.acceptedRaw.weight,'55.');assert.equal(row.lineId,'line-A');assert.equal(row.readingId,'reading-A');
  },idb);
});
test('sequence shared across readings never resets on reopen or consumes duplicate seq',async()=>{
  const idb=makeIdbDouble();await harness(async journal=>{
    await seed(journal);await journal.commitPrepared({identity,expectedRevision:0,prepared:prepared()},()=>{});
  },idb);
  await harness(async journal=>{
    assert.equal(await journal.readNextSeq(identity.workId),1);
    const second={...identity,lineId:'line-B',readingId:'reading-B'};await journal.create({...second,acceptedRaw:raw,latestIntent:null});
    let writes=0;await assert.rejects(journal.commitPrepared({identity:second,expectedRevision:0,prepared:prepared(0,second)},()=>{writes++;}));
    assert.equal(writes,0);assert.equal(await journal.readNextSeq(identity.workId),1);
    await journal.commitPrepared({identity:second,expectedRevision:0,prepared:prepared(1,second)},()=>{writes++;});
    assert.equal(await journal.readNextSeq(identity.workId),2);assert.equal(writes,1);
  },idb);
});
for(const fault of ['abort','quota','commit','transaction'])test(`${fault} failure keeps draft and sequence, callback zero`,async()=>{
  await harness(async(journal,idb)=>{
    await seed(journal);await journal.saveIntent({identity,expectedRevision:0,intent:intent('55.7')});
    idb.setFault(fault);let writes=0;
    await assert.rejects(journal.commitPrepared({identity,expectedRevision:1,prepared:prepared()},()=>{writes++;}));
    assert.equal(writes,0);const row=await journal.read(identity);assert.equal(row.original,null);
    assert.equal(row.latestIntent.raw.weight,'55.7');assert.equal(await journal.readNextSeq(identity.workId),0);
  });
});
for(const fault of ['open','blocked'])test(`${fault} never supplies a memory fallback`,async()=>{
  const idb=makeIdbDouble();idb.setFault(fault);await assert.rejects(harness(()=>assert.fail('must not expose journal'),idb));
});
test('getters and secret extras rejected without evaluation or overwriting stable draft',async()=>{
  await harness(async journal=>{
    await seed(journal);let getters=0;const bad=prepared();Object.defineProperty(bad.command.payload,'value',{enumerable:true,get(){getters++;return '88';}});
    await assert.rejects(journal.commitPrepared({identity,expectedRevision:0,prepared:bad},()=>assert.fail('write')));
    await assert.rejects(journal.saveIntent({identity,expectedRevision:0,intent:{...intent('88'),credential:'synthetic-secret'}}));
    await assert.rejects(journal.create({...identity,acceptedRaw:{...raw,JWT:'synthetic-secret'},latestIntent:null}));
    assert.equal(getters,0);assert.equal((await journal.read(identity)).acceptedRaw.weight,'55.');
  });
});
test('corrupt stored binding stops read and mutation without silently replacing data',async()=>{
  await harness(async(journal,idb)=>{
    await seed(journal);const rows=idb.stores.get('readings'),key=[...rows.keys()][0];const bad=structuredClone(rows.get(key));
    bad.binding={...bad.binding,principalId:'66666666-6666-4666-8666-666666666666'};rows.set(key,bad);
    await assert.rejects(journal.read(identity));
    await assert.rejects(journal.saveIntent({identity,expectedRevision:0,intent:intent('88')}));
    await assert.rejects(seed(journal));assert.deepEqual(rows.get(key),bad);
  });
});
test('CAS conflict, wrong stable IDs and original replacement cause zero writes',async()=>{
  await harness(async journal=>{
    await seed(journal);await journal.saveIntent({identity,expectedRevision:0,intent:intent('55.7')});let writes=0;
    await assert.rejects(journal.commitPrepared({identity,expectedRevision:0,prepared:prepared()},()=>{writes++;}));
    const bad=prepared();bad.command.readingId='other-reading';await assert.rejects(journal.commitPrepared({identity,expectedRevision:1,prepared:bad},()=>{writes++;}));
    await journal.commitPrepared({identity,expectedRevision:1,prepared:prepared()},()=>{writes++;});
    await assert.rejects(journal.commitPrepared({identity,expectedRevision:2,prepared:prepared(1)},()=>{writes++;}));
    assert.equal(writes,1);assert.equal((await journal.read(identity)).original.requestId,'request-0');
  });
});
test('owner lost before commit complete prevents write callback even if transaction completed',async()=>{
  const idb=makeIdbDouble();let active=true;const owner={binding,assertActive(){if(!active)throw new Error('lost');}};
  const journal=await openFieldRecoveryJournal({indexedDB:idb,owner});await seed(journal);idb.setHold(true);let writes=0;
  const op=journal.commitPrepared({identity,expectedRevision:0,prepared:prepared()},()=>{writes++;});
  for(let i=0;i<12;i++)await tick();active=false;idb.setHold(false);idb.transactions.at(-1).release();
  await assert.rejects(op);assert.equal(writes,0);journal.close();
});
test('consumer edits during async commit cannot mutate captured raw or immutable original',async()=>{
  await harness(async(journal,idb)=>{
    await seed(journal);const p=prepared();idb.setHold(true);
    const op=journal.commitPrepared({identity,expectedRevision:0,prepared:p},()=>{});
    p.command.payload.value='99';p.digest='b'.repeat(64);
    for(let i=0;i<12;i++)await tick();idb.setHold(false);idb.transactions.at(-1).release();await op;
    const row=await journal.read(identity);assert.equal(row.original.command.payload.value,'55.6');assert.equal(row.original.digest,'a'.repeat(64));
  });
});
test('real create, lease and producer prepared shapes accepted without adding transport capability',async()=>{
  await harness(async journal=>{
    const createIds={workId:null,lineId:null,readingId:null};await journal.create({...createIds,acceptedRaw:{itemId:'',unitCode:'',weight:'',deductionWeight:''},latestIntent:null});
    const c={requestKind:'createWork',requestId:'new',workId:null,digest:'c'.repeat(64),command:{requestId:'new',plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null}};
    await journal.commitPrepared({identity:createIds,expectedRevision:0,prepared:c},()=>{});
    await seed(journal);const l={requestKind:'lease',requestId:'lease',workId:identity.workId,digest:'d'.repeat(64),command:{requestId:'lease',workId:identity.workId,epoch:1,lineId:identity.lineId,expectedVersion:2,fence:1,clientSeq:0,action:'acquire'}};
    await journal.commitPrepared({identity,expectedRevision:0,prepared:l},()=>{});
    const ids={...identity,lineId:'line-B',readingId:'reading-B'};await journal.create({...ids,acceptedRaw:raw,latestIntent:null});
    const p={requestKind:'producer',requestId:'finish',workId:identity.workId,digest:'e'.repeat(64),command:{requestId:'finish',...ids,epoch:1,expectedVersion:2,fence:1,clientSeq:1,type:'completeReading',payload:{masterRevision:'f'.repeat(64),pendingContext:null}}};
    await journal.commitPrepared({identity:ids,expectedRevision:0,prepared:p},()=>{});
    assert.equal((await journal.read(ids)).original.command.type,'completeReading');
    assert.equal('send' in journal,false);assert.equal('importPrepared' in journal,false);
  });
});

test('extended raw presence and exact strings persist without modifying a legacy pending original',async()=>{
 await harness(async journal=>{
  await seed(journal);const original=prepared();await journal.commitPrepared({identity,expectedRevision:0,prepared:original},()=>{});
  const next={...intent('55.7'),raw:{...intent('55.7').raw,tareWeight:'5.200',dustRate:''}};
  await journal.saveIntent({identity,expectedRevision:1,intent:next});
  const row=await journal.read(identity);
  assert.deepEqual(row.original,original);
  assert.equal(Object.hasOwn(row.acceptedRaw,'dustRate'),false);
  assert.equal(row.latestIntent.raw.dustRate,'');assert.equal(row.latestIntent.raw.tareWeight,'5.200');
 });
});
