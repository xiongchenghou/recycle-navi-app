import test from 'node:test';
import assert from 'node:assert/strict';
import * as lifetimeModule from './fieldRecoveryLifetime.mjs';
import {openFieldRecoveryJournal} from './fieldRecoveryJournal.mjs';
import {makeIdbDouble} from './test-support/fieldIdbDouble.mjs';

const binding={apiBaseUrl:'https://example.test',mode:'TEST',principalKind:'FIELD_TERMINAL',
 principalId:'00000000-0000-0000-0000-000000000001',deviceKey:'fd_00000000-0000-0000-0000-000000000002',
 qualificationId:'00000000-0000-0000-0000-000000000003',shiftId:'00000000-0000-0000-0000-000000000004'};
const identity={workId:'00000000-0000-0000-0000-000000000005',lineId:'line-1',readingId:'reading-1'};
const raw={itemId:'',unitCode:'',weight:'12.',deductionWeight:''};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
// Only the native Web Locks scheduling boundary is doubled. The lifetime,
// callback owner and journal write barrier are actual product implementations.
function nativeLocks(){
 const held=new Set();return {request:async(name,options,callback)=>{
  assert.equal(options.mode,'exclusive');assert.equal(options.ifAvailable,true);
  if(held.has(name))return callback(null);
  held.add(name);try{return await callback({name,mode:'exclusive'});}finally{held.delete(name);}
 }};
}
const acquire=options=>lifetimeModule.acquireFieldRecoveryLifetime(options);
test('lifetime keeps actual callback ownership after acquisition returns, then releases it explicitly',async()=>{
 const locks=nativeLocks(),first=await acquire({binding,locks});
 try{
  first.owner.assertActive();assert.equal(first.status,'owned');
  assert.deepEqual(await acquire({binding:{...binding},locks}),{status:'read-only'});
 }finally{await first.close();}
 assert.throws(()=>first.owner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
 const next=await acquire({binding,locks});next.owner.assertActive();await next.close();
});
test('close denies writes synchronously, is idempotent and its promise waits for lock release',async()=>{
 const locks=nativeLocks(),first=await acquire({binding,locks});
 const ending=first.close();assert.throws(()=>first.owner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
 assert.strictEqual(first.close(),ending);await ending;await first.closed;
 const next=await acquire({binding,locks});assert.equal(next.status,'owned');await next.close();
});
test('abort after acquisition closes the held owner before a retained callback can write',async()=>{
 const controller=new AbortController(),locks=nativeLocks();
 const first=await acquire({binding,locks,signal:controller.signal});controller.abort();
 assert.throws(()=>first.owner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
 await first.closed;const next=await acquire({binding,locks});await next.close();
});
test('cancelled delayed acquisition never exposes a late owner or retains its eventual lock',async()=>{
 const gate=deferred(),locks=nativeLocks(),controller=new AbortController();
 const delayed={request:async(...args)=>{await gate.promise;return locks.request(...args);}};
 const acquiring=acquire({binding,locks:delayed,signal:controller.signal});controller.abort();
 await assert.rejects(acquiring,{code:'FIELD_RECOVERY_OWNER_CANCELLED'});gate.resolve();
 for(let i=0;i<8;i++)await tick();const next=await acquire({binding,locks});await next.close();
});
test('native denial and failures never produce an owner or leak native error details',async()=>{
 assert.deepEqual(await acquire({binding,locks:{request:async(_,__,callback)=>callback(null)}}),{status:'read-only'});
 await assert.rejects(acquire({binding,locks:null}),{code:'FIELD_RECOVERY_OWNER_UNAVAILABLE'});
 await assert.rejects(acquire({binding,locks:{request:async()=>{throw Error('private browser details');}}}),
  error=>error.code==='FIELD_RECOVERY_OWNER_UNAVAILABLE'&&!error.message.includes('private'));
});
test('already aborted or invalid binding never enters native acquisition',async()=>{
 const controller=new AbortController();controller.abort();let calls=0;
 const locks={request(){calls++;}};
 await assert.rejects(acquire({binding,locks,signal:controller.signal}),{code:'FIELD_RECOVERY_OWNER_CANCELLED'});
 await assert.rejects(acquire({binding:{...binding,credential:'do-not-store'},locks}),{code:'FIELD_RECOVERY_BINDING_INVALID'});
 assert.equal(calls,0);
});
test('closing lifetime during real journal commit preserves original and denies late dispatch',async t=>{
 const owned=await acquire({binding,locks:nativeLocks()}),idb=makeIdbDouble();t.after(()=>owned.close());
 const journal=await openFieldRecoveryJournal({owner:owned.owner,indexedDB:idb});t.after(()=>journal.close());
 await journal.create({...identity,acceptedRaw:raw,latestIntent:null});idb.setHold(true);let writes=0;
 const prepared={requestKind:'line',requestId:'original',workId:identity.workId,digest:'a'.repeat(64),
  command:{...identity,requestId:'original',epoch:1,expectedVersion:1,fence:1,clientSeq:0,
   type:'inputChanged',payload:{field:'weight',value:'12.3'}}};
 const sending=journal.commitPrepared({identity,expectedRevision:0,prepared},()=>{writes++;});
 for(let i=0;i<12;i++)await tick();await owned.close();idb.setHold(false);idb.transactions.at(-1).release();
 await assert.rejects(sending,{code:'FIELD_RECOVERY_OWNER_LOST'});assert.equal(writes,0);
 const next=await acquire({binding,locks:nativeLocks()});
 const reopened=await openFieldRecoveryJournal({owner:next.owner,indexedDB:idb});
 try{assert.equal((await reopened.read(identity)).original.requestId,'original');}
 finally{reopened.close();await next.close();}
});
