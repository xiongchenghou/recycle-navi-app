import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldKernelClient} from './fieldKernelClient.mjs';
import {openFieldRecoveryJournal} from './fieldRecoveryJournal.mjs';
import {assertFieldJournalOriginalEqual,queryFieldJournalOriginal} from './fieldJournalRecovery.mjs';
import {makeIdbDouble} from './test-support/fieldIdbDouble.mjs';

const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt={wireVersion:'field-join/1',terminalId:id(1),deviceKey:`fd_${id(2)}`,terminalLabel:'',
 credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',
 principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',
 credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
const binding={apiBaseUrl:'https://example.test',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:id(1),
 deviceKey:receipt.deviceKey,qualificationId:id(3),shiftId:id(4)};
const identity={workId:id(5),lineId:'same-line',readingId:'same-reading'};
const raw={itemId:'7',unitCode:'kg',weight:'55.',deductionWeight:'2'};
const command={...identity,requestId:'original-weight',epoch:1,expectedVersion:2,fence:1,clientSeq:0,
 type:'inputChanged',payload:{field:'weight',value:'55.6'}};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function setup() {
 const idb=makeIdbDouble(),wire=[];let active=true,original;
 const owner={binding,assertActive(){if(!active)throw Error('owner lost');}};
 const journal=await openFieldRecoveryJournal({indexedDB:idb,owner});
 const client=createFieldKernelClient({baseUrl:binding.apiBaseUrl,session:receipt,clientSessionKey:'original-private-key',
  fetchImpl:async(url,init)=>{
   wire.push({url,body:JSON.parse(init.body)});
   if(!url.endsWith('/query'))throw Error('lost ACK');
   return new Response(JSON.stringify({wireVersion:'sw-wire/1',kind:'query',digestVersion:'sw-digest/2',digest:original.digest,
    result:{requestKind:'line',reply:{requestId:'original-weight',workId:id(5),outcome:'unknown',reasonCode:'RESULT_UNKNOWN',
      cursor:null,lineVersion:null,fence:null}}}),{headers:{'Content-Type':'application/json'}});
  }});
 original=await client.prepare('line',command);
 await journal.create({...identity,acceptedRaw:raw,latestIntent:null});
 await journal.commitPrepared({identity,expectedRevision:0,prepared:original},()=>{});
 await journal.saveIntent({identity,expectedRevision:1,intent:{intentId:'later-edit',revision:1,raw:{...raw,weight:'55.7'}}});
 return {journal,client,idb,wire,original,owner,invalidate(){active=false;},canRecover:()=>active};
}
test('reopened durable original is re-prepared and queried only; latest edit stays separate',async t=>{
 const h=await setup();h.journal.close();
 const reopened=await openFieldRecoveryJournal({indexedDB:h.idb,owner:h.owner});t.after(()=>reopened.close());
 const recovered=await queryFieldJournalOriginal({journal:reopened,client:h.client,identity,canRecover:h.canRecover});
 assert.equal(recovered.result.outcome,'unknown');assert.equal(recovered.record.original.command.payload.value,'55.6');
 assert.equal(recovered.record.latestIntent.raw.weight,'55.7');assert.equal(recovered.record.acceptedRaw.weight,'55.');
 assert.equal(recovered.record.readingId,'same-reading');assert.equal(h.wire.length,1);
 assert.ok(h.wire[0].url.endsWith('/query'));assert.equal(h.wire[0].body.requestId,'original-weight');
 assert.equal(h.wire[0].body.clientSessionKey,'original-private-key');
 assert.equal((await reopened.read(identity)).original.requestId,'original-weight');
});
test('stored digest mismatch refuses query without erasing original or latest intent',async t=>{
 const h=await setup();t.after(()=>h.journal.close());
 const store=h.idb.stores.get('readings'),key=[...store.keys()][0],row=structuredClone(store.get(key));
 row.original.digest='a'.repeat(64);store.set(key,row);
 await assert.rejects(queryFieldJournalOriginal({journal:h.journal,client:h.client,identity,canRecover:h.canRecover}),{code:'FIELD_RECOVERY_ORIGINAL_MISMATCH'});
 assert.equal(h.wire.length,0);assert.equal((await h.journal.read(identity)).latestIntent.raw.weight,'55.7');
});
test('full prepared command mismatch is refused even if digest and request tuple match',async t=>{
 const h=await setup();t.after(()=>h.journal.close());
 const client={...h.client,prepare:async(kind,c)=>{
  const p=await h.client.prepare(kind,c);return {...p,command:{...p.command,clientSeq:1}};
 }};
 await assert.rejects(queryFieldJournalOriginal({journal:h.journal,client,identity,canRecover:h.canRecover}),{code:'FIELD_RECOVERY_ORIGINAL_MISMATCH'});
 assert.equal(h.wire.length,0);
});
test('qualification lost while preparing prevents original query',async t=>{
 const h=await setup();t.after(()=>h.journal.close());const entered=deferred(),gate=deferred();
 const client={...h.client,prepare:async(...args)=>{entered.resolve();await gate.promise;return h.client.prepare(...args);}};
 const op=queryFieldJournalOriginal({journal:h.journal,client,identity,canRecover:h.canRecover}).catch(error=>error);
 const reached=await Promise.race([entered.promise.then(()=>true),op.then(()=>false)]);
 h.invalidate();gate.resolve();const error=await op;assert.equal(reached,true);assert.equal(error.code,'FIELD_RECOVERY_UNAVAILABLE');
 assert.equal(h.wire.length,0);
});
test('late query outcome from lost qualification is not returned as current recovery',async t=>{
 const h=await setup();t.after(()=>h.journal.close());const entered=deferred(),gate=deferred();
 const client={...h.client,queryOutcome:async p=>{const result=await h.client.queryOutcome(p);entered.resolve();await gate.promise;return result;}};
 const op=queryFieldJournalOriginal({journal:h.journal,client,identity,canRecover:h.canRecover}).catch(error=>error);
 const reached=await Promise.race([entered.promise.then(()=>true),op.then(()=>false)]);
 h.invalidate();gate.resolve();const error=await op;assert.equal(reached,true);assert.equal(error.code,'FIELD_RECOVERY_UNAVAILABLE');
 assert.equal(h.wire.length,1);assert.ok(h.wire[0].url.endsWith('/query'));
});
test('missing row or missing original cannot create a replacement or look up a guessed key',async t=>{
 const h=await setup();t.after(()=>h.journal.close());const other={...identity,lineId:'empty',readingId:'empty'};
 const args={journal:h.journal,client:h.client,identity:other,canRecover:h.canRecover};
 await assert.rejects(queryFieldJournalOriginal(args),{code:'FIELD_RECOVERY_ORIGINAL_UNAVAILABLE'});
 await h.journal.create({...other,acceptedRaw:raw,latestIntent:null});
 await assert.rejects(queryFieldJournalOriginal(args),{code:'FIELD_RECOVERY_ORIGINAL_UNAVAILABLE'});
 assert.equal(h.wire.length,0);
});

test('client dispatch uses the journal transaction barrier and retains the original after lost ACK',async t=>{
 const h=await setup();t.after(()=>h.journal.close());
 const next={...identity,lineId:'next-line',readingId:'next-reading'};
 await h.journal.create({...next,acceptedRaw:raw,latestIntent:null});
 let calls=0,atDispatch;
 const client=createFieldKernelClient({baseUrl:binding.apiBaseUrl,session:receipt,clientSessionKey:'original-private-key',
  canDispatch:h.canRecover,
  persistBeforeDispatch:p=>h.journal.commitPrepared({identity:next,expectedRevision:0,prepared:p},()=>{}),
  fetchImpl:async()=>{calls++;atDispatch=await h.journal.read(next);throw Error('lost ACK');}});
 const original=await client.prepare('line',{...command,...next,requestId:'next-original',clientSeq:1});
 await assert.rejects(client.send(original),{code:'FIELD_REQUEST_UNKNOWN'});
 assert.equal(calls,1);assert.deepEqual(atDispatch.original,original);
 assert.equal(await h.journal.readNextSeq(identity.workId),2);
 // A second send of this original cannot replace the journal or hit HTTP again.
 await assert.rejects(client.send(original),{code:'FIELD_PERSISTENCE_UNAVAILABLE'});
 assert.equal(calls,1);assert.equal((await h.journal.read(next)).original.requestId,'next-original');
});

test('the restored preparation grants only query capability, never a write capability',async t=>{
 const h=await setup();t.after(()=>h.journal.close());let captured;
 const client={...h.client,queryOutcome:p=>{captured=p;return h.client.queryOutcome(p);}};
 await queryFieldJournalOriginal({journal:h.journal,client,identity,canRecover:h.canRecover});
 await assert.rejects(h.client.send(captured),{code:'FIELD_RECOVERY_QUERY_ONLY'});
 assert.equal(h.wire.length,1);assert.ok(h.wire[0].url.endsWith('/query'));
});

const MISMATCH={code:'FIELD_RECOVERY_ORIGINAL_MISMATCH'},UNAVAILABLE={code:'FIELD_RECOVERY_UNAVAILABLE'};
test('the original comparison is exact: no coercion, no missing or extra keys, plain data only',()=>{
 assert.doesNotThrow(()=>assertFieldJournalOriginalEqual({a:1,b:{c:'x'}},{b:{c:'x'},a:1}));
 assert.doesNotThrow(()=>assertFieldJournalOriginalEqual(Object.assign(Object.create(null),{a:1}),{a:1}));
 assert.throws(()=>assertFieldJournalOriginalEqual({a:'1'},{a:1}),MISMATCH);
 assert.throws(()=>assertFieldJournalOriginalEqual({a:1},{a:1,b:2}),MISMATCH);
 assert.throws(()=>assertFieldJournalOriginalEqual({a:1},{b:1}),MISMATCH);
 assert.throws(()=>assertFieldJournalOriginalEqual(Object.defineProperty({},'a',{value:1,enumerable:false}),{a:1}),MISMATCH);
 assert.throws(()=>assertFieldJournalOriginalEqual({get a(){return 1;}},{get a(){return 1;}}),MISMATCH);
 assert.throws(()=>assertFieldJournalOriginalEqual(new (class {constructor(){this.a=1;}})(),{a:1}),MISMATCH);
 let deep={},same={};for(let i=0;i<20;i++){deep={d:deep};same={d:same};}
 assert.throws(()=>assertFieldJournalOriginalEqual(deep,same),MISMATCH);
});
function stub({active=()=>true,record:over={},original:extra={},client:clientOver={},onRead}={}){
 const original={requestKind:'line',requestId:'r',workId:id(5),digest:'d',command:{x:1},...extra};
 const record={...identity,original,...over},calls=[];
 const journal={read:async key=>{calls.push(['read',key]);onRead?.();return record;}};
 const client={prepare:async(kind,c,o)=>{calls.push(['prepare',o]);return structuredClone(original);},
  queryOutcome:async()=>{calls.push(['query']);return {outcome:'accepted'};},...clientOver};
 return {calls,args:{journal,client,identity,canRecover:active}};
}
test('a stub recovery succeeds when everything matches (base for the refusals below)',async()=>{
 const h=stub();const r=await queryFieldJournalOriginal(h.args);
 assert.equal(r.result.outcome,'accepted');assert.deepEqual(h.calls.map(c=>c[0]),['read','prepare','query']);
});
test('a lost owner before reading does not even read the journal',async()=>{
 const h=stub({active:()=>false});
 await assert.rejects(queryFieldJournalOriginal(h.args),UNAVAILABLE);assert.equal(h.calls.length,0);
});
test('an owner lost while reading stops before preparing',async()=>{
 let on=true;const h=stub({active:()=>on,onRead:()=>{on=false;}});
 await assert.rejects(queryFieldJournalOriginal(h.args),UNAVAILABLE);assert.deepEqual(h.calls.map(c=>c[0]),['read']);
});
test('only an explicit true from canRecover counts as current',async()=>{
 const h=stub({active:()=>'yes'});
 await assert.rejects(queryFieldJournalOriginal(h.args),UNAVAILABLE);assert.equal(h.calls.length,0);
});
test('a journal row for another line, an original with an extra field or an identity with an extra key is refused before preparing',async()=>{
 for(const h of [stub({record:{lineId:'other-line'}}),stub({original:{extra:1}})]){
  await assert.rejects(queryFieldJournalOriginal(h.args),MISMATCH);assert.ok(!h.calls.some(c=>c[0]==='prepare'));
 }
 const h=stub();
 await assert.rejects(queryFieldJournalOriginal({...h.args,identity:{...identity,extra:1}}),MISMATCH);assert.equal(h.calls.length,0);
});
test('a client that cannot query outcomes is refused before reading',async()=>{
 const h=stub();const {queryOutcome:_q,...client}=h.args.client;
 await assert.rejects(queryFieldJournalOriginal({...h.args,client}),UNAVAILABLE);assert.equal(h.calls.length,0);
});
